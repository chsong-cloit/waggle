import { useState } from 'react'
import type { DocQueryAnswer } from '@waggle/contracts'
import { AiDraftBadge } from '@/components/ai-draft'
import { Button } from '@/components/button'
import { Icon, icons } from '@/components/icon'
import { ProvenanceChip } from '@/components/provenance-chip'
import { api } from '@/lib/api'

/**
 * 팀 문서 자연어 질의 (FR-24).
 *
 * 화면이 지키는 것: **근거 목록은 상태와 무관하게 항상 렌더된다.** 요약이 있든(answered),
 * AI 가 죽었든(degraded) 사용자는 같은 자리에서 같은 형식의 출처를 본다 — 요약이 사라졌을 때
 * 근거까지 사라지면 저하 상태가 "고장"으로 보인다(NFR-4).
 *
 * 요약에는 AI 초안 배지를 붙인다. 이것은 확정된 팀 문서가 아니라 문서를 읽고 만든
 * 미확정 산출물이며, 사용자가 그 차이를 구분할 수 있어야 한다(UX-DR9·19).
 */
export function DocQueryPanel({ projectId }: { projectId: string | null }) {
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<DocQueryAnswer | null>(null)
  const [error, setError] = useState<string | null>(null)

  const ask = async () => {
    const q = question.trim()
    if (!projectId || q.length < 2 || busy) return
    setBusy(true)
    setError(null)
    try {
      setResult(await api.post<DocQueryAnswer>('/api/doc-query', { projectId, question: q }))
    } catch (e) {
      // 서버까지 닿지 못한 경우 — 저하 응답조차 못 받았으므로 별도로 알린다.
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      aria-label="팀 문서 질의"
      className="flex flex-col gap-3 rounded-lg border border-line bg-panel p-3.5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Icon paths={icons.search} size={14} className="text-ink-secondary" />
        <h2 className="m-0 text-body font-semibold">팀 문서에 묻기</h2>
        <span className="text-label text-ink-muted">
          팀이 확인한 문서에서만 답을 찾습니다
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="doc-query-input">
          질문
        </label>
        <input
          id="doc-query-input"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && void ask()}
          placeholder="예: 배포 승인은 누가 하나요?"
          className="min-w-[240px] flex-1 rounded-md border border-line-mid bg-card px-3 py-2 text-body-sm text-ink placeholder:text-ink-muted"
        />
        <Button
          variant="primary"
          aria-disabled={!projectId || busy || question.trim().length < 2}
          onClick={() => void ask()}
        >
          {busy ? '찾는 중…' : '질의'}
        </Button>
      </div>

      {error && (
        <p role="alert" className="m-0 rounded-md bg-danger-surface px-3 py-2 text-body-sm text-danger">
          질의에 실패했습니다: {error}
        </p>
      )}

      {result && (
        <div className="flex flex-col gap-2.5">
          {result.notice && (
            <p
              role="status"
              className="m-0 rounded-md border border-line bg-inset px-3 py-2 text-body-sm text-ink-secondary"
            >
              {result.notice}
            </p>
          )}

          {result.answer && (
            <div className="flex flex-col gap-1.5 rounded-md border border-dashed border-ai-border bg-card p-3">
              <AiDraftBadge>AI 요약</AiDraftBadge>
              <p className="m-0 whitespace-pre-wrap text-body-sm text-ink">{result.answer}</p>
            </div>
          )}

          {result.sources.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-label font-semibold uppercase tracking-[0.04em] text-ink-secondary">
                근거 {result.sources.length}건
              </span>
              {result.sources.map((s, i) => (
                <article
                  key={`${s.docId}${s.anchor}`}
                  className="flex flex-col gap-1 rounded-md border border-line bg-card px-3 py-2"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-mono-sm text-ink-muted">[{i + 1}]</span>
                    <span className="text-body-sm font-medium text-ink">{s.heading}</span>
                    <ProvenanceChip label={`${s.title}${s.anchor}`} />
                    {/* 인용은 리비전을 가리킨다 — 문서가 그 뒤 바뀌어도 근거는 그 판이다(AD-8). */}
                    <span className="font-mono text-mono-sm text-ink-muted">r{s.revision}</span>
                  </div>
                  <p className="m-0 line-clamp-3 text-body-sm text-ink-secondary">{s.excerpt}</p>
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
