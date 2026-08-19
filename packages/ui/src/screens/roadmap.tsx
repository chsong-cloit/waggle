import { useState } from 'react'
import { Button } from '@/components/button'
import { OfflineBadge } from '@/components/offline-badge'
import { SectionHeading } from '@/components/primitives'
import { selectWorkItem } from '@/lib/selection'
import { color } from '@/lib/tokens'
import { statusLabel } from '@/lib/use-workflow'
import { useMyPermissions } from '@/lib/use-permissions'
import { useRoadmap, type RoadmapEpic } from '@/lib/use-roadmap'
import { CATEGORY_TONE } from '@/lib/work-item-meta'
import type { ScreenId } from '@/lib/screens'
import type { WorkItem, WorkflowState } from '@waggle/contracts'

/**
 * 로드맵 (FR-35) — 에픽별 진행도.
 *
 * 에픽에 날짜 축이 없으므로 시간표가 아니라 진행 막대로 그린다. 완료·진행·할 일 색은
 * 워크플로 상태 범주(StatusCategory)를 따른다 — 프로젝트가 상태 이름을 바꿔도 안 깨진다.
 *
 * **에픽 생성도 여기서 한다**(FR-6). 보드·백로그의 인라인 추가는 표준 레벨만 담고
 * 하위 태스크는 부모 상세에서만 생기므로, 에픽을 만들 자리는 에픽만 다루는 이 화면이다.
 */
export function Roadmap({ onNavigate }: { onNavigate: (id: ScreenId) => void }) {
  const roadmap = useRoadmap()
  const perms = useMyPermissions()
  const canCreate = perms.can('item_create')
  const [creating, setCreating] = useState(false)

  /** 만든 에픽에 이슈를 달려면 상세로 가야 한다 — 목록에서 바로 열리게 둔다. */
  const openEpic = (id: string) => {
    selectWorkItem(id)
    onNavigate('detail')
  }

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
        {canCreate && !creating && (
          <Button variant="primary" size="sm" className="ml-auto" onClick={() => setCreating(true)}>
            새 에픽
          </Button>
        )}
      </div>

      {creating && (
        <EpicCreateForm onCreate={roadmap.create} onCancel={() => setCreating(false)} />
      )}

      {roadmap.loading && <p className="m-0 text-body-sm text-ink-muted">불러오는 중…</p>}
      {roadmap.error && (
        <p className="m-0 rounded-md border border-line bg-panel px-4 py-3 text-body-sm text-danger">
          {roadmap.error}
        </p>
      )}

      {!roadmap.loading && !roadmap.error && (
        roadmap.epics.length === 0 ? (
          <p className="m-0 rounded-lg border border-line bg-panel px-4 py-6 text-center text-body-sm text-ink-secondary">
            {canCreate
              ? '에픽이 없습니다. «새 에픽» 으로 만들면 여기에 진행도가 쌓입니다.'
              : '에픽이 없습니다.'}
          </p>
        ) : (
          <div className="flex flex-col gap-2.5">
            <SectionHeading count={String(roadmap.epics.length)}>에픽</SectionHeading>
            {roadmap.epics.map((e) => (
              <EpicRow key={e.id} epic={e} states={roadmap.states} onOpen={() => openEpic(e.id)} />
            ))}
          </div>
        )
      )}
    </main>
  )
}

function EpicRow({
  epic,
  states,
  onOpen,
}: {
  epic: RoadmapEpic
  states: WorkflowState[]
  onOpen: () => void
}) {
  const pct = epic.total > 0 ? Math.round((epic.done / epic.total) * 100) : 0
  const seg = (n: number) => `${(n / epic.total) * 100}%`

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line bg-panel px-4 py-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="font-mono text-mono-sm text-ink-muted">{epic.displayId}</span>
        <button
          type="button"
          onClick={onOpen}
          className="cursor-pointer text-left text-body font-semibold text-ink hover:text-accent"
        >
          {epic.title}
        </button>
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

/**
 * 에픽 생성 폼.
 *
 * 제목 하나만 받는다 — 나머지(설명·담당자·상태)는 상세에서 채우는 편이 빠르고, 여기서 폼을
 * 키우면 «새 에픽» 이 모달처럼 무거워져 아무도 안 쓰게 된다(보드 인라인 추가와 같은 이유).
 * 생성 실패(권한·오프라인)는 폼 자리에 그대로 표시한다 — 목록을 흔들지 않는다.
 */
function EpicCreateForm({
  onCreate,
  onCancel,
}: {
  onCreate: (title: string) => Promise<WorkItem | null>
  onCancel: () => void
}) {
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const t = title.trim()
    if (!t) {
      setError('에픽 제목을 입력하세요.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const created = await onCreate(t)
      if (created) {
        setTitle('')
        onCancel()
      } else {
        setError('활성 프로젝트가 없습니다.')
      }
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex w-full max-w-[480px] flex-col gap-3 rounded-lg border border-line bg-panel p-5">
      <SectionHeading rule={false}>새 에픽</SectionHeading>

      <label className="flex flex-col gap-1.5">
        <span className="text-label text-ink-secondary">제목</span>
        <input
          type="text"
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            // 한글 조합 중의 Enter 는 확정이지 제출이 아니다.
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') void submit()
            if (e.key === 'Escape') onCancel()
          }}
          placeholder="예: 결제 리팩터링"
          className="rounded-md border border-line bg-canvas px-3 py-2 text-body-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
        />
      </label>

      {error && <p className="m-0 text-label text-danger">{error}</p>}

      <div className="flex items-center gap-2">
        <Button variant="primary" size="sm" disabled={busy} onClick={() => void submit()}>
          {busy ? '만드는 중…' : '만들기'}
        </Button>
        <Button variant="secondary" size="sm" disabled={busy} onClick={onCancel}>
          취소
        </Button>
      </div>
    </div>
  )
}
