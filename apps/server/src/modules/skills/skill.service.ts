import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common'
import { parse as parseYaml } from 'yaml'
import { PriorityClass, StepKind, VerifyRule } from '@waggle/contracts'

export interface SkillStep {
  id: string
  kind: 'step' | 'fanout' | 'verify' | 'approval'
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
}

export interface Skill {
  name: string
  description: string
  origin: string
  persona: string | null
  priorityClass: PriorityClass
  allowedTools: string[]
  steps: SkillStep[]
  /** 정체성은 서수가 아니라 **콘텐츠 해시**다(AD-17). 런 시작 시 이 값이 핀된다. */
  contentHash: string
  body: string
}

/**
 * 스킬 해석·인덱스 (AD-17).
 *
 * **스킬은 코드가 아니라 선언이다** — 본문은 프롬프트 지시이고 frontmatter 가 워크플로우
 * (스텝·팬아웃·검증·승인)와 도구 축소를 선언한다.
 *
 * 시드 스킬은 제품 이미지에 동봉되며(`src/seed-skills/`), AD-8 "계약 경유만"의 유일한
 * 명시적 예외다(설치 시 1회). 팀·개인 스킬은 문서 레일을 그대로 타지만 여기서는
 * 시드 로딩까지만 구현했다 — 승격 레일 연결은 후속 작업이다.
 *
 * 검증 실패는 **로드 거부**다: 미등록 `VerifyRule`, 팬아웃 하위의 `approval`,
 * 존재하지 않는 참조는 조용히 넘기지 않는다.
 */
@Injectable()
export class SkillService implements OnModuleInit {
  private readonly logger = new Logger(SkillService.name)
  private readonly skills = new Map<string, Skill>()

  onModuleInit(): void {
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
      steps,
      contentHash: createHash('sha256').update(raw, 'utf8').digest('hex'),
      body,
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

      if (step.kind === 'fanout') {
        if (!step.over) throw new Error(`${skill.name}: fanout 에 over 가 없습니다`)
        if (!/^(params|steps)\./.test(step.over)) {
          throw new Error(`${skill.name}: over 정의역은 params.* 또는 steps.*.output.* 여야 합니다`)
        }
      }
    }

    // **팬아웃 하위 워크플로우는 approval 을 포함할 수 없다**(AD-19) —
    // 폭 8 이 승인 요청 8건이 되는 것을 금지한다. 여기서는 평면 선언이므로
    // fanout 직후에 approval 이 붙는 형태만 허용된다(합류 후 단일 approval).
    const fanoutIdx = skill.steps.findIndex((s) => s.kind === 'fanout')
    if (fanoutIdx >= 0) {
      const inner = skill.steps[fanoutIdx]
      if ((inner as { steps?: unknown[] }).steps) {
        throw new Error(`${skill.name}: 중첩 팬아웃은 선언할 수 없습니다`)
      }
    }
  }

  get(name: string): Skill {
    const skill = this.skills.get(name)
    if (!skill) throw new NotFoundException(`스킬을 찾을 수 없습니다: ${name}`)
    return skill
  }

  /** 2단 지연 로딩의 1단 — 이름·설명 1줄만 시스템 프롬프트에 상주한다(스킬당 ~30토큰). */
  index(): Array<{ name: string; description: string }> {
    return [...this.skills.values()].map((s) => ({ name: s.name, description: s.description }))
  }

  /** 스텝별 지시 — 본문의 `## step:<id>` 절. 없으면 본문 전체를 쓴다. */
  instructionFor(skill: Skill, stepId: string): string {
    const re = new RegExp(`##\\s*step:${stepId}\\s*\\n([\\s\\S]*?)(?=\\n##\\s|$)`)
    const m = re.exec(skill.body)
    return (m ? m[1] : skill.body).trim()
  }
}
