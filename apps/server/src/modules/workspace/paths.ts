import { SERVER_WORKSPACE_PREFIX } from '@waggle/contracts'

/**
 * 서버 작업 공간의 경로 — 코딩 세션의 작업 폴더가 이 머리말로 시작하면 사람의 앱이 아니라 작업 공간으로 간다(T-20).
 *
 * 경로는 `/waggle-workspace/<맡김 id>` 한 가지 모양이다. 그 밑의 폴더를 따로 가리키는 경로는 받지 않는다 —
 * 작업 공간 하나가 폴더 하나다. **사람은 이 경로를 승인할 수 없다**(`CodeSessionService.grantAccess` 가 거절한다):
 * 남의 작업 공간 경로를 자기 세션에 걸어 그 코드를 읽는 길이 된다.
 *
 * ⚠ 런타임 import 는 계약뿐이다 — 단위 시험이 이 파일을 바로 읽는다.
 */

const ID = /^[0-9A-Za-z]{10,40}$/

export function workspacePathOf(id: string): string {
  return `${SERVER_WORKSPACE_PREFIX}${id}`
}

/** 이 경로가 가리키는 작업 공간의 id. 서버 작업 공간의 경로가 아니면 `null`. */
export function workspaceIdOf(path: string | null | undefined): string | null {
  if (!path || !path.startsWith(SERVER_WORKSPACE_PREFIX)) return null
  const id = path.slice(SERVER_WORKSPACE_PREFIX.length).replace(/\/+$/, '')
  return ID.test(id) ? id : null
}

/**
 * 서버 작업 공간을 가리키려는 경로인가 — 모양이 틀린 것까지 잡는다(`/waggle-workspace/../x`).
 * 사람이 건 폴더를 거절할 때 쓴다: 머리말이 같으면 모양이 어떻든 받지 않는다.
 */
export function looksLikeWorkspace(path: string): boolean {
  const norm = path.trim().replace(/\/+/g, '/')
  return norm === SERVER_WORKSPACE_PREFIX.replace(/\/$/, '') || norm.startsWith(SERVER_WORKSPACE_PREFIX)
}
