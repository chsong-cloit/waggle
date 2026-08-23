import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canBeChildOf, TYPE_LEVEL, CREATABLE_TYPES, Issue, ERROR_MESSAGE, ErrorCode } from '../dist/index.js'

test('레벨은 3단 고정 — 타입이 늘어도 레벨은 안 는다', () => {
  const levels = new Set(Object.values(TYPE_LEVEL))
  assert.deepEqual([...levels].sort(), ['standard', 'subtask'])
})

test('등록 선택지에 하위태스크가 없다', () => {
  assert.ok(!CREATABLE_TYPES.includes('subtask'))
  assert.deepEqual([...CREATABLE_TYPES], ['story', 'task', 'bug'])
})

test('계층 검증은 canBeChildOf 하나를 경유한다', () => {
  assert.ok(canBeChildOf('story', 'epic'))       // 에픽 아래 스토리
  assert.ok(canBeChildOf('subtask', 'standard')) // 이슈 아래 하위태스크
  assert.ok(!canBeChildOf('story', 'standard'))  // 이슈 아래 스토리 불가
  assert.ok(!canBeChildOf('subtask', 'epic'))    // 에픽 아래 하위태스크 불가
  assert.ok(!canBeChildOf('subtask', 'subtask')) // 레벨 2가 바닥
})

test('종료 예정일이 시작보다 앞서면 거부된다', () => {
  const base = {
    id: '01J0000000000000000000000A', key: 'WGL-1', type: 'story', level: 'standard',
    title: 'x', description: '', dod: [], statusId: '01J0000000000000000000000B',
    assigneeId: null, reporterId: '01J0000000000000000000000C', epicId: null, parentId: null,
    sprintId: null, priority: 'normal', size: null, labels: [], componentIds: [], fixVersionIds: [],
    customFields: {}, archived: false, version: 0,
    createdAt: '2026-08-19T00:00:00.000Z', updatedAt: '2026-08-19T00:00:00.000Z',
  }
  assert.ok(Issue.safeParse({ ...base, startsOn: '2026-08-19', dueOn: '2026-08-23' }).success)
  assert.ok(!Issue.safeParse({ ...base, startsOn: '2026-08-23', dueOn: '2026-08-19' }).success)
  assert.ok(Issue.safeParse({ ...base, startsOn: null, dueOn: '2026-08-19' }).success)
})

test('오류 코드마다 화면 문구가 있다 — 코드만 늘리지 않는다', () => {
  for (const code of ErrorCode.options) {
    assert.ok(ERROR_MESSAGE[code], `${code} 문구 없음`)
  }
})
