import { useCallback, useEffect, useSyncExternalStore } from 'react'
import type { Project } from '@waggle/contracts'
import { api } from '@/lib/api'

const STORAGE_KEY = 'waggle.projectId'

/**
 * 활성 프로젝트.
 *
 * 화면마다 `projects[0]` 을 쓰면 프로젝트가 둘 이상인 순간 화면끼리 다른 프로젝트를
 * 보여준다 — 보드는 A, 문서 허브는 B 를 띄우고 사용자는 그 사실을 알 수 없다.
 * 선택은 **앱 전역 하나**이며 여기 모여 있다.
 *
 * 목록도 여기 한 번만 가져온다. 훅마다 `/api/projects` 를 부르면 화면 하나 여는 데
 * 같은 요청이 대여섯 번 나간다.
 */
interface Store {
  projects: Project[]
  projectId: string | null
  loading: boolean
}

let store: Store = { projects: [], projectId: readStored(), loading: true }
let inFlight: Promise<void> | null = null
const listeners = new Set<() => void>()

function readStored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    // 데스크톱 셸의 일부 컨텍스트에는 스토리지가 없다 — 없으면 메모리로만 동작한다.
    return null
  }
}

function emit(next: Store): void {
  store = next
  for (const l of listeners) l()
}

export function setActiveProject(id: string | null): void {
  try {
    if (id) localStorage.setItem(STORAGE_KEY, id)
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    /* 스토리지가 없어도 세션 동안은 유지된다 */
  }
  emit({ ...store, projectId: id })
}

/**
 * 목록을 한 번만 가져온다. 저장된 id 가 목록에 없으면(권한 해제·삭제) 첫 프로젝트로
 * 조용히 되돌린다 — 없는 프로젝트를 계속 조회하면 모든 화면이 403 으로 덮인다.
 */
export function loadProjects(force = false): Promise<void> {
  if (inFlight && !force) return inFlight
  inFlight = (async () => {
    try {
      const projects = await api.get<Project[]>('/api/projects')
      const valid = projects.some((p) => p.id === store.projectId)
      const projectId = valid ? store.projectId : (projects[0]?.id ?? null)
      if (projectId !== store.projectId && projectId) {
        try {
          localStorage.setItem(STORAGE_KEY, projectId)
        } catch {
          /* noop */
        }
      }
      emit({ projects, projectId, loading: false })
    } catch {
      // 목록을 못 읽어도 저장된 선택은 유지한다 — 오프라인에서 화면이 통째로 비지 않는다.
      emit({ ...store, loading: false })
    } finally {
      inFlight = null
    }
  })()
  return inFlight
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange)
  return () => listeners.delete(onChange)
}

const SERVER_SNAPSHOT: Store = { projects: [], projectId: null, loading: true }

export function useProjects() {
  const snapshot = useSyncExternalStore(subscribe, () => store, () => SERVER_SNAPSHOT)

  useEffect(() => {
    if (snapshot.loading) void loadProjects()
  }, [snapshot.loading])

  const reload = useCallback(() => loadProjects(true), [])
  return { ...snapshot, reload, select: setActiveProject }
}

/** 활성 프로젝트 id 만 필요한 곳에서 쓴다. */
export function useActiveProjectId(): string | null {
  return useProjects().projectId
}
