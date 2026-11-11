import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { desktop } from '@waggle/contracts/desktop'
import {
  SCREENS, SCREEN_BY_KBD, GROUP_LABEL, GROUP_ORDER,
  type ScreenId, type ScreenGroup,
} from '@/lib/screens'
import { cn } from '@/lib/cn'
import { Icon, icons } from '@/components/icon'
import { ThemeSwitch } from '@/components/theme-switch'
import { SearchBox } from '@/components/search-box'
import { NotificationBell } from '@/components/notification-bell'
import { ScreenBoundary } from '@/components/screen-boundary'
import { useAuth, bootstrap, getMe } from '@/lib/auth'

import { Entry, LogoutButton } from '@/screens/entry'
import { Today } from '@/screens/today'
import { Epics } from '@/screens/epics'
import { Issues } from '@/screens/issues'
import { IssueDetail } from '@/screens/issue'
import { Board } from '@/screens/board'
import { Backlog } from '@/screens/backlog'
import { CodeSession } from '@/screens/code-session'
import { DocSession } from '@/screens/doc-session'
import { Knowledge } from '@/screens/knowledge'
import { Skills } from '@/screens/skills'
import { Flow } from '@/screens/flow'
import { Releases } from '@/screens/releases'
import { Trace } from '@/screens/trace'
import { Admin } from '@/screens/admin'
import { ProjectSettings } from '@/screens/project-settings'
import { MySettings } from '@/screens/my-settings'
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
  epics: () => <Epics initialEpicId={new URLSearchParams(window.location.hash.split('?')[1] || '').get('epic') || undefined} />,
  issues: Issues,
  issue: () => <IssueDetail issueKey={new URLSearchParams(window.location.hash.split('?')[1] || '').get('key') || ''} />,
  board: () => <Board openClose={new URLSearchParams(window.location.hash.split('?')[1] || '').get('close') === '1'} />,
  backlog: Backlog,
  'code-session': CodeSession,
  'doc-session': DocSession,
  knowledge: () => <Knowledge docId={new URLSearchParams(window.location.hash.split('?')[1] || '').get('doc') || undefined} />,
  skills: () => <Skills initialSkillId={new URLSearchParams(window.location.hash.split('?')[1] || '').get('skill') || undefined} />,
  flow: Flow,
  releases: Releases,
  trace: Trace,
  admin: Admin,
  'project-settings': () => <ProjectSettings initialTab={new URLSearchParams(window.location.hash.split('?')[1] || '').get('tab') || undefined} />,
  'my-settings': () => <MySettings section={new URLSearchParams(window.location.hash.split('?')[1] || '').get('section') || undefined} />,
  calendar: Calendar,
}

const RAIL_KEY = 'waggle.rail.expanded'

/**
 * macOS 데스크탑 창은 제목 표시줄 없이 뜬다(`titleBarStyle: 'hiddenInset'`).
 * 닫기·최소화 버튼이 **본문 위에 겹쳐** 놓이므로 화면이 그 자리를 비워야 하고,
 * 제목 표시줄이 없으니 창을 끌 곳도 화면이 직접 정해 줘야 한다.
 * 둘 다 안 하면 창을 닫을 수도 옮길 수도 없다.
 */
const isMacDesktop = desktop()?.platform === 'darwin'

/** 신호등 버튼이 차지하는 높이. 그 아래부터 레일 내용이 시작된다. */
const TRAFFIC_LIGHT_INSET = 'pt-8'

/**
 * 레일을 접으면 폭이 56px 이라 신호등(창 왼쪽에서 ~78px)이 레일을 넘어
 * 상단 바까지 걸친다. 그때만 상단 바 내용을 오른쪽으로 밀어 겹침을 없앤다.
 */
const TRAFFIC_LIGHT_CLEARANCE = 'pl-10'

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

/** `g` 다음 한 글자로 17표면 도달. 입력 중에는 가로채지 않는다. */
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
  const [hash, setHash] = useState(() => window.location.hash)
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
    const onHash = () => {
      setScreen((cur) => screenFromHash(cur))
      // 표면이 같아도 **질의 문자열이 바뀌면 다른 대상**이다(`#/issue?key=A` → `?key=B`).
      // 표면 이름만 상태로 두면 그 이동이 화면에 아무 일도 일으키지 않는다 —
      // 검색으로 이슈를 옮겨 다닐 때 앞의 이슈가 그대로 남아 있었다.
      setHash(window.location.hash)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  useSurfaceShortcuts(navigate, toggleRail)

  // 세션 확인 중에는 로그인 화면을 깜빡이지 않는다(R-1). 카드를 렌더하지 않고 중앙 한 줄만.
  // 문구는 entry.md §5·§7 이 정한 것을 그대로 쓴다.
  if (auth.loading) {
    return (
      <div className="drag-region flex h-full items-center justify-center gap-2 bg-canvas text-ink-secondary">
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
        {/* 접기·펴기 버튼은 «같은 자리»에 있다. 위에서 접었는데 아래에서 펴게 하면 다시 찾아야 한다. */}
        <div
          className={cn(
            'drag-region flex px-2 pb-3',
            isMacDesktop ? TRAFFIC_LIGHT_INSET : 'pt-3',
            expanded ? 'items-center gap-2 pl-3' : 'flex-col items-center gap-2',
          )}
        >
          <span className="size-5 flex-none rounded-sm bg-accent" aria-hidden="true" />
          {expanded && <span className="text-body font-semibold tracking-[0.04em]">Waggle</span>}
          <button
            onClick={toggleRail}
            title={expanded ? '메뉴 접기 ([)' : '메뉴 펴기 ([)'}
            aria-label={expanded ? '메뉴 접기' : '메뉴 펴기'}
            aria-expanded={expanded}
            className={cn(
              'no-drag rounded-md p-1 text-ink-secondary hover:bg-inset hover:text-foreground',
              expanded && 'ml-auto',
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
                    {/*
                      브라우저에서는 로컬 폴더를 읽을 수 없어 코딩 세션이 성립하지 않는다.
                      **들어가서 알게 하지 않는다** — 목록에서 미리 말한다. 막지는 않는다:
                      열면 이유를 한 줄로 읽을 수 있고, 그게 회색 버튼보다 낫다.
                    */}
                    {expanded && s.desktopOnly && !desktop() && (
                      <span className="ml-auto flex-none rounded-sm bg-inset px-1 text-[0.625rem] text-ink-secondary">
                        앱 전용
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          ))}
        </div>

        <div className={cn('border-t border-border px-2 py-2 text-label text-ink-secondary', !expanded && 'text-center')}>
          {expanded ? `${auth.user.name} · ${me?.user.role === 'admin' ? '관리자' : me?.user.role === 'lead' ? '팀장' : '팀원'}` : auth.user.name.slice(0, 1)}
        </div>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className={cn(
            'drag-region flex h-12 flex-none items-center gap-2 border-b border-border bg-panel pr-4',
            isMacDesktop && !expanded ? TRAFFIC_LIGHT_CLEARANCE : 'pl-4',
          )}
        >
          {/*
            상단은 «팀»까지만 말한다. 화면 이름은 각 표면이 본문 제목으로 말하고(시안 계약),
            레일의 활성 항목이 위치를 표시한다 — 셋이 같은 말을 세 번 하지 않는다.
            T-17 이 정한 상단 구성은 검색·실행·대기·보류함·내 계정이다.
          */}
          <span className="text-label font-semibold uppercase tracking-[0.08em] text-ink-secondary">
            {me?.team.name ?? ''}
          </span>
          {/*
            검색은 상단에 **상주**한다(R-7 접점 · R-8). 화면마다 다른 자리에 두면
            사람이 매번 찾아야 하고, 없는 화면에서는 못 찾는다.
          */}
          <SearchBox />
          <div className="flex-1" />
          {/*
            대기 배지는 이제 서버가 주는 값을 그린다(`GET /api/inbox`).
            예전에는 「서버가 값을 줄 때까지 안 그린다」고 적혀 있었는데, 서버는
            이미 주고 있었고 화면만 부르지 않았다 — 그 상태가 v1 의 실패와 같은 모양이었다.
          */}
          <NotificationBell />
          {/*
            테마는 «내 계정» 쪽에 둔다. 설정 그룹(프로젝트·조직 설정)은 팀장·관리자만
            보이는 조직 설정이라, 거기 두면 팀원은 자기 화면 밝기를 못 바꾼다.
          */}
          <ThemeSwitch className="no-drag" />
          <span className="no-drag flex items-center gap-2 rounded-full bg-inset py-1 pl-1 pr-3">
            <span
              className="flex size-5 flex-none items-center justify-center rounded-full bg-accent text-[0.625rem] font-semibold text-accent-fg"
              aria-hidden="true"
            >
              {auth.user.name.slice(0, 1)}
            </span>
            <span className="text-label text-ink-secondary">{auth.user.name}</span>
          </span>
          {/* 누르면 먼저 묻는다(entry 기획서 §7 확인 다이얼로그) — 창은 `entry.tsx` 가 쥔다 */}
          <LogoutButton className="no-drag rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground" />
        </header>

        {/* min-w-0 이 없으면 본문의 긴 줄이 셸 전체를 밀어내 폭이 끝없이 늘어난다 */}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/*
            표면 하나가 터져도 **창은 남는다.** 경계가 없으면 React 가 뿌리째 내려서
            빈 창이 되고, 그 증상은 「그 화면 들어가면 멈춘다」로만 보인다.
          */}
          <ScreenBoundary label={SCREENS.find((s) => s.id === screen)?.label ?? screen}>
            <Active key={hash} />
          </ScreenBoundary>
        </main>
      </div>
    </div>
  )
}
