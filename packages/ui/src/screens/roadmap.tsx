import { OfflineBadge } from '@/components/offline-badge'
import { SectionHeading } from '@/components/primitives'
import { color } from '@/lib/tokens'
import { statusLabel } from '@/lib/use-workflow'
import { useRoadmap, type RoadmapEpic } from '@/lib/use-roadmap'
import { CATEGORY_TONE } from '@/lib/work-item-meta'
import type { WorkflowState } from '@waggle/contracts'

/**
 * 로드맵 (FR-35) — 에픽별 진행도.
 *
 * 에픽에 날짜 축이 없으므로 시간표가 아니라 진행 막대로 그린다. 완료·진행·할 일 색은
 * 워크플로 상태 범주(StatusCategory)를 따른다 — 프로젝트가 상태 이름을 바꿔도 안 깨진다.
 */
export function Roadmap() {
  const roadmap = useRoadmap()

  return (
    <main
      aria-label="로드맵"
      className="flex flex-1 flex-col gap-[18px] overflow-auto bg-canvas px-6 pb-7 pt-[22px]"
    >
      <div className="flex flex-wrap items-end gap-3.5">
        <div>
          <h1 className="m-0 text-display">로드맵</h1>
          <p className="mb-0 mt-1 text-body-sm text-ink-secondary">
            에픽별 하위 이슈의 진행도입니다. 완료 판정은 워크플로 상태 범주를 따릅니다.
          </p>
        </div>
        {roadmap.offline && <OfflineBadge onRetry={() => void roadmap.reload()} />}
      </div>

      {roadmap.loading && <p className="m-0 text-body-sm text-ink-muted">불러오는 중…</p>}
      {roadmap.error && (
        <p className="m-0 rounded-md border border-line bg-panel px-4 py-3 text-body-sm text-danger">
          {roadmap.error}
        </p>
      )}

      {!roadmap.loading && !roadmap.error && (
        roadmap.epics.length === 0 ? (
          <p className="m-0 rounded-lg border border-line bg-panel px-4 py-6 text-center text-body-sm text-ink-secondary">
            에픽이 없습니다. 보드에서 에픽을 만들면 여기 로드맵으로 보입니다.
          </p>
        ) : (
          <div className="flex flex-col gap-2.5">
            <SectionHeading count={String(roadmap.epics.length)}>에픽</SectionHeading>
            {roadmap.epics.map((e) => (
              <EpicRow key={e.id} epic={e} states={roadmap.states} />
            ))}
          </div>
        )
      )}
    </main>
  )
}

function EpicRow({ epic, states }: { epic: RoadmapEpic; states: WorkflowState[] }) {
  const pct = epic.total > 0 ? Math.round((epic.done / epic.total) * 100) : 0
  const seg = (n: number) => `${(n / epic.total) * 100}%`

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line bg-panel px-4 py-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="font-mono text-mono-sm text-ink-muted">{epic.displayId}</span>
        <span className="text-body font-semibold text-ink">{epic.title}</span>
        <span className="rounded-full bg-inset px-2 py-0.5 text-label text-ink-secondary">
          {statusLabel(states, epic.status)}
        </span>
        <span className="ml-auto font-mono text-mono-sm text-ink-muted">
          {epic.done}/{epic.total} · {pct}%
        </span>
      </div>

      {epic.total > 0 ? (
        <div className="flex h-2 overflow-hidden rounded-full bg-inset">
          {epic.done > 0 && (
            <div style={{ width: seg(epic.done), background: color(CATEGORY_TONE.done) }} />
          )}
          {epic.inProgress > 0 && (
            <div style={{ width: seg(epic.inProgress), background: color(CATEGORY_TONE.in_progress) }} />
          )}
          {epic.todo > 0 && (
            <div style={{ width: seg(epic.todo), background: color(CATEGORY_TONE.todo) }} />
          )}
        </div>
      ) : (
        <p className="m-0 text-label text-ink-muted">하위 이슈가 없습니다.</p>
      )}

      <div className="flex flex-wrap gap-3 text-label text-ink-muted">
        <span>완료 {epic.done}</span>
        <span>진행 {epic.inProgress}</span>
        <span>할 일 {epic.todo}</span>
        {epic.points > 0 && (
          <span className="ml-auto font-mono text-mono-sm">
            {epic.donePoints}/{epic.points} pt
          </span>
        )}
      </div>
    </div>
  )
}
