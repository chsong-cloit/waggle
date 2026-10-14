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
