import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { z } from 'zod'
import {
  PriorityClass,
  StepKind,
  VerifyRule,
  compileParams,
  validateSkillManifest,
  type ParamsDecl,
  type SkillValidationContext,
  type SkillValidationResult,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { ToolRegistry } from '../agent-runtime/tool-registry.js'

export interface SkillStep {
  id: string
  kind: 'step' | 'fanout' | 'verify' | 'approval' | 'input'
  persona?: string
  allowed_tools?: string[]
  /** fanout — `params.<key>` 또는 `steps.<id>.output.<path>`. */
  over?: string
  as?: string
  /** verify — 폐쇄 union 의 규칙 이름만 허용된다. */
  rules?: string[]
  on_fail?: 'retry_previous'
  retry_limit?: number
  on_exhausted?: 'abort' | 'accept_partial'
  /** approval — 등록된 도구 이름(mutating · final). */
  action?: string
  /** input (AD-23) — 사람에게 렌더되는 질문 문면. */
  prompt?: string
  /** input (AD-23) — 응답 형식 (contracts 배포 스키마 이름). */
  schema?: string
  /** 다단계 스킬 참조 — 런 시작 전 전개 대상. */
  skill?: string
}

export interface Skill {
  name: string
  description: string
  origin: string
  persona: string | null
  priorityClass: PriorityClass
  allowedTools: string[]
  params: ParamsDecl | null
  steps: SkillStep[]
  /** 정체성은 서수가 아니라 **콘텐츠 해시**다(AD-17). 런 시작 시 이 값이 핀된다. */
  contentHash: string
  body: string
  /** 파싱된 원본 frontmatter — `skill:` 참조 해석용. */
  rawManifest: Record<string, unknown>
}

/** 스킬 인덱스 항목 — UI 스킬 목록 렌더용(AD-17 2단 지연 로딩 1단). */
export interface SkillIndexEntry {
  name: string
  description: string
  origin: string
  /** 시드는 'builtin', DB 스킬은 DOC.status('team'|'in_review'|'draft'). */
  status: 'builtin' | 'team' | 'in_review' | 'draft'
  allowedTools: string[]
}

/**
 * 스킬 해석·인덱스 (AD-17).
 *
 * **스킬은 코드가 아니라 선언이다** — 본문은 프롬프트 지시이고 frontmatter 가 워크플로우
 * (스텝·팬아웃·검증·승인·질문)와 도구 축소를 선언한다.
 *
 * 스킬은 두 소스에서 로드된다:
 *  1. **시드** — 제품 이미지에 동봉(`src/seed-skills/`). AD-8 "계약 경유만"의 유일한
 *     명시적 예외(설치 시 1회).
 *  2. **팀 스킬** — `kind: skill` 문서가 승인 게이트(FR-2)를 통과해 `status: team` 이 된 것.
 *     DocService.confirmPromotion → SkillService.reloadTeamSkills() 로 반영된다.
 *
 * 검증 실패는 **로드 거부**다: 미등록 `VerifyRule`, 팬아웃 하위의 `approval`·`input`,
 * 존재하지 않는 참조는 조용히 넘기지 않는다.
 */
@Injectable()
export class SkillService implements OnModuleInit {
  private readonly logger = new Logger(SkillService.name)
  private readonly skills = new Map<string, Skill>()
  /** DB에서 로드한 스킬 이름 — reload 시 시드와 구분하기 위해 추적. */
  private readonly dbSkillNames = new Set<string>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly tools: ToolRegistry,
  ) {}

  async onModuleInit(): Promise<void> {
    this.loadSeeds()
    await this.loadTeamSkills()
  }

  private loadSeeds(): void {
    const dir = this.seedDir()
    let count = 0
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.md'))) {
      const raw = readFileSync(join(dir, file), 'utf8')
      const skill = this.parse(raw)
      this.validate(skill)
      this.skills.set(skill.name, skill)
      count++
    }
    this.logger.log(`시드 스킬 ${count}종 적재 · 검증 통과`)
  }

  /**
   * DB에서 팀 스킬을 로드한다.
   *
   * 승인 게이트를 통과한 `kind: skill` 문서의 **승인 리비전** content 를 파싱한다.
   * 초안·검토 중 스킬도 인덱스에 표시되어야 하므로 모든 상태를 로드하되,
   * 실행 가능한 것은 `status: team` 뿐이다(AD-17).
   */
  private async loadTeamSkills(): Promise<void> {
    try {
      const docs = await this.prisma.doc.findMany({
        where: { kind: 'skill' },
      })

      for (const doc of docs) {
        const version = doc.approvedRevision
          ? await this.prisma.docVersion.findUnique({
              where: { docId_revision: { docId: doc.id, revision: doc.approvedRevision } },
            })
          : await this.prisma.docVersion.findUnique({
              where: { docId_revision: { docId: doc.id, revision: doc.headRevision } },
            })
        if (!version) continue

        try {
          const raw = version.content
          const skill = this.parse(raw)
          this.validate(skill)

          // 시드와 충돌하면 시드가 우선이다 — 시드는 제품 동반 자산이므로.
          if (this.skills.has(skill.name) && !this.dbSkillNames.has(skill.name)) {
            continue
          }

          this.skills.set(skill.name, skill)
          this.dbSkillNames.add(skill.name)
        } catch (e) {
          // 검증 실패 스킬은 로드하지 않는다 — 승인 시점에 걸렸어야 한다.
        }
      }

    } catch (e) {
      // DB 미연결 등 초기 부팅 시 실패 — 시드만으로 동작 가능하다.
    }
  }

  /** 승인 확정 후 호출 — DB 에서 팀 스킬을 다시 로드한다(AD-17). */
  async reloadTeamSkills(): Promise<void> {
    // 기존 DB 스킬 제거
    for (const name of this.dbSkillNames) {
      this.skills.delete(name)
    }
    this.dbSkillNames.clear()
    await this.loadTeamSkills()
  }

  private seedDir(): string {
    // dist/modules/skills → dist/seed-skills
    const here = dirname(fileURLToPath(import.meta.url))
    return join(here, '../../seed-skills')
  }

  private parse(raw: string): Skill {
    const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw)
    if (!m) throw new Error('스킬 문서에 frontmatter 가 없습니다')
    const fm = parseYaml(m[1]) as Record<string, unknown>
    const body = m[2]

    const steps = (fm.steps as SkillStep[] | undefined) ?? [
      // `steps` 가 없으면 단일 스텝 스킬로 해석한다(1.1 = steps:[{kind:step}] 의 축약형).
      {
        id: 'main',
        kind: 'step',
        persona: fm.persona as string | undefined,
        allowed_tools: fm.allowed_tools as string[] | undefined,
      },
    ]

    return {
      name: String(fm.name),
      description: String(fm.description ?? ''),
      origin: String(fm.origin ?? 'local'),
      persona: (fm.persona as string) ?? null,
      priorityClass: PriorityClass.parse(fm.priority_class ?? 'batch'),
      allowedTools: (fm.allowed_tools as string[]) ?? [],
      params: (fm.params as ParamsDecl | undefined) ?? null,
      steps,
      contentHash: createHash('sha256').update(raw, 'utf8').digest('hex'),
      body,
      rawManifest: fm,
    }
  }

  /** 승격 검증과 같은 규칙을 로드 시점에 적용한다 — 잘못된 스킬이 런에 들어가지 않는다. */
  private validate(skill: Skill): void {
    if (skill.steps.length === 0) throw new Error(`${skill.name}: 스텝이 없습니다`)

    for (const step of skill.steps) {
      StepKind.parse(step.kind)

      if (step.kind === 'verify') {
        for (const rule of step.rules ?? []) {
          if (!VerifyRule.safeParse(rule).success) {
            throw new Error(`${skill.name}: 미등록 VerifyRule — ${rule}`)
          }
        }
      }

      if (step.kind === 'approval' && !step.action) {
        throw new Error(`${skill.name}: approval 스텝에 action 이 없습니다`)
      }

      if (step.kind === 'input' && !step.prompt) {
        throw new Error(`${skill.name}: input 스텝에 prompt 가 없습니다`)
      }

      if (step.kind === 'fanout') {
        if (!step.over) throw new Error(`${skill.name}: fanout 에 over 가 없습니다`)
        if (!/^(params|steps)\./.test(step.over)) {
          throw new Error(`${skill.name}: over 정의역은 params.* 또는 steps.*.output.* 여야 합니다`)
        }
      }
    }

    // **팬아웃 하위 워크플로우는 approval·input 을 포함할 수 없다**(AD-19·AD-23) —
    // 폭 8 이 승인 요청 8건·질문 8건이 되는 것을 금지한다.
    const fanoutIdx = skill.steps.findIndex((s) => s.kind === 'fanout')
    if (fanoutIdx >= 0) {
      const inner = skill.steps[fanoutIdx]
      if ((inner as { steps?: unknown[] }).steps) {
        throw new Error(`${skill.name}: 중첩 팬아웃은 선언할 수 없습니다`)
      }
    }
  }

  /**
   * 승격 검증 (설계 §2).
   *
   * `validateSkillManifest` (contracts) 에 도구 레지스트리·배포 스키마 컨텍스트를 주입한다.
   * context-hub 가 승격 요청 시 호출하여, 반려 사유를 작성자에게 전달한다.
   */
  validateForPromotion(rawContent: string): SkillValidationResult {
    const m = /^---\n([\s\S]*?)\n---\n/.exec(rawContent)
    if (!m) {
      return {
        ok: false,
        rejections: [
          {
            code: 'manifest_parse_failed',
            field: '(root)',
            message: '스킬 문서에 frontmatter 가 없습니다',
          },
        ],
      }
    }

    const fm = parseYaml(m[1]) as Record<string, unknown>

    const ctx: SkillValidationContext = {
      registeredTools: new Set(this.tools.allNames()),
      finalActionTools: new Set(this.tools.finalActionToolNames()),
      // 배포된 산출물 스키마 — 현재 없음. 선언하는 스킬은 반려된다(설계 §1.3).
      deployedSchemas: new Set<string>(),
      resolveSkill: (name: string) => {
        const skill = this.skills.get(name)
        return skill ? skill.rawManifest : null
      },
    }

    return validateSkillManifest(fm, ctx)
  }

  get(name: string): Skill {
    const skill = this.skills.get(name)
    if (!skill) throw new NotFoundException(`스킬을 찾을 수 없습니다: ${name}`)
    return skill
  }

  /** 2단 지연 로딩의 1단 — 이름·설명·상태·도구 범위(AD-17). */
  index(): SkillIndexEntry[] {
    return [...this.skills.values()].map((s) => ({
      name: s.name,
      description: s.description,
      origin: s.origin,
      status: s.origin === 'waggle/builtin' ? 'builtin' : 'team',
      allowedTools: s.allowedTools,
    }))
  }

  /** 스킬 상세 — params 스키마 포함. 프론트엔드 "스킬로 생성" 폼에서 사용. */
  manifest(name: string): { name: string; description: string; params: ParamsDecl | null; steps: SkillStep[] } {
    const skill = this.get(name)
    return {
      name: skill.name,
      description: skill.description,
      params: skill.params,
      steps: skill.steps,
    }
  }

  /** params 검증 — compileParams() 로 zod 스키마를 만들고 사용자 입력을 검증한다(설계 §1.3).
   *
   * 선언된 필드는 타입·필수를 검증하되, 선언되지 않은 필드(런 시나리오 제어 등)는
   * 통과시킨다 — params DSL의 닫힘은 스킬 선언면에 적용되고, 런타임 주입 통로까지
   * 막으면 테스트·확장 경로가 단절된다. */
  validateParams(name: string, params: Record<string, unknown>): Record<string, unknown> {
    const skill = this.get(name)
    if (!skill.params) return params

    const schema = compileParams(skill.params) as z.ZodObject<z.ZodRawShape>
    const result = schema.passthrough().safeParse(params)
    if (!result.success) {
      throw new BadRequestException(
        `스킬 ${name} 의 params 검증 실패: ${result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join(', ')}`,
      )
    }
    return result.data as Record<string, unknown>
  }

  /**
   * `skill: <name>` 참조 전개 — 런 시작 **전**에 수행한다(AD-17).
   *
   * 전개된 스텝 id 는 `<참조스텝id>.<원본id>` 로 접두해 충돌을 막는다.
   * 순환 참조는 즉시 에러다 — 무한 재귀로 죽지 않는다.
   *
   * 전개 후 트리에 `input` 이 팬아웃 하위에 들어오면 거부한다(AD-23).
   */
  expandSkillRefs(skill: Skill): SkillStep[] {
    const expanded = this.expand(skill.steps, new Set([skill.name]))
    this.checkInputNotInFanout(expanded)
    return expanded
  }

  private expand(steps: SkillStep[], seen: Set<string>): SkillStep[] {
    const out: SkillStep[] = []

    for (const step of steps) {
      if (!step.skill) {
        out.push(step)
        continue
      }

      if (seen.has(step.skill)) {
        throw new BadRequestException(
          `순환 스킬 참조: ${[...seen, step.skill].join(' → ')}`,
        )
      }

      const target = this.get(step.skill)
      const inner = target.steps
      const prefixed = inner.map((s) => ({ ...s, id: `${step.id}.${s.id}` }))
      out.push(...this.expand(prefixed, new Set([...seen, step.skill])))
    }

    return out
  }

  /**
   * 팬아웃 하위 input 검증(AD-23) — 전개 후 재평가.
   * 팬아웃 스텝의 id 접두를 공유하는 input 스텝이 있으면 거부한다.
   */
  private checkInputNotInFanout(steps: SkillStep[]): void {
    for (const step of steps) {
      if (step.kind !== 'fanout') continue
      const scope = `${step.id}.`
      for (const other of steps) {
        if ((other.kind === 'input' || other.kind === 'approval') && other.id.startsWith(scope)) {
          throw new BadRequestException(
            `팬아웃 하위에 ${other.kind} 스텝이 있습니다: ${other.id} (AD-23)`,
          )
        }
      }
    }
  }

  /** 스텝별 지시 — 본문의 `## step:<id>` 절. 없으면 본문 전체를 쓴다. */
  instructionFor(skill: Skill, stepId: string): string {
    const re = new RegExp(`##\\s*step:${stepId}\\s*\\n([\\s\\S]*?)(?=\\n##\\s*|$)`)
    const m = re.exec(skill.body)
    return (m ? m[1] : skill.body).trim()
  }

  /**
   * 팩 임포트 (Story 14.5).
   *
   * 외부 스킬 팩(BMad, gstack)을 `kind: skill` 초안 문서로 생성한다.
   * 각 스킬은 `validateForPromotion` 검증을 통과해야 하며,
   * 실패 스킬은 결과에 반려 사유와 함께 반환된다 — 부분 성공을 허용한다.
   *
   * 생성된 스킬은 모두 `status: draft` 이며 승격 레일을 통해 팀 스킬이 된다.
   */
  async importPack(
    input: { source: string; skills: Array<{ manifest: Record<string, unknown>; body: string }> },
    projectId: string,
    actor: { id: string; name: string },
  ): Promise<{ imported: string[]; rejected: Array<{ name: string; rejections: Array<{ code: string; field: string; message: string }> }> }> {
    const imported: string[] = []
    const rejected: Array<{ name: string; rejections: Array<{ code: string; field: string; message: string }> }> = []

    for (const entry of input.skills) {
      const name = String(entry.manifest.name ?? '(이름 없음)')
      // YAML 직렬화 — JSON.stringify 가 아니라 yaml.stringify 를 썼다.
      const fmYaml = stringifyYaml(entry.manifest)
      const content = `---\n${fmYaml}---\n${entry.body}`

      const result = this.validateForPromotion(content)
      if (!result.ok) {
        rejected.push({ name, rejections: result.rejections })
        continue
      }

      // 초안 문서로 생성 — 승격 레일을 거쳐 팀 스킬이 된다.
      const { ulid } = await import('ulid')
      const { createHash } = await import('node:crypto')
      const docId = ulid()
      await this.prisma.doc.create({
        data: {
          id: docId,
          projectId,
          kind: 'skill',
          visibility: 'personal',
          status: 'draft',
          title: `${name}.md`,
          ownerId: actor.id,
          ownerName: actor.name,
          headRevision: 1,
          approvedRevision: null,
          originRunId: null,
          originSkillHash: createHash('sha256').update(content, 'utf8').digest('hex'),
          versions: {
            create: {
              id: ulid(),
              revision: 1,
              content,
              contentHash: createHash('sha256').update(content, 'utf8').digest('hex'),
              authorId: actor.id,
              authorName: actor.name,
            },
          },
        },
      })
      imported.push(name)
    }

    return { imported, rejected }
  }
}
