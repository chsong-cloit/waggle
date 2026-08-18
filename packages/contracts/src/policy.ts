import { z } from 'zod'

/**
 * 정책 카탈로그 — 권한 게이트(AD-6)의 유일한 분기 입력인 `actionType` 의 폐쇄 집합.
 *
 * 게이트는 `명시 deny → bypass 면역 → 정책 ask → 정책 allow → 기본 ask` 로 단락 평가된다.
 * `sideEffect` 는 **게이트 분기의 입력이 아니다** — 기동 시 카탈로그 정합성 대조에 쓰이고
 * 거기서 만들어진 **동결 액션 분류표**가 런타임의 fail 분기·재시도 판정 기준이 된다.
 */
export const ActionType = z.enum([
  // 문서
  'doc.create_draft',
  'doc.update_draft',
  'doc.request_promotion',
  'doc.promote_confirm',
  'doc.query',
  // 워크 아이템
  'work_item.create_draft',
  'work_item.update',
  'work_item.delete',
  // 코드 실행
  'code.execute',
  // 코딩 에이전트 (FR-26)
  'code.edit_file',
  'code.run_command',
  'code.exit_plan_mode',
  'code.enter_worktree',
  'code.exit_worktree',
  // 외부
  'external.send',
])
export type ActionType = z.infer<typeof ActionType>

/**
 * **우회 불가 액션.** 워크 아이템 삭제 · 외부 발신 · 팀 문서 승격 확정 ·
 * 코드 실행 · 에이전트의 파일 편집 · 에이전트의 명령 실행.
 *
 * 코드 실행이 여기 있는 이유: AD-13 이 "실행 계획은 게이트 `ask` 고정"을 요구한다.
 * 정책으로 allow 로 바꿀 수 있으면 "승인 전 미실행"은 설정 한 줄로 무너진다.
 *
 * 폐쇄 enum 으로 하드코딩되며 정책 저장소·설정·관리 UI 어디로도 자동 허용으로 바꿀 수 없다.
 * 해당 행위를 수행하는 서비스 경로는 이 키 없이 도달 불가해야 한다(safety 가 스탬프한 토큰 요구).
 * 관리 UI 에는 "허용" 옵션이 렌더되지 않는다 — 비활성이 아니라 **부재**다.
 */
export const IMMUNE_ACTION_TYPES = [
  'work_item.delete',
  'external.send',
  'doc.promote_confirm',
  'code.execute',
  'code.edit_file',
  'code.run_command',
] as const satisfies readonly ActionType[]

export type ImmuneActionType = (typeof IMMUNE_ACTION_TYPES)[number]

/**
 * **본인 승인이 허용되는 액션.**
 *
 * 자기 요청을 자기가 승인하는 것을 일반적으로 막는 이유는 승인이 *팀에 대한* 두 번째
 * 눈이기 때문이다 — 문서 승격·항목 삭제·외부 발신은 모두 남에게 영향이 간다.
 *
 * 코드 실행은 다르다. 대상이 **본인의 격리된 샌드박스**이고, 게이트의 목적은 타인의
 * 동의가 아니라 "실행되기 전에 사람이 계획을 읽는다"이다(AD-13). 여기에 타인 승인을
 * 요구하면 기획자가 개발자 도움 없이 완주한다는 UJ-3 이 성립하지 않는다 —
 * 매번 남을 불러야 표 하나를 뽑을 수 있게 된다.
 *
 * 우회 불가(`IMMUNE`)와는 **직교**한다: 정책으로 자동 허용할 수 없다는 성질은 그대로다.
 */
export const SELF_APPROVABLE_ACTION_TYPES = [
  'code.execute',
  'code.edit_file',
  'code.run_command',
] as const satisfies readonly ActionType[]

export const isSelfApprovable = (actionType: ActionType): boolean =>
  (SELF_APPROVABLE_ACTION_TYPES as readonly string[]).includes(actionType)

export const isImmune = (actionType: ActionType): actionType is ImmuneActionType =>
  (IMMUNE_ACTION_TYPES as readonly string[]).includes(actionType)

/** 확정 상태 공간에 도달하는가. 정책 캐시 부재 시 fail 분기의 기준이 된다. */
export const SideEffect = z.enum(['draft', 'final'])
export type SideEffect = z.infer<typeof SideEffect>

export const GateDecision = z.enum(['allow', 'ask', 'deny'])
export type GateDecision = z.infer<typeof GateDecision>

export interface PolicyCatalogEntry {
  actionType: ActionType
  sideEffect: SideEffect
  /** 기본 판정. 초안류 산출은 allow 로 명시하고, 확정 액션은 ask 가 종단 규칙이다. */
  defaultDecision: GateDecision
  description: string
}

/**
 * 기동 시 대조의 기준표. 등록된 모든 mutating 도구의 `actionType` 이 여기 존재해야 하고,
 * 카탈로그 판정과 `sideEffect` 선언이 불일치하면(예: `final` 인데 allow) **기동을 거부한다** —
 * "새 도구 + 카탈로그 미갱신"이 승인 스팸으로 새지 않고 기동 시점에 죽는다.
 */
export const POLICY_CATALOG: readonly PolicyCatalogEntry[] = [
  {
    actionType: 'doc.create_draft',
    sideEffect: 'draft',
    defaultDecision: 'allow',
    description: '문서 초안 생성 — 정본 컬렉션에 진입하지 않는다',
  },
  {
    actionType: 'doc.update_draft',
    sideEffect: 'draft',
    defaultDecision: 'allow',
    description: '문서 초안 수정 — 리비전 append',
  },
  {
    actionType: 'doc.request_promotion',
    sideEffect: 'draft',
    defaultDecision: 'allow',
    description: '팀 문서 승격 요청 — 요청 자체는 확정이 아니다',
  },
  {
    actionType: 'doc.promote_confirm',
    sideEffect: 'final',
    defaultDecision: 'ask',
    description: '팀 문서 승격 확정 — 우회 불가',
  },
  {
    actionType: 'doc.query',
    sideEffect: 'draft',
    defaultDecision: 'allow',
    description: '팀 문서 질의 — 읽기만 하며 상태를 바꾸지 않는다',
  },
  {
    actionType: 'work_item.create_draft',
    sideEffect: 'draft',
    defaultDecision: 'allow',
    description: '워크 아이템 초안 생성 — 승인 전 백로그 미진입',
  },
  {
    actionType: 'work_item.update',
    sideEffect: 'final',
    defaultDecision: 'ask',
    description: '워크 아이템 변경 — 팀 가시 상태 전이',
  },
  {
    actionType: 'work_item.delete',
    sideEffect: 'final',
    defaultDecision: 'ask',
    description: '워크 아이템 삭제 — 우회 불가',
  },
  {
    actionType: 'code.execute',
    sideEffect: 'final',
    defaultDecision: 'ask',
    description: '샌드박스 코드 실행 — 계획 승인 전 실행 불가, 우회 불가',
  },
  {
    actionType: 'code.edit_file',
    sideEffect: 'final',
    defaultDecision: 'ask',
    description: '에이전트의 파일 편집 — 사람이 변경 내용을 보고 승인해야 반영된다',
  },
  {
    actionType: 'code.run_command',
    sideEffect: 'final',
    defaultDecision: 'ask',
    description: '에이전트의 명령 실행 — 승인 전 실행 불가',
  },
  {
    actionType: 'code.exit_plan_mode',
    sideEffect: 'final',
    defaultDecision: 'ask',
    description: '플랜 모드 종료 — 승인 후 planMode 해제 및 루프 재개',
  },
  {
    actionType: 'code.enter_worktree',
    sideEffect: 'final',
    defaultDecision: 'ask',
    description: '워크트리 진입 — 격리 작업 공간 생성',
  },
  {
    actionType: 'code.exit_worktree',
    sideEffect: 'final',
    defaultDecision: 'ask',
    description: '워크트리 종료 — 작업 공간 정리',
  },
  {
    actionType: 'external.send',
    sideEffect: 'final',
    defaultDecision: 'ask',
    description: '외부 발신 — 우회 불가',
  },
]

/**
 * 카탈로그 자체의 정합성. 기동 시 이걸 먼저 통과해야 한다.
 * 우회 불가 액션이 allow 로 선언되어 있으면 그 순간 게이트가 무의미해지므로 기동을 막는다.
 */
export function assertCatalogConsistent(
  catalog: readonly PolicyCatalogEntry[] = POLICY_CATALOG,
): void {
  const seen = new Set<string>()
  for (const entry of catalog) {
    if (seen.has(entry.actionType)) {
      throw new Error(`정책 카탈로그에 중복 actionType 이 있습니다: ${entry.actionType}`)
    }
    seen.add(entry.actionType)

    if (entry.sideEffect === 'final' && entry.defaultDecision === 'allow') {
      throw new Error(
        `sideEffect=final 인 ${entry.actionType} 이 allow 로 선언되어 있습니다 — 확정 액션은 allow 가 될 수 없습니다`,
      )
    }
    if (isImmune(entry.actionType) && entry.defaultDecision !== 'ask') {
      throw new Error(
        `우회 불가 액션 ${entry.actionType} 의 기본 판정이 ask 가 아닙니다: ${entry.defaultDecision}`,
      )
    }
  }

  for (const immune of IMMUNE_ACTION_TYPES) {
    if (!seen.has(immune)) {
      throw new Error(`우회 불가 액션 ${immune} 이 정책 카탈로그에 없습니다`)
    }
  }

  const missing = ActionType.options.filter((a) => !seen.has(a))
  if (missing.length > 0) {
    throw new Error(`정책 카탈로그에 누락된 actionType: ${missing.join(', ')}`)
  }
}

/** 기동 시 만들어져 런타임이 참조하는 **동결 분류표**. 도구의 자기선언이 아니다. */
export function freezeActionClassification(
  catalog: readonly PolicyCatalogEntry[] = POLICY_CATALOG,
): ReadonlyMap<ActionType, SideEffect> {
  return new Map(catalog.map((e) => [e.actionType, e.sideEffect]))
}
