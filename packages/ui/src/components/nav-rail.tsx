import { Icon, icons } from '@/components/icon'
import { cn } from '@/lib/cn'
import type { Session } from '@/lib/auth'
import { SCREENS, type ScreenId } from '@/lib/screens'
import { useShellStatus } from '@/lib/use-shell-status'

/**
 * 좌측 글로벌 내비게이션 레일 (EXPERIENCE.md Information Architecture).
 * 8 서피스 + 하단 상시 상태(사내 LLM · MCP 연결) + 세션.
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
  return (
    <nav
      aria-label="주 내비게이션"
      className="flex w-56 flex-none flex-col gap-px border-r border-line bg-panel px-2.5 py-3.5"
    >
      <div className="flex items-center gap-[9px] px-2 pb-[18px] pt-1">
        <span className="flex size-6 items-center justify-center rounded-[7px] bg-accent text-body-sm font-bold text-accent-fg">
          W
        </span>
        <span className="text-heading-sm tracking-[-0.01em]">Waggle</span>
        <span className="ml-auto text-mono-sm text-ink-muted">{shellStatus.sprintLabel}</span>
      </div>

      {SCREENS.map((screen) => {
        const active = screen.id === current
        return (
          <button
            key={screen.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => onNavigate(screen.id)}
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
