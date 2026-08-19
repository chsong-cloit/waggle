import { useState } from 'react'
import type { Release, ReleaseState } from '@waggle/contracts'
import { Button } from '@/components/button'
import { OfflineBadge } from '@/components/offline-badge'
import { SectionHeading } from '@/components/primitives'
import { cn } from '@/lib/cn'
import { color, type ColorRef } from '@/lib/tokens'
import { useMyPermissions } from '@/lib/use-permissions'
import { RELEASE_STATE_LABEL, useReleases, type ReleaseItem } from '@/lib/use-releases'

const TABS = ['릴리스', '컴포넌트'] as const

/** 릴리스 상태별 색 토큰 — 상태 칩이 항상 텍스트와 짝한다. */
const STATE_TONE: Record<ReleaseState, { surface: ColorRef; fg: ColorRef }> = {
  planned: { surface: '--w-inset', fg: '--w-ink-secondary' },
  in_progress: { surface: '--w-running-surface', fg: '--w-running' },
  released: { surface: '--w-success-surface', fg: '--w-success' },
}

/**
 * FR-35: 릴리스 화면 (Jira Releases 패리티).
 *
 * 상단 탭(릴리스/컴포넌트), 목록 + 상세. 릴리스는 버전 관리 단위(이슈를 묶어 배포 그룹으로
 * 관리), 컴포넌트는 기술 영역 분류(프론트엔드·백엔드·인프라 등)다. 데이터 조회와 생성은
 * useReleases 훅이 담당한다.
 */
export function Releases() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('릴리스')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const releases = useReleases()
  const perms = useMyPermissions()
  const canManage = perms.can('release_manage')

  return (
    <main
      aria-label="릴리스"
      className="flex flex-1 flex-col gap-[18px] overflow-auto bg-canvas px-6 pb-7 pt-[22px]"
    >
      <div className="flex flex-wrap items-end gap-3.5">
        <div>
          <h1 className="m-0 text-display">릴리스</h1>
          <p className="mb-0 mt-1 text-body-sm text-ink-secondary">
            버전별로 작업을 묶어 배포를 관리합니다. 컴포넌트로 기술 영역을 분류합니다.
          </p>
        </div>
        {releases.offline && <OfflineBadge onRetry={() => void releases.reload()} />}
        {tab === '릴리스' && canManage && (
          <Button variant="primary" size="sm" className="ml-auto" onClick={() => setCreating(true)}>
            새 릴리스
          </Button>
        )}
      </div>

      <div role="tablist" aria-label="릴리스 탭" className="flex items-center gap-0.5 border-b border-line">
        {TABS.map((label) => (
          <button
            key={label}
            role="tab"
            type="button"
            aria-selected={tab === label}
            onClick={() => setTab(label)}
            className={cn(
              '-mb-px cursor-pointer border-b-2 px-3.5 py-2.5 text-body-sm transition-colors',
              tab === label
                ? 'border-accent font-semibold text-ink'
                : 'border-transparent text-ink-secondary hover:text-ink',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {releases.loading && <p className="m-0 text-body-sm text-ink-muted">불러오는 중…</p>}
      {releases.error && (
        <p className="m-0 rounded-md border border-line bg-panel px-4 py-3 text-body-sm text-danger">
          {releases.error}
        </p>
      )}

      {!releases.loading && !releases.error && tab === '릴리스' && (
        <ReleasesTab
          releases={releases.releases}
          items={releases.items}
          selectedId={selectedId}
          onSelect={setSelectedId}
          creating={creating}
          onCancelCreate={() => setCreating(false)}
          onCreate={releases.createRelease}
          onAddItem={releases.addItemToRelease}
          onRemoveItem={releases.removeItemFromRelease}
          onDraftNotes={releases.draftNotes}
          canManage={canManage}
        />
      )}

      {!releases.loading && !releases.error && tab === '컴포넌트' && (
        <ComponentsTab components={releases.components} />
      )}
    </main>
  )
}

function ReleasesTab({
  releases,
  items,
  selectedId,
  onSelect,
  creating,
  onCancelCreate,
  onCreate,
  onAddItem,
  onRemoveItem,
  onDraftNotes,
  canManage,
}: {
  releases: Release[]
  items: ReleaseItem[]
  selectedId: string | null
  onSelect: (id: string) => void
  creating: boolean
  onCancelCreate: () => void
  onCreate: (input: Omit<{ name: string; description: string; releaseDate?: string }, 'projectId'>) => Promise<Release | null>
  onAddItem: (releaseId: string, itemId: string) => Promise<void>
  onRemoveItem: (releaseId: string, itemId: string) => Promise<void>
  onDraftNotes: (releaseId: string) => Promise<{ notes: string; itemCount: number } | null>
  canManage: boolean
}) {
  const selected = releases.find((r) => r.id === selectedId) ?? null

  return (
    <div className="flex min-h-0 flex-1 gap-[18px]">
      {/* 좌측 릴리스 목록 */}
      <div className="flex w-[340px] flex-none flex-col gap-2">
        <SectionHeading count={String(releases.length)}>릴리스 목록</SectionHeading>
        {releases.length === 0 && (
          <p className="m-0 rounded-lg border border-line bg-panel px-4 py-6 text-center text-body-sm text-ink-secondary">
            릴리스가 없습니다. «새 릴리스»를 눌러 만드세요.
          </p>
        )}
        <div className="flex flex-col gap-2">
          {releases.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onSelect(r.id)}
              className={cn(
                'flex cursor-pointer flex-col gap-1.5 rounded-md border bg-panel px-3.5 py-3 text-left transition-colors hover:border-line-strong',
                selectedId === r.id ? 'border-line-strong' : 'border-line',
              )}
            >
              <div className="flex items-center gap-2">
                <span className="text-body font-semibold text-ink">{r.name}</span>
                <StateChip state={r.state} />
              </div>
              <span className="font-mono text-mono-sm text-ink-muted">
                {r.itemIds.length}개 항목
                {r.releaseDate && ` · ${new Date(r.releaseDate).toLocaleDateString('ko-KR')}`}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* 우측 상세 / 생성 폼 */}
      <div className="flex flex-1 flex-col gap-[18px]">
        {creating ? (
          <CreateReleaseForm onCancel={onCancelCreate} onCreate={onCreate} />
        ) : selected ? (
          <ReleaseDetail
            release={selected}
            items={items}
            onAddItem={onAddItem}
            onRemoveItem={onRemoveItem}
            onDraftNotes={onDraftNotes}
            canManage={canManage}
          />
        ) : (
          <p className="m-0 text-body-sm text-ink-muted">왼쪽에서 릴리스를 고르면 자세히 보입니다.</p>
        )}
      </div>
    </div>
  )
}

function StateChip({ state }: { state: ReleaseState }) {
  const tone = STATE_TONE[state]
  return (
    <span
      className="inline-flex items-center rounded-full px-2.5 py-[3px] text-label font-medium"
      style={{ background: color(tone.surface), color: color(tone.fg) }}
    >
      {RELEASE_STATE_LABEL[state]}
    </span>
  )
}

function ReleaseDetail({
  release,
  items,
  onAddItem,
  onRemoveItem,
  onDraftNotes,
  canManage,
}: {
  release: Release
  items: ReleaseItem[]
  onAddItem: (releaseId: string, itemId: string) => Promise<void>
  onRemoveItem: (releaseId: string, itemId: string) => Promise<void>
  onDraftNotes: (releaseId: string) => Promise<{ notes: string; itemCount: number } | null>
  canManage: boolean
}) {
  const byId = new Map(items.map((i) => [i.id, i]))
  const assignable = items.filter((i) => !release.itemIds.includes(i.id))
  const [picking, setPicking] = useState('')
  const [busy, setBusy] = useState(false)
  const [notes, setNotes] = useState<string | null>(null)
  const [notesBusy, setNotesBusy] = useState(false)

  const add = async () => {
    if (!picking) return
    setBusy(true)
    try {
      await onAddItem(release.id, picking)
      setPicking('')
    } finally {
      setBusy(false)
    }
  }

  const draftNotes = async () => {
    setNotesBusy(true)
    try {
      const result = await onDraftNotes(release.id)
      setNotes(result?.notes ?? '')
    } finally {
      setNotesBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="m-0 text-heading">{release.name}</h2>
        <StateChip state={release.state} />
        <span className="ml-auto font-mono text-mono-sm text-ink-muted">
          {new Date(release.createdAt).toLocaleDateString('ko-KR')} 생성
        </span>
      </div>

      {release.description && (
        <p className="m-0 max-w-[74ch] text-body-sm leading-[1.65] text-ink-secondary">
          {release.description}
        </p>
      )}

      {release.releaseDate && (
        <div className="flex items-center gap-2 text-label text-ink-secondary">
          <span className="text-ink-muted">출시일</span>
          <span>{new Date(release.releaseDate).toLocaleDateString('ko-KR')}</span>
        </div>
      )}

      <SectionHeading count={String(release.itemIds.length)}>포함된 항목</SectionHeading>

      {/* 배정 피커 — 아직 이 릴리스에 없는 아이템만 고를 수 있다. 관리 권한자만 보인다. */}
      {canManage && (
        <div className="flex items-center gap-2">
          <select
            aria-label="배정할 아이템"
            value={picking}
            onChange={(e) => setPicking(e.target.value)}
            className="min-w-0 flex-1 rounded-md border border-line bg-panel px-3 py-2 text-body-sm text-ink"
          >
            <option value="">
              {assignable.length === 0 ? '배정할 아이템이 없습니다' : '아이템 선택…'}
            </option>
            {assignable.map((i) => (
              <option key={i.id} value={i.id}>
                {i.displayId} · {i.title}
              </option>
            ))}
          </select>
          <Button variant="secondary" size="sm" disabled={!picking || busy} onClick={() => void add()}>
            배정
          </Button>
        </div>
      )}

      {release.itemIds.length === 0 ? (
        <p className="m-0 rounded-lg border border-line bg-panel px-4 py-6 text-center text-body-sm text-ink-secondary">
          이 릴리스에 포함된 항목이 없습니다.
        </p>
      ) : (
        <div className="flex flex-col gap-px overflow-hidden rounded-lg border border-line bg-line">
          {release.itemIds.map((itemId) => {
            const it = byId.get(itemId)
            return (
              <div key={itemId} className="flex items-center gap-2.5 bg-panel px-3.5 py-2.5">
                <span className="font-mono text-mono-sm text-ink-muted">
                  {it?.displayId ?? itemId.slice(-8)}
                </span>
                <span className="min-w-0 flex-1 truncate text-body-sm text-ink-secondary">
                  {it?.title ?? '워크 아이템'}
                </span>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => void onRemoveItem(release.id, itemId)}
                    className="cursor-pointer text-label text-ink-muted transition-colors hover:text-danger"
                  >
                    해제
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* 릴리스 노트 AI 초안 (FR-35) */}
      <div className="flex items-center gap-2">
        <SectionHeading count="AI">릴리스 노트</SectionHeading>
        <Button
          variant="secondary"
          size="sm"
          className="ml-auto"
          disabled={notesBusy}
          onClick={() => void draftNotes()}
        >
          {notesBusy ? '작성 중…' : notes === null ? '초안 생성' : '다시 생성'}
        </Button>
      </div>
      {notes !== null &&
        (notes ? (
          <pre className="m-0 max-h-[320px] overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-inset px-4 py-3 text-body-sm leading-[1.6] text-ink-secondary">
            {notes}
          </pre>
        ) : (
          <p className="m-0 text-body-sm text-ink-muted">노트를 만들지 못했습니다.</p>
        ))}
    </div>
  )
}

function CreateReleaseForm({
  onCancel,
  onCreate,
}: {
  onCancel: () => void
  onCreate: (input: Omit<{ name: string; description: string; releaseDate?: string }, 'projectId'>) => Promise<Release | null>
}) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [releaseDate, setReleaseDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    if (!name.trim()) {
      setError('릴리스 이름을 입력하세요.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await onCreate({
        name: name.trim(),
        description: description.trim(),
        releaseDate: releaseDate || undefined,
      })
      if (result) {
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
    <div className="flex w-full max-w-[480px] flex-col gap-3.5 rounded-lg border border-line bg-panel p-5">
      <SectionHeading rule={false}>새 릴리스</SectionHeading>

      <label className="flex flex-col gap-1.5">
        <span className="text-label text-ink-secondary">이름</span>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="예: v2.4.0"
          className="rounded-md border border-line bg-canvas px-3 py-2 text-body-sm text-ink"
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-label text-ink-secondary">설명</span>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="이 릴리스에 포함된 변경 사항 요약"
          rows={3}
          className="resize-none rounded-md border border-line bg-canvas px-3 py-2 text-body-sm text-ink"
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-label text-ink-secondary">출시일 (선택)</span>
        <input
          type="date"
          value={releaseDate}
          onChange={(e) => setReleaseDate(e.target.value)}
          className="rounded-md border border-line bg-canvas px-3 py-2 text-body-sm text-ink"
        />
      </label>

      {error && <p className="m-0 text-body-sm text-danger">{error}</p>}

      <div className="flex gap-2">
        <Button variant="primary" onClick={() => void submit()} disabled={busy}>
          {busy ? '생성 중…' : '생성'}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          취소
        </Button>
      </div>
    </div>
  )
}

function ComponentsTab({ components }: { components: Array<{ id: string; name: string; description: string; leadName: string | null }> }) {
  return (
    <div className="flex flex-col gap-3">
      <SectionHeading count={String(components.length)}>컴포넌트</SectionHeading>
      {components.length === 0 && (
        <p className="m-0 rounded-lg border border-line bg-panel px-4 py-6 text-center text-body-sm text-ink-secondary">
          컴포넌트가 없습니다.
        </p>
      )}
      <div className="flex flex-col gap-px overflow-hidden rounded-lg border border-line bg-line">
        {components.map((c) => (
          <div key={c.id} className="flex flex-wrap items-center gap-3 bg-panel px-3.5 py-3">
            <span className="text-body-sm font-medium text-ink">{c.name}</span>
            {c.description && (
              <span className="text-body-sm text-ink-secondary">{c.description}</span>
            )}
            {c.leadName && (
              <span className="ml-auto font-mono text-mono-sm text-ink-muted">
                담당자: {c.leadName}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
