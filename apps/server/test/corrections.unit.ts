/**
 * 되풀이한 정정 — 판정만(DB·모델 없음). 실행: pnpm test:unit
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isCorrection, repeats, sameTopic, termsOf, MAX_EVIDENCE } from '../src/modules/convention/corrections.ts'

const say = (sessionId: string, text: string, day = 1) => ({ sessionId, text, at: `2026-11-${String(day).padStart(2, '0')}T00:00:00.000Z` })

test('정정의 표지가 있는 말만 정정이다 — 그냥 요청은 아니다', () => {
  for (const t of ['default export 쓰지 마', 'any 말고 unknown 으로 해 줘', '에러 메시지는 항상 한국어로', '그게 아니라 서비스에서 던져야지', "don't use default exports", '상태 리터럴을 하드코딩하면 안 돼']) {
    assert.equal(isCorrection(t), true, t)
  }
  for (const t of ['테스트 돌려 줘', '로그인 화면에 오류 문구를 추가해 줘', '다시 돌려 줘', '아니', 'walk the hallways']) {
    assert.equal(isCorrection(t), false, t)
  }
})

test('너무 긴 말은 정정이 아니라 새 요청이다', () => {
  assert.equal(isCorrection(`항상 ${'가나다 '.repeat(120)}`), false)
})

test('내용 낱말 — 조사와 표지를 떼고 소문자로', () => {
  assert.deepEqual(termsOf('Default Export 는 쓰지 마'), ['default', 'export'])
  assert.deepEqual(termsOf('에러 메시지는 항상 한국어로 써 줘'), ['에러', '메시지', '한국어'])
})

test('같은 말 — 내용 낱말 둘 이상이 겹치고 짧은 쪽의 절반 넘게', () => {
  assert.equal(sameTopic(['default', 'export'], ['default', 'export', 'named']), true)
  assert.equal(sameTopic(['테스트', '파일'], ['테스트', '이름']), false, '낱말 하나로는 묶지 않는다')
  assert.equal(sameTopic(['a1', 'b1', 'c1', 'd1', 'e1'], ['a1', 'b1', 'x1', 'y1', 'z1']), false, '절반을 넘지 못했다')
  assert.equal(sameTopic([], ['default', 'export']), false)
})

test('서로 다른 세션 둘 이상에서 한 같은 정정이 한 묶음이 된다 — 문장은 가장 최근 말', () => {
  const out = repeats([
    say('s1', 'default export 쓰지 마', 1),
    say('s2', '테스트 돌려 줘', 2),
    say('s2', 'default export 말고 named export 로 해', 3),
    say('s3', '에러 메시지는 항상 한국어로', 4),
  ])
  assert.equal(out.length, 1)
  assert.equal(out[0]!.sessions, 2)
  assert.equal(out[0]!.rule, 'default export 말고 named export 로 해')
  assert.deepEqual(out[0]!.terms, ['default', 'export'])
  assert.deepEqual(out[0]!.items.map((i) => i.sessionId), ['s1', 's2'])
})

test('한 세션에서 여러 번 한 말은 되풀이가 아니다', () => {
  assert.deepEqual(repeats([say('s1', 'default export 쓰지 마', 1), say('s1', 'default export 쓰지 말라고', 2), say('s1', 'default export 금지', 3)]), [])
})

test('정정이 아닌 말은 여러 세션에서 해도 후보가 아니다', () => {
  assert.deepEqual(repeats([say('s1', '단위 테스트 돌려 줘', 1), say('s2', '단위 테스트 돌려 줘', 2), say('s3', '단위 테스트 돌려 줘', 3)]), [])
})

test('근거는 최근 것부터 정해진 수까지만 남긴다 — 세션 수는 전부 센다', () => {
  const many = Array.from({ length: MAX_EVIDENCE + 4 }, (_, i) => say(`s${i}`, 'default export 쓰지 마', i + 1))
  const [g] = repeats(many)
  assert.equal(g!.items.length, MAX_EVIDENCE)
  assert.equal(g!.sessions, MAX_EVIDENCE + 4)
  assert.equal(g!.items[g!.items.length - 1]!.sessionId, `s${MAX_EVIDENCE + 3}`)
})

test('긴 말은 문장을 한 줄로 줄인다', () => {
  const long = `import 순서는 항상 node 내장 다음에 바깥 패키지 ${'그리고 그다음 '.repeat(30)}`
  const [g] = repeats([say('s1', long, 1), say('s2', long, 2)])
  assert.ok(g!.rule.length <= 200 && g!.rule.endsWith('…'))
})
