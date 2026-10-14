/**
 * **부를 수 없는 도구는 안 싣는다** — 그 판정이 맞는가.
 *
 * 틀리는 방향이 둘이고 무게가 다르다.
 *  · 실어야 할 것을 빼면 → 사람에게는 **기능이 사라진 것**이고, 이유는 아무 데도 안 남는다.
 *  · 뺄 것을 실으면 → 토큰을 조금 더 쓴다.
 * 그래서 애매하면 싣는 쪽으로 기울어 있어야 하고, 여기서 그걸 못 박는다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PLAN_ALLOWED, describeContext, toolAllowed, type ToolContext } from '../src/modules/code-session/tool-set.ts'

/** 아무것도 없는 형편 — 브라우저도 이슈도 프로세스도 없다. */
const BARE: ToolContext = {
  planMode: false, browser: false, issue: false, skill: false, worktree: false, vision: false, process: false, docs: false,
}
const ALL: ToolContext = {
  planMode: false, browser: true, issue: true, skill: true, worktree: false, vision: true, process: true, docs: true,
}

test('브라우저가 안 떴으면 «보는» 도구 셋이 빠진다', () => {
  for (const n of ['browser_snapshot', 'browser_inspect', 'browser_eval']) {
    assert.equal(toolAllowed(n, BARE), false, n)
    assert.equal(toolAllowed(n, ALL), true, n)
  }
})

test('브라우저가 닫혀 있어도 browser_act 는 남는다 — 그게 여는 길이다', () => {
  // `navigate` 는 그 자체가 «열기»다. 빼 버리면 「방금 만든 화면 봐 줘」가 막힌다 —
  // 토큰을 아끼려다 기능을 없애는, 이 변경에서 가장 하기 쉬운 잘못이다.
  assert.equal(toolAllowed('browser_act', BARE), true)
})

test('계획 모드가 아니면 exit_plan_mode 는 부를 데가 없다', () => {
  assert.equal(toolAllowed('exit_plan_mode', BARE), false)
  assert.equal(toolAllowed('exit_plan_mode', { ...BARE, planMode: true }), true)
})

test('가리키는 이슈가 없으면 이슈에 쓰자는 도구가 빠진다', () => {
  assert.equal(toolAllowed('propose_comment', BARE), false)
  assert.equal(toolAllowed('propose_transition', BARE), false)
  assert.equal(toolAllowed('propose_comment', { ...BARE, issue: true }), true)
})

test('이미 격리 트리 안이면 다시 들어갈 일이 없다', () => {
  assert.equal(toolAllowed('enter_worktree', BARE), true)
  assert.equal(toolAllowed('enter_worktree', { ...BARE, worktree: true }), false)
})

test('그림을 못 읽는 모델에게 그림 도구를 주지 않는다', () => {
  assert.equal(toolAllowed('read_image', BARE), false)
  assert.equal(toolAllowed('read_image', { ...BARE, vision: true }), true)
})

test('범위에 승인된 팀 문서가 없으면 문서를 찾고 읽는 도구를 싣지 않는다', () => {
  for (const n of ['read_doc', 'search_docs']) {
    assert.equal(toolAllowed(n, BARE), false, n)
    assert.equal(toolAllowed(n, { ...BARE, docs: true }), true, n)
  }
})

test('목록에 없는 도구는 늘 실린다 — 빠뜨려도 기능이 사라지지 않게', () => {
  // 새 도구를 넣으면서 조건을 안 적으면 그냥 실린다. 틀리는 방향을 여기서 고정한다.
  for (const n of ['read_file', 'search_code', 'edit_file', 'propose_command', '앞으로_생길_도구']) {
    assert.equal(toolAllowed(n, BARE), true, n)
  }
})

test('계획 모드는 모든 형편을 이긴다 — 쓰기는 호출 자체가 불가능하다', () => {
  const plan: ToolContext = { ...ALL, planMode: true }
  for (const n of ['edit_file', 'propose_command', 'propose_transition', 'browser_act']) {
    assert.equal(toolAllowed(n, plan), false, n)
  }
  for (const n of [...PLAN_ALLOWED]) {
    if (n === 'read_image') continue // 그림은 모델이 볼 수 있을 때만 — 계획 모드와 무관한 조건
    assert.equal(toolAllowed(n, plan), true, n)
  }
})

test('형편을 한 줄로 적는다 — 로그에서 되짚을 수 있게', () => {
  assert.equal(describeContext(BARE), '기본')
  assert.equal(describeContext({ ...BARE, browser: true, issue: true }), 'browser·issue')
})
