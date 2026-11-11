import { ForbiddenException } from '@nestjs/common'
import type { PermissionAction } from '@waggle/contracts'
import type { AuthService } from '../auth/auth.service.js'

/**
 * 이슈·코멘트·스프린트 쓰기의 거절 사유 — 권한 스킴 행위마다 한 줄(A-13.1).
 *
 * 예전에는 이슈 쓰기 경로가 스킴을 보지 않았다. 권한 탭에서 «이슈 삭제»를 팀장·관리자로 좁혀도
 * 팀원 토큰으로 `DELETE /api/issues/:id` 가 그대로 지나갔다 — 표는 있는데 아무도 안 읽는 규칙이었다.
 * 화면이 버튼을 감추는 근거(`/me` 의 `permissions`)와 서버가 막는 근거가 같은 함수(`AuthService.can`)다.
 */
export const WORK_PERMISSION_DENIED = {
  issue_create: '이 프로젝트에서 이슈를 만들 권한이 없습니다.',
  issue_edit: '이 프로젝트에서 이슈를 고칠 권한이 없습니다.',
  issue_delete: '이 프로젝트에서 이슈를 지울 권한이 없습니다.',
  issue_transition: '이 프로젝트에서 이슈 상태를 옮길 권한이 없습니다.',
  comment_create: '이 프로젝트에서 코멘트를 남길 권한이 없습니다.',
  sprint_manage: '스프린트는 팀장, 관리자만 관리할 수 있습니다.',
} as const satisfies Partial<Record<PermissionAction, string>>

export type WorkAction = keyof typeof WORK_PERMISSION_DENIED

/** 그 행위를 못 하면 403 `forbidden` — 사유는 위 표의 한 줄(`detail` 로 간다). */
export async function assertMay(auth: AuthService, userId: string | undefined, action: WorkAction, projectId?: string): Promise<void> {
  if (await auth.can(userId, action, projectId)) return
  throw new ForbiddenException({ code: 'forbidden', message: WORK_PERMISSION_DENIED[action] })
}

/**
 * 일괄 편집 한 번이 건드리는 행위 — **삭제와 값 변경은 다른 칸이다.**
 * 상태를 바꾸면 전이 권한도 본다(일괄이라는 이유로 규칙을 피하는 길이 생기지 않게).
 */
export function bulkActions(patch: Record<string, unknown> | undefined): WorkAction[] {
  const p = patch ?? {}
  if (p.deleted === true) return ['issue_delete']
  const out: WorkAction[] = []
  const keys = Object.keys(p)
  if (keys.some((k) => k !== 'statusId')) out.push('issue_edit')
  if (typeof p.statusId === 'string') out.push('issue_transition')
  return out
}
