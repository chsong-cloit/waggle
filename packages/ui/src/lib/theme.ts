import { useSyncExternalStore } from 'react'
import { api, getAccessToken } from '@/lib/api'

/**
 * 테마 선택 — 시스템 / 라이트 / 다크.
 *
 * 첫 페인트 «전»의 클래스 부착은 `public/theme-init.js` 가 맡는다(CSP 때문에 인라인
 * 스크립트를 못 쓴다). 이 모듈은 그 뒤의 «바꾸기»만 맡는다 — 두 곳이 같은 키·같은
 * 규칙을 쓰므로, 한쪽을 고치면 반드시 다른 쪽도 고쳐야 한다.
 *
 * 화면에 스위치가 둘 이상 뜰 수 있어(앱 상단 바 + 시안 프리뷰 하단 바) 값은 컴포넌트
 * state 가 아니라 모듈 스토어에 둔다. 각자 useState 를 들면 한쪽을 눌렀을 때 다른 쪽
 * 표시가 옛 값에 머문다.
 */
export type ThemeChoice = 'system' | 'light' | 'dark'

/** `public/theme-init.js` 와 **같은 값**이어야 한다. */
const THEME_KEY = 'waggle-theme'

const DARK_QUERY = '(prefers-color-scheme: dark)'

function isChoice(v: unknown): v is ThemeChoice {
  return v === 'system' || v === 'light' || v === 'dark'
}

function darkQuery(): MediaQueryList | undefined {
  return window.matchMedia?.(DARK_QUERY)
}

export function systemPrefersDark(): boolean {
  return darkQuery()?.matches ?? false
}

/** «시스템» 이 지금 어느 쪽으로 풀리는지. */
export function resolveTheme(choice: ThemeChoice): 'light' | 'dark' {
  return choice === 'system' ? (systemPrefersDark() ? 'dark' : 'light') : choice
}

function paint(choice: ThemeChoice): void {
  document.documentElement.classList.toggle('dark', resolveTheme(choice) === 'dark')
}

/* ── 모듈 스토어 ──────────────────────────────────────── */

const listeners = new Set<() => void>()

/** null 이면 아직 안 읽음. 한 번 읽고 캐시한다 — useSyncExternalStore 는 안정된 값을 요구한다. */
let current: ThemeChoice | null = null

function snapshot(): ThemeChoice {
  if (current === null) {
    let stored: string | null = null
    try {
      stored = window.localStorage.getItem(THEME_KEY)
    } catch {
      /* 저장소가 막힌 환경 — 시스템 설정을 따른다 */
    }
    current = isChoice(stored) ? stored : 'system'
  }
  return current
}

/**
 * @param persist 서버에도 남길 것인가. 기본은 «남긴다».
 *
 * **왜 서버에도 남기나** — 이 값은 사람 것이지 브라우저 것이 아니다. 회사 PC 에서
 * 어둡게 해 뒀는데 노트북에서 다시 밝게 뜨면, 사람은 설정이 안 먹었다고 읽는다.
 *
 * **그런데 `localStorage` 도 계속 쓴다.** 첫 페인트 «전»에 칠하는 것은
 * `public/theme-init.js` 이고, 그때는 아직 서버에 물어볼 수 없다. 서버 값은 부팅
 * 응답으로 와서 로컬을 덮는다(`bootstrap`).
 *
 * 서버 저장은 **실패해도 조용히 넘어간다.** 테마는 편의 설정이라, 저장에 실패했다고
 * 방금 칠한 화면을 되돌리면 그게 더 이상하다.
 */
export function setTheme(next: ThemeChoice, persist = true): void {
  try {
    window.localStorage.setItem(THEME_KEY, next)
  } catch {
    /* 저장 실패는 무시 — 이번 세션만 유지된다 */
  }
  current = next
  paint(next)
  for (const notify of listeners) notify()

  // 로그인 전(로그인 화면·시안 프리뷰)에는 남길 곳이 없다.
  if (persist && getAccessToken()) {
    void api.patch('/api/me/preferences', { theme: next }).catch(() => undefined)
  }
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange)

  // 「시스템」일 때만 OS 를 따라간다. 명시적으로 고른 값은 OS 가 바뀌어도 안 흔들린다.
  const mq = darkQuery()
  const onSystemChange = () => {
    if (snapshot() !== 'system') return
    paint('system')
    onChange()
  }
  mq?.addEventListener('change', onSystemChange)

  return () => {
    listeners.delete(onChange)
    mq?.removeEventListener('change', onSystemChange)
  }
}

export function useTheme(): [ThemeChoice, (next: ThemeChoice) => void] {
  return [useSyncExternalStore(subscribe, snapshot), setTheme]
}
