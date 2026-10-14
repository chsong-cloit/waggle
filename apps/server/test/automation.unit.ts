/**
 * 자동화 규칙·권한 스킴의 **모양 판정** — 스택 없이 돈다.
 *
 * 지키는 것은 셋이다.
 *
 *  ① 못 하는 액션·모르는 칸·틀린 값은 **저장에서 거절된다.** 예전에는 무엇이든 저장됐고,
 *    실행기는 모르는 액션을 «정상 · 건너뜀»으로 적었다 — 켜 둔 사람은 돈 줄 알았다.
 *  ② 시험 실행과 실제 실행이 **같은 조건 판정**을 쓴다(`ruleConditionsHold`).
 *  ③ 권한 스킴은 **행위 → 역할** 한 모양이다. 옛 모양(역할 → 행위, 점형)은 읽을 때 접힌다 —
 *    권한 탭이 옛 모양으로 저장하면 `/me` 투영에서 팀원의 허용 행위가 0개가 됐다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  DEFAULT_PERMISSION_GRANTS,
  PermissionSchemeInput,
  RuleInput,
  RulePatch,
  StoredRule,
  normalizePermissionGrants,
  ruleConditionsHold,
  setFieldValueProblem,
} from '@waggle/contracts'

const ULID = '01J8Z3Q4X5Y6Z7A8B9C0D1E2F3'
const base = { name: '버그는 높게', trigger: { kind: 'issue.created' }, condition: [] }

test('① 지금 하는 두 액션은 저장된다', () => {
  const r = RuleInput.safeParse({
    ...base,
    actions: [
      { kind: 'set_field', field: 'priority', value: 'high' },
      { kind: 'comment', body: '담당자를 정하세요.' },
    ],
  })
  assert.equal(r.success, true)
})

test('① 못 하는 액션·안 도는 트리거·못 바꾸는 칸은 저장에서 거절된다', () => {
  for (const bad of [
    { ...base, actions: [{ kind: 'transition', to: ULID }] },
    { ...base, trigger: { kind: 'issue.commented' }, actions: [{ kind: 'comment', body: 'x' }] },
    { ...base, actions: [{ kind: 'set_field', field: 'version', value: 0 }] },
    { ...base, actions: [] },
    { ...base, actions: [{ kind: 'comment', body: '   ' }] },
    // 작성자는 서버가 채운다 — 남의 이름으로 코멘트를 달 수 없다
    { ...base, actions: [{ kind: 'comment', body: 'x', authorId: ULID }] },
    { ...base, condition: [{ field: 'dueOn', value: '2026-10-01' }], actions: [{ kind: 'comment', body: 'x' }] },
  ]) {
    assert.equal(RuleInput.safeParse(bad).success, false, JSON.stringify(bad))
  }
})

test('① set_field 값은 칸마다 모양을 본다', () => {
  assert.equal(setFieldValueProblem('priority', 'high'), null)
  assert.notEqual(setFieldValueProblem('priority', 'urgent'), null)
  // 우선순위 칸은 비울 수 없다 — 기본값이 있는 칸이다
  assert.notEqual(setFieldValueProblem('priority', null), null)
  assert.equal(setFieldValueProblem('size', 3), null)
  assert.equal(setFieldValueProblem('size', null), null)
  assert.notEqual(setFieldValueProblem('size', -1), null)
  assert.notEqual(setFieldValueProblem('size', 2.5), null)
  assert.equal(setFieldValueProblem('dueOn', '2026-02-28'), null)
  assert.notEqual(setFieldValueProblem('dueOn', '2026-02-31'), null, '달력에 없는 날')
  assert.notEqual(setFieldValueProblem('dueOn', '내일'), null)
  for (const f of ['assigneeId', 'epicId', 'sprintId'] as const) {
    assert.equal(setFieldValueProblem(f, ULID), null)
    assert.equal(setFieldValueProblem(f, null), null)
    assert.notEqual(setFieldValueProblem(f, 'WGL-12'), null, f)
  }
})

test('① 수정은 보낸 칸만 보고, 모르는 칸은 거절한다', () => {
  assert.equal(RulePatch.safeParse({ enabled: true }).success, true)
  assert.equal(RulePatch.safeParse({ enabled: true, filter: {} }).success, false)
  assert.equal(RulePatch.safeParse({ actions: [{ kind: 'notify' }] }).success, false)
})

test('① 저장된 규칙 — 서버가 붙인 작성자는 읽히고, 옛 행의 못 하는 액션은 읽히지 않는다', () => {
  const ok = StoredRule.safeParse({
    trigger: { kind: 'issue.transitioned' },
    condition: [],
    actions: [{ kind: 'comment', body: 'x', authorId: ULID }],
  })
  assert.equal(ok.success, true)
  const legacy = StoredRule.safeParse({
    trigger: { kind: 'issue.created' },
    condition: [],
    actions: [{ kind: 'set_field', field: 'priority', value: 'high' }, { kind: 'transition', to: 'done' }],
  })
  assert.equal(legacy.success, false)
})

test('② 조건 판정 — 없으면 늘 참, 빈 값은 null 로 맞춰 비교한다', () => {
  const issue = { priority: 'high', epicId: null, size: 3 }
  assert.equal(ruleConditionsHold([], issue), true)
  assert.equal(ruleConditionsHold([{ field: 'priority', value: 'high' }], issue), true)
  assert.equal(ruleConditionsHold([{ field: 'priority', op: 'ne', value: 'high' }], issue), false)
  assert.equal(ruleConditionsHold([{ field: 'epicId', value: null }], issue), true)
  assert.equal(ruleConditionsHold([{ field: 'assigneeId', value: null }], issue), true, '없는 칸도 null')
  assert.equal(ruleConditionsHold([{ field: 'epicId', op: 'ne', value: null }], issue), false)
  // 전부 만족해야 돈다
  assert.equal(ruleConditionsHold([{ field: 'priority', value: 'high' }, { field: 'size', value: 5 }], issue), false)
})

test('③ 옛 모양(역할 → 행위, 점형)은 행위 → 역할로 접힌다', () => {
  const g = normalizePermissionGrants({
    admin: ['*'],
    lead: ['issue.create', 'issue.edit', 'issue.transition', 'issue.delete', 'doc.approve', 'workflow.edit', 'release.manage'],
    member: ['issue.create', 'issue.edit', 'issue.transition', 'comment.create'],
  })
  assert.deepEqual(g.issue_create, ['admin', 'lead', 'member'])
  assert.deepEqual(g.issue_delete, ['admin', 'lead'])
  assert.deepEqual(g.comment_create, ['admin', 'member'])
  assert.deepEqual(g.doc_approve, ['admin', 'lead'])
  // 관리자 말고 아무도 언급하지 않은 행위는 «금지»가 아니라 «안 정함» — 기본값을 받는다
  assert.deepEqual(g.sprint_manage, [...DEFAULT_PERMISSION_GRANTS.sprint_manage])
})

test('③ 지금 모양은 그대로 — 모르는 행위·역할은 버리고, 빠진 행위는 기본값, 관리자는 늘 들어간다', () => {
  const g = normalizePermissionGrants({
    issue_create: ['member'],
    board_config: [],
    bogus_action: ['lead'],
    issue_edit: ['lead', 'god'],
  })
  assert.deepEqual(g.issue_create, ['admin', 'member'])
  assert.deepEqual(g.board_config, ['admin'], '비운 행위는 관리자만')
  assert.deepEqual(g.issue_edit, ['admin', 'lead'])
  assert.deepEqual(g.comment_create, [...DEFAULT_PERMISSION_GRANTS.comment_create])
  assert.equal('bogus_action' in g, false)
  // 같은 표를 두 번 접어도 같다 — 읽을 때마다 고쳐 쓰는 일이 없어야 한다
  assert.deepEqual(normalizePermissionGrants(g), g)
})

test('③ 저장 입력은 행위 이름·역할을 닫아 둔다', () => {
  assert.equal(PermissionSchemeInput.safeParse({ rules: { issue_create: ['lead', 'member'] } }).success, true)
  assert.equal(PermissionSchemeInput.safeParse({ rules: { 'issue.create': ['lead'] } }).success, false, '점형')
  assert.equal(PermissionSchemeInput.safeParse({ rules: { member: ['issue_create'] } }).success, false, '역할 → 행위')
  assert.equal(PermissionSchemeInput.safeParse({ rules: { issue_create: ['owner'] } }).success, false)
})
