import { z } from 'zod'
import { Ulid } from './common.js'
import { MessengerProvider } from './messenger.js'

/**
 * 스탠드업 초안 — 화면 `today` 의 «스탠드업» (R-147).
 *
 * 어제 한 일 · 오늘 할 일 · 막힌 것을 **기록에서** 뽑는다(모델 없음). 줄마다 그 근거가 되는 이슈가 있다.
 * 왜 막혔는지 · 오늘 실제로 무엇을 할지는 기록에 없다 — 사람이 고쳐서 말한다.
 */

/** 어제 한 일의 꼬리표 — 끝냄 · 진행 · 만듦 · 머지. */
export const StandupTag = z.enum(['done', 'progress', 'created', 'merged'])
export type StandupTag = z.infer<typeof StandupTag>

export const StandupLineView = z
  .object({
    /** 어제 한 일에만 붙는다 */
    tag: StandupTag.optional(),
    issueKey: z.string(),
    title: z.string(),
    /** 덧붙임 — 「코딩 세션 요청 4번」「진행 중」「기한이 3일 지났습니다」. 없으면 빈 글 */
    note: z.string(),
  })
  .strict()
export type StandupLineView = z.infer<typeof StandupLineView>

export const StandupView = z
  .object({
    /** 오늘 — 보는 사람의 시간대로 자른 날짜 `YYYY-MM-DD` */
    date: z.string(),
    /** «어제» 의 시작 — 앞선 근무일(월요일이면 금요일) */
    since: z.string(),
    /** 묶음의 머리말에 쓰는 말 — 「어제」「지난 금요일부터」 */
    sinceLabel: z.string(),
    did: z.array(StandupLineView),
    today: z.array(StandupLineView),
    blocked: z.array(StandupLineView),
    /** 복사하거나 채팅방에 보낼 글 — 세 묶음을 글로 편 것 */
    text: z.string(),
    /** 스탠드업을 받는 채팅방 — 팀장이 «팀원이 스탠드업을 보낼 때» 를 켠 것만. 없으면 보내는 단추가 없다 */
    channels: z.array(z.object({ id: Ulid, name: z.string(), provider: MessengerProvider }).strict()),
  })
  .strict()
export type StandupView = z.infer<typeof StandupView>

/** 채팅방에 보내기 — 사람이 고친 글. */
export const StandupPost = z
  .object({ channelId: Ulid, text: z.string().trim().min(1, '보낼 글이 비어 있습니다.').max(3000) })
  .strict()
export type StandupPost = z.infer<typeof StandupPost>
