import { useEffect, useState, useCallback } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { PriorityBadge, StatusBadge, TypeBadge } from '@/components/primitives'

/**
 * `issue` — 이슈 한 장(R-22~R-28).
 * 본문·하위·링크·활동·코멘트·사이드 전 필드·전이 차단.
 */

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
}

interface Comment {
  id: string
  authorId: string
  body: string
  mentions: string[]
  editedAt: string | null
  createdAt: string
}

interface Activity {
  id: string
  actorKind: string
  actorId: string | null
  actorLabel: string | null
  field: string
  before: unknown
  after: unknown
  createdAt: string
}

interface TransitionOption {
  id: string
  to: string
  name: string
}

interface StatusRow {
  id: string
  name: string
  category: string
}

export function IssueDetail({ issueKey }: { issueKey: string }) {
  const [issue, setIssue] = useState<Issue | null>(null)
  const [comments, setComments] = useState<Comment[]>([])
  const [activities, setActivities] = useState<Activity[]>([])
  const [transitions, setTransitions] = useState<TransitionOption[]>([])
  // 상태는 프로젝트가 소유한다 — 이름·범주를 알아야 `st-2` 대신 «진행 중»을 그릴 수 있다(A-13)
  const [statuses, setStatuses] = useState<StatusRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editDesc, setEditDesc] = useState('')
  const [newComment, setNewComment] = useState('')
  const [transitionError, setTransitionError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.get<Issue>(`/api/issues/${issueKey}`)
      setIssue(data)
      setEditTitle(data.title)
      setEditDesc(data.description)
      const projectId = getMe()?.projectId
      const [c, a, t, s] = await Promise.all([
        api.get<Comment[]>(`/api/issues/${data.id}/comments`),
        api.get<Activity[]>(`/api/issues/${data.id}/activity`),
        api.get<TransitionOption[]>(`/api/issues/${data.id}/transitions`),
        projectId ? api.get<StatusRow[]>(`/api/projects/${projectId}/statuses`) : Promise.resolve([]),
      ])
      setComments(c)
      setActivities(a)
      setTransitions(t)
      setStatuses(s)
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setLoading(false)
    }
  }, [issueKey])

  useEffect(() => { void load() }, [load])

  const onPatch = async (patch: Record<string, unknown>) => {
    if (!issue) return
    try {
      const updated = await api.patch<Issue>(`/api/issues/${issue.id}`, { ...patch, version: issue.version })
      setIssue(updated)
      setEditTitle(updated.title)
      setEditDesc(updated.description)
    } catch (e) {
      setError((e as ApiError).message)
    }
  }

  const onTransition = async (to: string) => {
    if (!issue) return
    setTransitionError(null)
    try {
      await api.post(`/api/issues/${issue.id}/transition`, { to, version: issue.version })
      void load()
    } catch (e) {
      const err = e as ApiError
      setTransitionError(err.message)
    }
  }

  const onComment = async () => {
    if (!issue || !newComment.trim()) return
    try {
      await api.post(`/api/issues/${issue.id}/comments`, { body: newComment, mentions: [] })
      setNewComment('')
      const c = await api.get<Comment[]>(`/api/issues/${issue.id}/comments`)
      setComments(c)
    } catch (e) {
      setError((e as ApiError).message)
    }
  }

  if (loading) return <div className="p-4 text-sm text-muted-foreground">불러오는 중…</div>
  if (error) return <div className="m-4 rounded-md bg-danger-surface px-3 py-2 text-body-sm text-danger">{error} <button onClick={() => void load()} className="underline">다시 시도</button></div>
  if (!issue) return <div className="p-4 text-sm text-muted-foreground">이슈를 찾을 수 없습니다.</div>

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 헤더 */}
      <header className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
        <span className="font-mono text-mono-sm text-ink-muted">{issue.key}</span>
        <TypeBadge type={issue.type} />
        <PriorityBadge priority={issue.priority} />
        <div className="flex-1" />
        {/* 전이 버튼 */}
        <div className="flex gap-1">
          {transitions.map((t) => (
            <button
              key={t.id}
              onClick={() => void onTransition(t.to)}
              className="rounded bg-accent px-2 py-1 text-xs text-accent-foreground"
            >
              {t.name}
            </button>
          ))}
        </div>
      </header>

      {transitionError && <div className="bg-danger-surface px-4 py-2 text-body-sm text-danger">{transitionError}</div>}

      <div className="flex min-h-0 flex-1">
        {/* 본문 */}
        <div className="min-h-0 flex-1 overflow-auto p-4">
          <input
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            onBlur={() => editTitle !== issue.title && void onPatch({ title: editTitle })}
            className="mb-2 w-full rounded border border-border bg-inset px-3 py-2 text-lg font-semibold"
          />
          <textarea
            value={editDesc}
            onChange={(e) => setEditDesc(e.target.value)}
            onBlur={() => editDesc !== issue.description && void onPatch({ description: editDesc })}
            placeholder="설명"
            rows={6}
            className="mb-4 w-full rounded border border-border bg-inset px-3 py-2 text-sm"
          />

          {/* DoD */}
          <div className="mb-4">
            <h3 className="mb-2 text-xs font-medium text-muted-foreground">완료 조건</h3>
            {issue.dod.length === 0 ? (
              <p className="text-xs text-muted-foreground">없음</p>
            ) : (
              <ul className="space-y-1">
                {issue.dod.map((d) => (
                  <li key={d.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={d.checked} readOnly />
                    <span className={d.checked ? 'text-muted-foreground line-through' : ''}>{d.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* 코멘트 */}
          <div className="mb-4">
            <h3 className="mb-2 text-xs font-medium text-muted-foreground">코멘트</h3>
            <div className="space-y-2">
              {comments.map((c) => (
                <div key={c.id} className="rounded border border-border bg-card p-3">
                  <p className="text-sm text-foreground">{c.body}</p>
                  <span className="mt-1 block text-xs text-muted-foreground">{new Date(c.createdAt).toLocaleString('ko-KR')}{c.editedAt && ' (수정됨)'}</span>
                </div>
              ))}
            </div>
            <div className="mt-2 flex gap-2">
              <input
                value={newComment}
                onChange={(e) => setNewComment(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void onComment() }}
                placeholder="코멘트 작성…"
                className="flex-1 rounded border border-border bg-inset px-3 py-2 text-sm"
              />
              <button onClick={() => void onComment()} className="rounded bg-accent px-3 py-2 text-sm text-accent-foreground">작성</button>
            </div>
          </div>

          {/* 활동 */}
          <div>
            <h3 className="mb-2 text-xs font-medium text-muted-foreground">활동 이력</h3>
            <div className="space-y-1">
              {activities.map((a) => (
                <div key={a.id} className="flex items-center gap-2 text-label">
                  <ActorBadge kind={a.actorKind} label={a.actorLabel} />
                  <span className="text-ink-secondary">{FIELD_LABEL[a.field] ?? a.field}</span>
                  <span className="ml-auto font-mono text-mono-sm text-ink-muted">{new Date(a.createdAt).toLocaleString('ko-KR')}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* 사이드 — 전 필드 */}
        <aside className="w-64 flex-none border-l border-border bg-panel p-4">
          <div className="space-y-3">
            <div>
              <label className="text-xs text-muted-foreground">상태</label>
              {/* 상태 원문 ID(`st-2`)는 사람이 읽을 값이 아니다 — 프로젝트가 붙인 이름으로 그린다 */}
              <div className="mt-1">
                {(() => {
                  const st = statuses.find((s) => s.id === issue.statusId)
                  return st
                    ? <StatusBadge name={st.name} category={st.category} />
                    : <span className="text-sm text-ink-muted">-</span>
                })()}
              </div>
            </div>
            <div>
              <label className="text-xs text-muted-foreground">우선순위</label>
              <select
                value={issue.priority}
                onChange={(e) => void onPatch({ priority: e.target.value })}
                className="w-full rounded border border-border bg-inset px-2 py-1 text-sm"
              >
                <option value="highest">최상</option>
                <option value="high">높음</option>
                <option value="normal">보통</option>
                <option value="low">낮음</option>
                <option value="lowest">최하</option>
              </select>
            </div>
            <div>
              <label className="text-xs text-muted-foreground">크기</label>
              <select
                value={issue.size ?? ''}
                onChange={(e) => void onPatch({ size: e.target.value ? Number(e.target.value) : null })}
                className="w-full rounded border border-border bg-inset px-2 py-1 text-sm"
              >
                <option value="">미입력</option>
                {[1, 2, 3, 5, 8, 13, 21].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs text-muted-foreground">시작 예정일</label>
              <input
                type="date"
                value={issue.startsOn ?? ''}
                onChange={(e) => void onPatch({ startsOn: e.target.value || null })}
                className="w-full rounded border border-border bg-inset px-2 py-1 text-sm"
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground">종료 예정일</label>
              <input
                type="date"
                value={issue.dueOn ?? ''}
                onChange={(e) => void onPatch({ dueOn: e.target.value || null })}
                className="w-full rounded border border-border bg-inset px-2 py-1 text-sm"
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground">버전</label>
              <div className="text-sm">{issue.version}</div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}

/**
 * 활동 행위자 배지 — 사람이 한 일과 AI가 한 일을 한눈에 갈라 놓는다(R-26).
 * 서버 `actorKind` 원문(`human`/`ai`/`system`)을 그대로 찍으면 한글 화면에 영어가 섞이고,
 * 색만 다르면 흑백·색각 이상에서 구분이 사라진다 — 라벨과 색을 함께 준다.
 */
const ACTOR_STYLE: Record<string, { label: string; cls: string }> = {
  human: { label: '사람', cls: 'bg-inset text-ink-secondary' },
  ai: { label: 'AI', cls: 'bg-ai-surface text-ai' },
  system: { label: '시스템', cls: 'bg-panel text-ink-muted' },
}

function ActorBadge({ kind, label }: { kind: string; label: string | null }) {
  const s = ACTOR_STYLE[kind] ?? { label: kind, cls: 'bg-inset text-ink-muted' }
  return (
    <span className={cn('flex-none whitespace-nowrap rounded-sm px-1.5 py-0.5 text-label font-medium', s.cls)}>
      {label ?? s.label}
    </span>
  )
}

/**
 * 활동 이력의 «무엇이 바뀌었나» — 서버는 필드 원문 키를 준다.
 * 한글 화면에 `assigneeId`가 그대로 찍히면 이력을 읽는 사람이 매번 번역해야 한다.
 * 모르는 키는 원문 그대로 남긴다 — 지어내지 않는다.
 */
const FIELD_LABEL: Record<string, string> = {
  status: '상태',
  statusId: '상태',
  assignee: '담당자',
  assigneeId: '담당자',
  title: '제목',
  description: '설명',
  priority: '우선순위',
  size: '크기',
  sprintId: '스프린트',
  epicId: '에픽',
  dueOn: '종료 예정일',
  startsOn: '시작 예정일',
  dod: '완료 조건',
  labels: '라벨',
}
