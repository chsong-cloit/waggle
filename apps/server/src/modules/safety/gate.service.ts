import { Injectable, Logger } from '@nestjs/common'
import {
  POLICY_CATALOG,
  assertCatalogConsistent,
  freezeActionClassification,
  isImmune,
  type ActionType,
  type GateDecision,
  type SideEffect,
} from '@waggle/contracts'

export interface GateSubject {
  actionType: ActionType
  /** 런의 **개시 사용자** — 재시도·재개가 누구에 의해 트리거되든 이 값이 귀속 기준이다(AD-12). */
  initiatorUserId: string
  initiatorRole: 'admin' | 'member'
  /** 사람이 직접 한 행위인지 에이전트가 개시한 변이인지. */
  actorKind: 'human' | 'agent'
}

export interface GateVerdict {
  decision: GateDecision
  /** 판정의 근거 단계 — 감사 로그에 그대로 실린다. */
  stage: 'explicit_deny' | 'immune' | 'policy_ask' | 'policy_allow' | 'default_ask' | 'fail_closed'
  immune: boolean
  sideEffect: SideEffect
}

/**
 * 권한 게이트 — 단락 평가 파이프라인 (AD-6).
 *
 * 순서: **명시 deny → bypass 면역 → 정책 ask → 정책 allow → 기본 ask**
 *
 * 분기의 **유일한 입력은 `actionType`** 이다. `sideEffect` 는 분기에 들어가지 않는다 —
 * 도구 자기선언이 면역 단계를 앞질러 가는 빠른 경로를 두지 않기 위해서다. `sideEffect` 는
 * 기동 시 카탈로그 대조에만 쓰이고, 거기서 만들어진 **동결 분류표**가 fail 분기의 입력이 된다.
 *
 * 기동 시 대조에 실패하면 **기동을 거부한다** — "새 액션 + 카탈로그 미갱신"이 승인 스팸으로
 * 새지 않고 부팅에서 죽는다.
 */
@Injectable()
export class GateService {
  private readonly logger = new Logger(GateService.name)

  /** 기동 시 동결된 액션 분류표. 런타임은 언제나 이걸 참조한다. */
  private readonly classification: ReadonlyMap<ActionType, SideEffect>

  /** 정책 카탈로그 스냅샷. 가변 정책 저장소가 붙기 전까지는 이것이 캐시 역할을 한다. */
  private readonly defaults: ReadonlyMap<ActionType, GateDecision>

  /** 사람 액션에는 게이트를 적용하지 않는다 — 게이트는 **에이전트가 개시하는 변이**의 관문이다. */
  constructor() {
    assertCatalogConsistent()
    this.classification = freezeActionClassification()
    this.defaults = new Map(POLICY_CATALOG.map((e) => [e.actionType, e.defaultDecision]))
    this.logger.log(`정책 카탈로그 ${POLICY_CATALOG.length}종 동결 완료`)
  }

  sideEffectOf(actionType: ActionType): SideEffect {
    const s = this.classification.get(actionType)
    if (!s) throw new Error(`동결 분류표에 없는 actionType: ${actionType}`)
    return s
  }

  evaluate(subject: GateSubject): GateVerdict {
    const immune = isImmune(subject.actionType)
    const sideEffect = this.sideEffectOf(subject.actionType)

    // ① 명시 deny — 가변 정책 저장소가 붙으면 여기서 먼저 조회한다.
    //    (현재는 명시 deny 목록이 비어 있다.)

    // ② bypass 면역. 우회 불가 4종은 어떤 정책·설정으로도 allow 가 될 수 없다.
    if (immune) {
      return { decision: 'ask', stage: 'immune', immune, sideEffect }
    }

    // ③④ 정책 판정.
    const policy = this.defaults.get(subject.actionType)
    if (policy === 'ask') return { decision: 'ask', stage: 'policy_ask', immune, sideEffect }
    if (policy === 'allow') return { decision: 'allow', stage: 'policy_allow', immune, sideEffect }
    if (policy === 'deny') return { decision: 'deny', stage: 'explicit_deny', immune, sideEffect }

    // ⑤ 기본 ask — mutating 클래스의 종단 규칙이다.
    return { decision: 'ask', stage: 'default_ask', immune, sideEffect }
  }

  /**
   * 정책 캐시를 읽을 수 없을 때의 분기.
   *
   * 입력은 **동결 분류표**이지 도구의 런타임 자기선언이 아니다:
   * `draft` 는 fail-open(감사는 남긴다), `final` 은 fail-closed —
   * NFR-4 를 지키되 자기선언 우회는 열지 않는다.
   */
  evaluateWithoutPolicy(actionType: ActionType): GateVerdict {
    const sideEffect = this.sideEffectOf(actionType)
    const immune = isImmune(actionType)
    if (sideEffect === 'draft' && !immune) {
      return { decision: 'allow', stage: 'policy_allow', immune, sideEffect }
    }
    return { decision: 'deny', stage: 'fail_closed', immune, sideEffect }
  }
}
