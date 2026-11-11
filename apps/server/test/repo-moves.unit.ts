/**
 * PR 사건이 이슈를 옮길 것인가(`repo/moves.ts`).
 *
 * 지키는 것:
 *  · 상태가 **바뀐 때만** 사건이다 — 같은 PR 이 다시 와도(웹훅 + 주기 동기화) 이슈를 또 끌고 가지 않는다
 *  · 연결하기 전의 PR 은 붙기만 한다 — 연결하는 순간 보드가 뒤집히지 않는다
 *  · 끝난 이슈를 되돌리지 않고, 일이 덜 끝났으면(다른 PR 이 열려 있으면) 기다린다
 *  · 상태는 범주와 id 로만 고른다 — 이름을 코드에 적지 않는다(A-13)
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { blockedNote, changeEvent, changeLabel, changeWord, planMove } from '../src/modules/repo/moves.ts'

const connectedAt = new Date('2026-11-11T00:00:00Z')
const after = '2026-11-11T09:00:00Z'
const before = '2026-11-01T09:00:00Z'

test('처음 보는 열린 PR — 연결한 뒤의 일이면 «열림»', () => {
  assert.equal(changeEvent(null, { state: 'open', updatedAt: after, mergedAt: null }, connectedAt), 'opened')
})

test('연결하기 전의 PR 은 사건이 아니다 — 붙기만 한다', () => {
  assert.equal(changeEvent(null, { state: 'open', updatedAt: before, mergedAt: null }, connectedAt), null)
  assert.equal(changeEvent(null, { state: 'merged', updatedAt: after, mergedAt: before }, connectedAt), null)
})

test('같은 상태가 다시 오면 사건이 아니다 — 제목만 고친 것 · 두 길로 온 같은 사건', () => {
  assert.equal(changeEvent({ state: 'open' }, { state: 'open', updatedAt: after, mergedAt: null }, connectedAt), null)
  assert.equal(changeEvent({ state: 'merged' }, { state: 'merged', updatedAt: after, mergedAt: after }, connectedAt), null)
})

test('열림 → 머지 는 «머지», 닫았다 다시 열면 «열림», 그냥 닫은 것은 사건이 아니다', () => {
  assert.equal(changeEvent({ state: 'open' }, { state: 'merged', updatedAt: after, mergedAt: after }, connectedAt), 'merged')
  assert.equal(changeEvent({ state: 'closed' }, { state: 'open', updatedAt: after, mergedAt: null }, connectedAt), 'opened')
  assert.equal(changeEvent({ state: 'open' }, { state: 'closed', updatedAt: after, mergedAt: null }, connectedAt), null)
})

test('앞서 본 PR 이면 연결 전의 날짜여도 사건이다 — 우리가 그 변화를 지켜봤다', () => {
  assert.equal(changeEvent({ state: 'open' }, { state: 'merged', updatedAt: before, mergedAt: before }, connectedAt), 'merged')
})

const statuses = [
  { id: 's-todo', name: '할 일', category: 'todo' },
  { id: 's-doing', name: '진행 중', category: 'doing' },
  { id: 's-review', name: '리뷰 중', category: 'doing' },
  { id: 's-done', name: '완료', category: 'done' },
]
const at = (id: string) => statuses.find((s) => s.id === id)!
const opts = { otherOpen: false, word: 'PR' as const }

test('자동 · 열림 — «할 일» 범주에서만 «진행 중» 범주로, 보드 차례대로 시도한다', () => {
  const plan = planMove('opened', { kind: 'auto' }, at('s-todo'), statuses, opts)
  assert.deepEqual(plan, { kind: 'try', candidates: [at('s-doing'), at('s-review')] })
})

test('자동 · 열림 — 이미 «진행 중» 범주 안이면 그 안의 단계는 사람이 정한 것이다', () => {
  assert.deepEqual(planMove('opened', { kind: 'auto' }, at('s-review'), statuses, opts), { kind: 'skip' })
})

test('끝난 이슈는 새 PR 이 열려도 되돌리지 않는다 — 고른 상태가 있어도', () => {
  assert.deepEqual(planMove('opened', { kind: 'auto' }, at('s-done'), statuses, opts), { kind: 'skip' })
  assert.deepEqual(planMove('opened', { kind: 'status', statusId: 's-review' }, at('s-done'), statuses, opts), { kind: 'skip' })
})

test('자동 · 머지 — «완료» 범주로. 이미 끝났으면 그대로', () => {
  assert.deepEqual(planMove('merged', { kind: 'auto' }, at('s-review'), statuses, opts), { kind: 'try', candidates: [at('s-done')] })
  assert.deepEqual(planMove('merged', { kind: 'auto' }, at('s-done'), statuses, opts), { kind: 'skip' })
})

test('머지됐는데 같은 이슈의 다른 PR 이 열려 있으면 기다린다 — 사유가 남는다', () => {
  const plan = planMove('merged', { kind: 'auto' }, at('s-doing'), statuses, { otherOpen: true, word: 'PR' })
  assert.deepEqual(plan, { kind: 'blocked', to: '완료', reason: '같은 이슈의 다른 PR 이 아직 열려 있습니다.' })
  const mr = planMove('merged', { kind: 'status', statusId: 's-done' }, at('s-doing'), statuses, { otherOpen: true, word: 'MR' })
  assert.deepEqual(mr, { kind: 'blocked', to: '완료', reason: '같은 이슈의 다른 MR 이 아직 열려 있습니다.' })
})

test('«옮기지 않음» 은 아무 사건에도 옮기지 않는다', () => {
  assert.deepEqual(planMove('opened', { kind: 'off' }, at('s-todo'), statuses, opts), { kind: 'skip' })
  assert.deepEqual(planMove('merged', { kind: 'off' }, at('s-doing'), statuses, opts), { kind: 'skip' })
})

test('고른 상태 — 그 하나만 시도한다. 이미 거기면 그대로, 없어졌으면 사유', () => {
  assert.deepEqual(
    planMove('opened', { kind: 'status', statusId: 's-review' }, at('s-todo'), statuses, opts),
    { kind: 'try', candidates: [at('s-review')] },
  )
  assert.deepEqual(planMove('opened', { kind: 'status', statusId: 's-review' }, at('s-review'), statuses, opts), { kind: 'skip' })
  assert.deepEqual(
    planMove('merged', { kind: 'status', statusId: 'gone' }, at('s-doing'), statuses, opts),
    { kind: 'blocked', to: '고른 상태', reason: '설정에서 고른 상태가 없어졌습니다.' },
  )
})

test('그 범주의 상태가 프로젝트에 없으면 옮길 곳이 없다 — 사유 없이 넘어간다', () => {
  const onlyTodo = [at('s-todo')]
  assert.deepEqual(planMove('opened', { kind: 'auto' }, at('s-todo'), onlyTodo, opts), { kind: 'skip' })
  assert.deepEqual(planMove('merged', { kind: 'auto' }, at('s-todo'), onlyTodo, opts), { kind: 'skip' })
})

test('상태를 모르는 이슈는 옮기지 않는다', () => {
  assert.deepEqual(planMove('merged', { kind: 'auto' }, null, statuses, opts), { kind: 'skip' })
})

test('이름표와 사유 — 호스트의 말을 쓰고 조사를 맞춘다', () => {
  assert.equal(changeLabel('github', 128), 'PR #128')
  assert.equal(changeLabel('gitlab', 128), 'MR !128')
  assert.equal(changeWord('github'), 'PR')
  assert.equal(changeWord('gitlab'), 'MR')
  assert.equal(blockedNote('완료', '막혔습니다.'), '«완료» 로 옮기지 못했습니다 — 막혔습니다.')
  assert.equal(blockedNote('진행 중', '막혔습니다.'), '«진행 중» 으로 옮기지 못했습니다 — 막혔습니다.')
})
