import { useSyncExternalStore, useCallback } from 'react'

/**
 * 보류함 — 오프라인 중 실패한 변이를 로컬에 보관한다.
 *
 * REUSE-AUDIT 결정 C: 서버에 `DeferredMutation` 테이블을 두지 않는다.
 * 재전송은 원래 변이 API를 그대로 호출한다.
 *
 * 앱을 껐다 켜도 남는다(localStorage). 복구되면 «재조회 후 등록» 순서로 처리한다.
 */

export interface DeferredItem {
  id: string
  /** 원래 변이 — 재전송 시 그대로 호출 */
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: string
  body?: unknown
  /** 생성 시각 — 정렬용 */
  createdAt: number
  /** 마지막 실패 사유 */
  lastError?: string
}

const STORAGE_KEY = 'waggle-deferred'

function readStorage(): DeferredItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as DeferredItem[]) : []
  } catch {
    return []
  }
}

function writeStorage(items: DeferredItem[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items))
  } catch {
    // 스토리지가 없어도 메모리로 동작
  }
}

let items: DeferredItem[] = readStorage()
const listeners = new Set<() => void>()

function emit(): void {
  writeStorage(items)
  for (const l of listeners) l()
}

/** 변이 실패 시 보류함에 추가 */
export function deferMutation(
  method: DeferredItem['method'],
  path: string,
  body?: unknown,
  lastError?: string,
): void {
  const item: DeferredItem = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    method,
    path,
    body,
    createdAt: Date.now(),
    lastError,
  }
  items = [...items, item]
  emit()
}

/** 보류 항목 제거 — 성공 시 또는 «버리기» 시 */
export function removeDeferred(id: string): void {
  items = items.filter((i) => i.id !== id)
  emit()
}

/** 보류 항목 전체 조회 */
export function getDeferred(): DeferredItem[] {
  return items
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange)
  return () => listeners.delete(onChange)
}

const SERVER_SNAPSHOT: DeferredItem[] = []

export function useDeferred(): {
  items: DeferredItem[]
  remove: (id: string) => void
} {
  const snapshot = useSyncExternalStore(subscribe, () => items, () => SERVER_SNAPSHOT)
  return {
    items: snapshot,
    remove: useCallback(removeDeferred, []),
  }
}
