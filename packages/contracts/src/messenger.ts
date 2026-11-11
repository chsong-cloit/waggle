import { z } from 'zod'
import { IsoDateTime, Ulid } from './common.js'

/**
 * 메신저 연동 — 화면 `project-settings` «알림» 탭의 «채팅방으로 보내기» (R-145).
 *
 * 팀이 쓰는 채팅방(Slack · Teams)의 **수신 웹훅**에 한 줄을 올린다. 한 방향이다 — Waggle 은 채팅방을 읽지 않고,
 * 채팅방에서 Waggle 을 조작하는 길도 없다. 나가는 것은 이슈의 키 · 제목 · 상태(와 사람이 직접 보낸 스탠드업)뿐이다.
 *
 * 웹훅 주소는 **그 자체가 비밀**이다(아는 사람은 누구나 그 방에 글을 올린다). 넣을 수만 있고 다시 못 읽는다 —
 * 목록에는 어느 호스트인지와 끝 네 글자만 내려간다(`urlHint` — `hooks.slack.com/****x9Qz`).
 */

export const MessengerProvider = z.enum(['slack', 'teams'])
export type MessengerProvider = z.infer<typeof MessengerProvider>

/**
 * 채팅방에 올릴 일 — 닫힌 목록이다. 순서가 곧 화면 순서다.
 *
 * `issue.done` 은 «완료» 범주의 상태로 옮겨진 것이다(상태 이름이 아니라 범주로 본다 — A-13).
 * `issue.transitioned` 와 함께 골라도 완료는 한 줄만 올라간다.
 * `standup` 은 사건이 아니라 **허락**이다 — 팀원이 자기 스탠드업을 이 방에 보낼 수 있다(R-147).
 */
export const MESSENGER_EVENTS = ['issue.created', 'issue.transitioned', 'issue.done', 'standup'] as const
export const MessengerEvent = z.enum(MESSENGER_EVENTS)
export type MessengerEvent = z.infer<typeof MessengerEvent>

/** 프로젝트 하나가 걸 수 있는 채팅방 수. */
export const MAX_MESSENGER_CHANNELS = 5

const Name = z.string().trim().min(1, '채팅방 이름을 적으세요.').max(60)
const HookUrl = z.string().trim().url('웹훅 주소를 확인하세요.').max(2000)
const Events = z.array(MessengerEvent).max(MESSENGER_EVENTS.length)

export const MessengerChannelInput = z
  .object({ provider: MessengerProvider, name: Name, url: HookUrl, events: Events })
  .strict()
export type MessengerChannelInput = z.infer<typeof MessengerChannelInput>

/** 고치기 — 준 칸만 바뀐다. `url` 은 새 주소로 바꿀 때만 준다. */
export const MessengerChannelPatch = z
  .object({ name: Name.optional(), url: HookUrl.optional(), events: Events.optional(), enabled: z.boolean().optional() })
  .strict()
export type MessengerChannelPatch = z.infer<typeof MessengerChannelPatch>

export const MessengerChannelView = z
  .object({
    id: Ulid,
    provider: MessengerProvider,
    name: z.string(),
    /** 어느 호스트의 웹훅인지와 끝 네 글자 — 주소 전체는 내려가지 않는다 */
    urlHint: z.string(),
    events: z.array(MessengerEvent),
    /** 꺼 두면 아무것도 나가지 않는다(연결은 남는다) */
    enabled: z.boolean(),
    /** 마지막으로 채팅방이 받은 때 */
    lastOkAt: IsoDateTime.nullable(),
    /** 마지막으로 못 보낸 사유 — 다음에 보내지면 지워진다 */
    lastError: z.string().nullable(),
    createdAt: IsoDateTime,
  })
  .strict()
export type MessengerChannelView = z.infer<typeof MessengerChannelView>

/** 시험 메시지 — 보냈는지와, 못 보냈으면 채팅방이 답한 사유. */
export const MessengerTestResult = z.object({ ok: z.boolean(), message: z.string().nullable() }).strict()
export type MessengerTestResult = z.infer<typeof MessengerTestResult>
