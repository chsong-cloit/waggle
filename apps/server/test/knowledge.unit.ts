/**
 * 팀 문서 · 첨부 · 바깥 도구의 **판정** — 스택 없이 돈다.
 *
 * 지키는 것:
 *  · 승인본을 절로 나눌 때 코드 블록 안의 `#` 은 헤딩이 아니고, 본문 없는 헤딩도 사라지지 않는다.
 *  · 「누가 이 문서를 보나」는 한 선이다 — 목록(조건식)과 상세(판정)가 같은 답을 낸다.
 *  · 프롬프트에서 자른 절은 잘랐다고 적히고, 기록에도 «일부» 로 남는다. 펼친 절은 자르지 않는다.
 *  · 펼치기 상한이 0 이면 아무것도 펼치지 않는다.
 *  · 첨부 형식 짐작은 한 표다.
 *  · 바깥 도구의 오리진은 스킴·호스트·포트 셋으로 본다.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { decomposeSections } from '../src/modules/knowledge/doc-sections.ts'
import {
  SHARED_DOC_STATES,
  canSeeDoc,
  clipSection,
  renderSections,
  sectionClipped,
  visibleDocWhere,
  type Section,
} from '../src/modules/llm/grounding.ts'
import { SECTION_CHARS, parseDocExpand, planDocContext, type DocCandidate } from '../src/modules/llm/doc-context.ts'
import { parseExpandRequest } from '../src/modules/attachment/digest.ts'
import { guessMime } from '../src/modules/attachment/mime.ts'
import { originAllowed } from '../src/modules/mcp-host/origin.ts'

/* ── 절 나누기 ─────────────────────────────────────────────── */

test('코드 울타리 안의 # 은 헤딩이 아니다', () => {
  const body = [
    '# 배포',
    '아래를 돌린다.',
    '```sh',
    '# 배포 전에 태그를 단다',
    'git tag v1',
    '```',
    '## 롤백',
    '되돌린다.',
  ].join('\n')
  const s = decomposeSections(body)
  assert.deepEqual(s.map((x) => x.heading), ['배포', '롤백'])
  assert.match(s[0]!.body, /# 배포 전에 태그를 단다/) // 주석은 코드 블록 안에 그대로 남는다
  assert.match(s[0]!.body, /git tag v1/)
  assert.deepEqual(s.map((x) => x.anchor), ['s0', 's1'])
})

test('~~~ 울타리도, 길이가 다른 닫힘도 CommonMark 대로', () => {
  const s = decomposeSections(['# 가', '~~~~', '# 안', '~~~', '# 아직 안', '~~~~', '# 나', '끝'].join('\n'))
  assert.deepEqual(s.map((x) => x.heading), ['가', '나'])
})

test('본문 없이 이어진 헤딩도 절로 남는다 — 제목이 사라지지 않는다', () => {
  const s = decomposeSections('# 배포\n## 롤백\n오류율이 넘으면 되돌린다.')
  assert.deepEqual(s.map((x) => x.heading), ['배포', '롤백'])
  assert.equal(s[0]!.body.trim(), '')
})

test('첫 헤딩 앞의 글은 «서론» — 빈 줄뿐이면 절을 만들지 않는다', () => {
  assert.deepEqual(decomposeSections('머리말\n# 본론\n내용').map((x) => x.heading), ['서론', '본론'])
  assert.deepEqual(decomposeSections('\n\n# 본론\n내용').map((x) => x.heading), ['본론'])
  assert.deepEqual(decomposeSections(''), [])
  // `####` 부터는 본문이다 — 절이 너무 잘게 갈리지 않게
  assert.deepEqual(decomposeSections('# 가\n#### 작은 제목\n내용').map((x) => x.heading), ['가'])
})

/* ── 누가 보나 ─────────────────────────────────────────────── */

test('보이는 선은 한 벌 — 조건식과 판정이 같은 답을 낸다', () => {
  const where = visibleDocWhere('me')
  const shared = where.OR[0] as { state: { in: string[] } }
  assert.deepEqual(shared.state.in, [...SHARED_DOC_STATES])
  assert.deepEqual(where.OR[1], { authorId: 'me' })

  // 조건식을 손으로 풀어 판정과 맞춰 본다
  const byWhere = (d: { state: string; authorId: string }) => shared.state.in.includes(d.state) || d.authorId === 'me'
  const rows = [
    { state: 'personal', authorId: 'me' },
    { state: 'personal', authorId: 'other' },
    { state: 'review', authorId: 'other' },
    { state: 'team', authorId: 'other' },
    { state: 'archived', authorId: 'other' }, // 모르는 상태는 남에게 열지 않는다
  ]
  for (const r of rows) assert.equal(canSeeDoc(r, 'me'), byWhere(r), JSON.stringify(r))
  assert.equal(canSeeDoc({ state: 'personal', authorId: 'me' }, undefined), false) // 요청자 없이는 개인 문서를 못 본다
})

/* ── 자른 것은 자른다고 ───────────────────────────────────── */

const sec = (body: string, over: Partial<Section> = {}): Section => ({
  docId: 'd1', docTitle: '배포', snapshotId: 'snap1', anchor: 's0', heading: '절차', body, ...over,
})

test('긴 절은 앞부분만 싣고, 그렇다고 적는다', () => {
  const long = '가'.repeat(SECTION_CHARS + 300)
  assert.equal(sectionClipped(long), true)
  assert.equal(sectionClipped('가'.repeat(SECTION_CHARS)), false)
  const out = clipSection(long)
  assert.match(out, /앞 1,200자만 실었습니다 — 전체 1,500자/)
  assert.equal(clipSection('짧다'), '짧다')

  const prompt = renderSections([sec(long)])
  assert.match(prompt, /^\[1\] 배포 §절차\n/)
  assert.match(prompt, /앞 1,200자만/)
  // 표시 줄이 근거 번호처럼 보이면 안 된다 — `[n]` 으로 시작하는 줄은 하나뿐이다
  assert.equal([...prompt.matchAll(/^\[\d+\]\s/gm)].length, 1)
})

test('펼친 절(whole)은 자르지 않는다', () => {
  const long = '나'.repeat(SECTION_CHARS + 300)
  const prompt = renderSections([sec(long, { whole: true })])
  assert.ok(prompt.includes(long))
  assert.ok(!prompt.includes('앞 1,200자만'))
})

test('고정 문서의 긴 절은 기록에 «앞부분만» 으로 센다', () => {
  const doc: DocCandidate = {
    docId: 'd1', title: '배포', epicId: 'e1', snapshotId: 'snap1', summary: null, keywords: [], updatedAt: 0,
    sections: [
      { anchor: 's0', heading: '개요', body: '짧다' },
      { anchor: 's1', heading: '절차', body: '다'.repeat(SECTION_CHARS + 1) },
    ],
  }
  const plan = planDocContext({ docs: [doc], query: '', epicId: 'e1', pinned: new Set(['d1']), budgetTokens: 100_000, withCatalog: true })
  assert.equal(plan.load.length, 1)
  assert.equal(plan.load[0]!.cut, false) // 예산은 넉넉했다
  assert.equal(plan.load[0]!.trimmed, 1) // 그래도 한 절은 앞부분만 갔다
})

/* ── 펼치기 상한 0 ─────────────────────────────────────────── */

test('펼치기 상한이 0 이면 아무것도 펼치지 않는다', () => {
  assert.deepEqual(parseDocExpand('펼치기: D1', 3, 0), [])
  assert.deepEqual(parseExpandRequest('펼치기: A1', 3, 0), [])
  assert.deepEqual(parseDocExpand('펼치기: D1', 3, 1), [0])
  assert.deepEqual(parseExpandRequest('펼치기: A1, A2', 3, 1), [0])
})

/* ── 첨부 형식 ─────────────────────────────────────────────── */

test('형식 짐작은 한 표 — 오피스·글·그림, 모르면 octet-stream', () => {
  assert.equal(guessMime('회의록.XLSX'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  assert.equal(guessMime('notes.md'), 'text/markdown; charset=utf-8')
  assert.equal(guessMime('shot.png'), 'image/png')
  assert.equal(guessMime('archive.tar.gz'), 'application/octet-stream')
  assert.equal(guessMime('png'), 'application/octet-stream') // 확장자가 없으면 이름을 확장자로 읽지 않는다
})

/* ── 바깥 도구의 오리진 ───────────────────────────────────── */

test('오리진은 스킴·호스트·포트 셋으로 본다', () => {
  const self = 'https://waggle.example.com'
  assert.equal(originAllowed('https://waggle.example.com', self, []), true)
  assert.equal(originAllowed('https://waggle.example.com:443', self, []), true) // 기본 포트는 같은 오리진
  assert.equal(originAllowed('http://waggle.example.com', self, []), false) // 스킴이 다르다
  assert.equal(originAllowed('https://waggle.example.com:8443', self, []), false) // 포트가 다르다
  assert.equal(originAllowed('http://localhost:5555', 'http://localhost:3000', []), false) // 같은 컴퓨터의 다른 페이지
  assert.equal(originAllowed('waggle-app://desktop', self, ['waggle-app://desktop']), true) // 허락 목록은 그대로 같은 글자
  assert.equal(originAllowed('null', self, []), false)
})
