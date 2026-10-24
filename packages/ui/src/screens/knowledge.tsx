import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, errorText, withdrawDocReview } from '@/lib/api'
import { AttachmentDigestBody, DigestState, usePendingDigests, type AttachmentDigestRow } from '@/components/attachment-digest'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'
import { OfflineNotice } from '@/components/primitives'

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
  /** 찾을 때만 온다 — 어디서 맞았나. */
  match?: { field: MatchField; text: string } | null
}

type MatchField = 'title' | 'summary' | 'keywords' | 'heading' | 'body'
const MATCH_LABEL: Record<MatchField, string> = { title: '제목', summary: '요약', keywords: '핵심어', heading: '절 제목', body: '본문' }

/** 승인할 때 AI 가 적어 둔 것 — 검색과 AI 맥락 선별이 문서를 이것으로 고른다. */
interface DocDigest {
  summary: string | null
  keywords: string
  state: 'pending' | 'ready' | 'failed' | null
  by: string | null
  at: string | null
}

interface DocFull extends DocRow {
  body: string
  approvedBody: string | null
  approvedSections: Array<{ anchor: string; heading: string; order: number; summary?: string | null }>
  approvedAt: string | null
  digest: DocDigest | null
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

interface AttachmentRow extends AttachmentDigestRow { mimeType: string; createdAt: string }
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

/**
 * 누른 뒤 한 줄 — 저장·승인·반려의 결과와 서버가 준 거절 사유.
 *
 * **낭독 영역은 비어 있어도 자리에 둔다.** 글과 함께 새로 생기는 영역은 화면 낭독기가 놓친다 —
 * 되면 `status`(차분히), 안 되면 `alert`(바로). 글이 없으면 높이가 없어 화면은 그대로다.
 */
type Note = { tone: 'ok' | 'bad'; text: string }

function NoteLine({ note }: { note: Note | null }) {
  const line = (tone: Note['tone']) => note?.tone === tone && (
    <p className={cn(
      'm-0 border-b border-line px-4 py-2 text-body-sm',
      tone === 'ok' ? 'bg-inset text-foreground' : 'bg-danger-surface text-danger',
    )}>
      {note.text}
    </p>
  )
  return (
    <>
      <div role="status" className="flex-none">{line('ok')}</div>
      <div role="alert" className="flex-none">{line('bad')}</div>
    </>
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
  /**
   * 문서 한 장에서 돌아오며 남긴 한 줄 — 반려하면 그 문서는 작성자만 보는 개인 문서가 되어
   * 팀장 화면에서 다시 열리지 않는다. 그때 «반려했습니다.» 를 목록에서 이어 말한다.
   */
  const [listNote, setListNote] = useState<Note | null>(null)

  const me = getMe()
  const canApprove = me?.user.role === 'lead' || me?.user.role === 'admin'

  /*
    **문서가 늘면 표를 훑어 찾을 수 없다.** 찾는 말은 서버가 제목·본문·요약·핵심어에서 본다
    (상단 검색과 같은 규칙). 에픽은 받은 목록 안에서 거른다.
  */
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  useEffect(() => {
    const t = window.setTimeout(() => setTerm(q.trim()), 250)
    return () => window.clearTimeout(t)
  }, [q])
  const [epicFilter, setEpicFilter] = useState<'all' | 'common' | string>('all')

  /**
   * 읽기 순번 — **늦게 온 옛 응답은 버린다.** 찾는 말을 치면 그 말로 다시 읽는데, 문서가 많으면 앞서 나간
   * «전체» 읽기(StrictMode 로 두 번)가 찾기 응답보다 늦게 와서 거른 목록을 전체로 덮었다. 가장 나중에 건 읽기만 그린다.
   */
  const listSeq = useRef(0)
  const load = useCallback(async () => {
    const mine = ++listSeq.current
    setLoading(true); setFailed(null)
    try {
      const rows = await api.get<DocRow[]>(term ? `/api/docs?q=${encodeURIComponent(term)}` : '/api/docs')
      if (mine !== listSeq.current) return
      setDocs(rows)
      setOffline(false)
    } catch (e) {
      if (mine !== listSeq.current) return
      const err = e as ApiError
      setOffline(err.isOffline)
      setFailed(errorText(err))
    } finally {
      if (mine === listSeq.current) setLoading(false)
    }
  }, [term])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    void api.get<Member[]>('/api/members').then(setMembers).catch(() => undefined)
    void api.get<EpicRow[]>('/api/epics').then(setEpics).catch(() => undefined)
  }, [])

  const inEpic = epicFilter === 'all' ? docs
    : epicFilter === 'common' ? docs.filter((d) => !d.epicId)
    : docs.filter((d) => d.epicId === epicFilter)
  const counts = {
    team: inEpic.filter((d) => d.state === 'team').length,
    personal: inEpic.filter((d) => d.state === 'personal').length,
    review: inEpic.filter((d) => d.state === 'review').length,
  }
  const [filter, setFilter] = useState<DocState | 'all'>('all')
  const shown = filter === 'all' ? inEpic : inEpic.filter((d) => d.state === filter)

  if (openId) {
    return (
      <DocDetail
        docId={openId}
        canApprove={canApprove}
        meId={me?.user.id ?? null}
        members={members}
        epics={epics}
        offline={offline}
        onBack={(n) => { setListNote(n ?? null); setOpenId(null); void load() }}
      />
    )
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 text-heading text-foreground">팀 문서</h1>
        <span className="min-w-0 truncate text-body-sm text-ink-secondary">승인된 문서만 전원의 AI 세션에 들어갑니다.</span>
        <div className="flex-1" />
        <button
          onClick={() => setCreating(true)}
          disabled={offline}
          className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
        >
          새 문서
        </button>
      </header>

      {offline && <OfflineNotice />}
      <NoteLine note={listNote} />

      <div className="flex flex-none flex-wrap items-center gap-2 border-b border-line px-4 py-2">
        {([
          ['all', `전체 ${inEpic.length}`],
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
        <div className="flex-1" />
        <select
          value={epicFilter}
          onChange={(e) => setEpicFilter(e.target.value)}
          aria-label="소속 에픽"
          className="rounded-md border border-line bg-canvas px-2 py-1 text-label text-foreground"
        >
          <option value="all">모든 에픽</option>
          <option value="common">전체 공통</option>
          {epics.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
        </select>
        <div className="flex w-56 items-center gap-1.5 rounded-md border border-line bg-canvas px-2 py-1">
          <Icon paths={icons.search} size={12} className="flex-none text-ink-secondary" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="제목·본문·요약에서 찾기"
            aria-label="팀 문서 찾기"
            className="min-w-0 flex-1 bg-transparent text-label text-foreground outline-none placeholder:text-ink-secondary"
          />
        </div>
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
              {term ? `«${term}» 을 찾지 못했습니다.` : docs.length === 0 ? '아직 문서가 없습니다.' : '이 상태의 문서가 없습니다.'}
            </p>
            {docs.length === 0 && !term && (
              <p className="m-0 text-body-sm text-ink-secondary">
                승인된 문서는 팀 전체의 AI 세션에 들어갑니다.
              </p>
            )}
          </div>
        )}

        {shown.length > 0 && (
          <table className="w-full border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-line text-left">
                {['제목', '상태', '소속 에픽', '마지막 승인', '작성'].map((h) => (
                  <th key={h} className="whitespace-nowrap px-4 py-2 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((d) => (
                <tr key={d.id} className="border-b border-line">
                  {/* `max-w-0 w-full` — 맞은 자리 한 줄이 길어도 이 칸만 남는 폭을 쓰고 잘린다.
                      없으면 표가 그 줄 길이로 늘어나 옆 칸들이 세로로 접힌다. */}
                  <td className="w-full max-w-0 px-4 py-1.5">
                    <button onClick={() => { setListNote(null); setOpenId(d.id) }} className="text-left text-foreground hover:underline">
                      {d.title}
                    </button>
                    {/* 왜 이 문서가 나왔나 — 제목만 늘어놓으면 하나씩 열어 봐야 안다 */}
                    {d.match && d.match.field !== 'title' && (
                      <p className="m-0 truncate text-label text-ink-secondary">
                        {MATCH_LABEL[d.match.field]} · {d.match.text}
                      </p>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-1.5"><StateBadge state={d.state} /></td>
                  <td className="whitespace-nowrap px-4 py-1.5 text-ink-secondary">
                    {d.epicId ? epics.find((e) => e.id === d.epicId)?.title ?? '알 수 없는 에픽' : '전체 공통'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-1.5 font-mono text-mono-sm text-ink-secondary">
                    {d.lastApprovedAt ? new Date(d.lastApprovedAt).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' }) : '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-1.5 text-ink-secondary">{members.find((m) => m.id === d.authorId)?.name ?? '—'}</td>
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
          onCreated={(id) => { setCreating(false); setListNote(null); setOpenId(id) }}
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
        <div role="alert">{err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}</div>
        <label htmlFor="wg-newdoc-title" className="mt-3 block text-label text-ink-secondary">제목</label>
        <input id="wg-newdoc-title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground" />
        <label htmlFor="wg-newdoc-epic" className="mt-2 block text-label text-ink-secondary">소속 에픽</label>
        <select id="wg-newdoc-epic" value={epicId} onChange={(e) => setEpicId(e.target.value)} className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground">
          <option value="">전체 공통</option>
          {epics.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
        </select>
        <p className="m-0 mt-1 text-label text-ink-secondary">에픽을 고르면 그 에픽의 세션에서만 씁니다.</p>
        <div className="mt-3 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">취소</button>
          <button
            onClick={async () => {
              if (!title.trim()) { setErr('제목을 입력하세요.'); return }
              try {
                const d = await api.post<{ id: string }>('/api/docs', { title: title.trim(), epicId: epicId || undefined })
                onCreated(d.id)
              } catch (e) { setErr(errorText(e)) }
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
  sections: Array<{ anchor: string; heading: string; order: number; summary?: string | null }>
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
              } catch (e) { onError(errorText(e)) }
            }}
            aria-pressed={open?.anchor === sec.anchor}
            title={sec.summary ?? undefined}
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
  docId, canApprove, meId, members, epics, offline, onBack,
}: {
  docId: string
  canApprove: boolean
  /** 검토를 요청한 사람(작성자)에게만 「검토 요청 취소」 를 단다. */
  meId: string | null
  members: Member[]
  epics: EpicRow[]
  offline: boolean
  /** 목록으로 — 문서가 이 사람 눈앞에서 사라졌으면(반려) 남길 한 줄을 함께 넘긴다. */
  onBack: (note?: Note) => void
}) {
  const [doc, setDoc] = useState<DocFull | null>(null)
  const [body, setBody] = useState('')
  const [view, setView] = useState<View>('edit')
  /** 본문 탭에서 승인본을 볼지 고치는 중을 볼지. 갈라졌을 때만 고를 수 있다. */
  const [side, setSide] = useState<'draft' | 'approved'>('draft')
  const [diff, setDiff] = useState<DiffResult | null>(null)
  const [history, setHistory] = useState<HistoryRow[]>([])
  const [attachments, setAttachments] = useState<AttachmentRow[]>([])
  const [note, setNote] = useState<Note | null>(null)
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  /** 올리는 중(저장 → 검토 요청) — 두 번 눌러 같은 판을 두 번 저장하지 않게. */
  const [promoting, setPromoting] = useState(false)

  /*
    **고치는 중인 본문은 덮지 않는다.**

    이 화면은 문서를 «뒤에서» 여러 번 다시 읽는다 — AI 요약이 다 될 때까지 4초마다(승인 직후 늘 돈다),
    요약 «다시 읽기», 첨부 요약 기다리기. 예전에는 읽을 때마다 본문 칸을 서버 값으로 바꿔 넣어서,
    그사이 치던 글이 말없이 사라졌다. 이제 칸은 «마지막으로 맞춘 본문»과 같을 때(손대지 않았을 때)만 따라간다.
    사람이 누른 일(저장·수정본 버리기·올리기·승인)은 그 결과로 칸을 맞춘다(`reset`).

    맞춘 판(`version`)도 같이 든다 — 손대는 사이 남이 새 판을 저장했으면, 내 저장은 그 판 위에 덮지 않고
    서버의 «다른 사람이 먼저 수정했습니다» 로 막힌다.
  */
  const bodyRef = useRef(body)
  bodyRef.current = body
  const base = useRef<{ body: string; version: number } | null>(null)

  /**
   * 다시 읽는다 — 문서가 이 사람에게 더는 안 보이면(지워짐·남의 개인 문서가 됨) `'gone'`.
   * `quiet` 면 못 읽은 사유를 안내 줄에 쓰지 않는다 — 누른 일의 결과를 부르는 쪽이 말한다.
   */
  const load = useCallback(async (
    { reset = false, quiet = false }: { reset?: boolean; quiet?: boolean } = {},
  ): Promise<'ok' | 'gone' | 'failed'> => {
    let d: DocFull
    try {
      d = await api.get<DocFull>(`/api/docs/${docId}`)
    } catch (e) {
      // 처음 읽기가 안 되면 «불러오는 중» 에 멈추지 않는다 — 사유를 그 자리에 그린다.
      if (!quiet) setNote({ tone: 'bad', text: errorText(e) })
      return e instanceof ApiError && (e.status === 404 || e.status === 403) ? 'gone' : 'failed'
    }
    const touched = base.current !== null && bodyRef.current !== base.current.body
    if (reset || !touched) {
      base.current = { body: d.body, version: d.version }
      setBody(d.body)
    }
    setDoc(d)
    const [h, a] = await Promise.allSettled([
      api.get<HistoryRow[]>(`/api/docs/${docId}/history`),
      api.get<AttachmentRow[]>(`/api/docs/${docId}/attachments`),
    ])
    if (h.status === 'fulfilled') setHistory(h.value)
    if (a.status === 'fulfilled') setAttachments(a.value)
    return 'ok'
  }, [docId])
  /** 뒤에서 다시 읽기 — 요약·첨부 기다리기. 고치는 중인 본문은 그대로 둔다. */
  const refresh = useCallback(async () => { await load() }, [load])

  useEffect(() => { void load() }, [load])
  // 요약은 뒤에서 만들어진다 — 다 될 때까지 화면이 한 번씩 더 묻는다.
  usePendingDigests(attachments, refresh)
  useEffect(() => {
    if (view !== 'diff') return
    void api.get<DiffResult>(`/api/docs/${docId}/diff`).then(setDiff).catch((e) => setNote({ tone: 'bad', text: errorText(e) }))
  }, [view, docId])

  /*
    아직 한 번도 못 읽었다 — 읽는 중이거나, 읽지 못했다. 못 읽었으면(볼 수 없는·지워진 문서를 알림의 «→» 로
    연 경우 등) 사유를 말하고 목록으로 돌아갈 길을 둔다. 예전에는 사유를 적어 두고도 그리지 않아 «불러오는 중» 에 멈췄다.
  */
  if (!doc) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
          <button onClick={() => onBack()} className="rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground">
            ← 팀 문서
          </button>
        </header>
        <NoteLine note={note} />
        {!note && <p className="m-0 p-4 text-body-sm text-ink-secondary">불러오는 중입니다.</p>}
      </div>
    )
  }

  const dirty = body !== doc.body
  const author = members.find((m) => m.id === doc.authorId)?.name ?? '—'
  /*
    **검토 중에는 본문을 잠근다** — 고치기 · 첨부 더하기. 서버도 같은 자리를 막는다(422).
    팀장이 읽고 승인하는 본문이 그 사이에 바뀌면, 승인 순간 굳는 것이 팀장이 본 것이 아니게 된다.
  */
  const locked = doc.state === 'review'

  /**
   * 칸의 본문을 저장한다 — 고치기 시작한 판을 보낸다(그사이 남이 저장했으면 서버가 덮지 않고 막는다, 위 `base`).
   * 안 되면 서버가 준 사유를 띄우고 `false` — 칸의 글은 그대로 둔다.
   */
  const writeBody = async (): Promise<boolean> => {
    try {
      await api.patch(`/api/docs/${docId}`, { content: body, version: base.current?.version ?? doc.version })
      return true
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
      return false
    }
  }

  const save = async () => {
    if (!(await writeBody())) return
    setNote({ tone: 'ok', text: '저장했습니다.' })
    await load({ reset: true })
  }

  /*
    **올리기 전에 저장한다.** 검토로 가는 것은 서버에 저장된 본문이다 — 칸에 친 글을 저장하지 않은 채 «팀에 올리기» ·
    «변경 승인 요청» 을 누르면, 예전에는 저장된 옛 본문이 검토로 가고 다시 읽기가 칸을 그 값으로 덮어 친 글이 사라졌다.
    이제 고친 것이 있으면 «저장» 과 같은 길(같은 판)로 먼저 저장하고, 되면 그 글을 올린다.
    저장이 안 되면 올리지 않는다 — 사유를 띄우고 칸의 글은 그대로 둔다.
  */
  const promote = async (ok: string) => {
    if (promoting) return
    setPromoting(true)
    try {
      if (dirty && !(await writeBody())) return
      await act('promote', {}, ok)
    } finally {
      setPromoting(false)
    }
  }

  /*
    누른 뒤 안내 줄은 한 무늬다 — 되면 `ok` 를, 안 되면 서버가 준 사유를 띄우고 **다시 읽는다**
    (보는 사이 팀장이 먼저 승인했으면 거절당한 «검토 중» 을 그대로 두지 않고 지금 상태로 그린다).
    사유는 `text` 로 꺼낸다: `message` 는 코드별 카탈로그 문구로 덮여 「검토 중인 문서가 아닙니다」 같은
    사정이 「알 수 없는 오류입니다」 로 뭉개진다. 다시 읽다 실패해도 거절 사유를 덮지 않는다.

    되고 나서 문서가 이 사람에게 더는 안 보이면 — 팀장이 남의 문서를 반려하면 작성자만 보는 개인 문서가 된다 —
    목록으로 돌아가 안내를 이어 말한다. 다시 읽기의 404 가 «대상이 사라졌습니다.» 로 안내를 덮지 않게.
  */
  const settle = async (job: () => Promise<unknown>, ok?: string) => {
    try {
      await job()
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
      await load({ reset: true, quiet: true })
      return
    }
    const done: Note | null = ok ? { tone: 'ok', text: ok } : null
    setNote(done)
    setRejecting(false); setReason('')
    if (await load({ reset: true, quiet: true }) === 'gone') onBack(done ?? undefined)
  }
  const act = (path: string, payload?: unknown, ok?: string) => settle(() => api.post(`/api/docs/${docId}/${path}`, payload), ok)

  /*
    **검토 요청 취소** — 검토를 요청한 사람(작성자)만. 검토 중에는 본문이 잠기므로, 거둘 길이 없으면
    오타 하나에도 팀장의 승인·반려를 기다려야 한다. 확인 대화상자는 두지 않는다 — 다시 올리면 된다.
  */
  const withdrawButton = doc.state === 'review' && meId !== null && doc.authorId === meId && (
    <button
      onClick={() => void settle(() => withdrawDocReview(docId), '검토 요청을 취소했습니다. 다시 고칠 수 있습니다.')}
      disabled={offline}
      className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
    >
      검토 요청 취소
    </button>
  )

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
        <button onClick={() => onBack()} className="rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground">
          ← 팀 문서
        </button>
        <h1 className="m-0 min-w-0 truncate text-heading text-foreground" title={doc.title}>{doc.title}</h1>
        <span className="flex-none"><StateBadge state={doc.state} /></span>
        <div className="flex-1" />

        {doc.state === 'personal' && (
          <button
            onClick={() => void promote('검토를 요청했습니다.')}
            disabled={offline || promoting}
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
          «나를 기다리는 것» 에 아무 차이 없는 항목이 쌓인다. 견주는 것은 **칸의 글**이다 —
          저장하지 않은 수정도 누르면 먼저 저장되어 올라간다(`promote`).
        */}
        {doc.state === 'team' && doc.approvedBody !== null && body !== doc.approvedBody && (
          <button
            onClick={() => void promote('변경 승인을 요청했습니다.')}
            disabled={offline || promoting}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            변경 승인 요청
          </button>
        )}
        {doc.state === 'review' && canApprove && (
          <>
            {withdrawButton}
            <button onClick={() => setRejecting(true)} disabled={offline} className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60">
              반려
            </button>
            <button
              // 내가 본 판을 함께 보낸다 — 그사이 다른 판이 올라왔으면 서버가 굳히지 않는다.
              onClick={() => void act('approve', { version: doc.version }, '승인했습니다. 이제 전원의 AI 세션에 들어갑니다.')}
              disabled={offline}
              className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
            >
              승인
            </button>
          </>
        )}
        {doc.state === 'review' && !canApprove && (
          <>
            <span className="text-body-sm text-ink-secondary">팀장이 검토 중입니다.</span>
            {withdrawButton}
          </>
        )}
      </header>

      <NoteLine note={note} />

      {/* 올리기 전에 무엇이 일어나는지 먼저 말한다 — 누른 뒤에 알게 하지 않는다 */}
      {doc.state === 'review' && canApprove && (
        <div className="flex-none border-b border-line bg-panel px-4 py-2">
          <p className="m-0 text-body-sm text-ink-secondary">승인하면</p>
          <ul className="m-0 mt-1 list-none text-body-sm text-foreground">
            <li>· 지금 내용이 그대로 굳습니다</li>
            <li>· 전원의 AI 세션에 바로 들어갑니다</li>
            <li>· 작성자에게 알림이 갑니다</li>
          </ul>
        </div>
      )}

      <nav className="flex flex-none gap-1 border-b border-border px-4" aria-label="문서 보기">
        {([['edit', '본문'], ['diff', '승인본과 대조'], ['history', '승인 이력']] as const).map(([id, label]) => (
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
                  {([['draft', '고치는 중'], ['approved', '승인본']] as const).map(([id, label]) => (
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
                  /* 고치는 중(textarea rows=20)과 **같은 높이**여야 한다 — 다르면 탭을
                     오갈 때마다 아래 버튼이 위아래로 뛴다. */
                  <pre className="m-0 h-80 w-full overflow-auto rounded-md border border-line bg-inset px-3 py-2 font-mono text-mono-sm text-ink-secondary">
                    {doc.approvedBody}
                  </pre>
                )
                : (
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                aria-label="본문"
                readOnly={locked}
                disabled={offline}
                className="h-80 w-full resize-y rounded-md border border-line bg-canvas px-3 py-2 font-mono text-mono-sm text-foreground"
              />
                )}
              <div className="mt-2 flex items-center gap-2">
                <button onClick={() => void save()} disabled={!dirty || offline || locked} className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60">
                  저장
                </button>
                {doc.currentSnapshotId && dirty && !locked && (
                  <button
                    onClick={async () => {
                      try { await api.delete(`/api/docs/${docId}/revision`); await load({ reset: true }) }
                      catch (e) { setNote({ tone: 'bad', text: errorText(e) }) }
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

          {doc.currentSnapshotId && <DocDigestPanel docId={docId} digest={doc.digest} onChanged={refresh} />}

          <div className="mt-3 border-t border-line pt-3">
            <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">첨부</p>
            {attachments.length === 0
              ? <p className="m-0 mt-1 text-body-sm text-ink-secondary">첨부가 없습니다.</p>
              : (
                <ul className="m-0 mt-1 list-none">
                  {attachments.map((a) => (
                    <li key={a.id} className="border-b border-line py-1.5 text-body-sm last:border-b-0">
                      <div className="flex items-center gap-2">
                        <a href={`/api/attachments/${a.id}`} target="_blank" rel="noreferrer" className="flex-1 truncate text-foreground no-underline hover:underline">
                          {a.filename}
                        </a>
                        <span className="font-mono text-mono-sm text-ink-secondary">{Math.ceil(a.bytes / 1024)}KB</span>
                        <DigestState row={a} />
                      </div>
                      {/* AI 가 이 파일을 무엇으로 알고 있나 — 틀렸으면 여기서 다시 읽힌다. */}
                      <AttachmentDigestBody row={a} onChanged={refresh} />
                    </li>
                  ))}
                </ul>
              )}
            {/* `relative` — 안의 `sr-only` 파일 입력이 페이지를 기준으로 삼으면
                이 패널이 잘라 주지 못한다. */}
            <label className={cn(
              'relative mt-2 flex items-center justify-center rounded-md border border-dashed border-drop-line bg-drop-surface px-2 py-3 text-label text-ink-secondary',
              locked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
            )}>
              <input
                type="file"
                className="sr-only"
                disabled={offline || locked}
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (!f) return
                  try {
                    const bytes = new Uint8Array(await f.arrayBuffer())
                    let binary = ''
                    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
                    await api.post(`/api/docs/${docId}/attachments`, { filename: f.name, mimeType: f.type || undefined, contentBase64: btoa(binary) })
                    await refresh()
                  } catch (err) { setNote({ tone: 'bad', text: errorText(err) }) }
                }}
              />
              파일 첨부
            </label>
            <p className="m-0 mt-1 text-label text-ink-secondary">
              첨부는 본문이 아닙니다. 붙이면 AI 가 한 번 읽어 요약을 적어 두고, 답할 때
              그 요약을 씁니다 — 원문은 AI 가 필요하다고 판단한 때만 펼쳐 봅니다.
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
              «개인 문서»로 돌아가고 사유가 이력에 남습니다.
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
        아직 승인본이 없습니다.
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
                {r.kind === 'approved' ? '승인' : '반려'}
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

/**
 * **AI 가 이 문서를 무엇으로 알고 있나** — 승인할 때 적어 둔 요약·핵심어.
 *
 * 검색과 AI 맥락 선별이 문서를 이것으로 고른다. 그러니 틀렸으면 「AI 가 그 문서를 안 본다」로
 * 나타난다 — 사람이 확인할 자리가 있어야 하고, 틀렸으면 그 자리에서 다시 읽힌다.
 * 첨부 요약(`AttachmentDigestBody`)과 같은 결·같은 말을 쓴다.
 */
function DocDigestPanel({ docId, digest, onChanged }: { docId: string; digest: DocDigest | null; onChanged: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [tries, setTries] = useState(0)
  const pending = !digest || digest.state === 'pending' || digest.state === null

  // 승인 직후에는 뒤에서 읽는 중이다 — 다 될 때까지 몇 번 더 묻고, 그 뒤로는 사람이 «다시 읽기» 로 깨운다.
  useEffect(() => {
    if (!pending) { if (tries !== 0) setTries(0); return }
    if (tries >= 15) return
    const t = setTimeout(() => { setTries((n) => n + 1); void onChanged() }, 4_000)
    return () => clearTimeout(t)
    // onChanged 는 매 렌더 새로 오므로 박자는 tries 가 정한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, tries])

  const reread = async () => {
    setBusy(true); setErr(null)
    try {
      await api.post(`/api/docs/${docId}/digest`, {})
      await onChanged()
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const ready = digest?.state === 'ready'
  const keywords = (digest?.keywords ?? '').split(',').map((k) => k.trim()).filter(Boolean)

  return (
    <div className="mt-3 border-t border-line pt-3">
      <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">AI 요약</p>
      {ready
        ? (
          <>
            {digest?.summary && (
              <p className={cn('m-0 mt-1 whitespace-pre-wrap text-label text-foreground', !expanded && 'line-clamp-4')}>
                {digest.summary}
              </p>
            )}
            {keywords.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {keywords.map((k) => (
                  <span key={k} className="rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">{k}</span>
                ))}
              </div>
            )}
          </>
        )
        : (
          <p className="m-0 mt-1 text-label text-ink-secondary">
            {digest?.state === 'failed' ? '읽다 실패' : pending && tries < 15 ? 'AI 가 읽는 중입니다.' : 'AI 가 아직 읽지 않았습니다.'}
          </p>
        )}
      <div className="mt-1 flex items-center gap-2">
        {ready && (digest?.summary?.length ?? 0) > 120 && (
          <button
            onClick={() => setExpanded(!expanded)}
            className="rounded px-1 text-label text-ink-secondary underline-offset-2 hover:text-foreground hover:underline"
          >
            {expanded ? '접기' : '더 보기'}
          </button>
        )}
        {ready && digest?.by && digest.by !== 'plain' && (
          <span className="text-label text-ink-secondary">{digest.by}</span>
        )}
        {digest?.state !== 'pending' && (
          <button
            onClick={() => void reread()}
            disabled={busy}
            className="rounded px-1 text-label text-ink-secondary underline-offset-2 hover:text-foreground hover:underline disabled:opacity-60"
          >
            {busy ? '읽는 중' : '다시 읽기'}
          </button>
        )}
      </div>
      <div role="alert">{err && <p className="m-0 mt-0.5 text-label text-danger">{err}</p>}</div>
    </div>
  )
}
