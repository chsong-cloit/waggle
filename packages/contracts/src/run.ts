import { z } from 'zod'

/**
 * 실행에 사람이 손대는 두 자리 — 되묻기에 답하기 · 격리 실행.
 *
 * 둘 다 **그 실행의 주인만** 한다(서버가 판정한다). 여기는 모양만 본다 —
 * `code` 없이 오면 예전에는 격리 실행기 앞에서 `undefined.slice` 로 500 이 났다.
 */

export const RunAnswerRequest = z
  .object({
    stepId: z.string().min(1).max(64),
    /** 고른 것이나 적은 것. 되묻기마다 모양이 달라 그대로 적는다. */
    value: z.unknown(),
  })
  .strict()
export type RunAnswerRequest = z.infer<typeof RunAnswerRequest>

export const RunSandboxRequest = z
  .object({ code: z.string().min(1).max(200_000) })
  .strict()
export type RunSandboxRequest = z.infer<typeof RunSandboxRequest>

/**
 * 실행 상세의 «승인 당시 원문» — `GET /api/runs/:id/grounds/:artifactId`.
 *
 * **근거 하나마다 그때와 지금을 같이 준다.** 문서는 계속 바뀌므로 지금 문서만 보여 주면
 * 그 실행이 실제로 읽은 것과 다른 것을 보게 된다(SURFACES `trace` §3.13 «당시 버전 원문 재현»).
 *
 * 화면은 `{ then, now }` 를 읽고 서버는 `{ grounds: [{ body }] }` 를 주던 때가 있었다 — 두 칸이
 * 늘 비어 있었고 아무도 몰랐다. 모양을 여기 한 곳에 두어 둘이 같은 타입을 보게 한다.
 */

/** 승인본 한 판에서 그 근거가 가리키는 글. 그때 것이든 지금 것이든 같은 모양이다. */
export const GroundVersion = z
  .object({
    snapshotId: z.string(),
    approvedAt: z.string(),
    /** 절 제목. 절을 특정하지 못한 옛 근거는 `null` — 그때는 승인본 머리를 보여 준다. */
    heading: z.string().nullable(),
    body: z.string(),
  })
  .strict()
export type GroundVersion = z.infer<typeof GroundVersion>

/**
 * 지금 판이 없는 까닭.
 *  - `doc` — 그 문서에 지금 승인본이 없다(문서가 삭제됐다).
 *  - `section` — 지금 승인본에 같은 제목의 절이 없다(절을 지웠거나 제목을 바꿨다).
 */
export const GroundNowMissing = z.enum(['doc', 'section'])
export type GroundNowMissing = z.infer<typeof GroundNowMissing>

export const GroundCompare = z
  .object({
    /** 근거(provenance) id — 실행 상세의 `artifacts[].grounds[].id` 와 같다. */
    id: z.string(),
    kind: z.string(),
    refId: z.string(),
    quote: z.string(),
    docId: z.string().nullable(),
    docTitle: z.string().nullable(),
    /**
     * 그 실행이 읽은 판. 문서 근거(`doc_section`·`doc_summary`)에만 있다.
     * 문서를 삭제하면 승인본도 함께 지워져 `null` 이 된다.
     */
    then: GroundVersion.nullable(),
    /** 그 문서의 **지금 승인본**에서 같은 자리. 그 뒤로 승인된 판이 없으면 `then` 과 같은 판이다. */
    now: GroundVersion.nullable(),
    /** 문서 근거인데 `now` 가 없을 때만 값이 있다. */
    nowMissing: GroundNowMissing.nullable(),
  })
  .strict()
export type GroundCompare = z.infer<typeof GroundCompare>

export const RunArtifactGrounds = z
  .object({
    artifactId: z.string(),
    kind: z.string(),
    grounds: z.array(GroundCompare),
  })
  .strict()
export type RunArtifactGrounds = z.infer<typeof RunArtifactGrounds>

/** 그때·지금을 대조할 수 있는 근거 종류 — 승인본을 읽은 것만이다(직접 입력·이슈에는 «승인 당시» 가 없다). */
export const DOC_GROUND_KINDS: readonly string[] = Object.freeze(['doc_section', 'doc_summary'])

/**
 * 실행이 끝난 까닭(`run.terminalReason`) 가운데 **기록 이름으로 남는 것**의 사람 말.
 *
 * 서버는 실패 사유를 두 가지로 적는다 — 사람 말 그대로(«서버가 다시 시작되어 멈췄습니다»·
 * 모델 왕복 상한 등)와 기록 이름(`llm_format` 등). 뒤의 것이 화면에 그대로 뜨면 읽는 사람이
 * 코드를 봐야 한다. 여기 없는 값은 **원문을 그대로 둔다** — 이미 사람 말이거나, 새 이름이 생긴 것이다.
 *
 * 문구는 같은 사유를 먼저 말하던 화면(에픽·이슈·보드의 AI 초안·쪼개기)의 것을 그대로 쓴다.
 * 만드는 자리: `epic-ai` · `issue-ai` · `sprint-ai` · `issue.service` · `query.service` ·
 * `skill.service` · `doc-session.service` · 세션 멈춤.
 */
export const RUN_REASON_LABEL: Readonly<Record<string, string>> = Object.freeze({
  llm_failed: 'AI 호출이 실패했습니다. 잠시 뒤 다시 시도하세요.',
  llm_error: 'AI 호출이 실패했습니다. 관리자에게 문의하세요.',
  unparsable: 'AI 답을 읽지 못했습니다. 다시 시도하세요.',
  llm_format: 'AI 답을 읽지 못했습니다. 다시 시도하세요.',
  llm_parse_error: 'AI 답을 읽지 못했습니다. 다시 시도하세요.',
  no_output: 'AI 가 답을 내지 못했습니다. 다시 시도하세요.',
  expand_again: 'AI 가 답을 내지 못했습니다. 다시 시도하세요.',
  cancelled: '사람이 이 턴을 중단했습니다.',
})

/** 실패 사유를 사람 말로 — 표에 없으면 원문 그대로. */
export function runReasonLabel(reason: string): string {
  return Object.hasOwn(RUN_REASON_LABEL, reason) ? RUN_REASON_LABEL[reason]! : reason
}
