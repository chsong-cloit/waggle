import { useMemo, useState } from 'react'
import { AiDraftBadge, AiDraftCard } from '@/components/ai-draft'
import { Button } from '@/components/button'
import { Icon, icons } from '@/components/icon'
import { ProvenanceChip } from '@/components/provenance-chip'
import type { DraftItem, EstimateProposal } from '@/lib/use-drafts'

const ROLE_LABEL: Record<string, string> = {
  backend: '백엔드',
  frontend: '프론트엔드',
  qa: 'QA',
  pm: 'PM',
}

const PROVENANCE_LABEL: Record<string, string> = {
  doc_anchor: '문서',
  work_item: '항목',
  code_path: '코드',
}

/**
 * AI 분해 초안 검토 영역 (FR-7).
 *
 * **일괄 승인은 "모두 펼쳐 검토" 이후에만 열린다**(UX-DR12). 접힌 카드를 한 번에 승인하는
 * 버튼이 있으면 검토는 형식이 되고 초안이 사실상 자동 반영된다 — 그래서 게이트를 UI 가
 * 강제한다. 승인·수정·폐기는 **같은 깊이**에 둔다: 폐기를 한 단계 안쪽에 숨기면 승인이
 * 기본 경로가 되어 같은 문제로 돌아온다.
 */
export function DraftReview({
  drafts,
  estimates,
  busy,
  onResolveDrafts,
  onResolveEstimate,
  onOpen,
}: {
  drafts: DraftItem[]
  estimates: EstimateProposal[]
  busy: boolean
  onResolveDrafts: (ids: string[], decision: 'approve' | 'discard') => void
  onResolveEstimate: (id: string, decision: 'accept' | 'reject') => void
  onOpen: (id: string) => void
}) {
  /** 한 번이라도 펼친 id — 접어도 유지된다. 게이트는 "본 적 있는가"를 묻는다. */
  const [reviewed, setReviewed] = useState<ReadonlySet<string>>(new Set())
  /** 지금 펼쳐져 있는 id. */
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())

  // 게이트 판정은 "본 적 있는 집합 ⊇ 현재 초안 집합". 새 초안이 도착하면 자동으로 다시
  // 닫힌다 — 아직 아무도 못 본 항목이 일괄 승인에 딸려 들어가지 않는다.
  const allReviewed = useMemo(
    () => drafts.length > 0 && drafts.every((d) => reviewed.has(d.id)),
    [drafts, reviewed],
  )

  const toggleOpen = (id: string) => {
    setReviewed((prev) => (prev.has(id) ? prev : new Set(prev).add(id)))
    setOpen((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  const expandAll = () => {
    const ids = drafts.map((d) => d.id)
    setReviewed(new Set(ids))
    setOpen(new Set(ids))
  }

  if (drafts.length === 0 && estimates.length === 0) return null

  return (
    <section
      aria-label="AI가 만든 초안"
      className="flex flex-none flex-col gap-3 rounded-lg border border-dashed border-ai-border bg-ai-surface/40 p-3"
    >
      <header className="flex flex-wrap items-center gap-2">
        <AiDraftBadge>AI가 만든 초안</AiDraftBadge>
        <span className="text-body-sm text-ink-secondary">
          초안 {drafts.length}건{estimates.length > 0 && ` · 추정 제안 ${estimates.length}건`}
        </span>
        <span className="text-label text-ink-muted">승인해야 보드에 들어갑니다</span>

        {drafts.length > 0 && (
          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={expandAll} aria-disabled={allReviewed}>
              모두 펼쳐 검토
            </Button>
            <Button
              variant="secondary"
              size="sm"
              aria-disabled={!allReviewed || busy}
              onClick={() => allReviewed && onResolveDrafts(drafts.map((d) => d.id), 'discard')}
            >
              모두 폐기
            </Button>
            <Button
              variant="primary"
              size="sm"
              aria-disabled={!allReviewed || busy}
              // 게이트 이유를 툴팁이 아니라 접근 가능한 설명으로 남긴다.
              aria-describedby={allReviewed ? undefined : 'draft-gate-hint'}
              onClick={() => allReviewed && onResolveDrafts(drafts.map((d) => d.id), 'approve')}
            >
              모두 승인 ({drafts.length})
            </Button>
          </div>
        )}
      </header>

      {drafts.length > 0 && !allReviewed && (
        <p id="draft-gate-hint" className="m-0 text-label text-ink-secondary">
          일괄 승인은 <strong className="font-semibold text-ink">모든 초안을 펼쳐 본 뒤</strong>에
          열립니다. 개별 승인은 지금도 가능합니다.
        </p>
      )}

      {drafts.length > 0 && (
        <div className="grid gap-2 md:grid-cols-2">
          {drafts.map((draft) => (
            <AiDraftCard key={draft.id}>
              <div className="flex items-center gap-1.5">
                <span className="rounded-[3px] bg-inset px-1.5 py-px text-[0.625rem] font-semibold tracking-[0.04em] text-ink-secondary">
                  {ROLE_LABEL[draft.labels[0] ?? ''] ?? '스토리'}
                </span>
                {draft.epic && (
                  <span className="truncate text-label text-ink-muted">↳ {draft.epic.displayId}</span>
                )}
                <span className="ml-auto font-mono text-mono-sm text-ink-muted">{draft.displayId}</span>
              </div>

              <button
                type="button"
                onClick={() => toggleOpen(draft.id)}
                aria-expanded={open.has(draft.id)}
                className="flex cursor-pointer items-start gap-1.5 text-left text-body-sm font-medium text-ink"
              >
                <Icon
                  paths={icons.chevronRight}
                  size={12}
                  className={open.has(draft.id) ? 'mt-1 rotate-90' : 'mt-1'}
                />
                {draft.title}
              </button>

              {open.has(draft.id) && (
                <p className="m-0 whitespace-pre-wrap text-body-sm text-ink-secondary">
                  {draft.body || '본문 없음'}
                </p>
              )}

              {/* 근거는 접힘 여부와 무관하게 항상 보인다 — 근거 부재를 접힘으로 숨기지 않는다. */}
              <div className="flex flex-wrap items-center gap-1">
                {draft.provenance.length > 0 ? (
                  draft.provenance.map((p, i) => (
                    <ProvenanceChip
                      key={`${p.kind}-${p.ref}-${i}`}
                      label={`${PROVENANCE_LABEL[p.kind] ?? p.kind} ${p.ref}`}
                    />
                  ))
                ) : (
                  <ProvenanceChip label="출처 없음" missing />
                )}
              </div>

              {/* 승인·수정·폐기 동일 깊이(UX-DR12). */}
              <div className="flex gap-1.5 border-t border-line pt-2">
                <Button
                  variant="primary"
                  size="sm"
                  aria-disabled={busy}
                  onClick={() => onResolveDrafts([draft.id], 'approve')}
                >
                  승인
                </Button>
                <Button variant="ghost" size="sm" onClick={() => onOpen(draft.id)}>
                  수정
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-disabled={busy}
                  onClick={() => onResolveDrafts([draft.id], 'discard')}
                >
                  폐기
                </Button>
              </div>
            </AiDraftCard>
          ))}
        </div>
      )}

      {estimates.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-label font-semibold uppercase tracking-[0.04em] text-ink-secondary">
            추정 제안
          </span>
          {estimates.map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-ai-border bg-card px-3 py-2"
            >
              <span className="font-mono text-mono-sm text-ink-muted">{item.displayId}</span>
              <span className="min-w-0 flex-1 truncate text-body-sm text-ink">{item.title}</span>
              <span className="text-label text-ink-secondary">
                현재 {item.points ?? '—'}pt →
              </span>
              <span className="rounded-sm border border-ai-border bg-ai-surface px-[7px] py-px font-mono text-mono-sm font-semibold text-ai">
                {item.proposedPoints}pt
              </span>
              {item.proposalProvenance.length > 0 ? (
                item.proposalProvenance.map((p, i) => (
                  <ProvenanceChip
                    key={`${p.kind}-${p.ref}-${i}`}
                    label={`${PROVENANCE_LABEL[p.kind] ?? p.kind} ${p.ref}`}
                  />
                ))
              ) : (
                <ProvenanceChip label="출처 없음" missing />
              )}
              <div className="flex gap-1.5">
                <Button
                  variant="primary"
                  size="sm"
                  aria-disabled={busy}
                  onClick={() => onResolveEstimate(item.id, 'accept')}
                >
                  수락
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-disabled={busy}
                  onClick={() => onResolveEstimate(item.id, 'reject')}
                >
                  거절
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
