import { z } from 'zod'
import { IsoDateTime, Ulid } from './common.js'

/**
 * 오류 추적 연동 — 화면 `project-settings` «오류 추적» 탭 · `issue` «오류» 절 (R-146).
 *
 * 오류 추적 도구가 알린 **오류 묶음 하나가 버그 이슈 하나**가 된다. 같은 오류가 또 나면 이슈를 새로 세우지 않고
 * 횟수와 마지막으로 난 때만 고친다. Waggle 은 도구를 부르지 않는다 — 도구가 Waggle 의 웹훅을 부른다(받기만 한다).
 */

/**
 * `sentry` — Sentry 의 내부 통합(Internal Integration) 웹훅. 본문의 HMAC 서명(`Sentry-Hook-Signature`)을 본다.
 *   **비밀 값은 Sentry 가 만든다**(통합의 Client Secret) — 사람이 그 값을 Waggle 에 넣는다.
 * `generic` — 어느 도구든 정해진 모양으로 보낸다(`x-waggle-signature: sha256=…`). **비밀 값은 Waggle 이 만들어** 한 번 보여 준다.
 *   도구가 서명을 못 하면 사이에 한 줄짜리 중계를 둔다.
 */
export const ErrorProvider = z.enum(['sentry', 'generic'])
export type ErrorProvider = z.infer<typeof ErrorProvider>

/** 오류의 수준 — 낮은 것부터. 이 아래는 받지 않는다(`minLevel`). */
export const ERROR_LEVELS = ['warning', 'error', 'fatal'] as const
export const ErrorLevel = z.enum(ERROR_LEVELS)
export type ErrorLevel = z.infer<typeof ErrorLevel>

/** 프로젝트 하나가 걸 수 있는 오류 추적 도구 수. */
export const MAX_ERROR_SOURCES = 3
/** 도구 하나가 한 시간에 세울 수 있는 새 이슈 수 — 넘으면 그 시간 동안 새 오류는 이슈가 되지 않는다. */
export const MAX_ERROR_ISSUES_PER_HOUR = 20

const Name = z.string().trim().min(1, '이름을 적으세요.').max(60)
/** 도구가 만든 서명 비밀 값(Sentry 의 Client Secret). */
const Secret = z.string().trim().min(8, '비밀 값을 확인하세요.').max(200)

export const ErrorSourceInput = z
  .object({
    provider: ErrorProvider,
    name: Name,
    minLevel: ErrorLevel.default('error'),
    /** `sentry` 는 반드시 준다(Sentry 가 만든 Client Secret). `generic` 은 주지 않는다 — Waggle 이 만든다 */
    secret: Secret.optional(),
  })
  .strict()
  .refine((v) => v.provider !== 'sentry' || !!v.secret, { path: ['secret'], message: 'Sentry 내부 통합의 Client Secret 을 넣으세요.' })
export type ErrorSourceInput = z.infer<typeof ErrorSourceInput>

/** 비밀 값 바꾸기 — `sentry` 는 새 Client Secret 을 준다. `generic` 은 비워 보내면 Waggle 이 새로 만든다. */
export const ErrorSecretInput = z.object({ secret: Secret.optional() }).strict()
export type ErrorSecretInput = z.infer<typeof ErrorSecretInput>

export const ErrorSourcePatch = z
  .object({ name: Name.optional(), minLevel: ErrorLevel.optional(), enabled: z.boolean().optional() })
  .strict()
export type ErrorSourcePatch = z.infer<typeof ErrorSourcePatch>

export const ErrorSourceView = z
  .object({
    id: Ulid,
    provider: ErrorProvider,
    name: z.string(),
    /** 도구의 웹훅 설정에 적을 길 — `/api/hooks/errors/…`. 화면이 서버 주소를 앞에 붙인다 */
    hookPath: z.string(),
    minLevel: ErrorLevel,
    /** 꺼 두면 받은 것을 버린다(연결과 이미 세운 이슈는 남는다) */
    enabled: z.boolean(),
    /** 이 도구가 세운 이슈(오류 묶음) 수 */
    groups: z.number().int().min(0),
    /** 마지막으로 웹훅이 닿은 때 */
    lastEventAt: IsoDateTime.nullable(),
    /** 마지막으로 받지 못한 사유 — 다음에 받으면 지워진다 */
    lastError: z.string().nullable(),
    createdAt: IsoDateTime,
  })
  .strict()
export type ErrorSourceView = z.infer<typeof ErrorSourceView>

/**
 * 만들 때 · 비밀 값을 바꿀 때. `hookSecret` 은 **Waggle 이 만든 값**이고 이 응답에만 있다 —
 * 사람이 넣은 값(Sentry 의 Client Secret)은 되돌려주지 않는다(`null`).
 */
export const ErrorSourceCreated = ErrorSourceView.extend({ hookSecret: z.string().nullable() }).strict()
export type ErrorSourceCreated = z.infer<typeof ErrorSourceCreated>

/** 이슈 한 장의 «오류» 절 — 이 이슈가 된 오류 묶음. */
export const IssueErrorView = z
  .object({
    id: Ulid,
    source: z.object({ name: z.string(), provider: ErrorProvider }).strict(),
    title: z.string(),
    level: ErrorLevel,
    /** 어디서 났나 — 도구가 준 그대로(함수·파일·주소) */
    culprit: z.string().nullable(),
    environment: z.string().nullable(),
    /** 도구에서 이 오류를 여는 주소 */
    url: z.string().nullable(),
    /** 도구가 알린 횟수 — 오류가 난 횟수가 아니라 **Waggle 이 받은 알림 수**다 */
    count: z.number().int().min(1),
    firstSeenAt: IsoDateTime,
    lastSeenAt: IsoDateTime,
    /** 이슈를 끝낸 뒤에 다시 난 때 — 없으면 `null` */
    regressedAt: IsoDateTime.nullable(),
  })
  .strict()
export type IssueErrorView = z.infer<typeof IssueErrorView>

export const IssueErrors = z.object({ errors: z.array(IssueErrorView) }).strict()
export type IssueErrors = z.infer<typeof IssueErrors>
