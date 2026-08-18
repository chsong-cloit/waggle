import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common'
import { z } from 'zod'
import {
  POLICY_CATALOG,
  assertCatalogConsistent,
  type ActionType,
  type SideEffect,
} from '@waggle/contracts'

export interface ToolContext {
  runId: string
  stepId: string
  projectId: string
  /** 런의 **개시 사용자** — 에이전트 액션의 귀속 기준(AD-12). */
  initiatorId: string
  initiatorName: string
}

interface BaseToolSpec {
  name: string
  ownerModule: string
  description: string
  parameters: z.ZodType
  run: (args: never, ctx: ToolContext) => Promise<unknown>
}

/** 등록 시점의 형태 — `parameters` 로부터 `run` 의 인자 타입이 추론된다. */
type ToolDefinition<T extends z.ZodType> = {
  name: string
  ownerModule: string
  description: string
  parameters: T
  run: (args: z.infer<T>, ctx: ToolContext) => Promise<unknown>
} & (
  | { gateClass: 'readonly' }
  | { gateClass: 'mutating'; actionType: ActionType; sideEffect: SideEffect }
)

/**
 * 도구 선언 (AD-20).
 *
 * `gateClass: mutating` 인 경우에만 `actionType`(정책 카탈로그 키)과 `sideEffect` 가
 * **필수**인 판별 유니온이다. `readonly` 도구는 게이트를 타지 않되 감사 이벤트는 남긴다.
 */
export type ToolSpec =
  | (BaseToolSpec & { gateClass: 'readonly' })
  | (BaseToolSpec & { gateClass: 'mutating'; actionType: ActionType; sideEffect: SideEffect })

/**
 * 도구 레지스트리 (AD-20).
 *
 * 부팅 시 정책 카탈로그와 **대조**하고, 누락·불일치가 있으면 **기동을 거부한다** —
 * "새 도구 + 카탈로그 미갱신"이 승인 스팸으로 새지 않고 부팅에서 죽는다.
 *
 * 도구의 구현과 권한 스코프는 `ownerModule` 이 소유하고, 호출은 **핸들러 역전**으로
 * 이뤄진다(AD-1) — agent-runtime 은 도메인 도구를 내장하지 않으며 이름만 안다.
 */
@Injectable()
export class ToolRegistry implements OnApplicationBootstrap {
  private readonly logger = new Logger(ToolRegistry.name)
  private readonly tools = new Map<string, ToolSpec>()
  /** 기동 시 만들어져 런타임이 참조하는 **동결 분류표**. 도구의 자기선언이 아니다. */
  private frozen: ReadonlyMap<ActionType, SideEffect> = new Map()

  register<T extends z.ZodType>(spec: ToolDefinition<T>): void {
    if (this.tools.has(spec.name)) {
      throw new Error(`도구가 중복 등록되었습니다: ${spec.name}`)
    }
    this.tools.set(spec.name, spec as unknown as ToolSpec)
  }

  onApplicationBootstrap(): void {
    assertCatalogConsistent()

    const catalog = new Map(POLICY_CATALOG.map((e) => [e.actionType, e]))
    for (const tool of this.tools.values()) {
      if (tool.gateClass !== 'mutating') continue

      const entry = catalog.get(tool.actionType)
      if (!entry) {
        throw new Error(
          `기동 거부 — 도구 ${tool.name} 의 actionType ${tool.actionType} 이 정책 카탈로그에 없습니다`,
        )
      }
      if (entry.sideEffect !== tool.sideEffect) {
        throw new Error(
          `기동 거부 — 도구 ${tool.name} 의 sideEffect(${tool.sideEffect})가 카탈로그(${entry.sideEffect})와 불일치합니다`,
        )
      }
      if (entry.sideEffect === 'final' && entry.defaultDecision === 'allow') {
        throw new Error(`기동 거부 — 확정 액션 ${tool.actionType} 이 allow 로 선언되어 있습니다`)
      }
    }

    this.frozen = new Map(POLICY_CATALOG.map((e) => [e.actionType, e.sideEffect]))
    this.logger.log(`도구 ${this.tools.size}종 등록 · 카탈로그 대조 통과 · 분류표 동결`)
  }

  get(name: string): ToolSpec | undefined {
    return this.tools.get(name)
  }

  /** 등록된 전체 도구 이름 — 스킬 승격 검증용(AD-20). */
  allNames(): string[] {
    return [...this.tools.keys()]
  }

  /** `mutating` + `sideEffect: final` 도구 이름 — approval.action 정의역 검증용. */
  finalActionToolNames(): string[] {
    return [...this.tools.values()]
      .filter((t) => t.gateClass === 'mutating' && t.sideEffect === 'final')
      .map((t) => t.name)
  }

  /**
   * **런 베이스라인** — `allowed_tools` 미선언 스텝의 유효 집합.
   * 기본은 `readonly` 전체 + `sideEffect: draft` 도구다.
   * `final` 도구는 스텝이 **명시 선언한 경우에만** 유효 집합에 든다(AD-20).
   */
  baseline(): string[] {
    return [...this.tools.values()]
      .filter((t) => t.gateClass === 'readonly' || t.sideEffect === 'draft')
      .map((t) => t.name)
  }

  /** `allowed_tools` 는 **교집합으로만** 작동한다 — 도구를 넓히는 경로는 없다. */
  effectiveTools(declared: string[] | undefined, baseline: string[]): string[] {
    if (!declared || declared.length === 0) return baseline
    const unknown = declared.filter((n) => !this.tools.has(n))
    if (unknown.length > 0) {
      // 미등록 도구 이름은 스킬 승격 반려 사유다 — 실행 시점에도 조용히 넘기지 않는다.
      throw new Error(`미등록 도구 이름: ${unknown.join(', ')}`)
    }
    const widened = declared.filter((n) => !baseline.includes(n))
    // 명시 선언한 final 도구는 허용된다(그것이 명시 선언의 의미다).
    const allowedWidening = widened.filter((n) => {
      const t = this.tools.get(n)
      return t?.gateClass === 'mutating' && t.sideEffect === 'final'
    })
    return [...new Set([...declared.filter((n) => baseline.includes(n)), ...allowedWidening])]
  }

  sideEffectOf(actionType: ActionType): SideEffect | undefined {
    return this.frozen.get(actionType)
  }

  /** LLM 에 넘길 OpenAI 함수 스키마로 변환한다. */
  schemasFor(names: string[]) {
    return names
      .map((n) => this.tools.get(n))
      .filter((t): t is ToolSpec => t !== undefined)
      .map((t) => ({
        type: 'function' as const,
        function: {
          name: t.name,
          description: t.description,
          parameters: z.toJSONSchema(t.parameters) as Record<string, unknown>,
        },
      }))
  }
}
