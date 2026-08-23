import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Workflow, HomeLayout } from '../dist/index.js'

const s = (id, name, category, order) => ({ id, name, category, order })
const A = '01J000000000000000000000A0', B = '01J000000000000000000000B0'

test('완료 범주 상태가 없으면 워크플로 저장이 거부된다', () => {
  const ok = Workflow.safeParse({
    statuses: [s(A, '할 일', 'todo', 0), s(B, '완료', 'done', 1)],
    transitions: [], allowAnyTransition: true, version: 0,
  })
  assert.ok(ok.success)

  const bad = Workflow.safeParse({
    statuses: [s(A, '할 일', 'todo', 0), s(B, '진행 중', 'doing', 1)],
    transitions: [], allowAnyTransition: true, version: 0,
  })
  assert.ok(!bad.success)
})

test('홈에서 «나를 기다리는 것» 위젯은 제거할 수 없다', () => {
  assert.ok(HomeLayout.safeParse({ widgets: [{ id: 'waiting', order: 0 }, { id: 'my', order: 1 }] }).success)
  assert.ok(!HomeLayout.safeParse({ widgets: [{ id: 'my', order: 0 }] }).success)
})
