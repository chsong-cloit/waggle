import { Icon, icons } from '@/components/icon'
import { cn } from '@/lib/cn'
import { desktop } from '@waggle/contracts/desktop'
import type { Session } from '@/lib/auth'
import { SCREENS, type ScreenId } from '@/lib/screens'
import { useShellStatus } from '@/lib/use-shell-status'

/**
 * 좌측 레일 — **팀 / 개인 / 설정** 세 그룹.
 *
 * 이전 판은 '프로젝트'와 'AI · 개인'으로 갈랐는데, 그 축으로는 팀이 함께 쓰는 코딩
 * 세션·작업실이 개인 물건으로 읽히고 개인만의 자리는 없었다. 소속이 축이고 AI 는
 * 그 안의 도구다.
 *
 * macOS hiddenInset: 트래픽 라이트가 이 레일의 좌측 상단에 오버레이된다.
 */
export function NavRail({
  current,
  onNavigate,
  session,
  onSignOut,
}: {
  current: ScreenId
  onNavigate: (id: ScreenId) => void
  session: Session
  onSignOut: () => void
}) {
  const shellStatus = useShellStatus()
  const isMac = desktop()?.platform === 'darwin'

  const GROUPS: Array<{ label: string; ids: ScreenId[] }> = [
    // 팀 — 프로젝트에 속하고 구성원이 함께 보는 것.
    {
      label: '팀',
      ids: ['board', 'detail', 'issues', 'roadmap', 'releases', 'reports', 'docs', 'coding', 'workspace'],
    },
    // 개인 — 나만 보는 것. 내 AI 챗은 프로젝트 밖에 산다.
    { label: '개인', ids: ['my-chat', 'calendar', 'inbox', 'jobs'] },
    { label: '설정', ids: ['settings'] },
  ]

  const screenMap = new Map(SCREENS.map((s) => [s.id, s]))

  return (
    <nav
      aria-label="주 내비게이션"
      className={cn(
        'flex w-56 flex-none flex-col gap-px border-r border-line bg-panel px-2.5',
        isMac ? 'pt-[36px] pb-3.5' : 'py-3.5',
      )}
    >
      <div className="drag-region flex items-center gap-[9px] px-2 pb-[18px] pt-1">
        <span className="flex size-6 items-center justify-center rounded-[7px] bg-accent text-body-sm font-bold text-accent-fg">
          W
        </span>
        <span className="text-heading-sm tracking-[-0.01em]">Waggle</span>
        <span className="ml-auto text-mono-sm text-ink-muted">{shellStatus.sprintLabel}</span>
      </div>

      {GROUPS.map((group, gi) => (
        <div key={group.label} className={cn('flex flex-col gap-px', gi > 0 && 'mt-2 pt-2 border-t border-line')}>
          <span className="px-2 pb-1 pt-1 text-mono-sm font-semibold uppercase tracking-[0.04em] text-ink-muted">
            {group.label}
          </span>
          {group.ids.map((id) => {
            const screen = screenMap.get(id)
            if (!screen) return null
            const active = id === current
            return (
              <button
                key={id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => onNavigate(id)}
                className={cn(
                  'flex cursor-pointer items-center gap-[9px] rounded-md px-2 py-[7px] text-left text-body-sm transition-colors',
                  active ? 'bg-card font-semibold text-ink' : 'text-ink-secondary hover:bg-card',
                )}
              >
                <span
                  className={cn(
                    'flex size-4 flex-none items-center justify-center',
                    active ? 'text-accent' : 'text-ink-muted',
                  )}
                >
                  <Icon paths={icons[screen.icon]} size={15} />
                </span>
                <span>{screen.label}</span>
                {screen.kbd && (
                  <span className="ml-auto font-mono text-mono-sm text-ink-muted">g {screen.kbd}</span>
                )}
              </button>
            )
          })}
        </div>
      ))}

      <div className="mt-auto flex flex-col gap-2 border-t border-line px-2 pb-1 pt-3">
        <div className="flex items-center gap-2 text-label text-ink-muted">
          <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
          {shellStatus.llm}
        </div>
        <div className="flex items-center gap-2 text-label text-ink-muted">
          <span className="size-1.5 rounded-full bg-doc-team" aria-hidden="true" />
          {shellStatus.mcp}
        </div>
        <div className="flex items-center gap-2 pt-1 text-label text-ink-muted">
          <span>
            {session.name}
            {session.role === 'admin' && ' · 관리자'}
          </span>
          <button
            type="button"
            onClick={onSignOut}
            className="ml-auto cursor-pointer rounded-sm px-1.5 py-0.5 text-ink-muted transition-colors hover:bg-card hover:text-ink-secondary"
          >
            로그아웃
          </button>
        </div>
      </div>
    </nav>
  )
}
