import { z } from 'zod'

/**
 * 리포트 — 화면 `flow`.
 *
 * 지표는 `GET /api/reports/:kind?projectId=&sprintId=&epicId=&componentId=` 하나로 읽는다.
 * 내보내기(`POST /api/reports/:kind/export`)는 **같은 이름의 칸을 본문에 그대로** 싣는다 —
 * 예전에는 화면이 `{ sprintId }` 를 보내고 서버는 `body.params` 를 읽어서, 고른 스프린트가
 * 버려진 채 «스프린트 없는 계산»이 파일로 나갔다(화면의 표와 파일이 달랐다).
 *
 * `projectId` 가 없으면 서버가 «지금 프로젝트»로 채운다 — 비워 둔 채 세면 프로젝트 구분 없이 센다.
 */
export const REPORT_KINDS = ['burndown', 'throughput', 'cfd', 'control', 'epic', 'version', 'sprint'] as const
export const ReportKind = z.enum(REPORT_KINDS)
export type ReportKind = z.infer<typeof ReportKind>

export const ReportExportInput = z
  .object({
    projectId: z.string().min(1).optional(),
    sprintId: z.string().min(1).optional(),
    epicId: z.string().min(1).optional(),
    componentId: z.string().min(1).optional(),
  })
  .strict()
export type ReportExportInput = z.infer<typeof ReportExportInput>

/** 내보내기 응답 — `csv` 는 머리줄이 있는 표다(BOM 은 화면이 파일로 만들 때 붙인다). */
export const ReportExport = z.object({ kind: ReportKind, csv: z.string() }).strict()
export type ReportExport = z.infer<typeof ReportExport>
