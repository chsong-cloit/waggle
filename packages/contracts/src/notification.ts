/**
 * 알림 스킴 — `{ 이벤트: [받는 사람] }` (화면 `project-settings` «알림» 탭).
 *
 * **이벤트 이름은 여기 한 벌이다.** 예전에는 세 벌이었다 — 프로젝트를 만들 때·시드는
 * `assigned` · `transitioned` · `comment_added` · `mentioned` 를 넣고, 알림 탭 표와 스킴 기본값과
 * 내 설정(`/me/notifications`)은 `issue.assigned` · `issue.transitioned` · `issue.commented` 를 읽었다.
 * 그래서 시드 프로젝트는 «담당 변경 → 담당자» 가 켜져 있는데 표에서는 꺼져 보였고, 그 표에서 한 번
 * 저장하면 옛 이름 줄은 아무도 읽지 않는 채로 남았다.
 *
 * 이름은 **이슈 도메인 이벤트와 같은 점 표기**(`issue.created` · `issue.transitioned` — 자동화 트리거 ·
 * 감사 행위명)다. 스킴을 읽는 서버 쪽(`/me/notifications`)이 이미 이 이름을 썼다.
 * 옛 이름은 읽을 때 `normalizeNotificationRoutes` 가 접는다.
 */
import { z } from 'zod'

/** 표의 줄 — 순서가 곧 화면 순서다. 라벨은 화면이 정한다(`settings-tabs.tsx`). */
export const NOTIFICATION_EVENTS = [
  'issue.created',
  'issue.transitioned',
  'issue.commented',
  'issue.assigned',
  'issue.due',
  'doc.promotion_requested',
  'doc.promoted',
  'run.finished',
] as const
export const NotificationEvent = z.enum(NOTIFICATION_EVENTS)
export type NotificationEvent = z.infer<typeof NotificationEvent>

/** 표의 칸 — 받는 사람. */
export const NOTIFICATION_RECIPIENTS = ['assignee', 'reporter', 'watchers', 'mentioned', 'lead'] as const
export const NotificationRecipient = z.enum(NOTIFICATION_RECIPIENTS)
export type NotificationRecipient = z.infer<typeof NotificationRecipient>

export type NotificationRoutes = Partial<Record<NotificationEvent, NotificationRecipient[]>>

/**
 * 프로젝트를 만들 때 깔리는 표 — 시드·새 프로젝트·스킴이 없을 때 모두 이것을 쓴다.
 * 값은 예전 «새 프로젝트» 기본값(`assigned → 담당자` · `transitioned → 지켜보는 사람` ·
 * `comment_added → 담당자 · 지켜보는 사람`)을 이름만 바꿔 옮긴 것이다.
 */
export const DEFAULT_NOTIFICATION_ROUTES: Readonly<NotificationRoutes> = Object.freeze({
  'issue.assigned': ['assignee'],
  'issue.transitioned': ['watchers'],
  'issue.commented': ['assignee', 'watchers'],
})

/**
 * 옛 이름 → 지금 이름. 시드와 «새 프로젝트» 가 2026-10 까지 넣던 이름이다.
 *
 * `mentioned` 는 접지 않는다 — 옛 표에서 **이벤트** 자리에 있었는데(«멘션되면 → 담당자»),
 * 지금 표에서 «멘션된 사람»은 **받는 사람** 칸이다. 어느 이벤트의 줄로 옮겨도 뜻을 지어내게 되므로
 * 모르는 이벤트와 같이 버린다.
 */
const LEGACY_EVENT: Readonly<Record<string, NotificationEvent>> = Object.freeze({
  assigned: 'issue.assigned',
  transitioned: 'issue.transitioned',
  comment_added: 'issue.commented',
})

const EVENT_SET = new Set<string>(NOTIFICATION_EVENTS)
const RECIPIENT_SET = new Set<string>(NOTIFICATION_RECIPIENTS)

/** 저장된 이벤트 이름 하나를 지금 이름으로. 모르는 이름은 `null`. */
export function notificationEventName(raw: string): NotificationEvent | null {
  const name = raw.trim()
  if (EVENT_SET.has(name)) return name as NotificationEvent
  return LEGACY_EVENT[name] ?? null
}

/**
 * 어떤 이름으로 저장돼 있든 **지금 이름 한 벌**로 접는다.
 *
 * - 옛 이름(`assigned` 등)은 지금 이름으로 옮긴다. 옛 이름과 지금 이름이 둘 다 있으면 받는 사람을 합친다.
 * - 모르는 이벤트·모르는 받는 사람은 버린다 — 표에 그릴 자리가 없고 읽는 쪽도 없다.
 * - 받는 사람 순서는 `NOTIFICATION_RECIPIENTS` 순서로 고정한다 — 저장할 때마다 순서가 바뀌면
 *   같은 표가 다른 값으로 보인다(감사 기록의 «무엇이 바뀌었나» 도 흔들린다).
 * - 빈 줄(`[]`)은 남긴다 — «아무에게도 안 보냄» 이라고 사람이 정한 것이다.
 */
export function normalizeNotificationRoutes(raw: unknown): NotificationRoutes {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const out = new Map<NotificationEvent, Set<NotificationRecipient>>()
  for (const [key, list] of Object.entries(obj)) {
    const event = notificationEventName(key)
    if (!event || !Array.isArray(list)) continue
    const set = out.get(event) ?? new Set<NotificationRecipient>()
    for (const who of list) if (typeof who === 'string' && RECIPIENT_SET.has(who)) set.add(who as NotificationRecipient)
    out.set(event, set)
  }
  return Object.fromEntries(
    NOTIFICATION_EVENTS.filter((e) => out.has(e)).map((e) => [e, NOTIFICATION_RECIPIENTS.filter((r) => out.get(e)!.has(r))]),
  ) as NotificationRoutes
}

/**
 * 접은 표(`normalized`)와 저장된 값이 같은가 — 읽을 때 고쳐 적을지 정한다.
 *
 * **키 순서는 보지 않는다.** DB 칸(jsonb)이 키를 제 순서로 다시 늘어놓으므로, 순서까지 보면
 * 읽을 때마다 «다르다» 가 되어 GET 마다 쓰기가 난다. 받는 사람 목록의 순서는 본다(접을 때 고정한다).
 */
export function sameNotificationRoutes(normalized: NotificationRoutes, stored: unknown): boolean {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return false
  const s = stored as Record<string, unknown>
  const keys = Object.keys(normalized) as NotificationEvent[]
  if (Object.keys(s).length !== keys.length) return false
  return keys.every((k) => {
    const v = s[k]
    const want = normalized[k] ?? []
    return Array.isArray(v) && v.length === want.length && v.every((r, i) => r === want[i])
  })
}
