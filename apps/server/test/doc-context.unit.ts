/**
 * 팀 문서 맥락 선별 — **고르는 판정**만 본다(DB·모델 없이).
 *
 * 지키는 것: 문서가 늘어도 맥락이 문서 수에 비례해 커지지 않는다 · 요청과 맞는 문서는
 * 맞는 절이 실린다 · 고정한 것은 늘 실린다 · 뺀 것은 뺐다고 센다 · 한국어 조사·띄어쓰기에 안 흔들린다.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  catalogLine,
  docDigestPrompt,
  estimateTokens,
  makeQuery,
  normalize,
  parseDocExpand,
  parseKeywords,
  planDocContext,
  plainKeywords,
  plainSummary,
  readDigest,
  reportLabel,
  scoreDoc,
  stripParticle,
  wordsOf,
  type DocCandidate,
} from '../src/modules/llm/doc-context.ts'
import { DOC_SUMMARY_KIND, docScopeWhere, docSummarySection, toGrounds } from '../src/modules/llm/grounding.ts'

function doc(id: string, title: string, sections: Array<[string, string]>, extra: Partial<DocCandidate> = {}): DocCandidate {
  return {
    docId: id,
    title,
    epicId: 'e1',
    snapshotId: `snap-${id}`,
    summary: null,
    keywords: [],
    updatedAt: 0,
    sections: sections.map(([heading, body], i) => ({ anchor: `s${i}`, heading, body })),
    ...extra,
  }
}

/* ── 낱말 ─────────────────────────────────────────────────── */

test('조사를 떼되, 두 글자가 안 남으면 떼지 않는다', () => {
  assert.equal(stripParticle('배포를'), '배포')
  assert.equal(stripParticle('스테이징에서'), '스테이징')
  assert.equal(stripParticle('나이'), '나이') // 「이」를 떼면 한 글자 — 명사를 망가뜨리지 않는다
})

test('띄어쓰기·문장부호는 비교에서 지운다', () => {
  assert.equal(normalize('배포 절차'), normalize('배포절차'))
  assert.equal(normalize('API, 키!'), 'api키')
})

test('낱말 목록 — 조사 뗀 것 · 두 글자 이상 · 겹치지 않게', () => {
  assert.deepEqual(wordsOf('배포를 하고 배포는 끝'), ['배포', '하고'])
})

test('핵심어 — 길거나 괄호 든 것은 문장 조각이라 버린다', () => {
  assert.deepEqual(parseKeywords('배포, 롤백 , 배포,[stub] 아주 긴 문장이 핵심어 칸에 흘러 들어온 경우의 예시입니다, a'), ['배포', '롤백'])
  // 짧아도 문장이면 버린다 — 본문 한 줄이 핵심어에 앉으면 아무 요청에나 맞는다
  assert.deepEqual(parseKeywords('스테이징 배포를 다룬다.\n오류율이 넘으면 바로 되돌린다, 스테이징 배포'), ['스테이징 배포'])
  assert.deepEqual(parseKeywords(null), [])
})

test('모델 없이 — 제목·절 제목의 낱말이 핵심어, 첫 문단이 요약', () => {
  assert.deepEqual(plainKeywords('스테이징 배포 절차', ['개요', '롤백 기준']), ['스테이징', '배포', '절차', '롤백', '기준'])
  assert.equal(plainSummary('# 제목\n\n첫 문단 첫 줄\n둘째 줄\n\n다음 문단'), '첫 문단 첫 줄 둘째 줄')
})

/* ── 점수 ─────────────────────────────────────────────────── */

test('문서 핵심어가 요청 안에 있으면 맞는다 — 조사가 붙어도', () => {
  const d = doc('a', '운영 메모', [['내용', '...']], { keywords: ['배포'] })
  const r = scoreDoc(d, makeQuery('배포를 어떻게 하나요'))
  assert.ok(r.score >= 3)
  assert.ok(r.matched.includes('배포'))
})

test('띄어쓰기가 달라도 맞는다 — 「배포절차」와 「배포 절차」', () => {
  const d = doc('a', '배포 절차', [['개요', '...']])
  assert.ok(scoreDoc(d, makeQuery('배포절차 알려줘')).score > 0)
})

test('아무 말도 안 맞으면 0', () => {
  const d = doc('a', '회의록', [['참석자', '누구누구']], { keywords: ['회의'] })
  assert.equal(scoreDoc(d, makeQuery('로그인 버그 고쳐줘')).score, 0)
})

/* ── 고르기 ───────────────────────────────────────────────── */

test('맞는 문서는 **맞는 절만**, 나머지는 목록 한 줄', () => {
  const deploy = doc('deploy', '배포 절차', [
    ['개요', '이 문서는 배포를 다룬다'],
    ['회의 기록', '지난주 회의에서 정한 것'],
    ['롤백 기준', '오류율이 2%를 넘으면 롤백한다'],
  ])
  const minutes = doc('minutes', '주간 회의록', [['참석자', '누구']])
  const plan = planDocContext({
    docs: [deploy, minutes], query: '배포하다 롤백 기준이 뭐였지', epicId: 'e1',
    pinned: new Set(), budgetTokens: 10_000, withCatalog: true,
  })
  assert.equal(plan.load.length, 1)
  assert.equal(plan.load[0]!.docId, 'deploy')
  assert.ok(plan.load[0]!.anchors.includes('s2'), '롤백 기준 절이 실린다')
  assert.ok(!plan.load[0]!.anchors.includes('s1'), '안 맞는 절은 안 실린다')
  assert.deepEqual(plan.catalog, ['minutes'])
  assert.equal(plan.omitted.length, 0)
})

test('고정한 문서는 요청과 안 맞아도 절이 전부 실린다', () => {
  const conv = doc('conv', '팀 컨벤션', [['명명', '카멜 표기'], ['커밋', '말머리를 단다']])
  const plan = planDocContext({
    docs: [conv], query: '로그인 버그', epicId: 'e1',
    pinned: new Set(['conv']), budgetTokens: 10_000, withCatalog: true,
  })
  assert.equal(plan.load[0]?.reason, 'pinned')
  assert.deepEqual(plan.load[0]?.anchors, ['s0', 's1'])
})

test('**문서가 늘어도 예산을 넘지 않는다** — 넘치는 것은 뺀 수로 센다', () => {
  const docs = Array.from({ length: 300 }, (_, i) =>
    doc(`d${i}`, `문서 ${i}`, [['본문', '가'.repeat(1000)]], { summary: '나'.repeat(150), keywords: ['하나', '둘', '셋'] }),
  )
  const plan = planDocContext({ docs, query: '아무 상관 없는 요청', epicId: 'e1', pinned: new Set(), budgetTokens: 4_000, withCatalog: true })
  assert.ok(plan.usedTokens <= 4_000, `쓴 것 ${plan.usedTokens}`)
  assert.equal(plan.load.length, 0)
  assert.ok(plan.catalog.length > 0 && plan.catalog.length < 300)
  assert.equal(plan.catalog.length + plan.omitted.length, 300, '빠진 문서 없이 셈이 맞는다')
})

test('목록을 안 받는 자리면 고르지 않은 것은 전부 «뺌»', () => {
  const plan = planDocContext({
    docs: [doc('a', '회의록', [['x', 'y']])], query: '배포', epicId: 'e1',
    pinned: new Set(), budgetTokens: 4_000, withCatalog: false,
  })
  assert.deepEqual(plan.omitted, ['a'])
})

test('점수가 같으면 이 에픽 문서가 전체 공통보다 앞선다', () => {
  const common = doc('common', '배포 절차', [['개요', '배포']], { epicId: null, updatedAt: 9 })
  const mine = doc('mine', '배포 절차', [['개요', '배포']], { epicId: 'e1', updatedAt: 1 })
  const plan = planDocContext({ docs: [common, mine], query: '배포 절차', epicId: 'e1', pinned: new Set(), budgetTokens: 10_000, withCatalog: true })
  assert.equal(plan.load[0]?.docId, 'mine')
})

test('목록 한 줄은 요약·핵심어를 담고, 요약이 없으면 절 제목으로 대신한다', () => {
  const d = doc('a', '배포 절차', [['개요', 'x'], ['롤백', 'y']])
  assert.equal(catalogLine('D1', d), '[D1] 배포 절차 — 절: 개요 · 롤백')
  assert.ok(estimateTokens(catalogLine('D1', { ...d, summary: '배포를 다룬다', keywords: ['배포'] }).length) < 60)
})

/* ── 펼치기 ───────────────────────────────────────────────── */

test('펼치기는 첫 줄이나 마지막 줄에서 본다 — 지어낸 번호는 버리고 상한을 지킨다', () => {
  assert.deepEqual(parseDocExpand('펼치기: D2, A1, D9, D1', 3, 2), [1, 0])
  // 로컬 모델은 까닭을 먼저 쓰고 마지막 줄에 요청을 적는다 — 놓치면 사람은 «원문을 봐야 합니다» 를 답으로 받는다
  assert.deepEqual(parseDocExpand('목록의 요약에는 값이 없습니다.\n\n펼치기: D1', 3, 2), [0])
  // 한가운데의 줄은 여전히 요청이 아니다
  assert.deepEqual(parseDocExpand('먼저 확인합니다.\n펼치기: D1\n그래서 답은 이렇습니다.', 3, 2), [])
})

/* ── 승인할 때 적는 색인 ─────────────────────────────────── */

test('색인 시키는 말 — 앵커를 달고, 모양을 평평하게 적는다', () => {
  const p = docDigestPrompt('배포 절차', [{ anchor: 's0', heading: '개요', body: '배포를 다룬다' }])
  assert.match(p, /\[s0\] 개요/)
  assert.match(p, /형식: \{"summary":"\.\.\.","keywords":"말1, 말2","sections":"s0: 한 줄\\ns1: 한 줄"\}/)
  const long = docDigestPrompt('긴 문서', [{ anchor: 's0', heading: '본문', body: '가'.repeat(20_000) }])
  assert.match(long, /앞부분/)
})

test('모델 답 읽기 — 모르는 앵커는 버린다', () => {
  const r = readDigest({ summary: '배포를 정한다', keywords: '배포, 롤백', sections: 's0: 개요\ns9: 지어낸 절\n[s1] — 롤백 기준' }, ['s0', 's1'])
  assert.equal(r.summary, '배포를 정한다')
  assert.deepEqual(r.keywords, ['배포', '롤백'])
  assert.equal(r.lines.get('s0'), '개요')
  assert.equal(r.lines.get('s1'), '롤백 기준')
  assert.equal(r.lines.has('s9'), false)
  assert.equal(readDigest('엉뚱한 답', ['s0']).summary, '')
})

test('기록 한 줄 — 실린 것·목록·뺀 것을 센다', () => {
  assert.equal(
    reportLabel({ scope: 12, loaded: [{ docId: 'a', title: 'a', reason: 'match', sections: [], matched: [], cut: false }], listed: 9, omitted: 2, usedTokens: 0, budgetTokens: 0 }),
    '팀 문서 12건 중 실린 1건 · 목록만 9건 · 뺀 2건',
  )
  assert.match(reportLabel({ scope: 0, loaded: [], listed: 0, omitted: 0, usedTokens: 0, budgetTokens: 0 }), /없습니다/)
})

/* ── 근거·범위 ────────────────────────────────────────────── */

test('목록 줄을 인용하면 «문서 요약» 근거 — 승인본을 가리킨다', () => {
  const sec = docSummarySection({ docId: 'doc1', title: '배포 절차', snapshotId: 'snap1', label: 'D1', line: '배포를 다룬다' })
  const [g] = toGrounds([sec])
  assert.equal(g?.kind, DOC_SUMMARY_KIND)
  assert.equal(g?.refId, 'snap1')
  assert.equal(g?.quote, '배포를 다룬다')
})

test('범위는 A-9 그대로 — 이 에픽 + 전체 공통, 에픽이 없으면 전체 공통만', () => {
  const withEpic = docScopeWhere('e1') as { OR: unknown[]; currentSnapshotId: unknown }
  assert.deepEqual(withEpic.OR, [{ epicId: 'e1' }, { epicId: null }])
  assert.ok(withEpic.currentSnapshotId, '승인본이 있는 것만')
  assert.equal((docScopeWhere(null) as { epicId: unknown }).epicId, null)
})
