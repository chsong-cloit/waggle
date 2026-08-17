/**
 * Story 14.1 — 커스텀 스킬 등록의 승격 검증 단언.
 *
 * 이 스위트가 고정하는 것은 **반려 사유의 존재**다. "잘못된 스킬이 팀 목록에 오르지
 * 않는다"는 AC 는 검증기가 사유를 만들어낼 때만 성립한다.
 *
 * 실행: node packages/contracts/test/skill-manifest.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { compileParams, validateSkillManifest } from '../dist/index.js'

/** 테스트용 검증 컨텍스트. 실제 호출자는 `skills` 모듈이 레지스트리로 채운다. */
const REGISTRY = {
  registeredTools: new Set(['read_team_doc', 'search_work_items', 'propose_estimate', 'attach_drafts_to_backlog']),
  finalActionTools: new Set(['attach_drafts_to_backlog']),
  deployedSchemas: new Set(['EstimateProposal', 'DecompositionContext', 'StoryDraftList']),
  resolveSkill: () => null,
}

const ctx = (over = {}) => ({ ...REGISTRY, ...over })

const codes = (result) => {
  assert.equal(result.ok, false, '반려될 것으로 기대했으나 통과했습니다')
  return result.rejections.map((r) => r.code)
}

/* ── 통과 경로 ─────────────────────────────────────────── */

test('유효한 단일 스텝 스킬은 통과하고 축약형이 스텝 1개로 전개된다', () => {
  const result = validateSkillManifest(
    {
      name: 'story-estimate',
      kind: 'skill',
      description: '유사 완료 스토리를 근거로 스토리 포인트를 제안한다',
      origin: 'waggle/builtin',
      params: { storyId: { type: 'string', required: true } },
      persona: 'architect',
      priority_class: 'batch',
      allowed_tools: ['search_work_items', 'read_team_doc', 'propose_estimate'],
      output: { schema: 'EstimateProposal' },
    },
    ctx(),
  )

  assert.equal(result.ok, true)
  assert.equal(result.steps.length, 1)
  assert.equal(result.steps[0].id, 'main')
  assert.equal(result.steps[0].kind, 'step')
})

test('output.schema 생략은 자유 서술로 해석되어 반려가 아니다', () => {
  const result = validateSkillManifest(
    { name: 'freeform', kind: 'skill', description: '자유 서술 산출' },
    ctx(),
  )
  assert.equal(result.ok, true)
})

/* ── AC: frontmatter 검증 실패는 승격 반려 사유로 표시된다 ── */

test('미등록 도구 이름은 반려된다', () => {
  const result = validateSkillManifest(
    {
      name: 'bad-tool',
      kind: 'skill',
      description: '미등록 도구를 선언한다',
      allowed_tools: ['read_team_doc', 'delete_everything'],
    },
    ctx(),
  )

  assert.ok(codes(result).includes('unregistered_tool'))
  const hit = result.rejections.find((r) => r.code === 'unregistered_tool')
  assert.match(hit.message, /delete_everything/)
})

test('params 닫힌 DSL 위반(미허용 키)은 반려된다', () => {
  const result = validateSkillManifest(
    {
      name: 'bad-params',
      kind: 'skill',
      description: '닫힌 DSL 밖의 키를 쓴다',
      // `pattern` 은 type·required·enum·items·default 다섯에 없다.
      params: { storyId: { type: 'string', required: true, pattern: '^S-' } },
    },
    ctx(),
  )
  assert.ok(codes(result).includes('manifest_parse_failed'))
})

test('배포되지 않은 output.schema 이름은 반려된다', () => {
  const result = validateSkillManifest(
    {
      name: 'bad-schema',
      kind: 'skill',
      description: '없는 스키마를 가리킨다',
      output: { schema: 'NoSuchSchema' },
    },
    ctx(),
  )
  assert.ok(codes(result).includes('unknown_output_schema'))
})

test('순환 skill: 참조는 반려된다', () => {
  // a → b → a
  const b = {
    name: 'b',
    kind: 'skill',
    description: 'b',
    steps: [{ id: 'callA', kind: 'step', skill: 'a' }],
  }
  const result = validateSkillManifest(
    {
      name: 'a',
      kind: 'skill',
      description: 'a',
      steps: [{ id: 'callB', kind: 'step', skill: 'b' }],
    },
    ctx({ resolveSkill: (n) => (n === 'b' ? b : null) }),
  )

  assert.ok(codes(result).includes('skill_ref_cycle'))
})

test('존재하지 않는 skill: 참조는 반려된다', () => {
  const result = validateSkillManifest(
    {
      name: 'dangling',
      kind: 'skill',
      description: '없는 스킬을 부른다',
      steps: [{ id: 'call', kind: 'step', skill: 'ghost' }],
    },
    ctx(),
  )
  assert.ok(codes(result).includes('skill_ref_not_found'))
})

/* ── 설계 §1.3 · §2 의 나머지 반려 사유 ─────────────────── */

test('version·visibility 선언은 반려된다', () => {
  const result = validateSkillManifest(
    { name: 'versioned', kind: 'skill', description: 'x', version: '1.0.0', visibility: 'team' },
    ctx(),
  )
  const c = codes(result)
  assert.ok(c.includes('forbidden_field'))
  assert.equal(result.rejections.filter((r) => r.code === 'forbidden_field').length, 2)
})

test('정적 검증 대상 필드의 보간은 반려된다 — 도구 이름 템플릿화 우회 차단', () => {
  const result = validateSkillManifest(
    {
      name: 'interp',
      kind: 'skill',
      description: '도구 이름을 보간한다',
      steps: [{ id: 'main', kind: 'step', allowed_tools: ['{toolName}'] }],
    },
    ctx(),
  )
  assert.ok(codes(result).includes('interpolation_in_static_field'))
})

test('persona 보간은 허용된다 — 화이트리스트 필드', () => {
  const result = validateSkillManifest(
    {
      name: 'persona-interp',
      kind: 'skill',
      description: '역할을 보간한다',
      steps: [
        { id: 'draft', kind: 'fanout', over: 'params.targetRoles', as: 'role', persona: '{role}' },
      ],
      params: { targetRoles: { type: 'array', items: { enum: ['backend', 'qa'] } } },
    },
    ctx(),
  )
  assert.equal(result.ok, true)
})

test('fanout 정의역이 params.*·steps.*.output.* 가 아니면 반려된다', () => {
  const result = validateSkillManifest(
    {
      name: 'bad-domain',
      kind: 'skill',
      description: '임의 식을 정의역으로 쓴다',
      steps: [{ id: 'f', kind: 'fanout', over: 'everything', as: 'x' }],
    },
    ctx(),
  )
  assert.ok(codes(result).includes('fanout_domain_invalid'))
})

test('approval.action 이 final 도구가 아니면 반려된다', () => {
  const result = validateSkillManifest(
    {
      name: 'weak-approval',
      kind: 'skill',
      description: 'final 이 아닌 도구를 승인 액션으로 쓴다',
      steps: [{ id: 'publish', kind: 'approval', action: 'read_team_doc' }],
    },
    ctx(),
  )
  assert.ok(codes(result).includes('approval_action_not_final'))
})

test('미등록 VerifyRule 은 반려된다', () => {
  const result = validateSkillManifest(
    {
      name: 'bad-rule',
      kind: 'skill',
      description: '없는 규칙을 쓴다',
      steps: [{ id: 'check', kind: 'verify', rules: ['looks_good_to_me'] }],
    },
    ctx(),
  )
  assert.ok(codes(result).includes('unregistered_verify_rule'))
})

test('반려 사유는 첫 실패에서 끊지 않고 모두 모인다', () => {
  const result = validateSkillManifest(
    {
      name: 'many-problems',
      kind: 'skill',
      description: '여러 곳이 잘못됐다',
      allowed_tools: ['nope_one', 'nope_two'],
      output: { schema: 'NoSuchSchema' },
    },
    ctx(),
  )
  assert.ok(result.rejections.length >= 3, `사유가 ${result.rejections.length}건뿐입니다`)
})

/* ── params 컴파일러 ───────────────────────────────────── */

test('compileParams 는 required·default·enum·items 를 zod 로 옮긴다', () => {
  const schema = compileParams({
    storyId: { type: 'string', required: true },
    targetRoles: { type: 'array', items: { enum: ['backend', 'qa'] }, default: ['backend'] },
    dryRun: { type: 'boolean' },
  })

  assert.deepEqual(schema.parse({ storyId: 'S-1' }), { storyId: 'S-1', targetRoles: ['backend'] })
  assert.equal(schema.safeParse({}).success, false, 'required 누락이 통과했습니다')
  assert.equal(
    schema.safeParse({ storyId: 'S-1', targetRoles: ['design'] }).success,
    false,
    'enum 밖 값이 통과했습니다',
  )
  assert.equal(
    schema.safeParse({ storyId: 'S-1', surprise: 1 }).success,
    false,
    '미선언 키가 통과했습니다',
  )
})
