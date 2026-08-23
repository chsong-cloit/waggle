/**
 * 근거 단위 테스트 — 스택 없이 돈다.
 *
 * 여기서 지키는 것은 하나다: **모델이 말하지 않은 근거는 붙지 않고, 모델이 지어낸
 * 번호도 붙지 않는다.** 이게 깨지면 화면의 근거 칩은 사실이 아닌데 사실처럼 보인다.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  dedupeSections,
  docSectionRef,
  extractJson,
  parseDocSectionRef,
  renderSections,
  resolveCites,
  toGrounds,
  type Section,
} from '../src/modules/llm/grounding.ts'

const sec = (n: number, over: Partial<Section> = {}): Section => ({
  docId: `doc${n}`,
  docTitle: `문서${n}`,
  snapshotId: `snap${n}`,
  anchor: `s${n}`,
  heading: `제목${n}`,
  body: `본문${n} — 결제 취소는 승인 후 24시간 이내에만 가능하다.`,
  ...over,
})

test('절은 1-based 번호로 렌더된다', () => {
  const out = renderSections([sec(1), sec(2)])
  assert.match(out, /^\[1\] 문서1 §제목1/)
  assert.ok(out.includes('[2] 문서2 §제목2'))
  assert.ok(!out.includes('[0]'))
})

test('JSON 추출 — 맨몸·울타리·잡담 섞인 응답', () => {
  assert.deepEqual(extractJson('{"text":"가","cites":[1]}'), { text: '가', cites: [1] })
  assert.deepEqual(extractJson('```json\n{"text":"가","cites":[2]}\n```'), { text: '가', cites: [2] })
  assert.deepEqual(extractJson('네, 알겠습니다.\n{"text":"가","cites":[]}\n도움이 되셨길.'), { text: '가', cites: [] })
  assert.deepEqual(extractJson('[{"title":"가","cites":[1]}]'), [{ title: '가', cites: [1] }])
  assert.equal(extractJson('근거를 찾지 못했습니다.'), null)
  assert.equal(extractJson('{깨진 JSON'), null)
})

test('지어낸 번호는 근거가 되지 않는다', () => {
  const sections = [sec(1), sec(2)]
  assert.deepEqual(resolveCites([7], sections), [])          // 준 적 없는 번호
  assert.deepEqual(resolveCites([0], sections), [])          // 0-based 로 착각한 응답
  assert.deepEqual(resolveCites([-1, 2.5], sections), [])
  assert.deepEqual(resolveCites('1', sections), [])          // 배열이 아니면 근거 없음
  assert.deepEqual(resolveCites(undefined, sections), [])
  assert.deepEqual(resolveCites([1, 9, 2], sections).map((s) => s.anchor), ['s1', 's2']) // 유효한 것만
  assert.deepEqual(resolveCites([2, 2, 1], sections).map((s) => s.anchor), ['s2', 's1']) // 중복 접힘
  assert.deepEqual(resolveCites(['1'], sections).map((s) => s.anchor), ['s1'])           // 문자열 번호 허용
})

test('근거의 refId 는 스냅샷+앵커, quote 는 문서명이 아니라 문단', () => {
  const [g] = toGrounds([sec(1)])
  assert.equal(g.kind, 'doc_section')
  assert.equal(g.refId, 'snap1#s1')
  assert.deepEqual(parseDocSectionRef(g.refId), { snapshotId: 'snap1', anchor: 's1' })
  assert.ok(g.quote.includes('결제 취소'))
  assert.ok(!g.quote.startsWith('문서1'), 'quote 에 문서 제목만 들어가면 근거 칩이 문단으로 착지하지 못한다')
})

test('앵커 없는 옛 근거도 읽힌다', () => {
  assert.deepEqual(parseDocSectionRef('snap1'), { snapshotId: 'snap1', anchor: null })
  assert.deepEqual(parseDocSectionRef(docSectionRef('a', 'b')), { snapshotId: 'a', anchor: 'b' })
})

test('빈 절은 제목으로 대체 인용된다', () => {
  const [g] = toGrounds([sec(1, { body: '   ' })])
  assert.equal(g.quote, '제목1')
})

test('같은 절을 여러 후보가 인용해도 근거 행은 하나', () => {
  const s1 = sec(1)
  assert.equal(dedupeSections([s1, sec(2), { ...s1 }]).length, 2)
})
