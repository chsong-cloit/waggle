/**
 * 코딩 세션의 첫 말 → 이슈·에픽 자리(`code-session/placement.ts`).
 *
 * 지키는 것: 모델의 답은 «제안» 이다 — 준 번호 밖은 버리고, 답이 없거나 엉뚱해도 **세션은 열린다**
 * (이 폴더에서 쓰던 에픽 → 폴더 이름의 새 에픽). 틀린 자리보다 시작 못 하는 것이 더 나쁘다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  epicTitleFromFolder, placementPrompt, resolvePlacement, titleFromInput,
} from '../src/modules/code-session/placement.ts'

const epics = [
  { id: 'e-1', key: 'WGL-1', title: '결제 개편' },
  { id: 'e-2', key: 'WGL-2', title: '세션 신뢰도', usedHere: true },
]
const issues = [
  { id: 'i-1', key: 'WGL-10', title: '환불 금액 계산', epicId: 'e-1' },
  { id: 'i-2', key: 'WGL-11', title: '떠 있는 버그', epicId: null },
]
const input = '환불 금액이 음수로 나오는 것 고쳐 줘\n재현: 부분 환불 두 번'

test('물을 글 — 후보에 번호를 붙이고, 이 폴더에서 쓰던 에픽을 말해 준다', () => {
  const p = placementPrompt(input, epics, issues)
  assert.match(p, /\[E1\] WGL-1 결제 개편/)
  assert.match(p, /\[E2\] WGL-2 세션 신뢰도 \(이 폴더에서 앞서 쓰던 에픽\)/)
  assert.match(p, /\[I1\] WGL-10 환불 금액 계산 \(에픽 E1\)/)
  assert.match(p, /형식: \{/)
  assert.match(placementPrompt(input, [], []), /에픽:\n\(없음\)/)
})

test('하던 이슈를 이으면 그 이슈에 붙고, 에픽은 그 이슈의 에픽이 이긴다', () => {
  const got = resolvePlacement({ issue: 'I1', epic: 'E2' }, input, epics, issues)
  assert.deepEqual(got.issue, { existing: issues[0] })
  assert.deepEqual(got.epic, { existing: epics[0] }, '이슈가 이미 그 에픽에 있다 — 모델이 다른 에픽을 말해도 옮기지 않는다')
  assert.equal(got.by, 'model')
})

test('에픽 없이 떠 있던 이슈를 이으면 모델이 고른 에픽에 묶는다', () => {
  const got = resolvePlacement({ issue: '[I2]', epic: 'e1' }, input, epics, issues)
  assert.deepEqual(got.issue, { existing: issues[1] })
  assert.deepEqual(got.epic, { existing: epics[0] })
})

test('새 이슈 — 제목·타입·완료 조건을 받고, 모르는 타입은 task 로', () => {
  const got = resolvePlacement(
    { issue: 'new', title: '부분 환불 음수 금액 수정', type: 'bug', dod: ['음수가 안 나온다', '', '시험 추가'], epic: 'E1' },
    input, epics, issues,
  )
  assert.deepEqual(got.issue, { create: { title: '부분 환불 음수 금액 수정', type: 'bug', dod: ['음수가 안 나온다', '시험 추가'] } })
  assert.deepEqual(got.epic, { existing: epics[0] })
  const odd = resolvePlacement({ issue: 'new', type: 'epic', epic: 'E1' }, input, epics, issues)
  assert.equal('create' in odd.issue && odd.issue.create.type, 'task')
  assert.equal('create' in odd.issue && odd.issue.create.title, '환불 금액이 음수로 나오는 것 고쳐 줘', '제목이 없으면 첫 말의 첫 줄')
})

test('없는 번호를 지어내면 버린다 — 없는 이슈에 붙지 않고, 없는 에픽 대신 이 폴더의 에픽으로', () => {
  const got = resolvePlacement({ issue: 'I9', epic: 'E7' }, input, epics, issues)
  assert.ok('create' in got.issue)
  assert.deepEqual(got.epic, { existing: epics[1] })
  assert.equal(got.by, 'fallback')
})

test('맞는 에픽이 없다고 하면 새 에픽을 세운다', () => {
  const got = resolvePlacement({ issue: 'new', title: '알림 묶기', epic: 'new', epicTitle: '알림 개편' }, input, epics, issues)
  assert.deepEqual(got.epic, { create: { title: '알림 개편' } })
  assert.equal(got.by, 'model')
})

test('모델이 답하지 못해도 세션은 열린다 — 폴더의 에픽, 없으면 폴더 이름의 새 에픽', () => {
  const none = resolvePlacement(null, input, epics, issues, '/Users/me/work/waggle')
  assert.deepEqual(none.epic, { existing: epics[1] })
  assert.deepEqual(none.issue, { create: { title: '환불 금액이 음수로 나오는 것 고쳐 줘', type: 'task', dod: [] } })
  assert.equal(none.by, 'fallback')

  const fresh = resolvePlacement('엉뚱한 답', input, [epics[0]!], [], '/Users/me/work/shop-api/')
  assert.deepEqual(fresh.epic, { create: { title: 'shop-api' } })
  const noFolder = resolvePlacement(undefined, input, [], [])
  assert.deepEqual(noFolder.epic, { create: { title: '환불 금액이 음수로 나오는 것 고쳐 줘' } })
})

test('견본을 그대로 돌려준 답은 답이 아니다 — 스텁 모델·게으른 모델이 형식 줄을 베껴도 견본 글이 이슈가 되지 않는다', () => {
  const echoed = { issue: 'I1 또는 new', title: '새 이슈 제목', type: 'task', dod: ['완료 조건'], epic: 'E1 또는 new', epicTitle: '새 에픽 이름' }
  const got = resolvePlacement(echoed, input, epics, issues, '/repo/waggle')
  assert.deepEqual(got.issue, { create: { title: '환불 금액이 음수로 나오는 것 고쳐 줘', type: 'task', dod: [] } })
  assert.deepEqual(got.epic, { existing: epics[1] })
  assert.equal(got.by, 'fallback')
})

test('제목은 첫 줄 · 길면 자른다 / 폴더 이름은 마지막 마디', () => {
  assert.equal(titleFromInput('\n  첫 줄  \n둘째 줄'), '첫 줄')
  assert.equal(titleFromInput('가'.repeat(120)).length, 80)
  assert.equal(epicTitleFromFolder('/a/b/waggle/'), 'waggle')
  assert.equal(epicTitleFromFolder('~'), null)
  assert.equal(epicTitleFromFolder(''), null)
})
