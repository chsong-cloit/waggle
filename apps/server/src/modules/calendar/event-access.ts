/**
 * 팀 일정 권한 — DB 도 Nest 도 모른다(`calendar-access.unit.ts` 가 함께 본다. 서비스가 목록의 `canEdit` 과 고치기·지우기·잇기의 403 에 같이 쓴다).
 */

/** 남의 일정을 고치려 할 때의 거절 사유 — 화면은 그런 일정에 고치기 창을 열지 않는다. */
export const EVENT_EDIT_DENIED = '일정은 만든 사람과 팀장, 관리자만 고칠 수 있습니다.'

/**
 * **팀 일정을 고치고 지울 수 있는 사람** — 만든 사람, 또는 팀장·관리자.
 *
 * 예전에는 누구나 누구의 일정이든 고치고 지웠다. 팀 일정은 팀이 같이 보는 것이라
 * 한 사람이 남의 회의를 옮기거나 지우면 나머지는 그 사실을 모른 채 일정을 놓친다.
 * 권한 스킴(`PERMISSION_ACTIONS`)에 일정 행위가 없어 역할로 본다 — 스킴에 생기면 그 행위로 옮긴다(A-13.1).
 * 만든 사람이 비어 있는 옛 일정은 팀장·관리자만 고친다.
 */
export function canEditEvent(event: { createdBy: string | null }, actor: { id: string; role: string | null } | null): boolean {
  if (!actor) return false
  if (actor.role === 'admin' || actor.role === 'lead') return true
  return !!event.createdBy && event.createdBy === actor.id
}
