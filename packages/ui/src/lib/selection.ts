import { useSyncExternalStore } from 'react'

/**
 * 화면 간 선택 상태.
 *
 * 라우터가 없는 단일 페이지 셸이라 "보드에서 카드를 눌러 상세로 간다"를 표현할 곳이
 * 없다. 전역 상태 라이브러리를 들이는 대신 모듈 스코프 스토어 하나를 둔다 — 필요한
 * 것은 값 하나와 구독뿐이고, 나중에 실제 라우터를 넣을 때 이 파일만 지우면 된다.
 */
let selectedWorkItemId: string | null = null
const listeners = new Set<() => void>()

export function selectWorkItem(id: string | null): void {
  selectedWorkItemId = id
  for (const l of listeners) l()
}

export function useSelectedWorkItem(): string | null {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange)
      return () => listeners.delete(onChange)
    },
    () => selectedWorkItemId,
    () => null,
  )
}
