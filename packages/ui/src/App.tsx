import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  SCREENS, SCREEN_BY_KBD, GROUP_LABEL, GROUP_ORDER,
  type ScreenId, type ScreenGroup,
} from '@/lib/screens'
import { cn } from '@/lib/cn'
import { Icon, icons } from '@/components/icon'
import { useAuth, bootstrap, logout, getMe } from '@/lib/auth'

import { Entry } from '@/screens/entry'
import { Today } from '@/screens/today'
import { Epics } from '@/screens/epics'
import { Issues } from '@/screens/issues'
import { IssueDetail } from '@/screens/issue'
import { Board } from '@/screens/board'
import { CodeSession } from '@/screens/code-session'
import { CraftSession } from '@/screens/craft-session'
import { Knowledge } from '@/screens/knowledge'
import { Skills } from '@/screens/skills'
import { Flow } from '@/screens/flow'
import { Releases } from '@/screens/releases'
import { Trace } from '@/screens/trace'
import { Admin } from '@/screens/admin'
import { ProjectSettings } from '@/screens/project-settings'
import { Calendar } from '@/screens/calendar'

/**
 * v2 셸 (T-17) — 좌측 레일 + 상단 + 표면.
 *
 * 레일은 **접으면 아이콘, 펴면 글자**다. 아이콘만 있으면 처음 쓰는 사람이
 * 무슨 메뉴인지 모르고, 글자만 있으면 좁은 화면에서 본문을 먹는다.
 * 접힘 상태는 기기에 남는다 — 매번 다시 접지 않게.
 *
 * 권한이 없는 표면은 **비활성이 아니라 부재**다(A-13.1). 회색으로 남겨
 * «있는데 못 쓴다»고 말하지 않는다.
 */
const SCREEN_COMPONENTS: Record<ScreenId, () => ReactNode> = {
  entry: Entry,
  today: Today,
  epics: Epics,
  issues: Issues,
  issue: () => <IssueDetail issueKey={new URLSearchParams(window.location.hash.split('?')[1] || '').get('key') || ''} />,
  board: Board,
  'code-session': CodeSession,
  'craft-session': CraftSession,
  knowledge: Knowledge,
  skills: Skills,
  flow: Flow,
  releases: Releases,
  trace: Trace,
  admin: Admin,
  'project-settings': ProjectSettings,
  calendar: Calendar,
}

const RAIL_KEY = 'waggle.rail.expanded'

function useRailExpanded(): [boolean, () => void] {
  const [expanded, setExpanded] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(RAIL_KEY) !== '0'
    } catch {
      return true
    }
  })
  const toggle = useCallback(() => {
    setExpanded((v) => {
      try { window.localStorage.setItem(RAIL_KEY, v ? '0' : '1') } catch { /* 저장 실패는 무시 — 이번 세션만 유지 */ }
      return !v
    })
  }, [])
  return [expanded, toggle]
}

/** `g` 다음 한 글자로 16표면 도달. 입력 중에는 가로채지 않는다. */
function useSurfaceShortcuts(onNavigate: (id: ScreenId) => void, onToggleRail: () => void) {
  const pendingG = useRef(false)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (e.key === '[') { e.preventDefault(); onToggleRail(); return }
      if (e.key === 'g') {
        pendingG.current = true
        timer.current = window.setTimeout(() => { pendingG.current = false }, 1200)
        return
      }
      if (pendingG.current) {
        const id = SCREEN_BY_KBD.get(e.key)
        if (id) {
          e.preventDefault()
          onNavigate(id)
        }
        pendingG.current = false
        if (timer.current) clearTimeout(timer.current)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onNavigate, onToggleRail])
}

/** `#/board` · `#/issue?key=WGL-1` 형태의 해시를 표면으로 읽는다. */
function screenFromHash(fallback: ScreenId): ScreenId {
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0]
  return (SCREEN_COMPONENTS as Record<string, unknown>)[raw] ? (raw as ScreenId) : fallback
}

export function App({ initialScreen = 'today' }: { initialScreen?: ScreenId } = {}) {
  const auth = useAuth()
  const [screen, setScreen] = useState<ScreenId>(() => screenFromHash(initialScreen))
  const [expanded, toggleRail] = useRailExpanded()

  /**
   * 이동은 해시를 바꾸고, 화면은 해시를 따라간다.
   * 딥링크(«그 항목 지점»)가 성립하려면 주소가 상태를 들고 있어야 한다 — R-85.
   */
  const navigate = useCallback((id: ScreenId) => {
    if (window.location.hash.replace(/^#\/?/, '').split('?')[0] !== id) {
      window.location.hash = `/${id}`
    }
    setScreen(id)
  }, [])

  useEffect(() => { void bootstrap() }, [])
  useEffect(() => {
    const onHash = () => setScreen((cur) => screenFromHash(cur))
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  useSurfaceShortcuts(navigate, toggleRail)

  // 세션 확인 중에는 로그인 화면을 깜빡이지 않는다(R-1). 카드를 렌더하지 않고 중앙 한 줄만.
  // 문구는 entry.md §5·§7 이 정한 것을 그대로 쓴다.
  if (auth.loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 bg-canvas text-ink-secondary">
        <span className="animate-w-spin size-3 flex-none rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
        <span className="text-body">세션을 확인하고 있습니다</span>
      </div>
    )
  }
  if (!auth.user) return <Entry />

  const me = getMe()
  const roleRank = { member: 0, lead: 1, admin: 2 }
  const visible = SCREENS.filter((s) => {
    if (!s.minRole) return true
    if (!me) return true
    return roleRank[me.user.role] >= roleRank[s.minRole]
  })

  const groups = GROUP_ORDER
    .map((g) => ({ group: g, items: visible.filter((s) => s.group === g) }))
    .filter((g) => g.items.length > 0)

  const Active = SCREEN_COMPONENTS[screen] ?? Today

  return (
    <div className="flex h-full w-full overflow-hidden bg-canvas text-foreground">
      <nav
        aria-label="표면"
        className={cn(
          'flex flex-none flex-col border-r border-border bg-panel transition-[width] duration-150',
          expanded ? 'w-44' : 'w-14',
        )}
      >
        <div className={cn('flex items-center gap-2 px-2 py-3', expanded ? 'pl-3' : 'justify-center')}>
          <span className="size-5 flex-none rounded-sm bg-accent" aria-hidden="true" />
          {expanded && <span className="text-body font-semibold tracking-[0.04em]">Waggle</span>}
          <button
            onClick={toggleRail}
            title={expanded ? '메뉴 접기 ([)' : '메뉴 펴기 ([)'}
            aria-expanded={expanded}
            className={cn(
              'rounded-md p-1 text-ink-secondary hover:bg-inset hover:text-foreground',
              expanded ? 'ml-auto' : 'hidden',
            )}
          >
            <Icon paths={icons.chevronRight} size={14} className={expanded ? 'rotate-180' : ''} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {groups.map((grp) => (
            <div key={grp.group} className="mb-1">
              {expanded && GROUP_LABEL[grp.group as ScreenGroup] && (
                <p className="m-0 px-2 pb-1 pt-3 text-label tracking-[0.06em] text-ink-secondary">
                  {GROUP_LABEL[grp.group as ScreenGroup]}
                </p>
              )}
              {grp.items.map((s) => {
                const on = screen === s.id
                return (
                  <button
                    key={s.id}
                    onClick={() => navigate(s.id)}
                    title={expanded ? undefined : s.label}
                    aria-current={on ? 'page' : undefined}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md transition-colors',
                      expanded ? 'px-2 py-1.5' : 'h-10 justify-center',
                      on ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset hover:text-foreground',
                    )}
                  >
                    <Icon paths={icons[s.id as keyof typeof icons] ?? icons.board} className="size-5 flex-none" />
                    {expanded && <span className="truncate text-body-sm">{s.label}</span>}
                  </button>
                )
              })}
            </div>
          ))}
        </div>

        {/* 접혔을 때의 펴기 버튼 — 접힌 상태에서도 되돌아갈 길이 보여야 한다 */}
        {!expanded && (
          <button
            onClick={toggleRail}
            title="메뉴 펴기 ([)"
            aria-expanded={false}
            className="mx-auto mb-2 rounded-md p-1.5 text-ink-secondary hover:bg-inset hover:text-foreground"
          >
            <Icon paths={icons.chevronRight} size={14} />
          </button>
        )}

        <div className={cn('border-t border-border px-2 py-2 text-label text-ink-secondary', !expanded && 'text-center')}>
          {expanded ? `${auth.user.name} · ${me?.user.role === 'admin' ? '관리자' : me?.user.role === 'lead' ? '팀장' : '팀원'}` : auth.user.name.slice(0, 1)}
        </div>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
          {/*
            상단은 «팀»까지만 말한다. 화면 이름은 각 표면이 본문 제목으로 말하고(시안 계약),
            레일의 활성 항목이 위치를 표시한다 — 셋이 같은 말을 세 번 하지 않는다.
            T-17 이 정한 상단 구성은 검색·실행·대기·보류함·내 계정이다.
          */}
          <span className="text-label font-semibold uppercase tracking-[0.08em] text-ink-secondary">
            {me?.team.name ?? ''}
          </span>
          <div className="flex-1" />
          {/*
            실행·대기·보내지 못한 변경 배지는 T-15(inbox) · T-16(SSE) · T-1B(보류함)이
            값을 주기 전까지 그리지 않는다 — 서버가 주지 않는 수치를 지어내지 않는다.
          */}
          <span className="flex items-center gap-2 rounded-full bg-inset py-1 pl-1 pr-3">
            <span
              className="flex size-5 flex-none items-center justify-center rounded-full bg-accent text-[0.625rem] font-semibold text-accent-fg"
              aria-hidden="true"
            >
              {auth.user.name.slice(0, 1)}
            </span>
            <span className="text-label text-ink-secondary">{auth.user.name}</span>
          </span>
          <button
            onClick={() => void logout()}
            className="rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
          >
            로그아웃
          </button>
        </header>

        <main className="flex min-h-0 flex-1 flex-col">
          <Active />
        </main>
      </div>
    </div>
  )
}
