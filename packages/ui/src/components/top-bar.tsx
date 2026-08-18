import { Icon, icons } from '@/components/icon'
import { Avatar, Kbd } from '@/components/primitives'
import { cn } from '@/lib/cn'
import { useProjects } from '@/lib/project'
import { useShellStatus } from '@/lib/use-shell-status'
import { desktop } from '@waggle/contracts/desktop'
import type { Session } from '@/lib/auth'
import type { ScreenId } from '@/lib/screens'

/**
 * 상단 바 — 전역 검색 · 잡 인디케이터 · 노티 벨.
 *
 * 무간섭 원칙(UX-DR15): 잡 시작 시 화면 전환·모달·전면 스피너를 띄우지 않는다.
 * **잡 인디케이터 카운트가 늘어나는 것이 유일한 전역 신호**이고, 완료도 포커스를 훔치지 않는다.
 *
 * macOS hiddenInset 타이틀바: 이 바 전체가 창 드래그 영역이다. 인터랙티브 요소(검색·셀렉트·버튼)는
 * no-drag 예외로 처리한다.
 */
export function TopBar({
  onNavigate,
  session,
}: {
  onNavigate: (id: ScreenId) => void
  session: Session
}) {
  const shellStatus = useShellStatus()
  const { projects, projectId, select } = useProjects()
  const isMac = desktop()?.platform === 'darwin'

  return (
    <div
      className={cn(
        'flex h-13 flex-none items-center gap-3 border-b border-line bg-canvas px-5',
        isMac && 'drag-region',
      )}
    >
      <div className="no-drag flex max-w-[420px] flex-1 items-center gap-2 rounded-md border border-line bg-panel px-2.5 py-1.5 text-body-sm text-ink-muted">
        <Icon paths={icons.search} size={14} />
        작업 · 문서 검색
        <span className="ml-auto">
          <Kbd>/</Kbd>
        </span>
      </div>

      <div className="flex-1" />

      {/*
        프로젝트 전환은 **앱 전역 하나**다(lib/project). 화면마다 첫 프로젝트를 고르면
        보드는 A, 문서 허브는 B 를 띄우고 사용자는 그 사실을 알 수 없다.
        프로젝트가 하나뿐이면 고를 것이 없으므로 렌더하지 않는다.
      */}
      {projects.length > 1 && (
        <select
          aria-label="프로젝트 선택"
          value={projectId ?? ''}
          onChange={(e) => select(e.target.value)}
          className="no-drag max-w-[180px] rounded-md border border-line bg-panel px-2 py-1 text-label text-ink-secondary"
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.key} · {p.name}
            </option>
          ))}
        </select>
      )}

      <button
        type="button"
        onClick={() => onNavigate('jobs')}
        className="no-drag inline-flex cursor-pointer items-center gap-[7px] rounded-full bg-running-surface px-[11px] py-1 text-label font-medium text-running"
      >
        <span
          className="animate-w-spin size-[9px] rounded-full border-2 border-current border-t-transparent"
          aria-hidden="true"
        />
        잡 {shellStatus.runningJobs}
      </button>

      <button
        type="button"
        onClick={() => onNavigate('inbox')}
        aria-label={`알림, 미읽음 ${shellStatus.unreadNotifications}건`}
        className="no-drag relative flex size-8 cursor-pointer items-center justify-center rounded-md border border-line text-ink-muted transition-colors hover:bg-panel"
      >
        <Icon paths={icons.inbox} size={15} />
        <span className="absolute -right-1.5 -top-1.5 rounded-full bg-accent px-[5px] text-mono-sm font-semibold leading-[15px] text-accent-fg">
          {shellStatus.unreadNotifications}
        </span>
      </button>

      <Avatar initial={session.initial} size={28} />
    </div>
  )
}
