import { useEffect, useRef, useState } from 'react'
import type { Doc, DocVersion } from '@waggle/contracts'
import { Button } from '@/components/button'
import { DocStatusBadge } from '@/components/doc-status-badge'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import type { DocGrade } from '@/lib/view-types'

interface DocDetail extends Doc {
  head: DocVersion | null
}

interface HistoryRow {
  id: string
  revision: number
  authorName: string
  createdAt: string
  approvedAt: string | null
  restoredFrom: number | null
}

const gradeOf = (doc: Doc): DocGrade =>
  doc.status === 'team'
    ? 'team'
    : doc.status === 'in_review'
      ? 'review'
      : doc.visibility === 'personal'
        ? 'personal'
        : 'draft'

/**
 * 문서 편집기.
 *
 * 저장은 **새 판을 쌓는 것**이다 — 덮어쓰지 않으므로 이전 내용은 언제든 되돌릴 수 있다.
 * 그래서 저장 버튼을 무겁게 만들지 않았고, 대신 "지금 몇 판째인지"를 항상 보여준다.
 *
 * 다른 사람이 먼저 저장했으면 서버가 거절한다(내 수정이 남의 수정을 지우지 않는다).
 * 그때는 덮어쓰기를 제안하지 않고 최신 내용을 다시 불러오게 한다 — 어느 쪽이 맞는지는
 * 사람이 봐야 알기 때문이다.
 */
export function DocEditor({
  docId,
  onClose,
  onChanged,
}: {
  docId: string
  onClose: () => void
  onChanged: () => void
}) {
  const [doc, setDoc] = useState<DocDetail | null>(null)
  const [history, setHistory] = useState<HistoryRow[]>([])
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const loaded = useRef<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const [d, h] = await Promise.all([
          api.get<DocDetail>(`/api/docs/${docId}`),
          api.get<HistoryRow[]>(`/api/docs/${docId}/history`).catch(() => []),
        ])
        if (cancelled) return
        setDoc(d)
        setHistory(h)
        setTitle(d.title)
        setContent(d.head?.content ?? '')
        loaded.current = docId
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [docId])

  const dirty = doc !== null && (title !== doc.title || content !== (doc.head?.content ?? ''))

  const save = async () => {
    if (!doc || !dirty) return
    setSaving(true)
    setError(null)
    try {
      await api.post(`/api/docs/${doc.id}/revisions`, {
        title,
        content,
        baseRevision: doc.headRevision,
      })
      const [d, h] = await Promise.all([
        api.get<DocDetail>(`/api/docs/${doc.id}`),
        api.get<HistoryRow[]>(`/api/docs/${doc.id}/history`).catch(() => []),
      ])
      setDoc(d)
      setHistory(h)
      setTitle(d.title)
      setContent(d.head?.content ?? '')
      onChanged()
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 409
          ? '다른 사람이 먼저 저장했습니다. 최신 내용을 불러온 뒤 다시 수정해 주세요.'
          : e instanceof Error
            ? e.message
            : String(e),
      )
    } finally {
      setSaving(false)
    }
  }

  const restore = async (revision: number) => {
    if (!doc) return
    setSaving(true)
    try {
      await api.post(`/api/docs/${doc.id}/restore`, { revision })
      const d = await api.get<DocDetail>(`/api/docs/${doc.id}`)
      setDoc(d)
      setTitle(d.title)
      setContent(d.head?.content ?? '')
      setHistory(await api.get<HistoryRow[]>(`/api/docs/${doc.id}/history`).catch(() => []))
      onChanged()
    } finally {
      setSaving(false)
    }
  }

  if (!doc) {
    return (
      <div className="flex flex-col gap-2 rounded-lg border border-line bg-panel p-4">
        <p className="m-0 text-body-sm text-ink-muted">{error ?? '불러오는 중…'}</p>
        <Button variant="ghost" size="sm" className="self-start" onClick={onClose}>
          닫기
        </Button>
      </div>
    )
  }

  const readOnly = doc.status === 'in_review'

  return (
    <section
      aria-label="문서 편집"
      className="flex flex-col gap-3 rounded-lg border border-line bg-panel p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <input
          aria-label="문서 제목"
          value={title}
          readOnly={readOnly}
          onChange={(e) => setTitle(e.target.value)}
          className="min-w-[14rem] flex-1 rounded-md border border-transparent bg-transparent px-2 py-1 text-body font-semibold text-ink hover:border-line focus:border-accent focus:bg-card focus:outline-none"
        />
        <DocStatusBadge grade={gradeOf(doc)} />
        <span className="font-mono text-mono-sm text-ink-muted">{doc.headRevision}판</span>
        <Button variant="ghost" size="sm" onClick={() => setShowHistory(!showHistory)}>
          기록 {history.length}
        </Button>
        <Button variant="ghost" size="sm" onClick={onClose}>
          닫기
        </Button>
      </div>

      {readOnly && (
        <p className="m-0 rounded-md bg-accent-surface px-3 py-2 text-body-sm text-accent">
          팀 공유를 요청해 둔 상태라 지금은 고칠 수 없습니다. 요청이 처리되면 다시 수정할 수 있습니다.
        </p>
      )}

      <textarea
        aria-label="문서 내용"
        value={content}
        readOnly={readOnly}
        onChange={(e) => setContent(e.target.value)}
        rows={Math.min(28, Math.max(12, content.split('\n').length + 2))}
        placeholder={'# 제목\n\n팀이 같이 알아야 할 내용을 적으세요.'}
        className={cn(
          'w-full resize-y rounded-md border border-line bg-card px-3 py-2.5 font-mono text-mono-sm leading-[1.7] text-ink',
          'placeholder:text-ink-muted focus:border-accent focus:outline-none',
          readOnly && 'opacity-70',
        )}
      />

      {error && (
        <p role="alert" className="m-0 rounded-md bg-danger-surface px-3 py-2 text-body-sm text-danger">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          aria-disabled={!dirty || saving || readOnly}
          onClick={() => void save()}
        >
          {saving ? '저장 중…' : dirty ? '저장' : '저장됨'}
        </Button>
        <span className="text-mono-sm text-ink-muted">
          저장하면 새 판으로 쌓입니다. 이전 판은 사라지지 않습니다.
        </span>
      </div>

      {showHistory && (
        <div className="flex flex-col gap-px overflow-hidden rounded-md border border-line bg-line">
          {history.map((h) => (
            <div key={h.id} className="flex flex-wrap items-center gap-2 bg-panel px-3 py-2">
              <span className="font-mono text-mono-sm text-ink-secondary">{h.revision}판</span>
              <span className="text-label text-ink-secondary">{h.authorName}</span>
              {h.approvedAt && (
                <span className="rounded-sm bg-success-surface px-1.5 py-px text-[0.625rem] font-semibold text-success">
                  팀에 공유됨
                </span>
              )}
              {h.restoredFrom !== null && (
                <span className="text-mono-sm text-ink-muted">{h.restoredFrom}판에서 되돌림</span>
              )}
              <span className="ml-auto text-mono-sm text-ink-muted">
                {new Date(h.createdAt).toLocaleString('ko-KR', {
                  month: 'numeric',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
              {h.revision !== doc.headRevision && !readOnly && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-disabled={saving}
                  onClick={() => void restore(h.revision)}
                >
                  이 내용으로
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
