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
    /**
     * 나에게만 적용되는 값. **부팅 응답에 같이 실어 준다.**
     *
     * 따로 `GET /api/me/preferences` 를 두면 내 설정 화면이 열릴 때마다 한 번 더
     * 물어야 하고, 그 사이 화면은 기본값을 그렸다가 다시 그린다 — 깜빡인다(R-1).
     */
    preferences: z
      .object({
        theme: z.enum(['system', 'light', 'dark']),
        /** 「지금 보고 있는 중」을 남에게 알리지 않는다. */
        presenceOptOut: z.boolean(),
      })
      .strict(),
  })
  .strict()
export type MeResponse = z.infer<typeof MeResponse>

/* ── 팀 계정 관리 ────────────────────────────────────────
 *
 * A-18 은 계정을 «서버 구축 시점에 발급해서 배포한다» 고 정하면서 **발급하는 수단을
 * 만들지 않았다.** 그래서 시드가 만드는 3명이 전부였고, 네 번째 사람을 넣을 길이
 * 앱에도 API 에도 없었다. 관리자가 화면에서 하는 일로 되돌린다.
 */

export const MemberRole = z.enum(['admin', 'lead', 'member'])
export type MemberRole = z.infer<typeof MemberRole>

export const CreateMemberRequest = z
  .object({
    /** 로그인 아이디. 사람이 타이핑하는 값이라 좁게 받는다. */
    loginId: z
      .string()
      .min(2, '아이디는 2자 이상이어야 합니다.')
      .max(40)
      .regex(/^[a-z0-9._-]+$/, '아이디는 영소문자, 숫자, . _ - 만 쓸 수 있습니다.'),
    name: z.string().min(1, '이름을 입력해 주세요.').max(40),
    role: MemberRole.default('member'),
    /** 비우면 서버가 만들어서 **한 번만** 돌려준다. */
    password: z.string().min(8, '비밀번호는 8자 이상이어야 합니다.').max(200).optional(),
  })
  .strict()
export type CreateMemberRequest = z.infer<typeof CreateMemberRequest>

export const UpdateMemberRequest = z
  .object({
    name: z.string().min(1).max(40).optional(),
    role: MemberRole.optional(),
    /** 끄면 로그인할 수 없다. **지우지는 않는다** — 과거 담당이 누구였는지 남아야 한다. */
    active: z.boolean().optional(),
  })
  .strict()
export type UpdateMemberRequest = z.infer<typeof UpdateMemberRequest>

/**
 * 내 비밀번호 바꾸기.
 *
 * 있어야 하는데 없었다 — 발급받은 비밀번호를 **영원히 그 값으로 쓰게** 되어 있었다.
 * 관리자의 재발급은 서버가 만든 값을 받는 것이지 본인이 정하는 게 아니고,
 * 무엇보다 남이 내 비밀번호를 아는 상태가 기본값이면 안 된다.
 *
 * 지금 비밀번호를 함께 받는다. 세션 토큰만으로 바꾸게 두면, 자리를 비운 사이
 * 열린 화면을 만진 사람이 계정을 통째로 가져간다.
 */
export const ChangePasswordRequest = z
  .object({
    current: z.string().min(1, '지금 비밀번호를 입력해 주세요.'),
    next: z.string().min(8, '새 비밀번호는 8자 이상이어야 합니다.').max(200),
  })
  .strict()
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequest>
