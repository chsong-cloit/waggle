/**
 * 사람이 「멈춰」를 눌렀을 때 **무엇이 유효 집합에서 빠지는가.**
 *
 * 이 목록이 틀리면 버튼은 눌리는데 모델은 계속 같은 일을 한다 — 사람 눈에는
 * 고장 난 버튼과 구별되지 않는다. 그래서 루프 밖에 두고 여기서 물어본다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { STOPPABLE, STOP_LABELS, stopLabelsOf, stoppedTools, toldKey, untoldStops } from '../src/modules/code-session/stop.ts'

test('접은 이름표가 덮는 도구가 유효 집합에서 빠진다', () => {
  assert.deepEqual([...stoppedTools({ probe: '2026-09-18T00:00:00Z' })], ['probe'])
  assert.deepEqual([...stoppedTools({ verify: '2026-09-18T00:00:00Z' })], ['run_verify'])
  assert.deepEqual(
    [...stoppedTools({ probe: 'x', verify: 'y' })].sort(),
    ['probe', 'run_verify'],
  )
})

test('아무것도 안 접었으면 아무것도 안 뺀다', () => {
  for (const v of [null, undefined, {}, [], 'probe', 0]) {
    assert.equal(stoppedTools(v).size, 0, JSON.stringify(v))
    assert.deepEqual(stopLabelsOf(v), [])
  }
})

test('«전했다» 표시를 «접었다»로 읽지 않는다', () => {
  // 같은 칸에 둘이 함께 산다. 아무 키나 참이면 접힌 것으로 세면,
  // 한 번 말한 것만으로 도구가 사라진다.
  assert.equal(stoppedTools({ 'probe:told': '2026-09-18T00:00:00Z' }).size, 0)
  assert.deepEqual(stopLabelsOf({ 'verify:told': 'x' }), [])
})

test('접힌 것은 한 번만 말한다', () => {
  const stopped = { probe: 'x', verify: 'y' }
  assert.deepEqual(untoldStops(stopped).sort(), ['probe', 'verify'])
  // 전달 표시가 붙은 뒤로는 다시 안 실린다 — 안 그러면 모델은 사람이 계속 소리치는 줄 안다
  assert.deepEqual(untoldStops({ ...stopped, [toldKey('probe')]: 'z' }), ['verify'])
  assert.deepEqual(untoldStops({ ...stopped, [toldKey('probe')]: 'z', [toldKey('verify')]: 'z' }), [])
})

test('이름표마다 사람에게 보일 말과 덮는 도구가 있다', () => {
  // 이름표를 늘리면서 둘 중 하나를 빠뜨리면, 접히긴 하는데 왜 접혔는지 아무도 모른다
  for (const label of STOP_LABELS) {
    assert.ok(STOPPABLE[label].tools.length > 0, label)
    assert.ok(STOPPABLE[label].what.trim().length > 0, label)
  }
})
