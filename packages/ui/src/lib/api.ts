/**
 * v2 API 클라이언트.
 *
 * 서버 주소는 배포 형상에 고정된다(A-18). 개발에서는 Vite 프록시 / Electron config를 탄다.
 * 토큰은 메모리에만 두고 auth 훅이 소유한다.
 *
 * 에러는 v2 `ApiError` 형식(`code` + `message` + `detail`)을 따른다.
 * 화면은 `code`로 분기하고 `message`를 그대로 표시한다.
 */

/** 개발 모드에서는 빈 문자열로 Vite 프록시를 타고, 프로덕션에서는 배포 형상이 채운다. */
export const API_BASE = (import.meta.env?.VITE_API_BASE as string | undefined) ?? ''

let accessTokenGetter: () => string | null = () => null

export function setAccessTokenGetter(getter: () => string | null): void {
  accessTokenGetter = getter
}

export const getAccessToken = (): string | null => accessTokenGetter()

/**
 * **세션이 끝났다**는 응답(`401 session_expired`)을 받았을 때 부를 곳 — auth 가 꽂는다.
 *
 * 예전에는 401 을 받은 화면이 각자 자기 오류로만 다뤘고, 로그인 화면으로 가는 길이
 * 부팅 때 한 번뿐이었다. 쓰다가 만료된 사람은 화면마다 실패만 보고 다시 로그인하라는 말을
 * 못 들었다(entry §2 「임의 화면에서 세션 만료 → 401 응답 → 자동」). 여기서 한 번에 받는다.
 *
 * 받은 요청이 실어 보낸 **토큰을 같이 넘긴다.** 그 사이 다른 계정으로 다시 로그인했으면
 * 앞 세션의 늦은 401 이 새 세션을 끊지 않게, 받는 쪽이 지금 토큰과 견준다.
 */
let sessionExpiredHandler: (token: string, err: ApiError) => void = () => {}

export function setSessionExpiredHandler(handler: (token: string, err: ApiError) => void): void {
  sessionExpiredHandler = handler
}

/** 이 토큰으로 보낸 요청이 `session_expired` 를 받았다. 스트림(`stream.ts`)도 이 길로 알린다. */
export function reportSessionExpired(token: string | null, err: ApiError): void {
  if (token && err.status === 401 && err.code === 'session_expired') sessionExpiredHandler(token, err)
}

export interface ApiErrorResponse {
  code: string
  message: string
  detail?: unknown
}

export class ApiError extends Error {
  readonly code: string
  readonly detail?: unknown
  constructor(
    readonly status: number,
    body: ApiErrorResponse,
  ) {
    super(body.message)
    this.code = body.code
    this.detail = body.detail
  }
  /** 서버 중단·네트워크 단절 — 저하 동작으로 처리한다. */
  get isOffline(): boolean {
    return this.status === 0
  }

  /**
   * 사람에게 보여 줄 문장.
   *
   * `message` 는 **코드별 카탈로그 문구**라 「입력을 확인해 주세요」처럼 뭉뚱그려진다.
   * 서버가 구체적 사정을 `detail` 문자열로 보냈으면 그쪽이 더 쓸모 있다 —
   * 「진행 중인 스프린트는 지울 수 없습니다」가 「입력을 확인해 주세요」보다 낫다.
   */
  get text(): string {
    return typeof this.detail === 'string' && this.detail.trim() ? this.detail : this.message
  }
}

/**
 * 잡은 오류를 사람에게 보일 문장으로 꺼낸다 — `ApiError` 면 `text`(서버가 적은 사정 `detail` 이 있으면 그것),
 * 아니면 `Error.message`.
 *
 * `(e as ApiError).message` 로 꺼내면 카탈로그에 없는 코드(`no_version` 등)는 «알 수 없는 오류입니다.» 로,
 * 있는 코드도 «입력을 확인해 주세요.» 로 뭉개진다. 또 `ApiError` 가 아닌 것(응답 해석 실패)에 `.text` 를 쓰면
 * 빈 줄이 된다 — 그래서 한 곳에서 가른다.
 */
export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.text
  if (e instanceof Error && e.message) return e.message
  return String(e)
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = accessTokenGetter()
  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
  } catch {
    throw new ApiError(0, { code: 'unreachable', message: '서버에 연결할 수 없습니다' })
  }

  if (res.status === 204) return undefined as T
  const text = await res.text()
  const parsed = text ? (JSON.parse(text) as unknown) : null

  if (!res.ok) {
    const body = parsed as ApiErrorResponse | null
    const err = new ApiError(res.status, body ?? { code: 'unreachable', message: `요청이 실패했습니다 (${res.status})` })
    // 부른 화면에는 그대로 던진다 — 로그인 화면으로 넘어가는 것과 별개로 자기 진행을 멈춰야 한다.
    reportSessionExpired(token, err)
    throw err
  }
  return parsed as T
}

/**
 * 인증이 필요한 파일을 **그릴 수 있는 주소**로 바꾼다.
 *
 * `<img src="/api/...">` 는 헤더를 못 실어서 401 로 끝난다. 토큰을 주소에 붙이면
 * 프록시 로그·이력에 남는다 — 스트림에서 `EventSource` 를 버린 것과 같은 이유다.
 * 그래서 여기서 한 번 받아 `blob:` 주소로 바꾼다.
 *
 * **다 쓰면 `URL.revokeObjectURL` 로 놓아야 한다.** 안 놓으면 탭을 닫을 때까지
 * 그림이 메모리에 남는다.
 */
export async function blobUrl(path: string): Promise<string> {
  const token = accessTokenGetter()
  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    })
  } catch {
    throw new ApiError(0, { code: 'unreachable', message: '서버에 연결할 수 없습니다' })
  }
  if (!res.ok) {
    if (res.status === 401) {
      const body = (await res.json().catch(() => null)) as ApiErrorResponse | null
      if (body?.code) reportSessionExpired(token, new ApiError(401, body))
    }
    throw new ApiError(res.status, { code: 'target_gone', message: '파일을 가져오지 못했습니다.' })
  }
  return URL.createObjectURL(await res.blob())
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body ?? {}),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body ?? {}),
  delete: <T>(path: string, body?: unknown) => request<T>('DELETE', path, body),
}

/**
 * 문서 세션 이름 바꾸기 — `PATCH /api/doc-sessions/:id` `{ title }` → `{ id, title }`.
 * 머리줄의 세션 이름을 눌러 고칠 때 부른다. (코딩 세션은 설정 PATCH `/api/sessions/:id` 를 같이 쓴다.)
 */
export function renameDocSession(id: string, title: string): Promise<{ id: string; title: string }> {
  return api.patch<{ id: string; title: string }>(`/api/doc-sessions/${id}`, { title })
}

/**
 * 검토 요청 취소 — `POST /api/docs/:id/withdraw` → `{ id, state }`.
 * 검토를 요청한 사람만 · 검토 중일 때만 된다(아니면 422). 문서는 요청 전 상태(승인본이 있으면 팀 문서,
 * 없으면 개인 문서)로 돌아가고, 승인자의 «나를 기다리는 것» 에서 그 항목이 빠진다.
 */
export function withdrawDocReview(id: string): Promise<{ id: string; state: 'personal' | 'team' }> {
  return api.post<{ id: string; state: 'personal' | 'team' }>(`/api/docs/${id}/withdraw`)
}
