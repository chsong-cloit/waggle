import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'

/**
 * `knowledge` — 팀 문서(R-40~R-47).
 *
 * **승인된 문서만 전원의 세션에 흐른다.** 편집 중인 본문은 AI 가 읽지 않는다.
 * 그래서 이 화면의 중심은 「지금 무엇이 승인본인가」와 「수정본이 그것과 어떻게
 * 다른가」다 — 문서 편집기가 아니라 **승인 창구**다.
 *
 * 첨부는 본문이 아니다(시안 Know2). 내려받기·미리보기 대상일 뿐 컨텍스트에
 * 본문으로 실리지 않는다 — 승인한 적 없는 내용이 세션에 흘러들지 않게.
 */

type DocState = 'personal' | 'review' | 'team'

interface DocRow {
  id: string
  title: string
  state: DocState
  epicId: string | null
  authorId: string
  version: number
  currentSnapshotId: string | null
  lastApprovedAt: string | null
  updatedAt: string
}

interface DocFull extends DocRow {
  body: string
  approvedBody: string | null
  approvedSections: Array<{ anchor: string; heading: string; order: number }>
  approvedAt: string | null
}

interface DiffResult {
  changed: boolean
  message?: string
  approvedAt?: string | null
  addedLines?: number
  removedLines?: number
  changes?: Array<{ kind: 'added' | 'removed'; line: string; lineNo: number }>
}

interface HistoryRow {
  at: string
  kind: 'approved' | 'rejected'
  actorId: string | null
  snapshotId: string | null
  reason: string | null
}

interface AttachmentRow { id: string; filename: string; mimeType: string; bytes: number; createdAt: string }
interface Member { id: string; name: string }
interface EpicRow { id: string; title: string }

const STATE_LABEL: Record<DocState, string> = { personal: '개인 문서', review: '검토 중', team: '팀 문서' }

/** 등급은 **색만으로 말하지 않는다** — 라벨이 항상 함께 간다. */
function StateBadge({ state }: { state: DocState }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-label font-medium',
        state === 'team' ? 'bg-doc-team-surface text-doc-team'
        : state === 'review' ? 'bg-warning-surface text-warning'
        : 'bg-inset text-ink-secondary',
      )}
    >
      {state === 'team' && <Icon paths={icons.check} size={10} className="flex-none" />}
      {STATE_LABEL[state]}
    </span>
  )
}

export function Knowledge({ docId }: { docId?: string } = {}) {
  const [docs, setDocs] = useState<DocRow[]>([])
  // 알림에서 바로 열 수 있게 한다. 목록만 뜨면 「승인해 주세요」를 눌러 놓고
  // 그 문서를 다시 찾아야 한다 — 알림이 반쪽이 된다.
  const [openId, setOpenId] = useState<string | null>(docId ?? null)
  useEffect(() => { if (docId) setOpenId(docId) }, [docId])
  const [members, setMembers] = useState<Member[]>([])
  const [epics, setEpics] = useState<EpicRow[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const [creating, setCreating] = useState(false)

  const me = getMe()
  const canApprove = me?.user.role === 'lead' || me?.user.role === 'admin'

  const load = useCallback(async () => {
    setLoading(true); setFailed(null)
    try {
      setDocs(await api.get<DocRow[]>('/api/docs'))
      setOffline(false)
    } catch (e) {
      const err = e as ApiError
      setOffline(err.isOffline)
      setFailed(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    void api.get<Member[]>('/api/members').then(setMembers).catch(() => undefined)
    void api.get<EpicRow[]>('/api/epics').then(setEpics).catch(() => undefined)
  }, [])

  const counts = {
    team: docs.filter((d) => d.state === 'team').length,
    personal: docs.filter((d) => d.state === 'personal').length,
    review: docs.filter((d) => d.state === 'review').length,
  }
  const [filter, setFilter] = useState<DocState | 'all'>('all')
  const shown = filter === 'all' ? docs : docs.filter((d) => d.state === filter)

  if (openId) {
    return (
      <DocDetail
        docId={openId}
        canApprove={canApprove}
        members={members}
        epics={epics}
        offline={offline}
        onBack={() => { setOpenId(null); void load() }}
      />
    )
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 text-heading text-foreground">팀 문서</h1>
        <span className="text-body-sm text-ink-secondary">승인된 문서만 전원의 세션에 흐릅니다.</span>
        <div className="flex-1" />
        <button
          onClick={() => setCreating(true)}
          disabled={offline}
          className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
        >
          새 문서
        </button>
      </header>

      {offline && (
        <p className="m-0 flex flex-none items-center gap-2 border-b border-line bg-warning-surface px-4 py-2 text-body-sm text-warning">
          <Icon paths={icons.warning} size={14} className="flex-none" />
          오프라인 — 마지막으로 받은 내용입니다. 연결되면 처리할 수 있습니다.
        </p>
      )}

      <div className="flex flex-none gap-2 border-b border-line px-4 py-2">
        {([
          ['all', `전체 ${docs.length}`],
          ['team', `팀 문서 ${counts.team}`],
          ['personal', `개인 문서 ${counts.personal}`],
          ['review', `검토 중 ${counts.review}`],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setFilter(id as DocState | 'all')}
            aria-pressed={filter === id}
            className={cn(
              'rounded-md border px-2.5 py-1 text-label',
              filter === id ? 'border-line-strong bg-inset font-semibold text-foreground' : 'border-line bg-panel text-ink-secondary hover:bg-inset',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        {loading && docs.length === 0 && <p className="m-0 px-4 py-6 text-body-sm text-ink-secondary">불러오는 중입니다.</p>}
        {failed && !offline && (
          <div className="px-4 py-6">
            <p className="m-0 text-body-sm text-danger">{failed}</p>
            <button onClick={() => void load()} className="mt-2 rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset">다시 시도</button>
          </div>
        )}
        {!loading && !failed && shown.length === 0 && (
          <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
            <p className="m-0 text-body text-foreground">
              {docs.length === 0 ? '아직 문서가 없습니다.' : '이 상태의 문서가 없습니다.'}
            </p>
            {docs.length === 0 && (
              <p className="m-0 text-body-sm text-ink-secondary">
                문서를 올리고 승인하면 그 내용이 팀 전체의 AI 세션에 흐릅니다.
              </p>
            )}
          </div>
        )}

        {shown.length > 0 && (
          <table className="w-full border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-line text-left">
                {['제목', '상태', '소속 에픽', '마지막 승인', '작성'].map((h) => (
                  <th key={h} className="px-4 py-2 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((d) => (
                <tr key={d.id} className="border-b border-line">
                  <td className="px-4 py-1.5">
                    <button onClick={() => setOpenId(d.id)} className="text-left text-foreground hover:underline">
                      {d.title}
                    </button>
                  </td>
                  <td className="px-4 py-1.5"><StateBadge state={d.state} /></td>
                  <td className="px-4 py-1.5 text-ink-secondary">
                    {d.epicId ? epics.find((e) => e.id === d.epicId)?.title ?? '알 수 없는 에픽' : '전체 공통'}
                  </td>
                  <td className="px-4 py-1.5 font-mono text-mono-sm text-ink-secondary">
                    {d.lastApprovedAt ? new Date(d.lastApprovedAt).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' }) : '—'}
                  </td>
                  <td className="px-4 py-1.5 text-ink-secondary">{members.find((m) => m.id === d.authorId)?.name ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {creating && (
        <NewDoc
          epics={epics}
          onCancel={() => setCreating(false)}
          onCreated={(id) => { setCreating(false); setOpenId(id) }}
        />
      )}
    </div>
  )
}

function NewDoc({ epics, onCancel, onCreated }: { epics: EpicRow[]; onCancel: () => void; onCreated: (id: string) => void }) {
  const [title, setTitle] = useState('')
  const [epicId, setEpicId] = useState('')
  const [err, setErr] = useState<string | null>(null)
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label="새 문서">
      <div className="w-full max-w-sm rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">새 문서</h2>
        {err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}
        <label className="mt-3 block text-label text-ink-secondary">제목</label>
        <input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground" />
        <label className="mt-2 block text-label text-ink-secondary">소속 에픽</label>
        <select value={epicId} onChange={(e) => setEpicId(e.target.value)} className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground">
          <option value="">전체 공통</option>
          {epics.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
        </select>
        <p className="m-0 mt-1 text-label text-ink-secondary">에픽에 매면 그 에픽의 세션에서만 흐릅니다.</p>
        <div className="mt-3 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">취소</button>
          <button
            onClick={async () => {
              if (!title.trim()) { setErr('제목을 입력하세요.'); return }
              try {
                const d = await api.post<{ id: string }>('/api/docs', { title: title.trim(), epicId: epicId || undefined })
                onCreated(d.id)
              } catch (e) { setErr((e as ApiError).message) }
            }}
            disabled={!title.trim()}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            만들기
          </button>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────── 문서 한 장 ───────────────────────────

type View = 'edit' | 'diff' | 'history'

/**
 * 승인본의 절 목차 — 누르면 그 스냅샷의 원문을 편다.
 *
 * 「승인 당시 원문」의 문서 쪽 짝이다. 실행 이력은 근거를 통해 같은 것을 열고,
 * 여기서는 문서를 통해 연다 — 둘 다 **승인 시점의 글**을 본다.
 */
function SnapshotSections({ snapshotId, sections, onError }: {
  snapshotId: string
  sections: Array<{ anchor: string; heading: string; order: number }>
  onError: (m: string) => void
}) {
  const [open, setOpen] = useState<{ anchor: string; heading: string; body: string } | null>(null)

  return (
    <div className="mb-2 rounded-md border border-line bg-inset p-2">
      <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">승인본 목차</p>
      <div className="mt-1 flex flex-wrap gap-1">
        {[...sections].sort((a, b) => a.order - b.order).map((sec) => (
          <button
            key={sec.anchor}
            onClick={async () => {
              if (open?.anchor === sec.anchor) { setOpen(null); return }
              try {
                const r = await api.get<{ anchor: string; heading: string; body: string }>(
                  `/api/docs/snapshot/${snapshotId}/section/${encodeURIComponent(sec.anchor)}`,
                )
                setOpen(r)
              } catch (e) { onError((e as ApiError).message) }
            }}
            aria-pressed={open?.anchor === sec.anchor}
            className={cn('rounded-md border px-2 py-0.5 text-label',
              open?.anchor === sec.anchor ? 'border-accent bg-accent-surface text-foreground' : 'border-line text-ink-secondary hover:bg-panel')}
          >
            {sec.heading}
          </button>
        ))}
      </div>
      {open && (
        <div className="mt-2 rounded-md border border-line bg-canvas p-2">
          <p className="m-0 text-body-sm font-semibold text-foreground">{open.heading}</p>
          <pre className="m-0 mt-1 whitespace-pre-wrap font-mono text-mono-sm text-ink-secondary">{open.body}</pre>
        </div>
      )}
    </div>
  )
}

function DocDetail({
  docId, canApprove, members, epics, offline, onBack,
}: {
  docId: string
  canApprove: boolean
  members: Member[]
  epics: EpicRow[]
  offline: boolean
  onBack: () => void
}) {
  const [doc, setDoc] = useState<DocFull | null>(null)
  const [body, setBody] = useState('')
  const [view, setView] = useState<View>('edit')
  /** 본문 탭에서 승인본을 볼지 고치는 중을 볼지. 갈라졌을 때만 고를 수 있다. */
  const [side, setSide] = useState<'draft' | 'approved'>('draft')
  const [diff, setDiff] = useState<DiffResult | null>(null)
  const [history, setHistory] = useState<HistoryRow[]>([])
  const [attachments, setAttachments] = useState<AttachmentRow[]>([])
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')

  const load = useCallback(async () => {
    try {
      const d = await api.get<DocFull>(`/api/docs/${docId}`)
      setDoc(d)
      setBody(d.body)
      const [h, a] = await Promise.allSettled([
        api.get<HistoryRow[]>(`/api/docs/${docId}/history`),
        api.get<AttachmentRow[]>(`/api/docs/${docId}/attachments`),
      ])
      if (h.status === 'fulfilled') setHistory(h.value)
      if (a.status === 'fulfilled') setAttachments(a.value)
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).message })
    }
  }, [docId])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (view !== 'diff') return
    void api.get<DiffResult>(`/api/docs/${docId}/diff`).then(setDiff).catch((e) => setNote({ tone: 'bad', text: (e as ApiError).message }))
  }, [view, docId])

  if (!doc) return <p className="m-0 p-4 text-body-sm text-ink-secondary">불러오는 중입니다.</p>

  const dirty = body !== doc.body
  const author = members.find((m) => m.id === doc.authorId)?.name ?? '—'

  const save = async () => {
    try {
      await api.patch(`/api/docs/${docId}`, { content: body, version: doc.version })
      setNote({ tone: 'ok', text: '저장했습니다.' })
      await load()
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).message })
    }
  }

  const act = async (path: string, payload?: unknown, ok?: string) => {
    try {
      await api.post(`/api/docs/${docId}/${path}`, payload)
      setNote(ok ? { tone: 'ok', text: ok } : null)
      setRejecting(false); setReason('')
      await load()
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).message })
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
        <button onClick={onBack} className="rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground">
          ← 팀 문서
        </button>
        <h1 className="m-0 text-heading text-foreground">{doc.title}</h1>
        <StateBadge state={doc.state} />
        <div className="flex-1" />

        {doc.state === 'personal' && (
          <button
            onClick={() => void act('promote', {}, '검토를 요청했습니다.')}
            disabled={offline}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            팀에 올리기
          </button>
        )}
        {/*
          **한 번 승인받고 굳지 않게.**

          팀 문서를 고치면 본문과 승인본이 갈라진다. 예전에는 그 차이를 승인으로 보낼
          길이 없어서, 사람이 읽는 글과 AI 가 근거로 읽는 스냅샷이 서로 다른 채로
          영원히 고정됐다. 달라졌을 때만 뜬다 — 같은 것을 다시 올리면 승인자의
          «나를 기다리는 것» 에 아무 차이 없는 항목이 쌓인다.
        */}
        {doc.state === 'team' && doc.approvedBody !== null && doc.body !== doc.approvedBody && (
          <button
            onClick={() => void act('promote', {}, '변경 승인을 요청했습니다.')}
            disabled={offline}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            변경 승인 요청
          </button>
        )}
        {doc.state === 'review' && canApprove && (
          <>
            <button onClick={() => setRejecting(true)} disabled={offline} className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60">
              반려
            </button>
            <button
              onClick={() => void act('approve', {}, '승인했습니다. 전원의 세션에 편입됩니다.')}
              disabled={offline}
              className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
            >
              승인
            </button>
          </>
        )}
        {doc.state === 'review' && !canApprove && (
          <span className="text-body-sm text-ink-secondary">팀장이 검토 중입니다.</span>
        )}
      </header>

      {note && (
        <p className={cn(
          'm-0 flex-none border-b border-line px-4 py-2 text-body-sm',
          note.tone === 'ok' ? 'bg-inset text-foreground' : 'bg-danger-surface text-danger',
        )}>
          {note.text}
        </p>
      )}

      {/* 올리기 전에 무엇이 일어나는지 먼저 말한다 — 누른 뒤에 알게 하지 않는다 */}
      {doc.state === 'review' && canApprove && (
        <div className="flex-none border-b border-line bg-panel px-4 py-2">
          <p className="m-0 text-body-sm text-ink-secondary">승인하면</p>
          <ul className="m-0 mt-1 list-none text-body-sm text-foreground">
            <li>· 이 시점의 내용이 <strong className="font-semibold">스냅샷</strong>으로 굳습니다</li>
            <li>· 전원의 세션에 즉시 편입됩니다</li>
            <li>· 작성자에게 알림이 갑니다</li>
          </ul>
        </div>
      )}

      <nav className="flex flex-none gap-1 border-b border-border px-4" aria-label="문서 보기">
        {([['edit', '본문'], ['diff', '승인본과 대조'], ['history', '스냅샷 이력']] as const).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setView(id)}
            aria-current={view === id ? 'page' : undefined}
            className={cn(
              'border-b-2 px-3 py-2 text-body-sm',
              view === id ? 'border-b-accent-bar font-semibold text-foreground' : 'border-b-transparent text-ink-secondary hover:text-foreground',
            )}
          >
            {label}
          </button>
        ))}
      </nav>

      <div className="flex min-h-0 min-w-0 flex-1">
        <div className="min-h-0 min-w-0 flex-1 overflow-auto p-4">
          {view === 'edit' && (
            <>
              {/*
                **원래 것 / 고치는 중.**

                AI 가 읽는 것은 살아 있는 본문이 아니라 승인 시점의 스냅샷이다. 고치는
                동안에도 세션의 근거는 안 바뀐다 — 그 사실을 글로만 적어 두면 아무도
                안 믿는다. 지금 AI 가 무엇을 읽고 있는지 **여기서 바로 보게** 한다.
                승인본이 있고 실제로 달라졌을 때만 뜬다.
              */}
              {doc.approvedBody !== null && doc.body !== doc.approvedBody && (
                <div className="mb-2 flex items-center gap-1">
                  {([['draft', '고치는 중'], ['approved', '원래 것']] as const).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => setSide(id)}
                      aria-pressed={side === id}
                      className={cn(
                        'rounded-md border px-2.5 py-1 text-label',
                        side === id ? 'border-accent bg-accent-surface text-foreground' : 'border-line text-ink-secondary hover:bg-inset',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                  <span className="ml-1 text-label text-ink-secondary">
                    {side === 'approved' ? 'AI 가 지금 읽고 있는 것입니다.' : 'AI 는 아직 이걸 읽지 않습니다.'}
                  </span>
                </div>
              )}
              {/*
                **승인본의 목차.**

                `approvedSections` 는 타입에만 있고 화면이 안 그렸다. 긴 문서에서
                AI 가 근거로 삼은 절이 어디인지 보려면 본문을 눈으로 훑어야 했다.
                절을 누르면 **그 스냅샷의 원문 그대로** 편다 — 지금 고치는 중인
                본문이 아니라.
              */}
              {side === 'approved' && doc.approvedSections.length > 0 && (
                <SnapshotSections
                  snapshotId={doc.currentSnapshotId!}
                  sections={doc.approvedSections}
                  onError={(m) => setNote({ tone: 'bad', text: m })}
                />
              )}
              {side === 'approved'
                ? (
                  <pre className="m-0 w-full overflow-auto rounded-md border border-line bg-inset px-3 py-2 font-mono text-mono-sm text-ink-secondary" style={{ minHeight: '28rem' }}>
                    {doc.approvedBody}
                  </pre>
                )
                : (
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={20}
                aria-label="본문"
                disabled={offline}
                className="w-full rounded-md border border-line bg-canvas px-3 py-2 font-mono text-mono-sm text-foreground"
              />
                )}
              <div className="mt-2 flex items-center gap-2">
                <button onClick={() => void save()} disabled={!dirty || offline} className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60">
                  저장
                </button>
                {doc.currentSnapshotId && dirty && (
                  <button
                    onClick={async () => {
                      try { await api.delete(`/api/docs/${docId}/revision`); await load() }
                      catch (e) { setNote({ tone: 'bad', text: (e as ApiError).message }) }
                    }}
                    className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset"
                  >
                    수정본 버리기
                  </button>
                )}
                {dirty && <span className="text-body-sm text-warning">저장하지 않은 변경이 있습니다.</span>}
              </div>
            </>
          )}

          {view === 'diff' && (
            <DiffView diff={diff} approvedAt={doc.approvedAt} />
          )}

          {view === 'history' && (
            <HistoryView rows={history} members={members} />
          )}
        </div>

        <aside className="w-64 flex-none overflow-y-auto border-l border-border bg-panel p-4">
          <Row label="상태"><StateBadge state={doc.state} /></Row>
          <Row label="소속 에픽">
            <span className="text-body-sm text-foreground">
              {doc.epicId ? epics.find((e) => e.id === doc.epicId)?.title ?? '알 수 없는 에픽' : '전체 공통'}
            </span>
          </Row>
          <Row label="작성"><span className="text-body-sm text-foreground">{author}</span></Row>
          <Row label="마지막 승인">
            <span className="font-mono text-mono-sm text-ink-secondary">
              {doc.approvedAt ? new Date(doc.approvedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '아직 없음'}
            </span>
          </Row>

          <div className="mt-3 border-t border-line pt-3">
            <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">첨부</p>
            {attachments.length === 0
              ? <p className="m-0 mt-1 text-body-sm text-ink-secondary">첨부가 없습니다.</p>
              : (
                <ul className="m-0 mt-1 list-none">
                  {attachments.map((a) => (
                    <li key={a.id} className="flex items-center gap-2 py-1 text-body-sm">
                      <a href={`/api/attachments/${a.id}`} target="_blank" rel="noreferrer" className="flex-1 truncate text-foreground no-underline hover:underline">
                        {a.filename}
                      </a>
                      <span className="font-mono text-mono-sm text-ink-secondary">{Math.ceil(a.bytes / 1024)}KB</span>
                    </li>
                  ))}
                </ul>
              )}
            {/* `relative` — 안의 `sr-only` 파일 입력이 페이지를 기준으로 삼으면
                이 패널이 잘라 주지 못한다. */}
            <label className="relative mt-2 flex cursor-pointer items-center justify-center rounded-md border border-dashed border-drop-line bg-drop-surface px-2 py-3 text-label text-ink-secondary">
              <input
                type="file"
                className="sr-only"
                disabled={offline}
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (!f) return
                  try {
                    const bytes = new Uint8Array(await f.arrayBuffer())
                    let binary = ''
                    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
                    await api.post(`/api/docs/${docId}/attachments`, { filename: f.name, mimeType: f.type || undefined, contentBase64: btoa(binary) })
                    await load()
                  } catch (err) { setNote({ tone: 'bad', text: (err as ApiError).message }) }
                }}
              />
              파일 첨부
            </label>
            <p className="m-0 mt-1 text-label text-ink-secondary">
              본문이 아니라 내려받기·미리보기 대상입니다 — 컨텍스트에 본문으로 실리지 않습니다.
            </p>
          </div>
        </aside>
      </div>

      {rejecting && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label="반려">
          <div className="w-full max-w-md rounded-xl border border-line bg-panel p-4">
            <h2 className="m-0 text-body font-semibold text-foreground">반려</h2>
            <label className="mt-3 block text-label text-ink-secondary" htmlFor="wg-reject">사유 (필수)</label>
            <textarea
              id="wg-reject"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              autoFocus
              className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground"
            />
            <p className="m-0 mt-1 text-label text-ink-secondary">
              상태가 «개인 문서»로 돌아가고 사유가 이력에 남습니다.
            </p>
            <div className="mt-3 flex justify-end gap-2">
              <button onClick={() => { setRejecting(false); setReason('') }} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">취소</button>
              <button
                onClick={() => void act('reject', { reason: reason.trim() }, '반려했습니다.')}
                disabled={!reason.trim()}
                className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
              >
                반려
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 py-1.5">
      <span className="w-20 flex-none pt-0.5 text-label text-ink-secondary">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/** 대조는 **줄 단위로 무엇이 늘고 줄었는지**만 말한다. 색과 부호를 함께 쓴다. */
function DiffView({ diff, approvedAt }: { diff: DiffResult | null; approvedAt: string | null }) {
  if (!diff) return <p className="m-0 text-body-sm text-ink-secondary">불러오는 중입니다.</p>
  if (!approvedAt) {
    return (
      <p className="m-0 text-body-sm text-ink-secondary">
        아직 승인본이 없습니다. 처음 승인되면 그 시점의 내용이 스냅샷으로 굳고, 이후 이 화면이 그것과의 차이를 보여 줍니다.
      </p>
    )
  }
  if (!diff.changed) {
    return <p className="m-0 text-body-sm text-ink-secondary">{diff.message ?? '승인본과 같습니다.'}</p>
  }
  return (
    <>
      <p className="m-0 text-body-sm text-ink-secondary">
        이전 승인본 · {approvedAt ? new Date(approvedAt).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' }) : '—'}
        {' · '}
        <span className="text-diff-add-line">+{diff.addedLines ?? 0}</span>{' '}
        <span className="text-diff-del-line">−{diff.removedLines ?? 0}</span>
      </p>
      <pre className="m-0 mt-2 overflow-x-auto rounded-md border border-line bg-code-surface p-3 font-mono text-mono-sm">
        {(diff.changes ?? []).map((c, i) => (
          <div
            key={i}
            className={cn(
              'flex gap-2 border-l-2 pl-2',
              c.kind === 'added' ? 'border-l-diff-add-line bg-diff-add-surface text-diff-add-line' : 'border-l-diff-del-line bg-diff-del-surface text-diff-del-line',
            )}
          >
            <span aria-hidden="true">{c.kind === 'added' ? '+' : '−'}</span>
            <span className="whitespace-pre-wrap">{c.line || ' '}</span>
          </div>
        ))}
      </pre>
    </>
  )
}

/** 승인만 보여 주면 「왜 아직 팀 문서가 아닌지」를 알 수 없다 — 반려도 같은 줄에 놓는다. */
function HistoryView({ rows, members }: { rows: HistoryRow[]; members: Member[] }) {
  const [openReason, setOpenReason] = useState<string | null>(null)
  if (rows.length === 0) return <p className="m-0 text-body-sm text-ink-secondary">아직 이력이 없습니다.</p>
  return (
    <>
      <table className="w-full border-collapse text-body-sm">
        <thead>
          <tr className="border-b border-line text-left">
            {['시각', '행위', '주체', '보기'].map((h) => (
              <th key={h} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-line">
              <td className="whitespace-nowrap px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">
                {new Date(r.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
              </td>
              <td className="px-2 py-1.5 text-foreground">
                {r.kind === 'approved' ? '승인 — 스냅샷 발행' : `반려 — 사유 ${r.reason ? '있음' : '없음'}`}
              </td>
              <td className="px-2 py-1.5 text-ink-secondary">{members.find((m) => m.id === r.actorId)?.name ?? '—'}</td>
              <td className="px-2 py-1.5">
                {r.kind === 'rejected' && r.reason && (
                  <button onClick={() => setOpenReason(r.reason)} className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground">
                    사유 보기
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {openReason !== null && (
        <div className="mt-3 rounded-lg border border-line bg-inset p-3">
          <div className="flex items-center gap-2">
            <span className="text-label uppercase tracking-[0.06em] text-ink-secondary">반려 사유</span>
            <div className="flex-1" />
            <button onClick={() => setOpenReason(null)} className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:text-foreground">닫기</button>
          </div>
          <p className="m-0 mt-1 whitespace-pre-wrap text-body-sm text-foreground">{openReason}</p>
        </div>
      )}
    </>
  )
}
