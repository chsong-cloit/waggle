/**
 * 문서 세션 — **쓰이는 중인 답**을 DB 에 적는 규칙(`session/draft.ts`).
 *
 * 지키는 것
 *  · 과하게 적지 않는다 — 처음은 바로, 그 뒤로는 간격마다 한 번.
 *  · 펼치기 요청(`펼치기: A1`)은 답이 아니다 — 첫 줄이 그렇게 생겼거나 그렇게 자랄 수 있으면 적지 않는다.
 *  · 멈춘 턴에는 더 적지 않고, 부르는 쪽에 한 번 알린다(모델 호출을 끊는다).
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { DRAFT_EVERY_MS, DraftWriter, draftToShow } from '../src/modules/session/draft.ts'

test('보통 답은 그대로 보인다', () => {
  assert.equal(draftToShow('## 요약\n지난주'), '## 요약\n지난주')
  assert.equal(draftToShow('표로 정리하면'), '표로 정리하면')
})

test('빈 글은 보일 것이 없다', () => {
  assert.equal(draftToShow(''), null)
  assert.equal(draftToShow('  \n '), null)
})

test('펼치기 요청 — 첫 줄이 그 모양이면 적지 않는다(첨부·문서·영문 모두)', () => {
  for (const t of ['펼치기: A1', '펼치기: D1, A2\n', '  펼쳐 : A1', 'EXPAND: D2', '\n펼치기：A1']) {
    assert.equal(draftToShow(t), null, JSON.stringify(t))
  }
})

test('아직 다 오지 않은 첫 줄이 펼치기 요청으로 자랄 수 있으면 기다린다', () => {
  for (const t of ['펼', '펼치', '펼치기', '펼치기 ', 'exp', 'Expand']) assert.equal(draftToShow(t), null, JSON.stringify(t))
})

test('펼치기처럼 시작해도 요청이 아닌 글은 보인다', () => {
  assert.equal(draftToShow('펼치기 전에 먼저'), '펼치기 전에 먼저')
  assert.equal(draftToShow('expanding the table'), 'expanding the table')
  // 첫 줄이 끝났으면 더 기다리지 않는다
  assert.equal(draftToShow('펼\n다음 줄'), '펼\n다음 줄')
})

/** 시계를 시험이 정하는 적는 자. */
function writer(alive = true) {
  let now = 1_000
  const writes: string[] = []
  let stopped = 0
  const w = new DraftWriter(async (text) => { writes.push(text); return alive }, {
    now: () => now, onStopped: () => { stopped++ },
  })
  return { w, writes, tick: (ms: number) => { now += ms }, stopped: () => stopped }
}

test('처음 글자는 바로 적고, 그 뒤로는 간격마다 한 번', async () => {
  const { w, writes, tick } = writer()
  await w.push('가')
  await w.push('가나')            // 간격 안 — 건너뛴다
  tick(DRAFT_EVERY_MS - 1)
  await w.push('가나다')
  tick(1)
  await w.push('가나다라')        // 간격이 찼다
  assert.deepEqual(writes, ['가', '가나다라'])
  assert.equal(w.wrote, true)
})

test('같은 글은 다시 적지 않고, 보일 것이 없으면 DB 에 닿지 않는다', async () => {
  const { w, writes, tick } = writer()
  await w.push('')
  await w.push('펼치기: A1')
  assert.equal(w.wrote, false)
  await w.push('답')
  tick(DRAFT_EVERY_MS * 2)
  await w.push('답')
  assert.deepEqual(writes, ['답'])
})

test('턴이 멈췄으면 더 적지 않고, 부르는 쪽에 한 번만 알린다', async () => {
  const { w, writes, tick, stopped } = writer(false)
  await w.push('가')
  tick(DRAFT_EVERY_MS)
  await w.push('가나')
  assert.deepEqual(writes, ['가'])
  assert.equal(stopped(), 1)
})
