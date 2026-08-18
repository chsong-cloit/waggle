import { oidcConfig } from '@/lib/oidc'

/**
 * API 클라이언트.
 *
 * 접근 토큰은 메모리에만 두고(auth 훅이 소유) 여기서는 게터로 읽는다 — 토큰이 모듈
 * 전역 변수로 굳으면 로그아웃 후에도 남는다.
 *
 * 에러는 서버가 RFC 9457 problem+json 으로 주므로 `detail` 을 그대로 사용자에게 보여준다.
 */
let accessTokenGetter: () => string | null = () => null

export function setAccessTokenGetter(getter: () => string | null): void {
  accessTokenGetter = getter
}

/** SSE 클라이언트가 매 재접속마다 최신 토큰을 읽어야 하므로 게터를 그대로 노출한다. */
export const getAccessToken = (): string | null => accessTokenGetter()

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
  /** 서버 중단·네트워크 단절은 저하 동작(NFR-4)으로 처리해야 하므로 따로 구분한다. */
  get isOffline(): boolean {
    return this.status === 0
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = accessTokenGetter()
  let res: Response
  try {
    res = await fetch(`${oidcConfig.apiUrl}${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
  } catch {
    throw new ApiError(0, '서버에 연결할 수 없습니다')
  }

  if (res.status === 204) return undefined as T
  const text = await res.text()
  const parsed = text ? (JSON.parse(text) as unknown) : null

  if (!res.ok) {
    const problem = parsed as { detail?: string; title?: string } | null
    throw new ApiError(res.status, problem?.detail ?? problem?.title ?? `요청이 실패했습니다 (${res.status})`)
  }
  return parsed as T
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body ?? {}),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body ?? {}),
  delete: <T>(path: string) => request<T>('DELETE', path),
}
