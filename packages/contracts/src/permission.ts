import { z } from 'zod'
import { Role } from './common.js'

/**
 * 권한 스킴 — `{ 행위: [역할] }` (화면 `project-settings` «권한» 탭).
 *
 * **모양은 하나다.** 예전에는 둘이 섞여 있었다 — 프로젝트 생성·시드·`/me` 투영은
 * `{ issue_create: ['admin','lead','member'] }`(행위 → 역할, 밑줄형)을 쓰고,
 * 권한 탭과 스킴 기본값은 `{ member: ['issue.create'] }`(역할 → 행위, 점형)을 썼다.
 * 탭에서 한 번 저장하면 `/me` 가 읽는 표가 통째로 엉뚱한 모양이 되어 팀원의 허용
 * 행위가 0개로 투영됐다. 이제 행위 → 역할 하나로 쓰고, 옛 모양은 읽을 때 접는다.
 *
 * **면역 행위는 이 표에 없다**(A-6). 계획 승인·되돌릴 수 없는 명령·AI 의 공유 상태
 * 변경은 역할로 낮출 수 없으므로 행위 이름 목록에 들어갈 자리가 없다.
 */
export const PERMISSION_ACTIONS = [
  'issue_create',
  'issue_edit',
  'issue_delete',
  'issue_transition',
  'comment_create',
  'sprint_manage',
  'workflow_edit',
  'board_config',
  'doc_approve',
  'release_manage',
] as const
export const PermissionAction = z.enum(PERMISSION_ACTIONS)
export type PermissionAction = z.infer<typeof PermissionAction>

/** 저장 입력 — 모르는 행위 이름·모르는 역할은 거절한다. 빠진 행위는 «아무도 못 함»이 아니라 그대로 둔다. */
export const PermissionGrants = z.partialRecord(PermissionAction, z.array(Role).max(3))
export type PermissionGrants = z.infer<typeof PermissionGrants>

/** `POST /api/projects/:id/permission-scheme` 본문 */
export const PermissionSchemeInput = z.object({ rules: PermissionGrants }).strict()
export type PermissionSchemeInput = z.infer<typeof PermissionSchemeInput>

/**
 * 표에 행위가 **아예 없을 때** 쓰는 값 — 프로젝트를 만들 때 깔리는 표와 같다.
 *
 * 빠진 행위를 «관리자만»으로 채우면, 행위가 늘어난 날 그 이전에 만든 프로젝트에서는
 * 팀원이 코멘트조차 못 다는 표가 화면에 뜬다. 빠진 것은 «아직 안 정함»이지 «금지»가 아니다.
 */
export const DEFAULT_PERMISSION_GRANTS: Readonly<Record<PermissionAction, readonly Role[]>> = Object.freeze({
  issue_create: ['admin', 'lead', 'member'],
  issue_edit: ['admin', 'lead', 'member'],
  issue_delete: ['admin', 'lead', 'member'],
  issue_transition: ['admin', 'lead', 'member'],
  comment_create: ['admin', 'lead', 'member'],
  sprint_manage: ['admin', 'lead'],
  workflow_edit: ['admin', 'lead'],
  board_config: ['admin', 'lead'],
  doc_approve: ['admin', 'lead'],
  release_manage: ['admin', 'lead'],
})

const ROLE_SET = new Set<string>(Role.options)
const ACTION_SET = new Set<string>(PERMISSION_ACTIONS)

/** 옛 점형 행위 이름 → 지금 이름. `issue.create` → `issue_create`. */
function actionName(raw: string): PermissionAction | null {
  const name = raw.trim().replace(/\./g, '_')
  return ACTION_SET.has(name) ? (name as PermissionAction) : null
}

/**
 * 어떤 모양으로 저장돼 있든 **행위 → 역할** 하나로 접는다.
 *
 * - 키가 전부 역할 이름이면 옛 모양(역할 → 행위)으로 보고 뒤집는다. `*` 는 «전 행위»다.
 * - 모르는 행위·모르는 역할은 버린다 — 투영이 엉뚱한 이름을 내보내지 않게.
 * - 표에 없는 행위는 `DEFAULT_PERMISSION_GRANTS` 로 채운다(옛 모양에서는 관리자 말고
 *   아무 역할도 언급하지 않은 행위가 «없는» 행위다).
 * - **관리자는 늘 전 행위를 갖는다.** 권한 탭은 관리자 열을 «잠김»으로 그리고,
 *   스킴이 없을 때의 기본값도 관리자는 전부다. 표가 그 말과 어긋나지 않게 여기서 채운다.
 */
export function normalizePermissionGrants(raw: unknown): Record<PermissionAction, Role[]> {
  const out = new Map<PermissionAction, Set<Role>>()
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const keys = Object.keys(obj)
  const legacy = keys.length > 0 && keys.every((k) => ROLE_SET.has(k))
  const put = (a: PermissionAction, r: Role | null) => {
    const set = out.get(a) ?? new Set<Role>()
    if (r) set.add(r)
    out.set(a, set)
  }

  for (const [key, list] of Object.entries(obj)) {
    if (!Array.isArray(list)) continue
    const items = list.filter((x): x is string => typeof x === 'string')
    if (legacy) {
      // 관리자 줄은 «언급»으로 세지 않는다 — 옛 기본값의 `admin: ['*']` 가 전 행위를 덮는다.
      if (key === 'admin') continue
      const role = key as Role
      for (const item of items) {
        if (item === '*') { for (const a of PERMISSION_ACTIONS) put(a, role); continue }
        const action = actionName(item)
        if (action) put(action, role)
      }
    } else {
      const action = actionName(key)
      if (!action) continue
      put(action, null)
      for (const r of items) if (ROLE_SET.has(r)) put(action, r as Role)
    }
  }

  // 역할 순서를 고정한다 — 저장할 때마다 순서가 바뀌면 같은 표가 다른 값으로 보인다.
  return Object.fromEntries(
    PERMISSION_ACTIONS.map((a) => {
      const roles = new Set<Role>(out.get(a) ?? DEFAULT_PERMISSION_GRANTS[a])
      roles.add('admin')
      return [a, Role.options.filter((r) => roles.has(r))]
    }),
  ) as Record<PermissionAction, Role[]>
}
