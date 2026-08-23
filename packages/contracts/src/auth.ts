import { z } from 'zod'
import { ApiError, IsoDateTime, User, Ulid } from './common.js'

/**
 * 로그인 — 화면 `entry` (R-1 · R-2).
 *
 * 서버 주소·팀·AI·모델·계정은 **서버 구축 시점에 정해져** 배포된다.
 * 그래서 이 계약에는 그것들을 설정하는 요청이 하나도 없다.
 */

export const LoginRequest = z.object({ loginId: z.string().min(1), password: z.string().min(1) }).strict()
export type LoginRequest = z.infer<typeof LoginRequest>

/**
 * 착지 판정은 **서버가 한다**. 분기는 둘뿐이다 —
 * 복귀 대상이 있으면 그 화면, 없으면 홈.
 * 팀 구성 여부 분기는 없다(구축 시점에 이미 구성).
 */
export const Landing = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('home') }).strict(),
  z.object({ kind: z.literal('return'), to: z.string().min(1) }).strict(),
])
export type Landing = z.infer<typeof Landing>

export const LoginResponse = z
  .object({ token: z.string().min(1), expiresAt: IsoDateTime, user: User, landing: Landing })
  .strict()
export type LoginResponse = z.infer<typeof LoginResponse>

export const LoginError = ApiError.extend({
  code: z.enum(['invalid_credentials', 'account_disabled', 'validation_failed']),
})

/**
 * 부팅 시 세션 확인. 유효하면 **로그인 화면을 렌더하지 않는다** — 깜빡임 금지(R-1).
 */
export const MeResponse = z
  .object({
    user: User,
    team: z.object({ id: Ulid, name: z.string().min(1) }).strict(),
    /** 서버가 AI 에 붙었는가. 앱은 이것을 **고치지 못한다** — 배너만 띄운다(R-6). */
    aiConnected: z.boolean(),
    /** 레일에서 무엇을 숨길지의 근거. 권한 스킴(R-22)의 투영. */
    permissions: z.array(z.string().min(1)),
    /** 전원 자동 참여. 고르는 절차가 없어 서버가 그냥 내려준다. */
    projectId: Ulid,
  })
  .strict()
export type MeResponse = z.infer<typeof MeResponse>
