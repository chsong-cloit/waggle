/**
 * 실행(Run)을 **누가 보고 누가 손대는가** — 판정은 여기 한 곳이다.
 *
 * 예전에는 판정이 아예 없었다. `GET /api/runs/:id` · `GET /api/grounds/:id` 는 id 만 알면
 * 남의 실행을 통째로 내줬고 — 문서 세션 턴이면 **그 사람이 친 말과 받은 답 전부**다(A-10) —
 * 격리 실행·되묻기 답·«반영됨» 표시는 남의 실행에도 눌렸다. 규칙이 라우트마다 손으로
 * 적히면 라우트가 늘 때 한 벌씩 빠진다(스킬 `canSee` 와 같은 이유). 그래서 한 벌만 둔다.
 *
 * DB·Nest 를 모른다 — 단위 시험(`run-access.unit.ts`)이 그대로 읽는다.
 */

export interface RunOwnership {
  actorId: string
  originKind: string
}

export interface RunViewer {
  id: string
  role: string | null | undefined
}

/**
 * 개인 대화에서 난 실행 — 세션 턴(`session_turn`)과 조건 만들기(`session`).
 *
 * 이것들은 **팀장·관리자에게도 안 보인다.** 실행 상세에는 입력(사람이 친 말)과 답이
 * 그대로 실려 있어서, 보이는 순간 「남의 대화가 보이는 것」이 된다(A-10).
 */
export const PERSONAL_RUN_ORIGINS: readonly string[] = Object.freeze(['session_turn', 'session'])

export function isPersonalRun(run: Pick<RunOwnership, 'originKind'>): boolean {
  return PERSONAL_RUN_ORIGINS.includes(run.originKind)
}

/** 팀 단위로 보는 사람 — 실행 이력 전체 조회는 팀장·관리자다(SURFACES `trace`). */
export function isTeamViewer(role: string | null | undefined): boolean {
  return role === 'lead' || role === 'admin'
}

/**
 * **손댈 수 있는가** — 되묻기에 답하기 · 격리 실행 · «반영됨» 표시.
 *
 * 그 실행을 만든 사람, 또는 그 실행이 속한 세션의 주인뿐이다. 보는 권한(팀장)과 다르다 —
 * 남의 세션 실행에 격리 실행을 누르면 **그 세션에 올라온 파일**이 실려 간다.
 * 빈 사용자 id 는 아무것도 열지 않는다(`ownerId === userId` 가 둘 다 빈 값일 때 참이 되지 않게).
 */
export function canActOnRun(run: Pick<RunOwnership, 'actorId'>, viewerId: string, sessionOwnerId?: string | null): boolean {
  if (!viewerId) return false
  return run.actorId === viewerId || (!!sessionOwnerId && sessionOwnerId === viewerId)
}

/**
 * **볼 수 있는가** — 실행 상세 · 근거 · 그때 것 보기.
 *
 * 손댈 수 있는 사람은 본다. 그 밖에는 팀장·관리자가 **팀 일의 실행**(에픽 채우기·쪼개기·
 * 스프린트 계획 …)을 본다. 개인 대화의 실행은 주인 말고는 아무도 못 본다.
 */
export function canSeeRun(run: RunOwnership, viewer: RunViewer, sessionOwnerId?: string | null): boolean {
  if (!viewer.id) return false
  if (canActOnRun(run, viewer.id, sessionOwnerId)) return true
  if (isPersonalRun(run)) return false
  return isTeamViewer(viewer.role)
}

/**
 * 실행 이력 목록(`GET /api/runs`)의 범위 — **화면이 열 수 있는 것만** 나열한다.
 *
 * - 팀원: 제 실행만. 남의 사람으로 거르면 거절한다(`null`) — 조용히 제 것으로 바꾸면
 *   「그 사람은 실행이 없다」는 거짓말이 된다.
 * - 팀장·관리자: 제 것 + 남의 **팀 일** 실행. 남의 개인 대화 실행은 목록에도 없다 —
 *   목록에 있는데 누르면 「대상이 사라졌습니다」가 뜨는 것은 더 나쁘다.
 *
 * 돌려주는 것은 Prisma `where` 조각이다(기간·종류 거르개는 부르는 쪽이 더한다).
 */
export function runListScope(viewer: RunViewer, actorFilter?: string | null): Record<string, unknown> | null {
  if (!viewer.id) return null
  const notPersonal = { originKind: { notIn: [...PERSONAL_RUN_ORIGINS] } }
  if (!isTeamViewer(viewer.role)) {
    if (actorFilter && actorFilter !== viewer.id) return null
    return { actorId: viewer.id }
  }
  if (actorFilter) {
    return actorFilter === viewer.id ? { actorId: viewer.id } : { actorId: actorFilter, ...notPersonal }
  }
  return { OR: [{ actorId: viewer.id }, notPersonal] }
}
