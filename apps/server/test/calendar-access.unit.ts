/**
 * 팀 일정 권한(`calendar/event-access.ts`) — **만든 사람, 또는 팀장·관리자**만 고치고 지운다.
 *
 * 예전에는 누구나 누구의 일정이든 고치고 지웠다. 목록의 `canEdit`(화면이 고치기 단추를 그릴지)과
 * 서버의 403 이 같은 함수를 지나는지는 서비스가 지키고, 여기서는 판정 자체를 본다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { canEditEvent } from '../src/modules/calendar/event-access.ts'

const mine = { createdBy: 'U1' }

test('만든 사람은 제 일정을 고친다 — 팀원이어도', () => {
  assert.equal(canEditEvent(mine, { id: 'U1', role: 'member' }), true)
})

test('팀원은 남이 만든 일정을 못 고친다', () => {
  assert.equal(canEditEvent(mine, { id: 'U2', role: 'member' }), false)
})

test('팀장·관리자는 남의 일정도 고친다', () => {
  assert.equal(canEditEvent(mine, { id: 'U9', role: 'lead' }), true)
  assert.equal(canEditEvent(mine, { id: 'U9', role: 'admin' }), true)
})

test('만든 사람이 비어 있는 옛 일정은 팀장·관리자만 — 팀원 둘이 «내 것»이라고 다투지 않게', () => {
  assert.equal(canEditEvent({ createdBy: null }, { id: 'U1', role: 'member' }), false)
  assert.equal(canEditEvent({ createdBy: null }, { id: 'U1', role: 'lead' }), true)
})

test('누군지 모르면(꺼진 계정 · 없는 사람) 아무것도 못 고친다', () => {
  assert.equal(canEditEvent(mine, null), false)
})
