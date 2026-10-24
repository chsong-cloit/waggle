/**
 * 사람의 시간대로 자른 하루(`inbox/zoned-day.ts`) — 홈 «오늘 일정»·«마감 지남»이 쓴다.
 *
 * 서버는 UTC 로 돈다. 예전에는 `setHours(0,0,0,0)` 으로 «오늘 끝»을 잡아 UTC 자정이 오늘 끝이 됐고,
 * 한국 시각 0~9시에 홈을 열면 오늘 오후 일정이 빠졌다. 여기서는 «그 시간대의 하루»가 맞게 잘리는지 본다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { knownTimeZone, runtimeTimeZone, zonedDay, zonedYmd } from '../src/modules/inbox/zoned-day.ts'

test('서울 오전 8시(UTC 전날 23시)의 «오늘»은 서울 날짜이고, 끝은 서울 자정이다', () => {
  const at = new Date('2026-10-23T23:00:00.000Z') // 서울 10/24 08:00
  const day = zonedDay(at, 'Asia/Seoul')
  assert.equal(day.ymd, '2026-10-24')
  assert.equal(day.start.toISOString(), '2026-10-23T15:00:00.000Z') // 서울 10/24 00:00
  assert.equal(day.end.toISOString(), '2026-10-24T15:00:00.000Z') // 서울 10/25 00:00
  // 서울 오후 3시 일정은 «오늘» 안이다 — UTC 자정(서울 09:00)으로 자르면 빠지던 것.
  const afternoon = new Date('2026-10-24T06:00:00.000Z')
  assert.ok(afternoon >= day.start && afternoon < day.end)
})

test('같은 순간도 시간대마다 하루가 다르다 — UTC 는 UTC 자정으로 자른다', () => {
  const at = new Date('2026-10-23T23:00:00.000Z')
  const utc = zonedDay(at, 'UTC')
  assert.equal(utc.ymd, '2026-10-23')
  assert.equal(utc.end.toISOString(), '2026-10-24T00:00:00.000Z')
  assert.equal(zonedYmd(at, 'America/Los_Angeles'), '2026-10-23')
})

test('달·해 넘김 — 12월 31일의 끝은 다음 해 1월 1일 0시', () => {
  const day = zonedDay(new Date('2026-12-31T12:00:00.000Z'), 'Asia/Seoul') // 서울 12/31 21:00
  assert.equal(day.ymd, '2026-12-31')
  assert.equal(day.end.toISOString(), '2026-12-31T15:00:00.000Z') // 서울 2027-01-01 00:00
})

test('서머타임이 바뀌는 날 — 하루가 23시간이어도 시작·끝은 그날 0시다', () => {
  // 뉴욕 2026-03-08 02:00 에 시계가 03:00 으로 간다(EST −5 → EDT −4).
  const day = zonedDay(new Date('2026-03-08T18:00:00.000Z'), 'America/New_York')
  assert.equal(day.ymd, '2026-03-08')
  assert.equal(day.start.toISOString(), '2026-03-08T05:00:00.000Z')
  assert.equal(day.end.toISOString(), '2026-03-09T04:00:00.000Z')
  assert.equal(day.end.getTime() - day.start.getTime(), 23 * 3_600_000)
})

test('모르는 시간대 이름은 받지 않는다 — 그대로 쓰면 Intl 이 던진다', () => {
  assert.equal(knownTimeZone('Asia/Seoul'), 'Asia/Seoul')
  assert.equal(knownTimeZone('Mars/Olympus'), null)
  assert.equal(knownTimeZone(''), null)
  assert.equal(knownTimeZone(undefined), null)
  assert.equal(knownTimeZone(42), null)
  assert.ok(knownTimeZone(runtimeTimeZone()), '런타임 기본값은 늘 아는 이름이다')
})
