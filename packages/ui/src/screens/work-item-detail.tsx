import { useState } from 'react'
import {
  canBeChildOf,
  KIND_LEVEL,
  type CustomFieldDef,
  type Doc,
  type WorkItemKind,
  type WorkItemPriority,
  type WorkItemStatus,
} from '@waggle/contracts'
import { ActivityLog } from '@/components/activity-log'
import { AiInvolvementPanel } from '@/components/ai-involvement-panel'
import { Button } from '@/components/button'
import { LifecyclePanel } from '@/components/lifecycle-panel'
import { ContextBundlePanel } from '@/components/context-bundle-panel'
import { DocStatusBadge } from '@/components/doc-status-badge'
import { FieldRow, InlineSelect, InlineText, LabelsField } from '@/components/field'
import { Icon, icons } from '@/components/icon'
import { IssueLinksPanel } from '@/components/issue-links-panel'
import { OfflineBadge } from '@/components/offline-badge'
import { SectionHeading } from '@/components/primitives'
import { cn } from '@/lib/cn'
import { selectWorkItem, useSelectedWorkItem } from '@/lib/selection'
import { useIssueExtension } from '@/lib/use-issue-extension'
import { useMembers } from '@/lib/use-members'
import { useWorkItem, type ChildItem } from '@/lib/use-work-item'
import { statusLabel, useWorkflow } from '@/lib/use-workflow'
import {
  KINDS,
  KIND_CLASS,
  KIND_GLYPH,
  KIND_LABEL,
  PRIORITIES,
  PRIORITY_GLYPH,
  PRIORITY_LABEL,

} from '@/lib/work-item-meta'

/** 상세 화면 하단 탭 — FR-31 활동 이력 탭 추가. */
type DetailTab = 'description' | 'activity' | 'links'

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
  // 상태 목록은 프로젝트가 정의한 워크플로에서 온다(FR-30).
  const workflow = useWorkflow()
  const members = useMembers()
  const item = detail.item
  // FR-31: 활동 이력·워치·투표·이슈 링크
  const extension = useIssueExtension(selectedId)
  const [tab, setTab] = useState<DetailTab>('description')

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

        {/* FR-31: 워치·투표 — 이슈 참여 버튼 */}
        <div className="flex items-center gap-2">
          <Button
            variant={extension.watching ? 'outline' : 'ghost'}
            size="sm"
            aria-pressed={extension.watching}
            onClick={() => void extension.toggleWatch()}
          >
            <span aria-hidden="true">{extension.watching ? '👁' : '👁‍🗨'}</span>
            {extension.watching ? '워치 중' : '워치'}
            {extension.watcherCount > 0 && (
              <span className="font-mono text-mono-sm text-ink-muted">{extension.watcherCount}</span>
            )}
          </Button>
          <Button
            variant={extension.voted ? 'outline' : 'ghost'}
            size="sm"
            aria-pressed={extension.voted}
            onClick={() => void extension.toggleVote()}
          >
            <span aria-hidden="true">{extension.voted ? '▲' : '△'}</span>
            투표
            {extension.voteCount > 0 && (
              <span className="font-mono text-mono-sm text-ink-muted">{extension.voteCount}</span>
            )}
          </Button>
        </div>

        <section className="flex max-w-[46rem] flex-col rounded-lg border border-line bg-panel px-3.5 py-2.5">
          <FieldRow label="상태">
            <InlineSelect<WorkItemStatus>
              ariaLabel="상태"
              value={item.status}
              options={workflow.states.map((s) => s.id)}
              onSave={(status) => detail.patch({ status })}
              renderOption={(s) => statusLabel(workflow.states, s)}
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
            {/*
              같은 레벨 안에서만 바꾼다. 스토리를 하위 태스크로 바꾸는 것은 타입 변경이
              아니라 계층 이동이고, 부모가 없으면 서버가 거부한다 — 고를 수 없게 하는 편이
              눌러 보고 실패하는 것보다 낫다.
            */}
            <InlineSelect<WorkItemKind>
              ariaLabel="종류"
              value={item.kind}
              options={KINDS.filter((k) => KIND_LEVEL[k] === KIND_LEVEL[item.kind])}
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

          {/* FR-31: 커스텀 필드 값 — 프로젝트에 정의된 커스텀 필드별 값 편집 */}
          {extension.customFieldValues.map((cfv) => (
            <FieldRow key={cfv.fieldId} label={cfv.fieldName}>
              <CustomFieldValueEditor
                fieldType={cfv.fieldType}
                options={cfv.options}
                value={cfv.value}
                onChange={(v) => void extension.upsertCustomFieldValue(cfv.fieldId, v)}
                onDelete={() => void extension.deleteCustomFieldValue(cfv.fieldId)}
              />
            </FieldRow>
          ))}
        </section>

        {/* 하위 항목 — 표준 이슈면 하위 태스크, 에픽이면 소속 이슈. */}
        {KIND_LEVEL[item.kind] !== 'subtask' && (
          <ChildItems
            parentKind={item.kind}
            children={item.children}
            onOpen={(id) => selectWorkItem(id)}
            onAdd={(title, kind) => void detail.addChild(title, kind)}
            statusLabelOf={(id) => statusLabel(workflow.states, id)}
          />
        )}

        {/* FR-37: 이 이슈에 AI가 무엇을 해주는가 — 단계별 관여. */}
        <AiInvolvementPanel workItemId={item.id} />

        {/* FR-9·10: DoD 검증 + 신호 기반 전이 제안. */}
        <LifecyclePanel workItemId={item.id} />

        {/* FR-38: 연결 세션 — MCP session.map · 내장 코딩 세션이 남긴 매핑. 대화 내용은 저장 안 함. */}
        <section className="flex max-w-[46rem] flex-col gap-2">
          <SectionHeading rule={false}>
            연결 세션{extension.sessions.length > 0 ? ` (${extension.sessions.length})` : ''}
          </SectionHeading>
          {extension.sessions.length === 0 ? (
            <p className="m-0 rounded-md border border-line bg-panel px-3.5 py-4 text-body-sm text-ink-secondary">
              아직 없습니다. Claude Desktop 등에서 «웨글에서 이 스토리 열어줘» 로 세션을 시작하면 여기 이력이 쌓입니다. 대화 내용은 저장되지 않습니다.
            </p>
          ) : (
            <div className="flex flex-col gap-px overflow-hidden rounded-lg border border-line bg-line">
              {extension.sessions.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center gap-2.5 bg-panel px-3.5 py-2.5">
                  <span className="rounded-full bg-inset px-2 py-0.5 text-label text-ink-secondary">
                    {s.client}
                  </span>
                  {s.note && (
                    <span className="min-w-0 flex-1 truncate text-body-sm text-ink-secondary">
                      {s.note}
                    </span>
                  )}
                  <span className="ml-auto font-mono text-mono-sm text-ink-muted">
                    {new Date(s.createdAt).toLocaleString('ko-KR')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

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

        {/* FR-31: 탭 — 설명·활동 이력·이슈 링크 */}
        <section className="flex max-w-[46rem] flex-col gap-3">
          <div className="flex gap-1 border-b border-line" role="tablist">
            {([
              { id: 'description', label: '설명' },
              { id: 'activity', label: `활동 이력${extension.activity.length > 0 ? ` (${extension.activity.length})` : ''}` },
              { id: 'links', label: `이슈 링크${extension.links.length > 0 ? ` (${extension.links.length})` : ''}` },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  'cursor-pointer border-b-2 px-3 py-2 text-body-sm font-medium transition-colors',
                  tab === t.id
                    ? 'border-accent text-ink'
                    : 'border-transparent text-ink-muted hover:text-ink-secondary',
                )}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'description' && (
            <>
              <section className="flex flex-col gap-1.5">
                <SectionHeading rule={false}>설명</SectionHeading>
                <p className="m-0 text-label text-ink-muted">
                  <code className="rounded bg-inset px-1 font-mono">- [ ] 항목</code> 으로 쓰면 수용 기준 목록에 나타납니다.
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
                <section className="flex flex-col gap-2">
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
            </>
          )}

          {tab === 'activity' && (
            <section className="flex flex-col gap-2">
              <SectionHeading rule={false}>활동 이력</SectionHeading>
              <ActivityLog entries={extension.activity} />
            </section>
          )}

          {tab === 'links' && (
            <section className="flex flex-col gap-2">
              <IssueLinksPanel
                links={extension.links}
                currentItemId={item.id}
                onCreateLink={(input) => extension.createLink(input).then(() => undefined)}
                onRemoveLink={(linkId) => extension.removeLink(linkId)}
              />
            </section>
          )}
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

/**
 * 커스텀 필드 값 편집기 (FR-31) — 필드 타입별로 적절한 입력 컨트롤을 렌더한다.
 * text: 텍스트 입력, number: 숫자 입력, select: 드롭다운, date: 날짜, user: 텍스트(userId).
 */
function CustomFieldValueEditor({
  fieldType,
  options,
  value,
  onChange,
  onDelete,
}: {
  fieldType: CustomFieldDef['type']
  options: string[]
  value: unknown
  onChange: (v: unknown) => void
  onDelete: () => void
}) {
  const strValue = value === null || value === undefined ? '' : String(value)

  return (
    <div className="flex items-center gap-2">
      {fieldType === 'select' ? (
        <select
          value={strValue}
          onChange={(e) => onChange(e.target.value || null)}
          className="cursor-pointer rounded-md border border-line bg-card px-2 py-1 text-body-sm text-ink hover:border-line-strong focus:border-accent focus:outline-none"
        >
          <option value="">—</option>
          {options.map((opt) => (
            <option key={opt} value={opt}>{opt}</option>
          ))}
        </select>
      ) : fieldType === 'number' ? (
        <input
          type="number"
          value={strValue === '' ? '' : Number(strValue)}
          placeholder="—"
          onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
          className="w-24 rounded-md border border-line bg-card px-2 py-1 text-body-sm text-ink hover:border-line-strong focus:border-accent focus:outline-none"
        />
      ) : fieldType === 'date' ? (
        <input
          type="date"
          value={strValue}
          onChange={(e) => onChange(e.target.value || null)}
          className="rounded-md border border-line bg-card px-2 py-1 text-body-sm text-ink hover:border-line-strong focus:border-accent focus:outline-none"
        />
      ) : (
        <input
          type="text"
          value={strValue}
          placeholder="—"
          onChange={(e) => onChange(e.target.value || null)}
          className="w-40 rounded-md border border-line bg-card px-2 py-1 text-body-sm text-ink hover:border-line-strong focus:border-accent focus:outline-none"
        />
      )}
      <button
        type="button"
        onClick={onDelete}
        className="cursor-pointer text-ink-muted hover:text-warning"
        aria-label="커스텀 필드 값 삭제"
      >
        <Icon paths={['M6 6l12 12', 'M18 6L6 18']} size={14} />
      </button>
    </div>
  )
}


/**
 * 하위 항목 목록과 인라인 추가.
 *
 * 에픽 아래에는 표준 이슈(스토리·태스크·버그)가, 표준 이슈 아래에는 하위 태스크가 붙는다.
 * 고를 수 있는 타입을 부모 레벨에서 계산하므로 화면에 계층 규칙이 중복되지 않는다 —
 * 규칙의 출처는 contracts 의 `KIND_LEVEL` 하나다.
 */
function ChildItems({
  parentKind,
  children,
  onOpen,
  onAdd,
  statusLabelOf,
}: {
  parentKind: WorkItemKind
  children: ChildItem[]
  onOpen: (id: string) => void
  onAdd: (title: string, kind: WorkItemKind) => void
  statusLabelOf: (status: string) => string
}) {
  const childKinds = KINDS.filter((k) => canBeChildOf(k, parentKind))
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState<WorkItemKind>(childKinds[0] ?? 'subtask')
  if (childKinds.length === 0) return null

  const submit = () => {
    if (!title.trim()) return
    onAdd(title.trim(), kind)
    setTitle('')
  }

  return (
    <section className="flex max-w-[46rem] flex-col gap-2">
      <SectionHeading rule={false}>
        {parentKind === 'epic' ? '이 에픽의 이슈' : '하위 태스크'}
        {children.length > 0 && ` (${children.length})`}
      </SectionHeading>

      <div className="flex flex-col gap-1 rounded-md border border-line bg-panel px-2 py-2">
        {children.length === 0 && (
          <p className="m-0 px-1.5 py-2 text-body-sm text-ink-secondary">아직 없습니다.</p>
        )}
        {children.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => onOpen(c.id)}
            className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-card"
          >
            <span className={cn('rounded-sm px-1.5 py-px text-label font-medium', KIND_CLASS[c.kind])}>
              {KIND_GLYPH[c.kind]} {KIND_LABEL[c.kind]}
            </span>
            <span className="font-mono text-mono-sm text-ink-muted">{c.displayId}</span>
            <span className="min-w-0 flex-1 truncate text-body-sm text-ink">{c.title}</span>
            <span className="text-label text-ink-secondary">{statusLabelOf(c.status)}</span>
            {c.assignee && <span className="text-label text-ink-muted">{c.assignee}</span>}
          </button>
        ))}

        <div className="flex items-center gap-2 pt-1">
          <select
            aria-label="하위 항목 타입"
            value={kind}
            onChange={(e) => setKind(e.target.value as WorkItemKind)}
            className="cursor-pointer rounded-md border border-line bg-card px-2 py-1 text-label text-ink-secondary focus:border-accent focus:outline-none"
          >
            {childKinds.map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
          <input
            aria-label="하위 항목 제목"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit()
            }}
            placeholder={parentKind === 'epic' ? '이슈 추가…' : '하위 태스크 추가…'}
            className="flex-1 rounded-md border border-line bg-card px-2.5 py-1 text-label text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
          />
          {title.trim() && (
            <Button size="sm" onClick={submit}>
              추가
            </Button>
          )}
        </div>
      </div>
    </section>
  )
}
