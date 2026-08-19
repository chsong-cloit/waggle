import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { NavRail } from '@/components/nav-rail'
import { TopBar } from '@/components/top-bar'
import { useSession, type Session } from '@/lib/auth'
import { SCREEN_BY_KBD, type ScreenId } from '@/lib/screens'
import { Login } from '@/screens/login'
import { SprintBoard } from '@/screens/sprint-board'
import { Issues } from '@/screens/issues'
import { WorkItemDetail } from '@/screens/work-item-detail'
import { DocHub } from '@/screens/doc-hub'
import { Coding } from '@/screens/coding'
import { Workspace } from '@/screens/workspace'
import { MyChat } from '@/screens/my-chat'
import { Calendar } from '@/screens/calendar'
import { Inbox } from '@/screens/inbox'
import { JobCenter } from '@/screens/job-center'
import { Reports } from '@/screens/reports'
import { Releases } from '@/screens/releases'
import { Roadmap } from '@/screens/roadmap'
import { Settings } from '@/screens/settings'

/**
 * UX-DR18 키보드 완주성: `g` 다음에 서피스 키를 눌러 이동한다(`g b/d/w/c/n/j`).
 * 시퀀스는 1.2초 안에 완성해야 하고, 입력 필드에 포커스가 있을 때는 가로채지 않는다.
 */
function useSurfaceShortcuts(onNavigate: (id: ScreenId) => void) {
  const pendingG = useRef(false)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    const isTyping = (el: EventTarget | null) =>
      el instanceof HTMLElement &&
      (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return

      if (pendingG.current) {
        const target = SCREEN_BY_KBD.get(e.key.toLowerCase())
        pendingG.current = false
        window.clearTimeout(timer.current)
        if (target) {
          e.preventDefault()
          onNavigate(target)
        }
        return
      }

      if (e.key.toLowerCase() === 'g') {
        pendingG.current = true
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => {
          pendingG.current = false
        }, 1200)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.clearTimeout(timer.current)
    }
  }, [onNavigate])
}

type ViewContext = { navigate: (id: ScreenId) => void; session: Session }

/**
 * 화면 컴포넌트 표.
 *
 * 값은 **컴포넌트**이고 반드시 `<Screen ... />` 로 렌더해야 한다 —
 * `SCREEN_VIEWS[screen](ctx)` 처럼 호출하면 화면의 훅이 App 의 훅 목록에 섞여 들어가고,
 * 훅 개수가 다른 화면으로 전환하는 순간 "Hooks 순서가 바뀌었다"로 앱 전체가 죽는다.
 * 화면마다 훅 수가 같을 리 없으므로 이것은 우연히 살아 있던 버그였다.
 */
const SCREEN_VIEWS: Record<ScreenId, (ctx: ViewContext) => ReactNode> = {
  board: ({ navigate }) => <SprintBoard onNavigate={navigate} />,
  detail: () => <WorkItemDetail />,
  issues: ({ navigate }) => <Issues onNavigate={navigate} />,
  docs: ({ session }) => <DocHub session={session} />,
  coding: () => <Coding />,
  workspace: () => <Workspace />,
  'my-chat': () => <MyChat />,
  calendar: () => <Calendar />,
  inbox: ({ navigate }) => <Inbox onNavigate={navigate} />,
  jobs: () => <JobCenter />,
  reports: () => <Reports />,
  releases: () => <Releases />,
  roadmap: ({ navigate }) => <Roadmap onNavigate={navigate} />,
  settings: ({ session }) => <Settings session={session} />,
}

export default function App() {
  const [screen, setScreen] = useState<ScreenId>('board')
  const navigate = useCallback((id: ScreenId) => setScreen(id), [])
  const { session, pending, error, signIn, signOut } = useSession()
  const [booted, setBooted] = useState(false)
  useSurfaceShortcuts(navigate)

  // 부팅 중(콜백 교환·세션 복원)에는 로그인 화면을 깜빡이지 않는다.
  useEffect(() => {
    if (!pending) setBooted(true)
  }, [pending])

  if (!booted && !session) {
    return (
      <div className="drag-region flex min-h-screen items-center justify-center bg-canvas text-label text-ink-muted">
        세션을 확인하고 있습니다
      </div>
    )
  }

  if (!session) return <Login onSignIn={signIn} pending={pending} error={error} />

  const Screen = SCREEN_VIEWS[screen]

  return (
    <div className="flex h-screen overflow-hidden bg-canvas text-ink">
      <NavRail current={screen} onNavigate={navigate} session={session} onSignOut={signOut} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onNavigate={navigate} session={session} />
        <div className="flex min-h-0 flex-1 flex-col">
          <Screen navigate={navigate} session={session} />
        </div>
      </div>
    </div>
  )
}
