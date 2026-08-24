import { useCallback, useEffect, useRef, useState } from 'react'
import { PRIORITY_LABEL, TYPE_LABEL, josa } from '@waggle/contracts'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'
import { TypeBadge } from '@/components/primitives'

/**
 * `issue` — 이슈 한 장(R-22~R-28).
 *
 * 본문은 **탭으로 갈라 놓는다**(시안 Issue1~6). 한 화면에 설명·하위·링크·활동·코멘트를
 * 모두 세로로 쌓으면 코멘트를 읽으려고 매번 스크롤을 내려야 한다.
 *
 * 옮기지 못할 때는 **막은 규칙을 전부** 보여 준다(시안 Issue7). 실패한 것만 보이면
 * 「3건 중 2건이 안 됐다」의 3이 어디서 온 숫자인지 알 수 없다.
 */

interface Child { id: string; key: string; title: string; statusId: string | null; assigneeId: string | null }

interface Issue {
  id: string
  key: string
  type: string
  level: string
  title: string
  description: string
  dod: Array<{ id: string; text: string; checked: boolean }>
  statusId: string
  assigneeId: string | null
  reporterId: string
  epicId: string | null
  parentId: string | null
  sprintId: string | null
  priority: string
  size: number | null
  labels: string[]
  startsOn: string | null
  dueOn: string | null
  version: number
  children: Child[]
}

interface Comment { id: string; authorId: string; body: string; mentions: string[]; editedAt: string | null; createdAt: string }
interface Activity { id: string; actorKind: string; actorId: string | null; actorLabel: string | null; field: string; before: unknown; after: unknown; createdAt: string }
interface LinkRow { id: string; type: string; direction: 'in' | 'out'; target?: { id: string; key: string; title: string } }
interface AttachmentRow { id: string; filename: string; mimeType: string; bytes: number; createdAt: string }
interface TransitionOption { id: string; to: string; name: string }
interface StatusRow { id: string; name: string; category: string }
interface Member { id: string; name: string; active: boolean }
interface EpicRow { id: string; title: string }
interface SprintRow { id: string; name: string; state: string }

interface AiSummary {
  runCount: number
  drafts: Array<{ field: string; runId: string | null; createdAt: string }>
  runs: Array<{ id: string; kind: string; state: string }>
}

/** 실행 종류를 사람 말로. 모르는 종류는 원문을 남긴다 — 지어내지 않는다. */
const RUN_KIND_LABEL: Record<string, string> = {
  epic_split: '이슈로 쪼개기',
  issue_draft: '설명 채우기',
  estimate: '크기 추정',
  query_draft: '조건 만들기',
}

interface TransitionCheck { type: string; label: string; ok: boolean; message: string; goTo?: { kind: string; ref: string } }
interface DenyDetail { from: string; to: string; total: number; failedCount: number; checks: TransitionCheck[] }

type TabId = 'body' | 'children' | 'links' | 'activity' | 'comments' | 'attachments'

const LINK_KIND_LABEL: Record<string, string> = {
  blocks: '블로킹', blocked_by: '블로킹됨', relates: '관련', duplicates: '중복', duplicated_by: '중복됨',
}

export function IssueDetail({ issueKey }: { issueKey: string }) {
  const [issue, setIssue] = useState<Issue | null>(null)
  const [tab, setTab] = useState<TabId>('body')
  const [comments, setComments] = useState<Comment[]>([])
  const [activities, setActivities] = useState<Activity[]>([])
  const [links, setLinks] = useState<LinkRow[]>([])
  const [attachments, setAttachments] = useState<AttachmentRow[]>([])
  const [transitions, setTransitions] = useState<TransitionOption[]>([])
  const [statuses, setStatuses] = useState<StatusRow[]>([])
  const [members, setMembers] = useState<Member[]>([])
  const [epics, setEpics] = useState<EpicRow[]>([])
  const [sprints, setSprints] = useState<SprintRow[]>([])

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const [deny, setDeny] = useState<DenyDetail | null>(null)
  const [copied, setCopied] = useState(false)

  const me = getMe()

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.get<Issue>(`/api/issues/${issueKey}`)
      setIssue(data)
      setOffline(false)
      const projectId = me?.projectId
      const [c, a, t, s, l, at, mem, ep, sp] = await Promise.allSettled([
        api.get<Comment[]>(`/api/issues/${data.id}/comments`),
        api.get<Activity[]>(`/api/issues/${data.id}/activity`),
        api.get<TransitionOption[]>(`/api/issues/${data.id}/transitions`),
        projectId ? api.get<StatusRow[]>(`/api/projects/${projectId}/statuses`) : Promise.reject(new Error('no project')),
        api.get<LinkRow[]>(`/api/issues/${data.id}/links`),
        api.get<AttachmentRow[]>(`/api/issues/${data.id}/attachments`),
        api.get<Member[]>('/api/members'),
        api.get<EpicRow[]>('/api/epics'),
        api.get<SprintRow[]>('/api/sprints'),
      ])
      if (c.status === 'fulfilled') setComments(c.value)
      if (a.status === 'fulfilled') setActivities(a.value)
      if (t.status === 'fulfilled') setTransitions(t.value)
      if (s.status === 'fulfilled') setStatuses(s.value)
      if (l.status === 'fulfilled') setLinks(l.value)
      if (at.status === 'fulfilled') setAttachments(at.value)
      if (mem.status === 'fulfilled') setMembers(mem.value)
      if (ep.status === 'fulfilled') setEpics(ep.value)
      if (sp.status === 'fulfilled') setSprints(sp.value)
    } catch (e) {
      const err = e as ApiError
      setOffline(err.isOffline)
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [issueKey, me?.projectId])

  useEffect(() => { void load() }, [load])

  const patch = async (body: Record<string, unknown>) => {
    if (!issue) return
    try {
      const updated = await api.patch<Issue>(`/api/issues/${issue.id}`, { ...body, version: issue.version })
      setIssue((prev) => (prev ? { ...prev, ...updated } : prev))
      setError(null)
    } catch (e) {
      setError((e as ApiError).message)
    }
  }

  const move = async (to: string, override?: string) => {
    if (!issue) return
    setDeny(null)
    try {
      await api.post(`/api/issues/${issue.id}/transition`, {
        to, version: issue.version, ...(override ? { override: { reason: override } } : {}),
      })
      void load()
    } catch (e) {
      const err = e as ApiError
      const d = err.detail as DenyDetail | undefined
      if (err.code === 'transition_denied' && d?.checks) setDeny({ ...d, to: d.to })
      else setError(err.message)
    }
  }

  if (loading && !issue) return <p className="m-0 p-4 text-body-sm text-ink-secondary">불러오는 중입니다.</p>
  if (!issue) {
    return (
      <div className="p-4">
        <p className="m-0 text-body-sm text-danger">{error ?? '이슈를 찾을 수 없습니다.'}</p>
        <button onClick={() => void load()} className="mt-2 rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset">
          다시 시도
        </button>
      </div>
    )
  }

  const status = statuses.find((s) => s.id === issue.statusId)
  const doneIds = statuses.filter((s) => s.category === 'done').map((s) => s.id)
  const doneChildren = issue.children.filter((c) => c.statusId && doneIds.includes(c.statusId)).length

  /**
   * 에픽은 하위태스크를 갖지 않는다(R-38) — 에픽의 하위는 스토리·태스크이고
   * 그건 백로그·에픽 화면에서 단다. 여기에 탭을 그리면 «에픽에 하위 이슈 등록»이라는
   * 있어서는 안 되는 폼이 생기고, 눌러 봐야 서버가 거절한다.
   */
  const isEpic = issue.level === 'epic'
  const TABS: Array<{ id: TabId; label: string; count?: number }> = [
    { id: 'body', label: '본문' },
    ...(isEpic ? [] : [{ id: 'children' as TabId, label: '하위태스크', count: issue.children.length }]),
    { id: 'links', label: '링크', count: links.length },
    { id: 'activity', label: '활동' },
    { id: 'comments', label: '코멘트', count: comments.length },
    { id: 'attachments', label: '첨부', count: attachments.length },
  ]

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
        <span className="font-mono text-mono-sm text-ink-secondary">{issue.key}</span>
        <TypeBadge type={issue.type} />
        {isEpic && (
          <a
            href="#/epics"
            className="rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary no-underline hover:bg-inset hover:text-foreground"
          >
            에픽 화면에서 열기 — 기간·AI·하위 이슈는 거기서
          </a>
        )}
        <button
          onClick={async () => {
            try { await navigator.clipboard.writeText(issue.key); setCopied(true); setTimeout(() => setCopied(false), 1500) }
            catch { setError('키를 복사하지 못했습니다.') }
          }}
          className="rounded-md px-1.5 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
        >
          {copied ? '복사했습니다' : '키 복사'}
        </button>
        <div className="flex-1" />
        {transitions.map((t) => (
          <button
            key={t.id}
            onClick={() => void move(t.to)}
            className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset"
          >
            {t.name}
          </button>
        ))}
      </header>

      {offline && (
        <p className="m-0 flex flex-none items-center gap-2 border-b border-line bg-warning-surface px-4 py-2 text-body-sm text-warning">
          <Icon paths={icons.warning} size={14} className="flex-none" />
          오프라인 — 마지막으로 받은 내용입니다. 연결되면 처리할 수 있습니다.
        </p>
      )}
      {error && (
        <p className="m-0 flex-none border-b border-line bg-danger-surface px-4 py-2 text-body-sm text-danger">{error}</p>
      )}

      {deny && (
        <DenyPanel
          deny={deny}
          statuses={statuses}
          onClose={() => setDeny(null)}
          onMoveTo={(to, reason) => void move(to, reason)}
        />
      )}

      <div className="flex min-h-0 min-w-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex flex-none items-start gap-2 px-4 pt-4">
            <TitleField value={issue.title} onSave={(v) => void patch({ title: v })} />
          </div>

          <nav className="mt-3 flex flex-none gap-1 border-b border-border px-4" aria-label="이슈 내용">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                aria-current={tab === t.id ? 'page' : undefined}
                className={cn(
                  'flex items-center gap-1.5 border-b-2 px-3 py-2 text-body-sm',
                  tab === t.id ? 'border-b-accent-bar font-semibold text-foreground' : 'border-b-transparent text-ink-secondary hover:text-foreground',
                )}
              >
                {t.label}
                {t.count !== undefined && t.count > 0 && (
                  <span className="font-mono text-mono-sm text-ink-secondary">{t.count}</span>
                )}
              </button>
            ))}
          </nav>

          <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4">
            {tab === 'body' && (
              <BodyTab issue={issue} onPatch={patch} />
            )}
            {tab === 'children' && !isEpic && (
              <ChildrenTab
                issue={issue} statuses={statuses} done={doneChildren}
                onAdded={() => void load()}
              />
            )}
            {tab === 'links' && (
              <LinksTab issue={issue} links={links} onChanged={() => void load()} />
            )}
            {tab === 'activity' && <ActivityTab activities={activities} members={members} />}
            {tab === 'comments' && (
              <CommentsTab
                issue={issue} comments={comments} members={members}
                onChanged={async () => setComments(await api.get<Comment[]>(`/api/issues/${issue.id}/comments`))}
              />
            )}
            {tab === 'attachments' && (
              <AttachmentsTab issue={issue} attachments={attachments} onChanged={() => void load()} />
            )}
          </div>
        </div>

        <SidePanel
          issue={issue}
          status={status}
          members={members}
          epics={epics}
          sprints={sprints}
          meId={me?.user.id ?? null}
          onPatch={patch}
        />
      </div>
    </div>
  )
}

// ─────────────────────────── 제목 ───────────────────────────

function TitleField({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => { setDraft(value) }, [value])
  return (
    <input
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => { if (draft.trim() && draft !== value) onSave(draft.trim()) }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        if (e.key === 'Escape') { setDraft(value); (e.target as HTMLInputElement).blur() }
      }}
      aria-label="제목"
      className="w-full rounded-md border border-transparent bg-transparent px-2 py-1 text-heading text-foreground hover:border-line focus:border-line focus:bg-canvas"
    />
  )
}

// ─────────────────────────── 본문 탭 ───────────────────────────

function BodyTab({ issue, onPatch }: { issue: Issue; onPatch: (b: Record<string, unknown>) => Promise<void> }) {
  const [desc, setDesc] = useState(issue.description)
  const [aiBusy, setAiBusy] = useState(false)
  const [aiNote, setAiNote] = useState<string | null>(null)
  useEffect(() => { setDesc(issue.description) }, [issue.description])

  const fillWithAi = async () => {
    setAiBusy(true); setAiNote(null)
    try {
      const r = await api.post<{ drafts: Array<{ field: string; text: string | null; reason?: string; grounds: unknown[] }> }>(
        `/api/issues/${issue.id}/draft`, { fields: ['description'] },
      )
      const d = r.drafts?.find((x) => x.field === 'description')
      if (!d) setAiNote('AI가 연결되지 않았습니다. 관리자에게 문의하세요.')
      else if (d.reason === 'no_grounds') setAiNote('근거 없음 — 이 팀에 아직 공유된 문서가 없습니다.')
      else if (d.reason) setAiNote('초안을 만들지 못했습니다.')
      else if (d.text) setDesc(d.text)
    } catch (e) {
      setAiNote((e as ApiError).message)
    } finally {
      setAiBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {/* 팀이 정의한 필드 — **이 타입에 적용되는 것만** 그린다(A-13.1).
          필드 이름을 화면이 알고 있으면(«재현 절차»·«환경») 팀이 필드를 하나 늘릴 때마다
          화면을 고쳐야 한다. 정의를 그대로 읽어 그린다. */}
      <CustomFields issue={issue} />

      <section>
        <div className="flex items-center gap-2">
          <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">설명</h2>
          <span className="h-px flex-1 bg-line" />
          {/* 에픽 설명 AI는 에픽 화면(팀 문서 근거)이 정본 — 여기 것은 형제 이슈 기반이라 에픽엔 근거가 성립하지 않는다 */}
          {issue.level !== 'epic' && (
            <button
              onClick={() => void fillWithAi()}
              disabled={aiBusy}
              className="rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground disabled:opacity-60"
            >
              {aiBusy ? '채우는 중 — 십수 초 걸립니다' : 'AI로 채우기'}
            </button>
          )}
        </div>
        {aiNote && <p className="m-0 mt-1 text-body-sm text-warning">{aiNote}</p>}
        <textarea
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          onBlur={() => { if (desc !== issue.description) void onPatch({ description: desc }) }}
          rows={6}
          aria-label="설명"
          className="mt-2 w-full rounded-md border border-line bg-canvas px-3 py-2 text-body-sm text-foreground"
        />
      </section>

      <DodSection issue={issue} onPatch={onPatch} />
    </div>
  )
}

interface FieldDef {
  id: string
  name: string
  kind: string
  options: string[]
  required: boolean
  appliesTo: string[]
}
interface FieldValue { fieldId: string; value: unknown }

/**
 * 팀이 정의한 필드 — `프로젝트 설정 › 필드`가 정한 것을 그대로 그린다.
 *
 * `appliesTo` 가 비어 있으면 전체 타입에 붙는 필드다. 이 이슈 타입에 해당하지 않는
 * 필드는 **그리지 않는다** — 회색으로 남기면 «있는데 못 쓴다»고 말하게 된다.
 */
function CustomFields({ issue }: { issue: Issue }) {
  const [defs, setDefs] = useState<FieldDef[]>([])
  const [values, setValues] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    const projectId = getMe()?.projectId
    void (async () => {
      const [d, v] = await Promise.allSettled([
        projectId ? api.get<FieldDef[]>(`/api/projects/${projectId}/custom-fields`) : Promise.reject(new Error('no project')),
        api.get<Array<FieldValue & { field: { name: string; kind: string } }>>(`/api/issues/${issue.id}/custom-fields`),
      ])
      if (d.status === 'fulfilled') setDefs(d.value)
      if (v.status === 'fulfilled') {
        setValues(Object.fromEntries(v.value.map((x) => [x.fieldId, x.value == null ? '' : String(x.value)])))
      }
    })()
  }, [issue.id])

  const mine = defs.filter((d) => d.appliesTo.length === 0 || d.appliesTo.includes(issue.type))
  if (mine.length === 0) return null

  const save = async (def: FieldDef, value: string) => {
    try {
      await api.patch(`/api/issues/${issue.id}/custom-fields`, { fieldId: def.id, value })
      setErr(null)
    } catch (e) {
      setErr(`${def.name}${josa(def.name, '을/를')} 저장하지 못했습니다. ${(e as ApiError).message}`)
    }
  }

  return (
    <>
      {err && <p className="m-0 text-body-sm text-danger">{err}</p>}
      {mine.map((def) => (
        <section key={def.id} id={`field-${def.id}`}>
          <div className="flex items-center gap-2">
            <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{def.name}</h2>
            {def.required && <span className="rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">필수</span>}
            {def.appliesTo.length > 0 && def.appliesTo.length < 4 && (
              <span className="text-label text-ink-secondary">
                {def.appliesTo.map((t) => TYPE_LABEL[t] ?? t).join(' · ')} 전용
              </span>
            )}
            <span className="h-px flex-1 bg-line" />
          </div>
          <FieldInput
            def={def}
            value={values[def.id] ?? ''}
            onChange={(v) => setValues((p) => ({ ...p, [def.id]: v }))}
            onCommit={(v) => void save(def, v)}
          />
        </section>
      ))}
    </>
  )
}

const fieldCls = 'mt-2 w-full rounded-md border border-line bg-canvas px-3 py-2 text-body-sm text-foreground'

function FieldInput({
  def, value, onChange, onCommit,
}: { def: FieldDef; value: string; onChange: (v: string) => void; onCommit: (v: string) => void }) {
  if (def.kind === 'textarea') {
    return <textarea value={value} onChange={(e) => onChange(e.target.value)} onBlur={() => onCommit(value)} rows={4} aria-label={def.name} className={fieldCls} />
  }
  if (def.kind === 'select') {
    return (
      <select value={value} onChange={(e) => { onChange(e.target.value); onCommit(e.target.value) }} aria-label={def.name} className={fieldCls}>
        <option value="">고르지 않음</option>
        {def.options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    )
  }
  if (def.kind === 'checkbox') {
    return (
      <label className="mt-2 flex items-center gap-2 text-body-sm text-foreground">
        <input type="checkbox" checked={value === 'true'} onChange={(e) => { onChange(String(e.target.checked)); onCommit(String(e.target.checked)) }} />
        {def.name}
      </label>
    )
  }
  const type = def.kind === 'number' ? 'number' : def.kind === 'date' ? 'date' : def.kind === 'url' ? 'url' : 'text'
  return <input type={type} value={value} onChange={(e) => onChange(e.target.value)} onBlur={() => onCommit(value)} aria-label={def.name} className={fieldCls} />
}

/** 완료 조건 — 전이 검증 `dod_checked` 가 보는 바로 그 목록이다. */
function DodSection({ issue, onPatch }: { issue: Issue; onPatch: (b: Record<string, unknown>) => Promise<void> }) {
  const [adding, setAdding] = useState('')
  /**
   * dod 는 체크리스트 배열이 정본이다. 한때 에픽 AI 초안이 **문자열**을 저장해
   * 이 화면 전체가 백지로 죽었다(`dod.filter is not a function`). 깨진 값은
   * 숨기지 않고 보여 주고, 한 번에 체크리스트로 바꿀 길을 준다.
   */
  const raw = issue.dod as unknown
  const dod = Array.isArray(raw) ? issue.dod : []
  const corruptedText = !Array.isArray(raw) && typeof raw === 'string' && raw.trim() !== '' ? raw : null

  const toggle = (id: string) => {
    void onPatch({ dod: dod.map((d) => (d.id === id ? { ...d, checked: !d.checked } : d)) })
  }
  const add = () => {
    if (!adding.trim()) return
    void onPatch({ dod: [...dod, { id: `dod-${Date.now()}`, text: adding.trim(), checked: false }] })
    setAdding('')
  }
  const remove = (id: string) => void onPatch({ dod: dod.filter((d) => d.id !== id) })

  return (
    <section id="field-dod">
      <div className="flex items-center gap-2">
        <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">완료 조건</h2>
        <span className="font-mono text-mono-sm text-ink-secondary">
          {dod.length > 0 ? `${dod.filter((d) => d.checked).length} / ${dod.length}` : ''}
        </span>
        <span className="h-px flex-1 bg-line" />
      </div>
      {corruptedText && (
        <div className="mt-2 rounded-md border border-warning bg-warning-surface px-3 py-2">
          <p className="m-0 text-body-sm text-foreground">
            완료 조건이 체크리스트가 아니라 글로 저장돼 있습니다: <span className="text-ink-secondary">“{corruptedText}”</span>
          </p>
          <button
            onClick={() => void onPatch({ dod: [{ id: `dod-${Date.now()}`, text: corruptedText, checked: false }] })}
            className="mt-1.5 rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset"
          >
            체크리스트 항목으로 바꾸기
          </button>
        </div>
      )}
      {dod.length === 0
        ? !corruptedText && <p className="m-0 mt-2 text-body-sm text-ink-secondary">완료 조건이 없습니다. 없으면 전이가 이 항목으로 막히지 않습니다.</p>
        : (
          <ul className="m-0 mt-2 list-none">
            {dod.map((d) => (
              <li key={d.id} className="flex items-center gap-2 py-1 text-body-sm">
                <input type="checkbox" checked={d.checked} onChange={() => toggle(d.id)} id={`dod-${d.id}`} />
                <label htmlFor={`dod-${d.id}`} className={cn('flex-1', d.checked && 'text-ink-secondary line-through')}>{d.text}</label>
                <button onClick={() => remove(d.id)} aria-label={`«${d.text}» 지우기`} className="rounded p-0.5 text-ink-secondary hover:text-foreground">
                  <Icon paths={icons.close} size={12} />
                </button>
              </li>
            ))}
          </ul>
        )}
      <div className="mt-2 flex gap-2">
        <input
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') add() }}
          placeholder="완료 조건 추가"
          aria-label="완료 조건 추가"
          className="flex-1 rounded-md border border-line bg-canvas px-2.5 py-1 text-body-sm text-foreground"
        />
        <button onClick={add} className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset">추가</button>
      </div>
    </section>
  )
}

// ─────────────────────── 하위태스크 탭 ───────────────────────

function ChildrenTab({
  issue, statuses, done, onAdded,
}: { issue: Issue; statuses: StatusRow[]; done: number; onAdded: () => void }) {
  const [title, setTitle] = useState('')
  const [err, setErr] = useState<string | null>(null)

  const add = async () => {
    if (!title.trim()) return
    try {
      await api.post('/api/issues', { parentId: issue.id, title: title.trim() })
      setTitle(''); setErr(null); onAdded()
    } catch (e) {
      setErr((e as ApiError).text)
    }
  }

  return (
    <section>
      <div className="flex items-center gap-2">
        <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">하위태스크</h2>
        {issue.children.length > 0 && (
          <span className="font-mono text-mono-sm text-ink-secondary">{done} / {issue.children.length}</span>
        )}
        <span className="h-px flex-1 bg-line" />
      </div>

      {issue.children.length === 0
        ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">하위태스크가 없습니다.</p>
        : (
          <ul className="m-0 mt-2 list-none">
            {issue.children.map((c) => {
              const st = statuses.find((s) => s.id === c.statusId)
              return (
                <li key={c.id} className="flex items-center gap-3 border-b border-line py-1.5 text-body-sm">
                  <a href={`#/issue?key=${c.key}`} className="font-mono text-mono-sm text-ink-secondary hover:text-foreground">{c.key}</a>
                  <a href={`#/issue?key=${c.key}`} className="flex-1 text-foreground no-underline hover:underline">{c.title}</a>
                  {st && <StatusDot name={st.name} category={st.category} />}
                </li>
              )
            })}
          </ul>
        )}

      {err && <p className="m-0 mt-2 text-body-sm text-danger">{err}</p>}

      {/*
        하위태스크는 **더 아래를 갖지 않는다**(R-38, 2단으로 끝난다).
        폼을 그려 두면 눌러 봐야 서버가 거절한다 — 못 하는 일은 애초에 안 보여 준다.
      */}
      {issue.level === 'subtask'
        ? <p className="m-0 mt-3 text-body-sm text-ink-secondary">하위태스크는 더 아래를 갖지 않습니다.</p>
        : (
          <>
            <div className="mt-3 flex gap-2">
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void add() }}
                placeholder="하위 이슈 제목"
                aria-label="하위 이슈 등록"
                className="flex-1 rounded-md border border-line bg-canvas px-2.5 py-1 text-body-sm text-foreground"
              />
              <button onClick={() => void add()} className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset">
                하위 이슈 등록
              </button>
            </div>
            <p className="m-0 mt-1 text-body-sm text-ink-secondary">하위는 타입을 고르지 않습니다 — 하위태스크로 만들어집니다.</p>
          </>
        )}
    </section>
  )
}

// ────────────────────────── 링크 탭 ──────────────────────────

function LinksTab({ issue, links, onChanged }: { issue: Issue; links: LinkRow[]; onChanged: () => void }) {
  const [kind, setKind] = useState('blocks')
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Array<{ id: string; key: string; title: string }>>([])
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (!q.trim()) { setHits([]); return }
    const t = setTimeout(() => {
      void api.post<{ items: Array<{ id: string; key: string; title: string }> }>('/api/issues/query', {
        q: { kind: 'group', join: 'and', nodes: [{ kind: 'cond', field: 'text', op: '~', values: [q.trim()] }] },
        limit: 8,
      }).then((r) => setHits(r.items.filter((i) => i.id !== issue.id))).catch(() => setHits([]))
    }, 250)
    return () => clearTimeout(t)
  }, [q, issue.id])

  const add = async (targetId: string) => {
    try {
      await api.post(`/api/issues/${issue.id}/links`, { type: kind, targetId })
      setQ(''); setHits([]); setErr(null); onChanged()
    } catch (e) {
      setErr((e as ApiError).text)
    }
  }

  return (
    <section>
      <div className="flex items-center gap-2">
        <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">관계</h2>
        <span className="h-px flex-1 bg-line" />
      </div>

      {links.length === 0
        ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">이어 놓은 이슈가 없습니다.</p>
        : (
          <table className="mt-2 w-full border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-line text-left">
                {['관계', '키', '제목', '작업'].map((h) => (
                  <th key={h} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {links.map((l) => (
                <tr key={l.id} className="border-b border-line">
                  <td className="px-2 py-1.5">{LINK_KIND_LABEL[l.type] ?? l.type}</td>
                  <td className="px-2 py-1.5">
                    {l.target && <a href={`#/issue?key=${l.target.key}`} className="font-mono text-mono-sm text-ink-secondary hover:text-foreground">{l.target.key}</a>}
                  </td>
                  <td className="px-2 py-1.5">{l.target?.title ?? '—'}</td>
                  <td className="px-2 py-1.5">
                    <button
                      onClick={async () => {
                        try { await api.delete(`/api/issues/${issue.id}/links`, { type: l.type, targetId: l.target?.id ?? '' }); onChanged() }
                        catch (e) { setErr((e as ApiError).text) }
                      }}
                      className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
                    >
                      제거
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

      {err && <p className="m-0 mt-2 text-body-sm text-danger">{err}</p>}

      <div className="mt-4">
        <h3 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">링크 추가</h3>
        <div className="mt-2 flex gap-2">
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            aria-label="관계 유형"
            className="rounded-md border border-line bg-canvas px-2 py-1 text-label text-foreground"
          >
            {Object.entries(LINK_KIND_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="키 또는 제목으로 검색"
            aria-label="이슈 검색"
            className="flex-1 rounded-md border border-line bg-canvas px-2.5 py-1 text-body-sm text-foreground"
          />
        </div>
        {hits.length > 0 && (
          <ul className="m-0 mt-1 list-none rounded-md border border-line">
            {hits.map((h) => (
              <li key={h.id}>
                <button onClick={() => void add(h.id)} className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-body-sm hover:bg-inset">
                  <span className="font-mono text-mono-sm text-ink-secondary">{h.key}</span>
                  <span className="text-foreground">{h.title}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="m-0 mt-1 text-body-sm text-ink-secondary">자기 자신과 같은 쌍의 같은 유형은 거부됩니다.</p>
      </div>
    </section>
  )
}

// ────────────────────────── 활동 탭 ──────────────────────────

const FIELD_LABEL: Record<string, string> = {
  status: '상태', statusId: '상태', assignee: '담당', assigneeId: '담당',
  title: '제목', description: '설명', priority: '우선순위', size: '크기',
  sprintId: '스프린트', epicId: '에픽', dueOn: '종료 예정', startsOn: '시작 예정',
  dod: '완료 조건', labels: '라벨', archived: '보관', bulk_update: '일괄 편집',
  transition_override: '예외 전이',
}

const ACTOR_STYLE: Record<string, { label: string; cls: string }> = {
  human: { label: '사람', cls: 'bg-inset text-ink-secondary' },
  ai: { label: 'AI 실행', cls: 'bg-ai-surface text-ai' },
  system: { label: '전이 후처리', cls: 'bg-panel text-ink-secondary' },
  automation: { label: '자동화', cls: 'bg-warning-surface text-warning' },
}

function ActivityTab({ activities, members }: { activities: Activity[]; members: Member[] }) {
  const [actor, setActor] = useState('')
  const [field, setField] = useState('')

  const shown = activities.filter((a) =>
    (!actor || a.actorKind === actor) && (!field || a.field === field))

  const fields = [...new Set(activities.map((a) => a.field))]

  return (
    <section>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">활동</h2>
        <select value={actor} onChange={(e) => setActor(e.target.value)} aria-label="주체" className="rounded-md border border-line bg-canvas px-2 py-0.5 text-label text-foreground">
          <option value="">주체 전체</option>
          {Object.entries(ACTOR_STYLE).map(([v, s]) => <option key={v} value={v}>{s.label}</option>)}
        </select>
        <select value={field} onChange={(e) => setField(e.target.value)} aria-label="필드" className="rounded-md border border-line bg-canvas px-2 py-0.5 text-label text-foreground">
          <option value="">필드 전체</option>
          {fields.map((f) => <option key={f} value={f}>{FIELD_LABEL[f] ?? f}</option>)}
        </select>
        <span className="h-px flex-1 bg-line" />
      </div>

      {shown.length === 0
        ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">해당하는 활동이 없습니다.</p>
        : (
          <table className="mt-2 w-full border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-line text-left">
                {['시각', '주체', '변경'].map((h) => (
                  <th key={h} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((a) => {
                const s = ACTOR_STYLE[a.actorKind] ?? { label: a.actorKind, cls: 'bg-inset text-ink-secondary' }
                const who = members.find((m) => m.id === a.actorId)?.name
                return (
                  <tr key={a.id} className="border-b border-line align-top">
                    <td className="whitespace-nowrap px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">
                      {new Date(a.createdAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td className="px-2 py-1.5">
                      <span className={cn('whitespace-nowrap rounded-sm px-1.5 py-0.5 text-label font-medium', s.cls)}>
                        {a.actorLabel ?? s.label}
                      </span>
                      {who && <span className="ml-1.5 text-ink-secondary">{who}</span>}
                    </td>
                    <td className="px-2 py-1.5 text-foreground">
                      {FIELD_LABEL[a.field] ?? a.field}
                      {a.field === 'transition_override'
                        ? <span className="text-ink-secondary"> — 사유: {(a.after as { reason?: string })?.reason ?? '없음'}</span>
                        : (a.before !== undefined || a.after !== undefined) && (
                          <span className="text-ink-secondary">
                            : {fmt(a.before)} → {fmt(a.after)}
                          </span>
                        )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
    </section>
  )
}

function fmt(v: unknown): string {
  if (v === null || v === undefined || v === '') return '비어 있음'
  if (typeof v === 'object') return Array.isArray(v) ? `${v.length}건` : '변경'
  return String(v)
}

// ───────────────────────── 코멘트 탭 ─────────────────────────

function CommentsTab({
  issue, comments, members, onChanged,
}: { issue: Issue; comments: Comment[]; members: Member[]; onChanged: () => Promise<void> }) {
  const [body, setBody] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [editBody, setEditBody] = useState('')
  const boxRef = useRef<HTMLTextAreaElement>(null)

  const mentionsIn = (text: string): string[] =>
    members.filter((m) => text.includes(`@${m.name}`)).map((m) => m.id)

  const submit = async () => {
    if (!body.trim()) return
    try {
      await api.post(`/api/issues/${issue.id}/comments`, { body: body.trim(), mentions: mentionsIn(body) })
      setBody(''); setErr(null); await onChanged()
    } catch (e) {
      setErr((e as ApiError).text)
    }
  }

  return (
    <section>
      {comments.length === 0
        ? <p className="m-0 text-body-sm text-ink-secondary">아직 코멘트가 없습니다.</p>
        : (
          <ul className="m-0 list-none">
            {comments.map((c) => {
              const who = members.find((m) => m.id === c.authorId)?.name ?? '알 수 없음'
              return (
                <li key={c.id} className="border-b border-line py-2">
                  <div className="flex items-center gap-2 text-label">
                    <span className="font-semibold text-foreground">{who}</span>
                    <span className="text-ink-secondary">{relative(c.createdAt)}</span>
                    {c.editedAt && <span className="text-ink-secondary">수정됨</span>}
                    <div className="flex-1" />
                    <button
                      onClick={() => { setEditing(c.id); setEditBody(c.body) }}
                      className="rounded px-1.5 py-0.5 text-ink-secondary hover:bg-inset hover:text-foreground"
                    >
                      고치기
                    </button>
                  </div>
                  {editing === c.id
                    ? (
                      <div className="mt-1 flex gap-2">
                        <textarea
                          value={editBody}
                          onChange={(e) => setEditBody(e.target.value)}
                          rows={2}
                          aria-label="코멘트 고치기"
                          className="flex-1 rounded-md border border-line bg-canvas px-2.5 py-1 text-body-sm text-foreground"
                        />
                        <button
                          onClick={async () => {
                            try {
                              await api.patch(`/api/comments/${c.id}`, { body: editBody, mentions: mentionsIn(editBody) })
                              setEditing(null); await onChanged()
                            } catch (e) { setErr((e as ApiError).text) }
                          }}
                          className="self-start rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset"
                        >
                          저장
                        </button>
                        <button onClick={() => setEditing(null)} className="self-start rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset">
                          취소
                        </button>
                      </div>
                    )
                    : <p className="m-0 mt-1 whitespace-pre-wrap text-body-sm text-foreground">{highlightMentions(c.body, members)}</p>}
                </li>
              )
            })}
          </ul>
        )}

      {err && <p className="m-0 mt-2 text-body-sm text-danger">{err}</p>}
      <div className="mt-3">
        <textarea
          ref={boxRef}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            // 엔터로 남긴다. 줄바꿈은 Shift+Enter.
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit() }
          }}
          rows={3}
          placeholder="코멘트 · @로 멘션"
          aria-label="코멘트 작성"
          className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-body-sm text-foreground"
        />
        <div className="mt-1 flex items-center gap-2">
          <button
            onClick={() => void submit()}
            disabled={!body.trim()}
            className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            남기기
          </button>
          <span className="text-body-sm text-ink-secondary">엔터로 남깁니다 · 줄바꿈은 Shift+Enter</span>
        </div>
      </div>
    </section>
  )
}

function highlightMentions(text: string, members: Member[]) {
  const names = members.map((m) => m.name).filter(Boolean)
  if (names.length === 0) return text
  const re = new RegExp(`(@(?:${names.map(escapeRe).join('|')}))`, 'g')
  return text.split(re).map((part, i) =>
    part.startsWith('@') && names.includes(part.slice(1))
      ? <mark key={i} className="rounded-sm bg-inset px-0.5 text-foreground">{part}</mark>
      : <span key={i}>{part}</span>)
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function relative(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime()
  const min = Math.floor(diff / 60000)
  if (min < 1) return '방금'
  if (min < 60) return `${min}분 전`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}시간 전`
  return new Date(iso).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })
}

// ────────────────────────── 첨부 탭 ──────────────────────────

/** 큰 파일에서 `fromCharCode(...전체)` 는 스택을 넘긴다 — 잘라서 잇는다. */
async function toBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

function AttachmentsTab({ issue, attachments, onChanged }: { issue: Issue; attachments: AttachmentRow[]; onChanged: () => void }) {
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const upload = async (file: File) => {
    setBusy(true); setErr(null)
    try {
      await api.post(`/api/issues/${issue.id}/attachments`, {
        filename: file.name,
        mimeType: file.type || undefined,
        contentBase64: await toBase64(file),
      })
      onChanged()
    } catch (e) {
      setErr((e as ApiError).text)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      onPaste={(e) => {
        const f = [...e.clipboardData.files][0]
        if (f) void upload(f)
      }}
      onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void upload(f) }}
      onDragOver={(e) => e.preventDefault()}
    >
      <div className="flex items-center gap-2">
        <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">첨부</h2>
        <span className="h-px flex-1 bg-line" />
      </div>

      {attachments.length === 0
        ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">첨부가 없습니다.</p>
        : (
          <ul className="m-0 mt-2 list-none">
            {attachments.map((a) => (
              <li key={a.id} className="flex items-center gap-3 border-b border-line py-1.5 text-body-sm">
                <a href={`/api/attachments/${a.id}`} target="_blank" rel="noreferrer" className="flex-1 text-foreground no-underline hover:underline">{a.filename}</a>
                <span className="font-mono text-mono-sm text-ink-secondary">{Math.ceil(a.bytes / 1024)}KB</span>
                <button
                  onClick={async () => { try { await api.delete(`/api/attachments/${a.id}`); onChanged() } catch (e) { setErr((e as ApiError).text) } }}
                  className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
                >
                  제거
                </button>
              </li>
            ))}
          </ul>
        )}

      {err && <p className="m-0 mt-2 text-body-sm text-danger">{err}</p>}
      <label className="mt-3 flex cursor-pointer items-center justify-center rounded-lg border border-dashed border-drop-line bg-drop-surface px-4 py-6 text-body-sm text-ink-secondary">
        <input type="file" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f) }} />
        {busy ? '올리는 중입니다.' : '파일을 끌어 놓거나 클립보드에서 붙여넣으세요. 눌러서 고를 수도 있습니다.'}
      </label>
    </section>
  )
}

// ────────────────────── 전이 거부 패널 ──────────────────────

/**
 * 시안 Issue7 — 막힌 이유를 **전부** 보여 준다. 통과한 규칙도 함께 보여야
 * 「3건 중 2건」의 3이 무엇인지 알 수 있다. 예외는 사유 없이 통과하지 않는다(R-15).
 */
function DenyPanel({
  deny, onClose, statuses, onMoveTo,
}: {
  deny: DenyDetail
  onClose: () => void
  statuses: StatusRow[]
  onMoveTo: (to: string, reason: string) => void
}) {
  const [reason, setReason] = useState('')
  const [asking, setAsking] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const toId = statuses.find((s) => s.name === deny.to)?.id ?? ''

  return (
    <div className="flex-none border-b border-border bg-danger-surface px-4 py-3" role="alert">
      <div className="flex items-start gap-2">
        <Icon paths={icons.warning} size={16} className="mt-0.5 flex-none text-danger" />
        <div className="min-w-0 flex-1">
          <p className="m-0 text-body font-semibold text-danger">«{deny.to}»{josa(deny.to, '으로/로')} 옮길 수 없습니다</p>
          <p className="m-0 mt-0.5 text-body-sm text-foreground">
            전이 «{deny.from} → {deny.to}»의 검증 {deny.total}건 중 {deny.failedCount}건이 충족되지 않았습니다
          </p>

          <ul className="m-0 mt-2 list-none">
            {deny.checks.map((c, i) => (
              <li key={i} className="flex items-center gap-2 py-1 text-body-sm">
                <span
                  className={cn('flex size-4 flex-none items-center justify-center rounded-full', c.ok ? 'bg-success-surface text-success' : 'bg-panel text-danger')}
                  aria-hidden="true"
                >
                  <Icon paths={c.ok ? icons.check : icons.close} size={10} />
                </span>
                <span className="text-foreground">{c.label}</span>
                <span className="text-ink-secondary">— {c.ok ? '충족' : c.message}</span>
                {!c.ok && c.goTo && (
                  <a
                    href={c.goTo.kind === 'issue' ? `#/issue?key=${c.goTo.ref}` : `#field-${c.goTo.ref}`}
                    className="ml-auto rounded-md border border-line px-2 py-0.5 text-label text-foreground no-underline hover:bg-panel"
                  >
                    이동
                  </a>
                )}
              </li>
            ))}
          </ul>

          {!asking
            ? (
              <div className="mt-2 flex items-center gap-2">
                <button onClick={() => setAsking(true)} className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-panel">
                  이번은 예외로
                </button>
                <span className="text-body-sm text-ink-secondary">사유 필수 · 기록에 남습니다.</span>
              </div>
            )
            : (
              <div className="mt-2">
                <div className="flex gap-2">
                  <input
                    value={reason}
                    onChange={(e) => { setReason(e.target.value); setErr(null) }}
                    autoFocus
                    placeholder="예외로 넘기는 이유"
                    aria-label="예외 사유"
                    className="flex-1 rounded-md border border-line bg-canvas px-2.5 py-1 text-body-sm text-foreground"
                  />
                  <button
                    onClick={() => {
                      if (!reason.trim()) { setErr('예외 사유를 적어야 합니다.'); return }
                      onMoveTo(toId, reason.trim())
                    }}
                    className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-panel"
                  >
                    예외로 옮기기
                  </button>
                </div>
                {err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}
              </div>
            )}
        </div>
        <button onClick={onClose} aria-label="닫기" className="rounded p-1 text-ink-secondary hover:text-foreground">
          <Icon paths={icons.close} size={14} />
        </button>
      </div>
    </div>
  )
}

// ─────────────────────────── 사이드 ───────────────────────────

function StatusDot({ name, category }: { name: string; category: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-body-sm text-foreground">
      <span
        className={cn(
          'size-2 flex-none',
          category === 'done' ? 'rounded-full bg-bar-done'
          : category === 'doing' ? 'rounded-sm bg-bar-doing'
          : 'rounded-sm border border-bar-todo',
        )}
        aria-hidden="true"
      />
      {name}
    </span>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 py-1.5">
      <span className="w-20 flex-none pt-1 text-label text-ink-secondary">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

const selectCls = 'w-full rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground'

function SidePanel({
  issue, status, members, epics, sprints, meId, onPatch,
}: {
  issue: Issue
  status: StatusRow | undefined
  members: Member[]
  epics: EpicRow[]
  sprints: SprintRow[]
  meId: string | null
  onPatch: (b: Record<string, unknown>) => Promise<void>
}) {
  const [label, setLabel] = useState('')
  const [estimating, setEstimating] = useState(false)
  const [estimateNote, setEstimateNote] = useState<string | null>(null)
  const [ai, setAi] = useState<AiSummary | null>(null)

  useEffect(() => {
    void api.get<AiSummary>(`/api/issues/${issue.id}/ai-summary`).then(setAi).catch(() => setAi(null))
  }, [issue.id])

  const epicTitle = epics.find((e) => e.id === issue.epicId)?.title
  /**
   * 에픽은 상태·상위 에픽·크기·스프린트·예정일을 갖지 않는다 — 상태는 하위에서
   * 굴러 올라오고, 기간·진척은 에픽 화면이 정본이다. 여기 그리면 «—»나
   * 자기 자신이 든 에픽 선택 같은 말이 안 되는 칸이 생긴다.
   */
  const isEpic = issue.level === 'epic'

  return (
    <aside className="w-72 flex-none overflow-y-auto border-l border-border bg-panel px-4 py-4">
      {!isEpic && (
        <Field label="상태">
          {status ? <StatusDot name={status.name} category={status.category} /> : <span className="text-ink-secondary">—</span>}
        </Field>
      )}

      <Field label="담당">
        <div className="flex items-center gap-1.5">
          <select
            value={issue.assigneeId ?? ''}
            onChange={(e) => void onPatch({ assigneeId: e.target.value || null })}
            aria-label="담당"
            className={selectCls}
          >
            <option value="">담당 없음</option>
            {members.filter((m) => m.active).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          {meId && issue.assigneeId !== meId && (
            <button
              onClick={() => void onPatch({ assigneeId: meId })}
              className="flex-none rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset"
            >
              나에게
            </button>
          )}
        </div>
      </Field>

      {!isEpic && (
        <Field label="상위 에픽">
          <select
            value={issue.epicId ?? ''}
            onChange={(e) => void onPatch({ epicId: e.target.value || null })}
            aria-label="상위 에픽"
            className={selectCls}
          >
            <option value="">에픽 없음</option>
            {epics.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
          </select>
          {!epicTitle && (
            <p className="m-0 mt-1 text-label text-ink-secondary">에픽이 없으면 AI가 볼 맥락의 경계가 없습니다.</p>
          )}
        </Field>
      )}

      <Field label="우선순위">
        <select value={issue.priority} onChange={(e) => void onPatch({ priority: e.target.value })} aria-label="우선순위" className={selectCls}>
          {Object.entries(PRIORITY_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </Field>

      {!isEpic && (
      <Field label="크기">
        <div className="flex items-center gap-1.5">
          <select
            value={issue.size ?? ''}
            onChange={(e) => void onPatch({ size: e.target.value ? Number(e.target.value) : null })}
            aria-label="크기"
            className={selectCls}
          >
            <option value="">미입력</option>
            {[1, 2, 3, 5, 8, 13, 21].map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <button
            onClick={async () => {
              setEstimating(true); setEstimateNote(null)
              try {
                const r = await api.post<{ size: number | null; reason?: string; grounds?: number }>(`/api/issues/${issue.id}/estimate`, {})
                if (r.reason === 'no_grounds') setEstimateNote('추정 불가 — 비교할 과거 이슈가 없습니다.')
                else if (r.reason) setEstimateNote('AI가 연결되지 않았습니다. 관리자에게 문의하세요.')
                else if (r.size != null) await onPatch({ size: r.size })
              } catch (e) {
                setEstimateNote((e as ApiError).message)
              } finally {
                setEstimating(false)
              }
            }}
            disabled={estimating}
            className="flex-none rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            {estimating ? '추정 중' : '추정'}
          </button>
        </div>
        {estimateNote && <p className="m-0 mt-1 text-label text-warning">{estimateNote}</p>}
      </Field>
      )}

      {!isEpic && (
        <Field label="스프린트">
          <select
            value={issue.sprintId ?? ''}
            onChange={(e) => void onPatch({ sprintId: e.target.value || null })}
            aria-label="스프린트"
            className={selectCls}
          >
            <option value="">스프린트 없음</option>
            {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
      )}

      <Field label="라벨">
        <div className="flex flex-wrap gap-1">
          {issue.labels.map((l) => (
            <span key={l} className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas py-0.5 pl-2 pr-1 text-label text-foreground">
              {l}
              <button
                onClick={() => void onPatch({ labels: issue.labels.filter((x) => x !== l) })}
                aria-label={`${l} 라벨 빼기`}
                className="rounded p-0.5 text-ink-secondary hover:text-foreground"
              >
                <Icon paths={icons.close} size={10} />
              </button>
            </span>
          ))}
        </div>
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && label.trim()) {
              void onPatch({ labels: [...new Set([...issue.labels, label.trim()])] })
              setLabel('')
            }
          }}
          placeholder="라벨 추가"
          aria-label="라벨 추가"
          className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground"
        />
      </Field>

      {/* 에픽 기간은 에픽 화면의 시작·종료가 정본 — 이 칸은 이슈의 예정일이다 */}
      {!isEpic && (
        <>
          <Field label="시작 예정">
            <input
              type="date" value={issue.startsOn ?? ''}
              onChange={(e) => void onPatch({ startsOn: e.target.value || null })}
              aria-label="시작 예정" className={selectCls}
            />
          </Field>

          <Field label="종료 예정">
            <input
              type="date" value={issue.dueOn ?? ''}
              onChange={(e) => void onPatch({ dueOn: e.target.value || null })}
              aria-label="종료 예정" className={selectCls}
            />
          </Field>
        </>
      )}

      {ai && (ai.runCount > 0 || ai.drafts.length > 0) && (
        <div className="mt-3 border-t border-line pt-3">
          <p className="m-0 text-label text-ink-secondary">AI 관여</p>
          <p className="m-0 mt-1 text-body-sm text-foreground">
            실행 {ai.runCount}회 · 초안 {ai.drafts.length}건 반영
          </p>
          {ai.runs.length > 0 && (
            <ul className="m-0 mt-1 list-none text-label text-ink-secondary">
              {ai.runs.map((r) => <li key={r.id}>{RUN_KIND_LABEL[r.kind] ?? r.kind}</li>)}
            </ul>
          )}
          <a href="#/trace" className="mt-1 inline-block text-label text-ink-secondary hover:text-foreground">실행 이력</a>
        </div>
      )}

      <IssueActions issue={issue} />
    </aside>
  )
}

function IssueActions({ issue }: { issue: Issue }) {
  const [watching, setWatching] = useState<boolean | null>(null)
  const [votes, setVotes] = useState<number | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [confirmKey, setConfirmKey] = useState<string | null>(null)

  useEffect(() => {
    void api.get<Array<{ id: string; name: string }>>(`/api/issues/${issue.id}/watchers`)
      .then((w) => setWatching(w.some((x) => x.id === getMe()?.user.id))).catch(() => setWatching(null))
  }, [issue.id])

  return (
    <div className="mt-3 border-t border-line pt-3">
      {err && <p className="m-0 mb-1 text-label text-danger">{err}</p>}
      <div className="flex flex-wrap gap-1">
        <button
          onClick={async () => {
            try {
              if (watching) { await api.delete(`/api/issues/${issue.id}/watch`); setWatching(false) }
              else { await api.post(`/api/issues/${issue.id}/watch`); setWatching(true) }
            } catch (e) { setErr((e as ApiError).text) }
          }}
          aria-pressed={watching ?? false}
          className={cn('rounded-md border border-line px-2 py-1 text-label hover:bg-inset', watching ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary')}
        >
          {watching ? '워치 중' : '워치'}
        </button>
        <button
          onClick={async () => {
            try { const r = await api.post<{ count: number }>(`/api/issues/${issue.id}/vote`); setVotes(r.count) }
            catch (e) { setErr((e as ApiError).text) }
          }}
          className="rounded-md border border-line px-2 py-1 text-label text-ink-secondary hover:bg-inset"
        >
          투표{votes !== null ? ` ${votes}` : ''}
        </button>
        <button
          onClick={async () => {
            try {
              const c = await api.post<{ key: string }>(`/api/issues/${issue.id}/clone`, {})
              window.location.hash = `/issue?key=${c.key}`
            } catch (e) { setErr((e as ApiError).text) }
          }}
          className="rounded-md border border-line px-2 py-1 text-label text-ink-secondary hover:bg-inset"
        >
          복제
        </button>
        <button
          onClick={async () => {
            try { await api.post(`/api/issues/${issue.id}/archive`, {}); window.location.hash = '/issues' }
            catch (e) { setErr((e as ApiError).text) }
          }}
          className="rounded-md border border-line px-2 py-1 text-label text-ink-secondary hover:bg-inset"
        >
          보관
        </button>
        <button
          onClick={() => setConfirmKey('')}
          className="rounded-md border border-line px-2 py-1 text-label text-danger hover:bg-inset"
        >
          삭제
        </button>
      </div>

      {confirmKey !== null && (
        <div className="mt-2 rounded-md border border-danger bg-danger-surface p-2">
          <p className="m-0 text-body-sm text-foreground">
            {issue.key}{josa(issue.key, '을/를')} 지웁니다. 확인을 위해 <code className="font-mono">DELETE</code>를 입력하세요.
          </p>
          <div className="mt-1 flex gap-2">
            <input
              value={confirmKey}
              onChange={(e) => setConfirmKey(e.target.value)}
              autoFocus
              aria-label="삭제 확인"
              className="flex-1 rounded border border-line bg-canvas px-2 py-1 font-mono text-mono-sm text-foreground"
            />
            <button
              onClick={async () => {
                try {
                  await api.delete(`/api/issues/${issue.id}`, { subtaskAction: 'detach', confirmKey })
                  window.location.hash = '/issues'
                } catch (e) { setErr((e as ApiError).text) }
              }}
              disabled={confirmKey !== 'DELETE'}
              className="rounded-md bg-danger px-2.5 py-1 text-label font-medium text-danger-fg disabled:opacity-60"
            >
              지웁니다
            </button>
            <button onClick={() => setConfirmKey(null)} className="rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-panel">
              취소
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
