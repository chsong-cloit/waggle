import { z } from 'zod'
import { PriorityClass, StepKind, VerifyRule } from './run.js'

/**
 * 스킬 매니페스트 (AD-17 · 설계 §1).
 *
 * **frontmatter 스키마의 단일 출처다** — 파싱 실패 문서는 인덱스에 오르지 않는다.
 * 스킬은 코드가 아니라 선언이다: frontmatter 가 워크플로우(스텝·팬아웃·검증·승인)와
 * 도구 축소를 선언하고, 본문이 지시다.
 *
 * 모든 객체가 `.strict()` 인 것이 이 파일의 핵심 성질이다 — 닫힌 DSL 위반이
 * 별도 검사 없이 **파싱 실패**로 떨어진다.
 */

/* ── params 닫힌 DSL (설계 §1.3) ──────────────────────────── */

export const ParamType = z.enum(['string', 'number', 'boolean', 'array'])
export type ParamType = z.infer<typeof ParamType>

/** enum 원소는 스칼라만 — 객체 열거는 닫힌 DSL 밖이다. */
const EnumMember = z.union([z.string(), z.number(), z.boolean()])

/** `items` 는 배열 원소 형태만 좁힌다. 중첩 배열은 선언할 수 없다. */
export const ParamItems = z
  .object({
    type: ParamType.exclude(['array']).optional(),
    enum: z.array(EnumMember).min(1).optional(),
  })
  .strict()
export type ParamItems = z.infer<typeof ParamItems>

/**
 * 허용 키는 `type · required · enum · items · default · label · help · placeholder`
 * **여덟**이다. `.strict()` 가 그 외 키를 파싱 실패로 만든다 — 이것이 "닫힌 DSL"의 집행 지점이다.
 *
 * `label · help · placeholder` 는 **UI 표시용 메타데이터**다 — 컴파일러가 검증 스키마에
 * 옮기지 않고 폼 렌더에서만 쓴다. 일반인이 params 키(`workItemId` 등)를 그대로 보는 것을 막는다.
 */
export const ParamSpec = z
  .object({
    type: ParamType,
    required: z.boolean().default(false),
    enum: z.array(EnumMember).min(1).optional(),
    items: ParamItems.optional(),
    default: z.unknown().optional(),
    /** UI 폼 라벨 — 없으면 params 키를 그대로 쓴다. */
    label: z.string().min(1).max(120).optional(),
    /** UI 폼 도움말 — 필드 아래 부 설명. */
    help: z.string().min(1).max(300).optional(),
    /** UI 입력 placeholder. */
    placeholder: z.string().min(1).max(200).optional(),
  })
  .strict()
  .superRefine((spec, ctx) => {
    if (spec.type === 'array' && spec.enum) {
      ctx.addIssue({ code: 'custom', message: 'array 타입에는 enum 대신 items.enum 을 씁니다' })
    }
    if (spec.type !== 'array' && spec.items) {
      ctx.addIssue({ code: 'custom', message: 'items 는 array 타입에서만 유효합니다' })
    }
    if (spec.required && spec.default !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'required 파라미터에는 default 를 둘 수 없습니다' })
    }
  })
export type ParamSpec = z.infer<typeof ParamSpec>

export const ParamsDecl = z.record(z.string().min(1), ParamSpec)
export type ParamsDecl = z.infer<typeof ParamsDecl>

/**
 * params DSL → zod 컴파일러.
 *
 * 설계 §1.3 이 요구하는 **contracts 가 export 하는 순수 함수**다. 호출자는 `skills`
 * 모듈이며, 런 시작 시 사용자가 채운 `params` 를 이 스키마로 검증한다.
 */
export function compileParams(decl: ParamsDecl): z.ZodType {
  const shape: Record<string, z.ZodTypeAny> = {}

  for (const [key, spec] of Object.entries(decl)) {
    let node: z.ZodTypeAny

    if (spec.type === 'array') {
      const member: z.ZodTypeAny = spec.items?.enum
        ? z.union(
            spec.items.enum.map((v) => z.literal(v)) as unknown as [
              z.ZodTypeAny,
              z.ZodTypeAny,
              ...z.ZodTypeAny[],
            ],
          )
        : scalar(spec.items?.type ?? 'string')
      node = z.array(member)
    } else if (spec.enum) {
      node = z.union(
        spec.enum.map((v) => z.literal(v)) as unknown as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]],
      )
    } else {
      node = scalar(spec.type)
    }

    if (spec.default !== undefined) node = node.default(spec.default as never)
    else if (!spec.required) node = node.optional()

    shape[key] = node
  }

  // 선언되지 않은 키는 거부한다 — 스킬이 받는 입력면도 닫혀 있어야 한다.
  return z.object(shape).strict()
}

function scalar(t: Exclude<ParamType, 'array'>): z.ZodTypeAny {
  return t === 'number' ? z.number() : t === 'boolean' ? z.boolean() : z.string()
}

/* ── 스텝 선언 (AD-19 프리미티브 4종 + skill 참조) ─────────── */

export const OutputSpec = z.object({ schema: z.string().min(1) }).strict()
export type OutputSpec = z.infer<typeof OutputSpec>

/**
 * 스텝 1개. `kind` 별 필수 필드는 아래 `superRefine` 이 강제한다.
 *
 * `skill` 은 프리미티브가 아니라 **참조**다 — 승격 검증 시점과 런 시작 전에 참조
 * 스킬의 스텝들로 전개되어, 트리에는 프리미티브만 남는다(설계 §1.3).
 */
export const SkillStepDecl = z
  .object({
    id: z.string().min(1).max(64),
    kind: StepKind,
    /** 보간(`{var}`) 허용 필드 — 화이트리스트. */
    persona: z.string().optional(),
    allowed_tools: z.array(z.string().min(1)).optional(),
    output: OutputSpec.optional(),
    /** 다단계 스킬 참조. 선언하면 이 스텝은 전개 대상이다. */
    skill: z.string().min(1).optional(),

    /** fanout — `params.<key>` 또는 `steps.<id>.output.<path>`. */
    over: z.string().min(1).optional(),
    as: z.string().min(1).optional(),

    /** verify — 폐쇄 union 의 규칙 이름만. */
    rules: z.array(z.string().min(1)).optional(),
    on_fail: z.literal('retry_previous').optional(),
    retry_limit: z.number().int().min(0).max(5).optional(),
    on_exhausted: z.enum(['abort', 'accept_partial']).optional(),

    /** approval — 등록된 `mutating` + `sideEffect: final` 도구 이름. */
    action: z.string().min(1).optional(),

    /** input (AD-23) — 사람에게 렌더되는 질문 문면. 보간 소스는 params·직전 스텝 output으로 폐쇄(M-1). */
    prompt: z.string().min(1).optional(),
    /** input (AD-23) — 응답 형식. contracts 배포 스키마 이름 참조. */
    schema: z.string().min(1).optional(),
  })
  .strict()
  .superRefine((step, ctx) => {
    if (step.kind === 'fanout' && !step.over) {
      ctx.addIssue({ code: 'custom', message: `${step.id}: fanout 에 over 가 없습니다` })
    }
    if (step.kind === 'approval' && !step.action) {
      ctx.addIssue({ code: 'custom', message: `${step.id}: approval 스텝에 action 이 없습니다` })
    }
    if (step.kind === 'verify' && (step.rules ?? []).length === 0) {
      ctx.addIssue({ code: 'custom', message: `${step.id}: verify 스텝에 rules 가 없습니다` })
    }
    if (step.kind === 'input' && !step.prompt) {
      ctx.addIssue({ code: 'custom', message: `${step.id}: input 스텝에 prompt 가 없습니다` })
    }
  })
export type SkillStepDecl = z.infer<typeof SkillStepDecl>

/* ── 매니페스트 ────────────────────────────────────────── */

/**
 * 두지 않기로 한 필드(설계 §1.3). 버전 서수는 DOC_VERSION 계보에서 파생하는 표시
 * 값이고 정체성은 콘텐츠 해시다. 가시성은 `DOC.visibility` 가 단일 출처다.
 */
export const FORBIDDEN_MANIFEST_FIELDS = ['version', 'visibility'] as const

export const SkillManifest = z
  .object({
    name: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-z0-9][a-z0-9-]*$/, '소문자·숫자·하이픈만 쓸 수 있습니다'),
    kind: z.literal('skill'),
    description: z.string().min(1).max(300),
    /** 시드는 `waggle/builtin`, 임포트는 `bmad/…`·`gstack/…`. 자체 작성이면 생략. */
    origin: z.string().min(1).max(120).optional(),
    params: ParamsDecl.optional(),
    persona: z.string().min(1).max(64).optional(),
    priority_class: PriorityClass.optional(),
    allowed_tools: z.array(z.string().min(1)).optional(),
    output: OutputSpec.optional(),
    steps: z.array(SkillStepDecl).min(1).optional(),
  })
  .strict()
export type SkillManifest = z.infer<typeof SkillManifest>

/* ── 승격 검증 (설계 §2) ───────────────────────────────── */

export const SkillRejectionCode = z.enum([
  'manifest_parse_failed',
  'forbidden_field',
  'unregistered_tool',
  'unregistered_verify_rule',
  'unknown_output_schema',
  'skill_ref_not_found',
  'skill_ref_cycle',
  'interpolation_in_static_field',
  'approval_inside_fanout',
  'input_inside_fanout',
  'approval_action_not_final',
  'fanout_domain_invalid',
  'duplicate_step_id',
  'limit_exceeded',
])
export type SkillRejectionCode = z.infer<typeof SkillRejectionCode>

/** 승격 반려 사유 1건. 화면은 이 배열을 그대로 반려 사유로 렌더한다(AC). */
export const SkillRejection = z.object({
  code: SkillRejectionCode,
  /** 문제 위치 — `allowed_tools[2]`, `steps.draft.output.schema` 등. */
  field: z.string(),
  message: z.string(),
})
export type SkillRejection = z.infer<typeof SkillRejection>

export interface SkillValidationContext {
  /** AD-20 레지스트리에 등록된 전체 도구 이름. */
  registeredTools: ReadonlySet<string>
  /** 그중 `gateClass: mutating` 이고 `sideEffect: final` 인 것 — approval.action 의 정의역. */
  finalActionTools: ReadonlySet<string>
  /** contracts 에 배포된 산출물 스키마 이름. */
  deployedSchemas: ReadonlySet<string>
  /** `skill: <name>` 참조 해석. 미존재는 `null`. */
  resolveSkill: (name: string) => unknown
  /** 전개 후 팬아웃 중첩 깊이 상한. */
  maxFanoutDepth?: number
}

export type SkillValidationResult =
  | { ok: true; manifest: SkillManifest; steps: SkillStepDecl[] }
  | { ok: false; rejections: SkillRejection[] }

/** 보간 토큰 `{var}` 탐지 — 정적 검증 대상 필드에서는 반려다. */
const INTERPOLATION = /\{[^}]+\}/

const FANOUT_DOMAIN = /^(params\.[A-Za-z0-9_]+|steps\.[A-Za-z0-9_-]+\.output(\.[A-Za-z0-9_]+)*)$/

/**
 * 승격 검증 — `skills` 모듈이 단독 수행하고 `context-hub` 는 호출자다(설계 §2).
 *
 * 반려 사유를 **전부 모아서** 돌려준다. 첫 실패에서 끊으면 작성자가 고칠 때마다
 * 다음 사유를 하나씩 발견하게 되고, 승격이 왕복 게임이 된다.
 */
export function validateSkillManifest(raw: unknown, ctx: SkillValidationContext): SkillValidationResult {
  const rejections: SkillRejection[] = []

  // 금지 필드는 `.strict()` 도 잡지만, 사유를 뭉뚱그리지 않고 먼저 특정한다.
  if (raw && typeof raw === 'object') {
    for (const f of FORBIDDEN_MANIFEST_FIELDS) {
      if (f in (raw as Record<string, unknown>)) {
        rejections.push({
          code: 'forbidden_field',
          field: f,
          message:
            f === 'version'
              ? '버전은 선언하지 않습니다 — 정체성은 콘텐츠 해시이고 서수는 리비전 계보에서 파생합니다'
              : '가시성은 선언하지 않습니다 — DOC.visibility 가 단일 출처입니다',
        })
      }
    }
  }

  const parsed = SkillManifest.safeParse(raw)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path.join('.') || '(root)'
      if (rejections.some((r) => r.field === field)) continue
      rejections.push({ code: 'manifest_parse_failed', field, message: issue.message })
    }
    return { ok: false, rejections }
  }

  const manifest = parsed.data

  // `steps` 생략은 단일 스텝 스킬의 축약형이다(설계 §1.3).
  const declared: SkillStepDecl[] = manifest.steps ?? [
    {
      id: 'main',
      kind: 'step',
      persona: manifest.persona,
      allowed_tools: manifest.allowed_tools,
      output: manifest.output,
    },
  ]

  const expanded = expand(declared, ctx, rejections, new Set([manifest.name]))

  checkStaticFields(expanded, rejections)
  checkToolScopes(expanded, manifest, ctx, rejections)
  checkOutputSchemas(expanded, manifest, ctx, rejections)
  checkVerifyRules(expanded, rejections)
  checkFanout(expanded, ctx, rejections)
  checkStepIds(expanded, rejections)

  return rejections.length > 0 ? { ok: false, rejections } : { ok: true, manifest, steps: expanded }
}

/**
 * `skill: <name>` 참조 전개. `seen` 이 호출 경로이므로 재진입이 곧 순환이다.
 *
 * 순환·미존재 참조는 전개를 멈추고 사유만 남긴다 — 무한 재귀로 죽지 않는다.
 */
function expand(
  steps: SkillStepDecl[],
  ctx: SkillValidationContext,
  rejections: SkillRejection[],
  seen: Set<string>,
): SkillStepDecl[] {
  const out: SkillStepDecl[] = []

  for (const step of steps) {
    if (!step.skill) {
      out.push(step)
      continue
    }

    if (seen.has(step.skill)) {
      rejections.push({
        code: 'skill_ref_cycle',
        field: `steps.${step.id}.skill`,
        message: `순환 참조입니다: ${[...seen, step.skill].join(' → ')}`,
      })
      continue
    }

    const target = ctx.resolveSkill(step.skill)
    if (!target) {
      rejections.push({
        code: 'skill_ref_not_found',
        field: `steps.${step.id}.skill`,
        message: `참조한 스킬이 없습니다: ${step.skill}`,
      })
      continue
    }

    const sub = SkillManifest.safeParse(target)
    if (!sub.success) {
      rejections.push({
        code: 'manifest_parse_failed',
        field: `steps.${step.id}.skill`,
        message: `참조한 스킬 ${step.skill} 의 매니페스트가 유효하지 않습니다`,
      })
      continue
    }

    const inner = sub.data.steps ?? [
      { id: 'main', kind: 'step' as const, persona: sub.data.persona, allowed_tools: sub.data.allowed_tools },
    ]
    // 전개된 스텝 id 는 `<참조스텝>.<원본id>` 로 접두해 충돌을 막는다.
    const prefixed = inner.map((s) => ({ ...s, id: `${step.id}.${s.id}` }))
    out.push(...expand(prefixed, ctx, rejections, new Set([...seen, step.skill])))
  }

  return out
}

/** 정적 검증 대상 필드의 보간은 반려다 — 도구 이름 템플릿화로 검증을 우회하는 경로 차단. */
function checkStaticFields(steps: SkillStepDecl[], rejections: SkillRejection[]): void {
  for (const step of steps) {
    for (const [i, tool] of (step.allowed_tools ?? []).entries()) {
      if (INTERPOLATION.test(tool)) {
        rejections.push({
          code: 'interpolation_in_static_field',
          field: `steps.${step.id}.allowed_tools[${i}]`,
          message: `보간할 수 없는 필드입니다: ${tool}`,
        })
      }
    }
    if (step.action && INTERPOLATION.test(step.action)) {
      rejections.push({
        code: 'interpolation_in_static_field',
        field: `steps.${step.id}.action`,
        message: `보간할 수 없는 필드입니다: ${step.action}`,
      })
    }
    if (step.output?.schema && INTERPOLATION.test(step.output.schema)) {
      rejections.push({
        code: 'interpolation_in_static_field',
        field: `steps.${step.id}.output.schema`,
        message: `보간할 수 없는 필드입니다: ${step.output.schema}`,
      })
    }
  }
}

function checkToolScopes(
  steps: SkillStepDecl[],
  manifest: SkillManifest,
  ctx: SkillValidationContext,
  rejections: SkillRejection[],
): void {
  for (const [i, tool] of (manifest.allowed_tools ?? []).entries()) {
    if (!INTERPOLATION.test(tool) && !ctx.registeredTools.has(tool)) {
      rejections.push({
        code: 'unregistered_tool',
        field: `allowed_tools[${i}]`,
        message: `등록되지 않은 도구입니다: ${tool}`,
      })
    }
  }

  for (const step of steps) {
    for (const [i, tool] of (step.allowed_tools ?? []).entries()) {
      if (!INTERPOLATION.test(tool) && !ctx.registeredTools.has(tool)) {
        rejections.push({
          code: 'unregistered_tool',
          field: `steps.${step.id}.allowed_tools[${i}]`,
          message: `등록되지 않은 도구입니다: ${tool}`,
        })
      }
    }

    // approval.action 은 `mutating` + `sideEffect: final` 이어야 한다(설계 §2).
    if (step.kind === 'approval' && step.action && !INTERPOLATION.test(step.action)) {
      if (!ctx.registeredTools.has(step.action)) {
        rejections.push({
          code: 'unregistered_tool',
          field: `steps.${step.id}.action`,
          message: `등록되지 않은 도구입니다: ${step.action}`,
        })
      } else if (!ctx.finalActionTools.has(step.action)) {
        rejections.push({
          code: 'approval_action_not_final',
          field: `steps.${step.id}.action`,
          message: `approval 의 action 은 mutating · final 도구여야 합니다: ${step.action}`,
        })
      }
    }
  }
}

function checkOutputSchemas(
  steps: SkillStepDecl[],
  manifest: SkillManifest,
  ctx: SkillValidationContext,
  rejections: SkillRejection[],
): void {
  const check = (schema: string | undefined, field: string) => {
    // 생략은 자유 서술(`FreeformOutput`)로 해석한다 — 반려가 아니다.
    if (!schema || INTERPOLATION.test(schema)) return
    if (!ctx.deployedSchemas.has(schema)) {
      rejections.push({
        code: 'unknown_output_schema',
        field,
        message: `배포되지 않은 스키마 이름입니다: ${schema}`,
      })
    }
  }

  check(manifest.output?.schema, 'output.schema')
  for (const step of steps) check(step.output?.schema, `steps.${step.id}.output.schema`)
}

function checkVerifyRules(steps: SkillStepDecl[], rejections: SkillRejection[]): void {
  for (const step of steps) {
    if (step.kind !== 'verify') continue
    for (const [i, rule] of (step.rules ?? []).entries()) {
      if (!VerifyRule.safeParse(rule).success) {
        rejections.push({
          code: 'unregistered_verify_rule',
          field: `steps.${step.id}.rules[${i}]`,
          message: `등록되지 않은 검증 규칙입니다: ${rule}`,
        })
      }
    }
  }
}

/**
 * 팬아웃 제약 — 정의역 형태, 그리고 **팬아웃 하위의 approval 금지**(AD-19).
 *
 * 평면 선언이므로 "팬아웃 하위"는 팬아웃 스텝과 그 뒤 스텝들 중 같은 전개 접두를
 * 공유하는 구간이다. 폭 8 이 승인 요청 8건이 되는 것을 막는 규칙이다.
 */
function checkFanout(steps: SkillStepDecl[], ctx: SkillValidationContext, rejections: SkillRejection[]): void {
  const maxDepth = ctx.maxFanoutDepth ?? 3

  for (const step of steps) {
    if (step.kind !== 'fanout') continue

    if (step.over && !FANOUT_DOMAIN.test(step.over)) {
      rejections.push({
        code: 'fanout_domain_invalid',
        field: `steps.${step.id}.over`,
        message: `정의역은 params.<key> 또는 steps.<id>.output.<path> 여야 합니다: ${step.over}`,
      })
    }

    // 전개 접두 깊이로 중첩을 계수한다 — `a.b.c` 는 팬아웃 3중첩 후보다.
    const depth = step.id.split('.').length
    if (depth > maxDepth) {
      rejections.push({
        code: 'limit_exceeded',
        field: `steps.${step.id}`,
        message: `전개 후 팬아웃 중첩이 상한(${maxDepth})을 넘습니다`,
      })
    }

    const scope = `${step.id}.`
    for (const other of steps) {
      if (other.kind === 'approval' && other.id.startsWith(scope)) {
        rejections.push({
          code: 'approval_inside_fanout',
          field: `steps.${other.id}`,
          message: `팬아웃 하위에는 approval 을 둘 수 없습니다 — 합류 후 단일 approval 로 두세요`,
        })
      }
      if (other.kind === 'input' && other.id.startsWith(scope)) {
        rejections.push({
          code: 'input_inside_fanout',
          field: `steps.${other.id}`,
          message: `팬아웃 하위에는 input 을 둘 수 없습니다 — 폭 N 이 질문 N 건이 되는 것을 금지합니다(AD-23)`,
        })
      }
    }
  }
}

function checkStepIds(steps: SkillStepDecl[], rejections: SkillRejection[]): void {
  const seen = new Set<string>()
  for (const step of steps) {
    if (seen.has(step.id)) {
      rejections.push({
        code: 'duplicate_step_id',
        field: `steps.${step.id}`,
        message: `스텝 id 가 중복됩니다: ${step.id}`,
      })
    }
    seen.add(step.id)
  }
}

/* ── 팩 임포트 (Story 14.5) ─────────────────────────────────── */

/**
 * 외부 스킬 팩(BMad, gstack 등)을 Waggle 스킬 문서로 변환·임포트한다.
 *
 * 팩은 스킬 매니페스트 배열이다. 각 매니페스트는 `SkillManifest` 검증을 통과해야 하며,
 * 임포트 시 모든 스킬이 검증을 통과하거나 전체가 거부된다(all-or-nothing).
 */
export const PackSkillEntry = z
  .object({
    /** 스킬 매니페스트 — frontmatter 내용. */
    manifest: z.record(z.string(), z.unknown()),
    /** 스킬 본문 지시문. */
    body: z.string().default(''),
  })
  .strict()
export type PackSkillEntry = z.infer<typeof PackSkillEntry>

export const ImportPack = z
  .object({
    /** 팩 출처 식별자 — 'bmad' | 'gstack' | 'custom'. */
    source: z.enum(['bmad', 'gstack', 'custom']),
    /** 임포트할 스킬 목록. */
    skills: z.array(PackSkillEntry).min(1),
  })
  .strict()
export type ImportPack = z.infer<typeof ImportPack>

/** 팩 임포트 결과 — 스킬별 성공/실패. */
export const ImportPackResult = z
  .object({
    imported: z.array(z.string()),
    rejected: z
      .array(
        z.object({
          name: z.string(),
          rejections: z.array(
            z.object({
              code: z.string(),
              field: z.string(),
              message: z.string(),
            }),
          ),
        }),
      )
      .default([]),
  })
  .strict()
export type ImportPackResult = z.infer<typeof ImportPackResult>
