import { z } from 'zod'
import { IsoDate, IsoDateTime, Ulid } from './common.js'

/**
 * 홈 — 화면 `home` (R-3 · R-4 · R-5).
 *
 * **섹션별 부분 실패를 허용한다.** 한 섹션이 죽어도 200 으로 응답하고 그 섹션만 `null` 이다.
 * 착지 화면이 통째로 죽으면 사람이 갈 곳이 없다.
 */

export const WaitingKind = z.enum(['promotion', 'change', 'question', 'run_done', 'mention'])

export const WaitingItem = z
  .object({
    id: Ulid,
    kind: WaitingKind,
    title: z.string().min(1),
    /** 화면 상단이 아니라 **그 항목 지점**으로 보낸다. */
    deepLink: z.string().min(1),
    /** 되묻기 항목에만 붙는다 — "답하지 않으면 실행이 대기 상태로 남습니다." */
    notice: z.string().optional(),
    /** 인라인 처리 가능 여부. 반려는 사유가 필수다. */
    inlineApprovable: z.boolean(),
    createdAt: IsoDateTime,
  })
  .strict()
export type WaitingItem = z.infer<typeof WaitingItem>

export const MyIssueRow = z
  .object({
    id: Ulid,
    key: z.string(),
    title: z.string(),
    statusName: z.string(),
    epicTitle: z.string().nullable(),
    startsOn: IsoDate.nullable(),
    dueOn: IsoDate.nullable(),
    /** 지난 종료일. 아이콘 + 텍스트 이중 부호화로 그린다. */
    overdue: z.boolean(),
  })
  .strict()

export const ScheduleRow = z
  .object({
    id: Ulid,
    at: IsoDateTime,
    title: z.string(),
    /** 팀 일정 한 겹이다. 회사 일정(M365) 연동은 보류. */
    source: z.literal('team'),
    deepLink: z.string().optional(),
  })
  .strict()

export const SprintSummary = z
  .object({
    id: Ulid,
    name: z.string(),
    endsOn: IsoDate,
    daysLeft: z.number().int(),
    sizeCommitted: z.number().int(),
    sizeDone: z.number().int(),
  })
  .strict()

/** 섹션 실패는 예외가 아니라 데이터다 — 화면이 섹션별로 재시도한다. */
export const SectionError = z.object({ section: z.string(), code: z.string(), message: z.string() }).strict()

export const HomeResponse = z
  .object({
    waiting: z.array(WaitingItem).nullable(),
    myIssues: z.array(MyIssueRow).nullable(),
    schedule: z.array(ScheduleRow).nullable(),
    sprint: SprintSummary.nullable(),
    errors: z.array(SectionError).default([]),
  })
  .strict()
export type HomeResponse = z.infer<typeof HomeResponse>

/**
 * 홈 위젯 구성. «나를 기다리는 것»은 **제거할 수 없다** — 서버가 강제한다(R-123).
 */
export const HomeLayout = z
  .object({ widgets: z.array(z.object({ id: z.string(), order: z.number().int() }).strict()) })
  .strict()
  .refine((l) => l.widgets.some((w) => w.id === 'waiting'), {
    message: '«나를 기다리는 것»은 제거할 수 없습니다.',
  })
