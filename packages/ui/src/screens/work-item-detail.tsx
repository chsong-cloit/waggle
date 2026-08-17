import type { Doc, WorkItemKind, WorkItemPriority, WorkItemStatus } from '@waggle/contracts'
import { Button } from '@/components/button'
import { ContextBundlePanel } from '@/components/context-bundle-panel'
import { DocStatusBadge } from '@/components/doc-status-badge'
import { FieldRow, InlineSelect, InlineText, LabelsField } from '@/components/field'
import { Icon, icons } from '@/components/icon'
import { OfflineBadge } from '@/components/offline-badge'
import { SectionHeading } from '@/components/primitives'
import { cn } from '@/lib/cn'
import { useSelectedWorkItem } from '@/lib/selection'
import { useMembers } from '@/lib/use-members'
import { useWorkItem } from '@/lib/use-work-item'
import {
  KINDS,
  KIND_LABEL,
  PRIORITIES,
  PRIORITY_GLYPH,
  PRIORITY_LABEL,
  STATUS_LABEL,
  STATUS_ORDER,
} from '@/lib/work-item-meta'

const CHECKBOX = /^\s*[-*]\s*\[( |x|X)\]\s*(.+)$/

/**
 * 수용 기준은 본문 마크다운의 체크박스로 관리한다.
 *
 * 별도 필드를 두지 않는 이유: 기준은 본문과 함께 쓰이고 함께 고쳐진다. 필드로 분리하면
 * AI가 채운 본문과 사람이 고친 기준이 갈라진다.
 */
function acceptanceOf(body: string): Array<{ text: string; met: boolean; line: number }> {
  return body
    .split(/\r?\n/)
    .map((line, i) => ({ m: CHECKBOX.exec(line), i }))
    .filter((x): x is { m: RegExpExecArray; i: number } => x.m !== null)
    .map(({ m, i }) => ({ met: m[1].toLowerCase() === 'x', text: m[2].trim(), line: i }))
}

/** 체크박스 한 줄을 토글한 본문을 만든다 — 본문이 진실이므로 본문을 고쳐 저장한다. */
function toggleAcceptance(body: string, line: number): string {
  const lines = body.split(/\r?\n/)
  const m = CHECKBOX.exec(lines[line] ?? '')
  if (!m) return body
  const next = m[1].toLowerCase() === 'x' ? ' ' : 'x'
  lines[line] = lines[line].replace(/\[( |x|X)\]/, `[${next}]`)
  return lines.join('\n')
}

export function WorkItemDetail() {
  const selectedId = useSelectedWorkItem()
  const detail = useWorkItem(selectedId)
  const members = useMembers()
  const item = detail.item

  if (!selectedId || (!detail.loading && !item)) {
    return (
      <main aria-label="작업 상세" className="flex flex-1 items-start bg-canvas px-7 pt-[22px]">
        <p className="m-0 w-full rounded-lg border border-line bg-panel px-4 py-8 text-center text-body-sm text-ink-secondary">
          보드에서 카드를 선택하면 여기에 열립니다.
        </p>
      </main>
    )
  }

  if (!item) {
    return (
      <main aria-label="작업 상세" className="flex flex-1 items-start bg-canvas px-7 pt-[22px]">
        <p className="m-0 text-body-sm text-ink-muted">불러오는 중…</p>
      </main>
    )
  }

  const criteria = acceptanceOf(item.body)
  const personalDocs = detail.docs.filter((d) => d.visibility === 'personal')

  return (
    <main aria-label="작업 상세" className="flex min-h-0 flex-1 bg-canvas">
      <div className="flex min-w-0 flex-1 flex-col gap-5 overflow-auto px-7 pb-7 pt-[18px]">
        <div className="flex flex-wrap items-center gap-2 text-label text-ink-muted">
          <span>스프린트 보드</span>
          <span aria-hidden="true">/</span>
          <span className="font-mono text-ink-secondary">{item.displayId}</span>
          {detail.offline && <OfflineBadge onRetry={() => void detail.reload()} />}
          {item.draft && (
            <span className="rounded-sm border border-dashed border-ai-border bg-ai-surface px-1.5 py-px text-label font-semibold text-ai">
              AI 초안 — 승인 전
            </span>
          )}
        </div>

        {/* 제목은 클릭하면 바로 고쳐진다 — 별도 편집 버튼을 두지 않는다. */}
        <InlineText
          ariaLabel="제목"
          value={item.title}
          onSave={(title) => detail.patch({ title })}
          className="-ml-2 text-[1.6rem] font-bold leading-tight tracking-[-0.02em]"
        />

        <section className="flex max-w-[46rem] flex-col rounded-lg border border-line bg-panel px-3.5 py-2.5">
          <FieldRow label="상태">
            <InlineSelect<WorkItemStatus>
              ariaLabel="상태"
              value={item.status}
              options={STATUS_ORDER}
              onSave={(status) => detail.patch({ status })}
              renderOption={(s) => STATUS_LABEL[s]}
            />
          </FieldRow>

          <FieldRow label="담당자">
            <select
              aria-label="담당자"
              value={item.assigneeId ?? ''}
              onChange={(e) => {
                const m = members.find((x) => x.userId === e.target.value)
                void detail.patch({
                  assigneeId: m?.userId ?? null,
                  assignee: m?.name ?? null,
                })
              }}
              className="cursor-pointer rounded-md border border-line bg-card px-2 py-1 text-body-sm text-ink hover:border-line-strong focus:border-accent focus:outline-none"
            >
              <option value="">미배정</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                </option>
              ))}
            </select>
          </FieldRow>

          <FieldRow label="우선순위">
            <InlineSelect<WorkItemPriority>
              ariaLabel="우선순위"
              value={item.priority}
              options={PRIORITIES}
              onSave={(priority) => detail.patch({ priority })}
              renderOption={(p) => `${PRIORITY_GLYPH[p]} ${PRIORITY_LABEL[p]}`}
            />
          </FieldRow>

          <FieldRow label="종류">
            <InlineSelect<WorkItemKind>
              ariaLabel="종류"
              value={item.kind}
              options={KINDS}
              onSave={(kind) => detail.patch({ kind })}
              renderOption={(k) => KIND_LABEL[k]}
            />
          </FieldRow>

          <FieldRow label="포인트">
            <div className="flex items-center gap-2">
              <input
                aria-label="스토리 포인트"
                type="number"
                min={0}
                max={100}
                value={item.points ?? ''}
                placeholder="—"
                onChange={(e) => {
                  const v = e.target.value
                  void detail.patch({ points: v === '' ? null : Number(v) })
                }}
                className="w-20 rounded-md border border-line bg-card px-2 py-1 text-body-sm text-ink hover:border-line-strong focus:border-accent focus:outline-none"
              />
              {item.proposedPoints !== null && (
                <span className="rounded-sm border border-dashed border-ai-border bg-ai-surface px-1.5 py-px text-label text-ai">
                  AI 제안 {item.proposedPoints}pt — 보드에서 수락
                </span>
              )}
            </div>
          </FieldRow>

          <FieldRow label="라벨">
            <LabelsField labels={item.labels} onSave={(labels) => detail.patch({ labels })} />
          </FieldRow>
        </section>

        <section className="flex max-w-[46rem] flex-col gap-1.5">
          <SectionHeading rule={false}>설명</SectionHeading>
          <p className="m-0 text-label text-ink-muted">
            <code className="rounded bg-inset px-1 font-mono">- [ ] 항목</code> 으로 쓰면 아래
            수용 기준 목록에 나타납니다.
          </p>
          <InlineText
            ariaLabel="설명"
            multiline
            value={item.body}
            placeholder="무엇을 만들고, 무엇이 되면 끝인지 적으세요."
            onSave={(body) => detail.patch({ body })}
            className="-ml-2 text-body-sm"
          />
        </section>

        {criteria.length > 0 && (
          <section className="flex max-w-[46rem] flex-col gap-2">
            <SectionHeading rule={false}>수용 기준</SectionHeading>
            <div className="flex flex-col gap-px overflow-hidden rounded-md border border-line bg-line">
              {criteria.map((c) => (
                <button
                  key={c.line}
                  type="button"
                  onClick={() => void detail.patch({ body: toggleAcceptance(item.body, c.line) })}
                  className="flex w-full cursor-pointer items-start gap-2.5 bg-panel px-[13px] py-[11px] text-left transition-colors hover:bg-card"
                >
                  <span
                    className={cn(
                      'mt-px flex size-4 flex-none items-center justify-center rounded-sm border text-[0.625rem]',
                      c.met
                        ? 'border-success bg-success-surface text-success'
                        : 'border-line-strong text-ink-muted',
                    )}
                    aria-hidden="true"
                  >
                    {c.met ? '✓' : ''}
                  </span>
                  <span
                    className={cn(
                      'text-body-sm leading-[1.55]',
                      c.met ? 'text-ink-muted line-through' : 'text-ink-secondary',
                    )}
                  >
                    <span className="sr-only">{c.met ? '충족: ' : '미충족: '}</span>
                    {c.text}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="flex max-w-[46rem] flex-col gap-2">
          <SectionHeading rule={false}>내 메모</SectionHeading>
          {personalDocs.length === 0 ? (
            <p className="m-0 rounded-md border border-line bg-panel px-3.5 py-4 text-body-sm text-ink-secondary">
              아직 없습니다. 문서 허브에서 메모를 쓰면 여기서 팀에 공유를 요청할 수 있습니다.
            </p>
          ) : (
            personalDocs.map((doc) => (
              <PersonalDoc
                key={doc.id}
                doc={doc}
                onPromote={() => void detail.requestPromotion(doc.id)}
              />
            ))
          )}
        </section>

        <section className="flex max-w-[46rem] flex-col gap-2">
          <SectionHeading rule={false}>연결된 회의</SectionHeading>
          <div className="flex flex-col gap-1.5">
            {detail.meetings.map((m) => (
              <div
                key={m.id}
                className="flex items-center gap-2.5 rounded-md border border-line bg-panel px-[13px] py-2.5 text-body-sm"
              >
                <Icon paths={icons.calendar} size={14} className="text-ink-secondary" />
                <span className="text-ink-secondary">{m.title}</span>
                <span className="ml-auto text-mono-sm text-ink-muted">
                  {new Date(m.startsAt).toLocaleString('ko-KR', {
                    month: 'numeric',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            ))}
            {item.blockedByIds.length > 0 && (
              <div className="flex items-center gap-2.5 rounded-md border border-line bg-panel px-[13px] py-2.5 text-body-sm">
                <Icon paths={icons.blocked} size={14} className="text-danger" />
                <span className="text-ink-secondary">
                  다른 작업 {item.blockedByIds.length}건이 끝나야 진행할 수 있습니다
                </span>
              </div>
            )}
            {detail.meetings.length === 0 && item.blockedByIds.length === 0 && (
              <p className="m-0 rounded-md border border-line bg-panel px-[13px] py-2.5 text-body-sm text-ink-muted">
                없습니다. 캘린더에서 회의를 만들 때 이 항목을 연결할 수 있습니다.
              </p>
            )}
          </div>
        </section>
      </div>

      <ContextBundlePanel
        bundle={detail.bundle}
        onRebuild={() => void detail.rebuild()}
        onMarkUnfit={(itemId, reason) => void detail.markUnfit(itemId, reason)}
      />
    </main>
  )
}

function PersonalDoc({ doc, onPromote }: { doc: Doc; onPromote: () => void }) {
  const pending = doc.status === 'in_review'
  return (
    <div className="flex flex-col gap-2.5 rounded-md border border-line bg-panel p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-body-sm font-semibold">{doc.title}</span>
        <DocStatusBadge grade={pending ? 'review' : 'personal'} />
        <span className="ml-auto text-mono-sm text-ink-muted">
          r{doc.headRevision} · {new Date(doc.updatedAt).toLocaleDateString('ko-KR')}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2.5 border-t border-line pt-2.5">
        <Button variant="outline" aria-disabled={pending} onClick={onPromote}>
          {pending ? '검토 요청함' : '팀에 공유 요청'}
        </Button>
        <span className="text-mono-sm text-ink-muted">
          동료 한 명이 확인하면 팀 문서가 되고, 그때부터 팀원의 AI가 이 문서를 참고합니다
        </span>
      </div>
    </div>
  )
}
