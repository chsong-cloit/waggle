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
const API_BASE = (import.meta.env?.VITE_API_BASE as string | undefined) ?? ''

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

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body ?? {}),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body ?? {}),
  delete: <T>(path: string, body?: unknown) => request<T>('DELETE', path, body),
}
