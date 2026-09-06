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
    const err = parsed as ApiErrorResponse | null
    throw new ApiError(res.status, err ?? { code: 'unreachable', message: `요청이 실패했습니다 (${res.status})` })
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
