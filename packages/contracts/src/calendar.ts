import { z } from 'zod'
import { IsoDateTime, Ulid } from './common.js'

/**
 * 일정 가시성 3단 (AD-16).
 *
 * 기본값은 `busy_only` — 존재·시간만 "바쁨"으로 노출된다. `private` 은 완전 숨김이며
 * **opt-in** 이다. 타인에게는 등급이 허용한 필드만 **서버가 투영해** 내려보낸다:
 * 클라이언트 측 필터링은 금지다(내려간 데이터는 이미 새어 나간 것이다).
 */
export const EventVisibility = z.enum(['public', 'busy_only', 'private'])
export type EventVisibility = z.infer<typeof EventVisibility>

export const CalendarEvent = z.object({
  id: Ulid,
  projectId: Ulid.nullable(),
  ownerId: z.string(),
  ownerName: z.string(),
  title: z.string(),
  visibility: EventVisibility,
  startsAt: IsoDateTime,
  endsAt: IsoDateTime,
  /** 연결된 워크 아이템 표시 ID — 회의 카드에 상호 표시된다(FR-12). */
  workItems: z.array(z.object({ id: Ulid, displayId: z.string(), title: z.string() })),
  /** 서버가 투영을 적용했는가 — true 면 title 이 "바쁨" 으로 대체된 상태다. */
  projected: z.boolean(),
})
export type CalendarEvent = z.infer<typeof CalendarEvent>

export const CreateCalendarEvent = z.object({
  projectId: Ulid.optional(),
  title: z.string().min(1).max(200),
  visibility: EventVisibility.default('busy_only'),
  startsAt: IsoDateTime,
  endsAt: IsoDateTime,
})
export type CreateCalendarEvent = z.infer<typeof CreateCalendarEvent>

export const LinkCalendarWorkItem = z.object({ workItemId: Ulid })
export type LinkCalendarWorkItem = z.infer<typeof LinkCalendarWorkItem>

export const CalendarQuery = z.object({
  projectId: Ulid.optional(),
  from: IsoDateTime,
  to: IsoDateTime,
})
export type CalendarQuery = z.infer<typeof CalendarQuery>
