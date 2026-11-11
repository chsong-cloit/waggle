import { useCallback, useEffect, useRef, useState } from 'react'
import type { DocStale } from '@waggle/contracts'
import { api, ApiError, errorText } from '@/lib/api'
import { AttachmentLink } from '@/components/attachment-link'
import { AttachmentDigestBody, DigestState, usePendingDigests, type AttachmentDigestRow } from '@/components/attachment-digest'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'
import { OfflineNotice } from '@/components/primitives'

/**
 * `knowledge` — 팀 문서.
 *
 * **문서는 올릴 때 자리를 고른다 — 개인 문서 / 팀 문서.** 팀 문서는 올리거나 저장하는 순간 팀 전원이 보고
 * 전원의 AI 세션에 들어간다. 개인 문서는 쓴 사람만 본다. 검토 요청 · 승인 절차는 없다.
 *
 * **파일이 곧 문서다.** 파일을 올리면 그 파일이 문서가 되고(제목은 파일 이름에서), 본문은 파일에서 읽은 글이다.
 * 글을 읽을 수 없는 파일(그림 등)도 문서다 — AI 는 그 파일의 요약으로 안다.
 */

type DocState = 'personal' | 'team'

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
  /** 파일로 올린 문서면 그 파일 이름. */
  fileName?: string | null
  /** 가리키는 코드가 저장소에서 바뀌었다 — 목록은 섰는지만 안다(무엇이 바뀌었는지는 상세). */
  stale?: boolean
  /** 찾을 때만 온다 — 어디서 맞았나. */
  match?: { field: MatchField; text: string } | null
}

type MatchField = 'title' | 'summary' | 'keywords' | 'heading' | 'body'
const MATCH_LABEL: Record<MatchField, string> = { title: '제목', summary: '요약', keywords: '핵심어', heading: '절 제목', body: '본문' }

/** 팀 문서로 저장할 때 AI 가 적어 둔 것 — 검색과 AI 맥락 선별이 문서를 이것으로 고른다. */
interface DocDigest {
  summary: string | null
  keywords: string
  state: 'pending' | 'ready' | 'failed' | null
  by: string | null
  at: string | null
}

interface AttachmentRow extends AttachmentDigestRow { mimeType: string; createdAt: string }

interface DocFull extends Omit<DocRow, 'stale'> {
  /** 가리키는 코드가 바뀌었다 — 어느 파일 · 어느 커밋인지. 없으면 `null`. */
  stale: DocStale | null
  body: string
  /** 팀에 나가 있는 판의 본문 — 팀 문서는 저장할 때마다 본문과 같아진다. */
  approvedBody: string | null
  approvedSections: Array<{ anchor: string; heading: string; order: number; summary?: string | null }>
  approvedAt: string | null
  digest: DocDigest | null
  /** 파일로 올린 문서면 그 파일 — 이 파일이 곧 문서다. */
  file: AttachmentRow | null
}

interface HistoryRow {
  at: string
  /** `published` 팀에 나간 판 · `rejected` 승인 절차가 있던 때의 반려(옛 기록). */
  kind: 'published' | 'rejected'
  actorId: string | null
  snapshotId: string | null
  reason: string | null
}

interface Member { id: string; name: string }
interface EpicRow { id: string; title: string }
/** 올리기·파일 바꾸기의 응답 — 파일에서 글을 얼마나 읽었나. */
interface FileRead { filename: string; readable: boolean; partial: boolean }

const STATE_LABEL: Record<DocState, string> = { personal: '개인 문서', team: '팀 문서' }
const STATE_HINT: Record<DocState, string> = {
  personal: '나만 봅니다.',
  team: '팀 전원이 보고, 전원의 AI 세션에 들어갑니다.',
}

/** 파일 한 건의 상한 — 서버와 같은 값. 다 올린 뒤에야 거절당하지 않게 고르는 자리에서 먼저 본다. */
const FILE_MAX_BYTES = 10 * 1024 * 1024

/** 등급은 **색만으로 말하지 않는다** — 라벨이 항상 함께 간다. */
function StateBadge({ state }: { state: DocState }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-label font-medium',
        state === 'team' ? 'bg-doc-team-surface text-doc-team' : 'bg-inset text-ink-secondary',
      )}
    >
      {state === 'team' && <Icon paths={icons.check} size={10} className="flex-none" />}
      {STATE_LABEL[state] ?? state}
    </span>
  )
}

/** 가리키는 코드가 바뀐 문서 옆의 표시 — 색이 아니라 글자가 말한다. */
function StaleBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-sm bg-warning-surface px-1.5 py-0.5 text-label font-medium text-warning">
      <Icon paths={icons.warning} size={10} className="flex-none" />
      낡았을 수 있음
    </span>
  )
}

/** 한 번에 보이는 경로 수 — 나머지는 «외 N개». */
const STALE_PATHS_SHOWN = 3

/**
 * «이 문서가 가리키는 코드가 바뀌었습니다» (F-11 · R-138).
 *
 * **틀렸다는 뜻이 아니다** — 다시 봐야 한다는 뜻이다. 그래서 길이 둘이다: 고쳐서 저장하면 저절로 사라지고,
 * 읽어 보니 그대로 맞으면 «확인했습니다» 로 내린다. 무엇이 바뀌었는지를 그대로 보인다 — 어느 파일 · 어느 변경.
 */
function StaleNotice({ stale, disabled, onConfirm }: { stale: DocStale; disabled: boolean; onConfirm: () => void | Promise<void> }) {
  const shown = stale.paths.slice(0, STALE_PATHS_SHOWN)
  const more = stale.paths.length - shown.length
  return (
    <section aria-label="낡았을 수 있음" className="flex flex-none flex-wrap items-start gap-3 border-b border-border bg-warning-surface px-4 py-2">
      <Icon paths={icons.warning} size={15} className="mt-0.5 flex-none text-warning" />
      <div className="min-w-0 flex-1">
        <p className="m-0 text-body-sm text-warning">이 문서가 가리키는 코드가 바뀌었습니다. 낡았을 수 있습니다 — 고쳐서 저장하거나, 그대로 맞으면 «확인했습니다» 를 누르세요.</p>
        <p className="m-0 mt-0.5 text-label text-ink-secondary">
          <span className="font-mono">{stale.repo}</span>
          {' · '}
          {shown.map((p, i) => <span key={p}>{i > 0 && ', '}<span className="font-mono">{p}</span></span>)}
          {more > 0 && ` 외 ${more}개`}
          {stale.url && /^https?:\/\//i.test(stale.url) && (
            <>
              {' · '}
              <a href={stale.url} target="_blank" rel="noreferrer" className="text-accent-on-surface underline-offset-2 hover:underline">바뀐 내용 보기</a>
            </>
          )}
        </p>
      </div>
      <button
        onClick={() => void onConfirm()}
        disabled={disabled}
        className="flex-none rounded-md border border-line bg-canvas px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
      >
        확인했습니다
      </button>
    </section>
  )
}

/**
 * 누른 뒤 한 줄 — 저장·올리기의 결과와 서버가 준 거절 사유.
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

/** 파일을 서버가 받는 모양으로 — 이름 · 형식 · base64. 상한을 넘으면 읽기 전에 거절한다. */
async function readFile(f: File): Promise<{ filename: string; mimeType?: string; contentBase64: string }> {
  if (f.size > FILE_MAX_BYTES) throw new Error('파일은 한 건에 10MB 까지입니다.')
  if (f.size === 0) throw new Error('빈 파일은 올릴 수 없습니다.')
  const bytes = new Uint8Array(await f.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { filename: f.name, mimeType: f.type || undefined, contentBase64: btoa(binary) }
}

/** 파일에서 글을 얼마나 읽었는지 — 못 읽었거나 앞부분만 읽었으면 말한다(조용히 넘기지 않는다). */
function fileReadNote(read: FileRead | undefined, ok: string): Note {
  if (read && !read.readable) return { tone: 'ok', text: `${ok} 이 파일에서는 글을 읽지 못했습니다 — AI 는 파일 요약으로 압니다.` }
  if (read?.partial) return { tone: 'ok', text: `${ok} 파일이 길어 앞부분만 본문으로 읽었습니다 — 원본 파일은 그대로 있습니다.` }
  return { tone: 'ok', text: ok }
}

const sizeText = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.ceil(bytes / 1024))}KB`)
const dayText = (at: string) => new Date(at).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })

export function Knowledge({ docId }: { docId?: string } = {}) {
  const [docs, setDocs] = useState<DocRow[]>([])
  // 알림·근거에서 바로 열 수 있게 한다 — 목록만 뜨면 그 문서를 다시 찾아야 한다.
  const [openId, setOpenId] = useState<string | null>(docId ?? null)
  useEffect(() => { if (docId) setOpenId(docId) }, [docId])
  const [members, setMembers] = useState<Member[]>([])
  const [epics, setEpics] = useState<EpicRow[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const [creating, setCreating] = useState(false)
  /** 문서 한 장에서 돌아오며 남긴 한 줄 — 삭제했으면 «삭제했습니다.» 를 목록에서 이어 말한다. */
  const [listNote, setListNote] = useState<Note | null>(null)
  /** 방금 올린 문서를 열 때 상세에 이어 말할 한 줄(파일에서 글을 얼마나 읽었나). */
  const [openNote, setOpenNote] = useState<Note | null>(null)

  const me = getMe()
  const isLead = me?.user.role === 'lead' || me?.user.role === 'admin'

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
  }
  const [filter, setFilter] = useState<DocState | 'all'>('all')
  const shown = filter === 'all' ? inEpic : inEpic.filter((d) => d.state === filter)

  if (openId) {
    return (
      <DocDetail
        key={openId}
        docId={openId}
        isLead={isLead}
        meId={me?.user.id ?? null}
        members={members}
        epics={epics}
        offline={offline}
        firstNote={openNote}
        onBack={(n) => { setListNote(n ?? null); setOpenNote(null); setOpenId(null); void load() }}
      />
    )
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 text-heading text-foreground">팀 문서</h1>
        <span className="min-w-0 truncate text-body-sm text-ink-secondary">팀 문서는 전원의 AI 세션에 들어갑니다. 개인 문서는 나만 봅니다.</span>
        <div className="flex-1" />
        <button
          onClick={() => setCreating(true)}
          disabled={offline}
          className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
        >
          문서 올리기
        </button>
      </header>

      {offline && <OfflineNotice />}
      <NoteLine note={listNote} />

      <div className="flex flex-none flex-wrap items-center gap-2 border-b border-line px-4 py-2">
        {([
          ['all', `전체 ${inEpic.length}`],
          ['team', `팀 문서 ${counts.team}`],
          ['personal', `개인 문서 ${counts.personal}`],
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
              <>
                <p className="m-0 text-body-sm text-ink-secondary">파일을 올리거나 글로 써서 문서를 만듭니다.</p>
                {/* 빈 화면에서 다음에 할 일이 한 번에 닿게 — 머리줄 단추를 찾아 올라가지 않는다 */}
                <button
                  onClick={() => setCreating(true)}
                  disabled={offline}
                  className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
                >
                  문서 올리기
                </button>
              </>
            )}
          </div>
        )}

        {shown.length > 0 && (
          <table className="w-full border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-line text-left">
                {['제목', '상태', '소속 에픽', '고친 날', '작성'].map((h) => (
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
                    <button onClick={() => { setListNote(null); setOpenNote(null); setOpenId(d.id) }} className="text-left text-foreground hover:underline">
                      {d.title}
                    </button>
                    {/* 파일로 올린 문서 — 무슨 파일인지 */}
                    {d.fileName && (!d.match || d.match.field === 'title') && (
                      <p className="m-0 truncate font-mono text-mono-sm text-ink-secondary">{d.fileName}</p>
                    )}
                    {/* 왜 이 문서가 나왔나 — 제목만 늘어놓으면 하나씩 열어 봐야 안다 */}
                    {d.match && d.match.field !== 'title' && (
                      <p className="m-0 truncate text-label text-ink-secondary">
                        {MATCH_LABEL[d.match.field]} · {d.match.text}
                      </p>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-1.5">
                    <span className="flex items-center gap-1.5">
                      <StateBadge state={d.state} />
                      {d.stale && <StaleBadge />}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-1.5 text-ink-secondary">
                    {d.epicId ? epics.find((e) => e.id === d.epicId)?.title ?? '알 수 없는 에픽' : '전체 공통'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-1.5 font-mono text-mono-sm text-ink-secondary">{dayText(d.updatedAt)}</td>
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
          defaultEpicId={epicFilter !== 'all' && epicFilter !== 'common' ? epicFilter : ''}
          onCancel={() => setCreating(false)}
          onCreated={(id, note) => { setCreating(false); setListNote(null); setOpenNote(note); setOpenId(id) }}
        />
      )}
    </div>
  )
}

/**
 * «문서 올리기» — **자리(개인 / 팀)를 고르고, 파일을 올리거나 글로 쓴다.**
 *
 * 전에는 제목만 받아 빈 문서를 만들고, 본문과 파일은 연 뒤에 따로 넣어야 했다. 이제 한 번에 끝난다 —
 * 파일을 고르면 그 파일이 문서가 되고(제목은 파일 이름에서), 파일이 없으면 제목과 글로 만든다.
 */
function NewDoc({
  epics, defaultEpicId, onCancel, onCreated,
}: {
  epics: EpicRow[]
  defaultEpicId: string
  onCancel: () => void
  onCreated: (id: string, note: Note) => void
}) {
  const [state, setState] = useState<DocState>('personal')
  const [file, setFile] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [epicId, setEpicId] = useState(defaultEpicId)
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const pick = (f: File | null | undefined) => {
    if (!f) return
    if (f.size > FILE_MAX_BYTES) { setErr('파일은 한 건에 10MB 까지입니다.'); return }
    setErr(null); setFile(f)
  }
  const ready = !!file || !!title.trim()

  const submit = async () => {
    if (!ready || busy) return
    setBusy(true); setErr(null)
    try {
      const made = await api.post<{ id: string; file?: FileRead }>('/api/docs', {
        title: title.trim() || undefined,
        epicId: epicId || undefined,
        state,
        ...(file ? { file: await readFile(file) } : { content }),
      })
      onCreated(made.id, fileReadNote(made.file, state === 'team' ? '팀 문서로 올렸습니다.' : '개인 문서로 올렸습니다.'))
    } catch (e) {
      setErr(errorText(e)); setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label="문서 올리기">
      <div className="max-h-full w-full max-w-lg overflow-auto rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">문서 올리기</h2>
        <div role="alert">{err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}</div>

        <fieldset className="m-0 mt-3 border-0 p-0">
          <legend className="p-0 text-label text-ink-secondary">올릴 곳</legend>
          <div className="mt-1 grid grid-cols-2 gap-2">
            {(['personal', 'team'] as const).map((id) => (
              <label
                key={id}
                className={cn(
                  'flex cursor-pointer flex-col gap-0.5 rounded-md border px-3 py-2',
                  state === id ? 'border-accent bg-accent-surface' : 'border-line hover:bg-inset',
                )}
              >
                <span className="flex items-center gap-2 text-body-sm font-medium text-foreground">
                  <input type="radio" name="wg-newdoc-state" checked={state === id} onChange={() => setState(id)} className="m-0" />
                  {STATE_LABEL[id]}
                </span>
                <span className="text-label text-ink-secondary">{STATE_HINT[id]}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {/* 파일을 끌어다 놓거나 눌러 고른다 — `relative` 는 안의 `sr-only` 입력이 이 상자를 기준으로 잡히게 */}
        <label
          onDragOver={(e) => { e.preventDefault(); setOver(true) }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files?.[0]) }}
          className={cn(
            'relative mt-3 flex cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed px-3 py-4 text-center',
            over ? 'border-accent bg-accent-surface' : 'border-drop-line bg-drop-surface',
          )}
        >
          <input
            type="file"
            className="sr-only"
            aria-label="문서로 올릴 파일"
            onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }}
          />
          {file
            ? (
              <>
                <span className="max-w-full truncate font-mono text-mono-sm text-foreground">{file.name}</span>
                <span className="text-label text-ink-secondary">{sizeText(file.size)} · 이 파일이 문서가 됩니다</span>
              </>
            )
            : (
              <>
                <span className="text-body-sm text-foreground">파일을 끌어다 놓거나 눌러서 선택하세요</span>
                <span className="text-label text-ink-secondary">올린 파일이 곧 문서가 됩니다 · 한 건에 10MB 까지</span>
              </>
            )}
        </label>
        {file && (
          <button onClick={() => setFile(null)} className="mt-1 rounded px-1 text-label text-ink-secondary underline-offset-2 hover:text-foreground hover:underline">
            파일 빼기
          </button>
        )}

        <label htmlFor="wg-newdoc-title" className="mt-3 block text-label text-ink-secondary">제목</label>
        <input
          id="wg-newdoc-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          autoFocus
          // 파일을 올리면 비워 둬도 된다 — 파일 이름이 제목이 된다
          placeholder={file ? file.name.replace(/\.[^.]+$/, '') : ''}
          className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground"
        />

        {!file && (
          <>
            <label htmlFor="wg-newdoc-body" className="mt-2 block text-label text-ink-secondary">본문</label>
            <textarea
              id="wg-newdoc-body"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={6}
              className="mt-1 w-full resize-y rounded-md border border-line bg-canvas px-2.5 py-1.5 font-mono text-mono-sm text-foreground"
            />
          </>
        )}

        <label htmlFor="wg-newdoc-epic" className="mt-2 block text-label text-ink-secondary">소속 에픽</label>
        <select id="wg-newdoc-epic" value={epicId} onChange={(e) => setEpicId(e.target.value)} className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground">
          <option value="">전체 공통</option>
          {epics.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
        </select>
        <p className="m-0 mt-1 text-label text-ink-secondary">에픽을 고르면 그 에픽의 세션에서만 씁니다.</p>

        <div className="mt-3 flex justify-end gap-2">
          <button onClick={onCancel} disabled={busy} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset disabled:opacity-60">취소</button>
          <button
            onClick={() => void submit()}
            disabled={!ready || busy}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            {busy ? '올리는 중' : '올리기'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────── 문서 한 장 ───────────────────────────

type View = 'edit' | 'history'

/**
 * 절 목차 — 누르면 **팀에 나가 있는 판**의 그 절을 편다. AI 가 근거로 읽는 단위가 이 절이다.
 */
function SnapshotSections({ snapshotId, sections, onError }: {
  snapshotId: string
  sections: Array<{ anchor: string; heading: string; order: number; summary?: string | null }>
  onError: (m: string) => void
}) {
  const [open, setOpen] = useState<{ anchor: string; heading: string; body: string } | null>(null)

  return (
    <div className="mb-2 rounded-md border border-line bg-inset p-2">
      <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">목차</p>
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

/** 문서 제목 — 눌러 고친다. Enter 저장 · Esc 취소. */
function DocTitle({ value, onSave, disabled }: { value: string; onSave: (next: string) => Promise<void>; disabled: boolean }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const done = useRef(false)
  useEffect(() => { if (!editing) setDraft(value) }, [value, editing])

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => { done.current = false; setEditing(true) }}
        disabled={disabled}
        title={value}
        className="m-0 min-w-0 truncate rounded-md px-1 text-left text-heading text-foreground hover:bg-inset disabled:hover:bg-transparent"
      >
        <h1 className="m-0 inline text-heading">{value}</h1>
      </button>
    )
  }
  const commit = async () => {
    if (done.current) return
    done.current = true
    const next = draft.trim()
    if (next && next !== value) await onSave(next)
    setEditing(false)
  }
  return (
    <input
      autoFocus
      value={draft}
      aria-label="문서 제목 바꾸기"
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void commit() }
        if (e.key === 'Escape') { e.preventDefault(); done.current = true; setDraft(value); setEditing(false) }
      }}
      className="min-w-0 flex-1 rounded-md border border-line bg-canvas px-2 py-1 text-heading text-foreground"
    />
  )
}

function DocDetail({
  docId, isLead, meId, members, epics, offline, firstNote, onBack,
}: {
  docId: string
  /** 팀장·관리자 — 남이 쓴 팀 문서도 지울 수 있다. */
  isLead: boolean
  meId: string | null
  members: Member[]
  epics: EpicRow[]
  offline: boolean
  /** 방금 올리고 들어왔을 때 이어 말할 한 줄. */
  firstNote: Note | null
  /** 목록으로 — 문서가 사라졌으면(지움) 남길 한 줄을 함께 넘긴다. */
  onBack: (note?: Note) => void
}) {
  const [doc, setDoc] = useState<DocFull | null>(null)
  const [body, setBody] = useState('')
  const [view, setView] = useState<View>('edit')
  const [history, setHistory] = useState<HistoryRow[]>([])
  const [attachments, setAttachments] = useState<AttachmentRow[]>([])
  const [note, setNote] = useState<Note | null>(firstNote)
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState(false)

  /*
    **고치는 중인 본문은 덮지 않는다.**

    이 화면은 문서를 «뒤에서» 여러 번 다시 읽는다 — AI 요약이 다 될 때까지 4초마다(저장 직후 늘 돈다),
    요약 «다시 읽기», 파일 요약 기다리기. 읽을 때마다 본문 칸을 서버 값으로 바꿔 넣으면 그사이 치던 글이
    말없이 사라진다. 칸은 «마지막으로 맞춘 본문»과 같을 때(손대지 않았을 때)만 따라간다.
    사람이 누른 일(저장·올리기·파일 바꾸기)은 그 결과로 칸을 맞춘다(`reset`).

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
  // 요약은 뒤에서 만들어진다 — 다 될 때까지 화면이 한 번씩 더 묻는다. 문서 자체인 파일도 같이 본다.
  usePendingDigests(doc?.file ? [doc.file, ...attachments] : attachments, refresh)

  /*
    아직 한 번도 못 읽었다 — 읽는 중이거나, 읽지 못했다. 못 읽었으면(볼 수 없는·지워진 문서를 알림의 «→» 로
    연 경우 등) 사유를 말하고 목록으로 돌아갈 길을 둔다.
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

  const mine = meId !== null && doc.authorId === meId
  const canDelete = mine || (doc.state === 'team' && isLead)
  const author = members.find((m) => m.id === doc.authorId)?.name ?? '—'
  /*
    저장할 것이 있나 — 칸의 글이 저장된 본문과 다르거나, **팀에 나간 판이 본문과 다르다**
    (승인 절차가 있던 때 승인받지 못하고 남은 수정본). 뒤쪽은 저장을 누르면 팀에 반영된다.
  */
  const dirty = body !== doc.body
  const stale = doc.state === 'team' && doc.approvedBody !== null && doc.body !== doc.approvedBody
  const lastSaved = doc.state === 'team' && doc.approvedAt ? doc.approvedAt : doc.updatedAt

  /** 고친다 — 제목 · 본문 · 에픽 · 자리. 되면 `ok` 를 말하고 그 결과로 칸을 맞춘다. 안 되면 사유를 띄우고 칸은 그대로. */
  const patch = async (change: { title?: string; content?: string; state?: DocState; epicId?: string | null }, ok: string) => {
    if (busy) return
    setBusy(true)
    try {
      /*
        본문을 보낼 때는 **고치기 시작한 판**을 보낸다 — 그사이 남이 저장했으면 서버가 덮지 않고 막는다.
        본문을 안 건드리는 일(제목 · 에픽)은 지금 판(version)을 실어 보낸다. 그때 치던 글이 있으면, 내 저장으로 판이
        올라간 것을 따라간다 — 안 따라가면 다음 본문 저장이 «남이 먼저 수정했습니다» 로 헛되이 막힌다.
      */
      const mineOnly = base.current?.version === doc.version
      const version = change.content !== undefined ? base.current?.version ?? doc.version : doc.version
      const r = await api.patch<{ version: number }>(`/api/docs/${docId}`, { ...change, version })
      if (change.content === undefined && mineOnly && base.current) base.current = { ...base.current, version: r.version }
      setNote({ tone: 'ok', text: ok })
      // 본문을 보낸 것이 아니면 치던 글은 그대로 둔다
      await load({ reset: change.content !== undefined, quiet: true })
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
      await load({ quiet: true })
    } finally {
      setBusy(false)
    }
  }

  const save = () => patch({ content: body }, doc.state === 'team' ? '저장했습니다. 팀에 반영됐습니다.' : '저장했습니다.')

  /** 자리를 바꾼다 — 치던 글이 있으면 그것까지 함께 저장한다(올린 뒤에 «저장 안 한 글» 이 남지 않게). */
  const move = (to: DocState) => patch(
    { state: to, ...(dirty ? { content: body } : {}) },
    to === 'team' ? '팀 문서로 올렸습니다. 이제 전원의 AI 세션에 들어갑니다.' : '개인 문서로 돌렸습니다. 이제 나만 봅니다.',
  )

  const replaceFile = async (f: File | undefined) => {
    if (!f || busy) return
    setBusy(true)
    try {
      const r = await api.post<{ file?: FileRead }>(`/api/docs/${docId}/file`, { ...(await readFile(f)), version: doc.version })
      setNote(fileReadNote(r.file, doc.state === 'team' ? '파일을 바꿨습니다. 팀에 반영됐습니다.' : '파일을 바꿨습니다.'))
      await load({ reset: true, quiet: true })
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    setBusy(true)
    try {
      await api.delete(`/api/docs/${docId}`)
      onBack({ tone: 'ok', text: `«${doc.title}» 문서를 삭제했습니다.` })
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) }); setRemoving(false); setBusy(false)
    }
  }

  const showError = (m: string) => setNote({ tone: 'bad', text: m })

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
        <button onClick={() => onBack()} className="flex-none rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground">
          ← 팀 문서
        </button>
        <DocTitle value={doc.title} disabled={offline || busy} onSave={(next) => patch({ title: next }, '제목을 바꿨습니다.')} />
        <span className="flex-none"><StateBadge state={doc.state} /></span>
        <div className="flex-1" />

        {/* 자리를 바꾸는 것은 작성자만 — 남이 내 문서를 팀에서 내리지 못한다 */}
        {mine && doc.state === 'personal' && (
          <button
            onClick={() => void move('team')}
            disabled={offline || busy}
            className="flex-none rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            팀 문서로 올리기
          </button>
        )}
        {mine && doc.state === 'team' && (
          <button
            onClick={() => void move('personal')}
            disabled={offline || busy}
            className="flex-none rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            개인 문서로 돌리기
          </button>
        )}
        {canDelete && (
          <button
            onClick={() => setRemoving(true)}
            disabled={offline || busy}
            className="flex-none rounded-md border border-line px-2.5 py-1 text-label text-danger hover:bg-danger-surface disabled:opacity-60"
          >
            삭제
          </button>
        )}
      </header>

      <NoteLine note={note} />

      {doc.stale && (
        <StaleNotice
          stale={doc.stale}
          disabled={offline || busy}
          onConfirm={async () => {
            setBusy(true)
            try {
              await api.post(`/api/docs/${docId}/stale/confirm`, {})
              setNote({ tone: 'ok', text: '확인했습니다. 표시를 내렸습니다.' })
              await refresh()
            } catch (e) {
              setNote({ tone: 'bad', text: errorText(e) })
            } finally {
              setBusy(false)
            }
          }}
        />
      )}

      <nav className="flex flex-none gap-1 border-b border-border px-4" aria-label="문서 보기">
        {([['edit', '본문'], ['history', '저장 이력']] as const).map(([id, label]) => (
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
              {/* **파일이 곧 문서다** — 원본을 본문 위에 세운다. 아래 글은 이 파일에서 읽은 것이다. */}
              {doc.file && (
                <div className="mb-3 rounded-md border border-line bg-panel p-3">
                  <div className="flex items-center gap-2">
                    <Icon paths={icons.docs} size={14} className="flex-none text-ink-secondary" />
                    <AttachmentLink
                      id={doc.file.id}
                      filename={doc.file.filename}
                      className="min-w-0 flex-1 truncate font-mono text-mono-sm text-foreground no-underline hover:underline"
                    >
                      {doc.file.filename}
                    </AttachmentLink>
                    <span className="flex-none font-mono text-mono-sm text-ink-secondary">{sizeText(doc.file.bytes)}</span>
                    <DigestState row={doc.file} />
                    <label className={cn(
                      'relative flex-none rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset',
                      offline || busy ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                    )}>
                      <input
                        type="file"
                        className="sr-only"
                        disabled={offline || busy}
                        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void replaceFile(f) }}
                      />
                      파일 바꾸기
                    </label>
                  </div>
                  <p className="m-0 mt-1 text-label text-ink-secondary">이 파일이 문서입니다. 파일 이름을 누르면 원본을 엽니다.</p>
                  {/* AI 가 이 파일을 무엇으로 알고 있나 — 틀렸으면 여기서 다시 읽힌다. */}
                  <AttachmentDigestBody row={doc.file} onChanged={refresh} />
                </div>
              )}

              {/* 긴 문서에서 AI 가 근거로 삼는 절이 어디인지 — 누르면 팀에 나가 있는 판의 그 절을 편다 */}
              {doc.state === 'team' && doc.currentSnapshotId && doc.approvedSections.length > 1 && (
                <SnapshotSections snapshotId={doc.currentSnapshotId} sections={doc.approvedSections} onError={showError} />
              )}

              {stale && !dirty && (
                <p className="m-0 mb-2 rounded-md border border-warning/40 bg-warning-surface px-3 py-2 text-body-sm text-foreground">
                  팀에 반영되지 않은 수정본입니다. 저장하면 팀에 반영됩니다.
                </p>
              )}

              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                aria-label={doc.file ? '파일에서 읽은 글' : '본문'}
                disabled={offline}
                placeholder={doc.file ? '이 파일에서는 글을 읽지 못했습니다.' : ''}
                className="h-80 w-full resize-y rounded-md border border-line bg-canvas px-3 py-2 font-mono text-mono-sm text-foreground"
              />
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  onClick={() => void save()}
                  disabled={(!dirty && !stale) || offline || busy}
                  className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
                >
                  저장
                </button>
                {dirty && (
                  <button
                    onClick={() => setBody(doc.body)}
                    className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset"
                  >
                    되돌리기
                  </button>
                )}
                {dirty
                  ? <span className="text-body-sm text-warning">저장하지 않은 변경이 있습니다.</span>
                  : <span className="text-label text-ink-secondary">{doc.state === 'team' ? '저장하면 바로 팀에 반영됩니다.' : STATE_HINT.personal}</span>}
              </div>
            </>
          )}

          {view === 'history' && (
            <HistoryView rows={history} members={members} personal={doc.state === 'personal'} />
          )}
        </div>

        <aside className="w-64 flex-none overflow-y-auto border-l border-border bg-panel p-4">
          <Row label="상태"><StateBadge state={doc.state} /></Row>
          <Row label="소속 에픽">
            {/* 잘못 고른 에픽을 여기서 바로 고친다 — 전에는 지우고 다시 만들어야 했다 */}
            <select
              value={doc.epicId ?? ''}
              onChange={(e) => void patch({ epicId: e.target.value || null }, '소속 에픽을 바꿨습니다.')}
              disabled={offline || busy}
              aria-label="소속 에픽"
              className="w-full rounded-md border border-line bg-canvas px-1.5 py-1 text-body-sm text-foreground"
            >
              <option value="">전체 공통</option>
              {doc.epicId && !epics.some((e) => e.id === doc.epicId) && <option value={doc.epicId}>알 수 없는 에픽</option>}
              {epics.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
            </select>
          </Row>
          <Row label="작성"><span className="text-body-sm text-foreground">{author}</span></Row>
          <Row label="마지막 저장">
            <span className="font-mono text-mono-sm text-ink-secondary">
              {new Date(lastSaved).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
            </span>
          </Row>

          {doc.currentSnapshotId && <DocDigestPanel docId={docId} digest={doc.digest} onChanged={refresh} />}

          <div className="mt-3 border-t border-line pt-3">
            <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">딸린 파일</p>
            {attachments.length === 0
              ? <p className="m-0 mt-1 text-body-sm text-ink-secondary">딸린 파일이 없습니다.</p>
              : (
                <ul className="m-0 mt-1 list-none p-0">
                  {attachments.map((a) => (
                    <li key={a.id} className="border-b border-line py-1.5 text-body-sm last:border-b-0">
                      <div className="flex items-center gap-2">
                        <AttachmentLink id={a.id} filename={a.filename} className="min-w-0 flex-1 truncate text-foreground no-underline hover:underline">
                          {a.filename}
                        </AttachmentLink>
                        <span className="flex-none font-mono text-mono-sm text-ink-secondary">{sizeText(a.bytes)}</span>
                        <DigestState row={a} />
                        <button
                          onClick={async () => {
                            try { await api.delete(`/api/attachments/${a.id}`); await refresh() }
                            catch (e) { showError(errorText(e)) }
                          }}
                          disabled={offline}
                          aria-label={`${a.filename} 빼기`}
                          className="flex-none rounded px-1 text-label text-ink-secondary hover:text-danger disabled:opacity-60"
                        >
                          ×
                        </button>
                      </div>
                      {/* AI 가 이 파일을 무엇으로 알고 있나 — 틀렸으면 여기서 다시 읽힌다. */}
                      <AttachmentDigestBody row={a} onChanged={refresh} />
                    </li>
                  ))}
                </ul>
              )}
            {/* `relative` — 안의 `sr-only` 파일 입력이 페이지를 기준으로 삼으면 이 패널이 잘라 주지 못한다. */}
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); void attach(e.dataTransfer.files?.[0]) }}
              className={cn(
                'relative mt-2 flex items-center justify-center rounded-md border border-dashed border-drop-line bg-drop-surface px-2 py-3 text-label text-ink-secondary',
                offline ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
              )}
            >
              <input
                type="file"
                className="sr-only"
                disabled={offline}
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void attach(f) }}
              />
              파일 더하기
            </label>
            <p className="m-0 mt-1 text-label text-ink-secondary">
              문서에 곁들이는 자료입니다. AI 가 한 번 읽어 요약을 적어 두고, 필요할 때만 원문을 펼쳐 봅니다.
            </p>
          </div>
        </aside>
      </div>

      {removing && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label="문서 삭제">
          <div className="w-full max-w-md rounded-xl border border-line bg-panel p-4">
            <h2 className="m-0 text-body font-semibold text-foreground">문서 삭제</h2>
            <p className="m-0 mt-2 text-body-sm text-foreground">«{doc.title}» 문서를 삭제합니다. 파일과 딸린 파일도 함께 삭제되고, 되돌릴 수 없습니다.</p>
            {doc.state === 'team' && <p className="m-0 mt-1 text-body-sm text-ink-secondary">팀 전원의 AI 세션에서도 빠집니다.</p>}
            <div className="mt-3 flex justify-end gap-2">
              <button onClick={() => setRemoving(false)} disabled={busy} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset disabled:opacity-60">취소</button>
              <button
                onClick={() => void remove()}
                disabled={busy}
                className="rounded-md bg-danger px-3 py-1.5 text-label font-medium text-danger-fg hover:opacity-90 disabled:opacity-60"
              >
                삭제
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )

  /** 딸린 파일을 더한다 — 고르는 자리에서 크기를 먼저 본다. */
  async function attach(f: File | undefined) {
    if (!f) return
    try {
      await api.post(`/api/docs/${docId}/attachments`, await readFile(f))
      await refresh()
    } catch (e) { showError(errorText(e)) }
  }
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 py-1.5">
      <span className="w-20 flex-none pt-0.5 text-label text-ink-secondary">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/** 이 문서가 팀에 나간 판들 — 저장할 때마다 한 줄. 승인 절차가 있던 때의 반려도 그대로 보인다. */
function HistoryView({ rows, members, personal }: { rows: HistoryRow[]; members: Member[]; personal: boolean }) {
  const [openReason, setOpenReason] = useState<string | null>(null)
  if (rows.length === 0) {
    return (
      <p className="m-0 text-body-sm text-ink-secondary">
        {personal ? '개인 문서는 이력을 남기지 않습니다. 팀 문서로 올리면 저장할 때마다 남습니다.' : '아직 이력이 없습니다.'}
      </p>
    )
  }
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
                {r.kind === 'published' ? '팀에 저장' : '반려'}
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
 * **AI 가 이 문서를 무엇으로 알고 있나** — 팀 문서로 저장할 때 적어 둔 요약·핵심어.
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

  // 저장 직후에는 뒤에서 읽는 중이다 — 다 될 때까지 몇 번 더 묻고, 그 뒤로는 사람이 «다시 읽기» 로 깨운다.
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
