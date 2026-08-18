import { useState } from 'react'
import type { ApprovalRequest, Doc } from '@waggle/contracts'
import { ApprovalRequestCard } from '@/components/approval-request-card'
import { Button } from '@/components/button'
import { DocEditor } from '@/components/doc-editor'
import { DocQueryPanel } from '@/components/doc-query-panel'
import { DocStatusBadge } from '@/components/doc-status-badge'
import { Icon, icons } from '@/components/icon'
import { McpConnectCard } from '@/components/mcp-connect-card'
import { OfflineBadge } from '@/components/offline-badge'
import { ProvenanceChip } from '@/components/provenance-chip'
import { SectionHeading } from '@/components/primitives'
import { SkillLauncher } from '@/components/skill-launcher'
import type { Session } from '@/lib/auth'
import { useDocHub } from '@/lib/use-doc-hub'
import type { DocGrade } from '@/lib/view-types'

/** 저장 상태(`draft|in_review|team`) + 가시성을 UX 의 등급 배지 4종으로 투영한다. */
function gradeOf(doc: Doc): DocGrade {
  if (doc.status === 'team') return 'team'
  if (doc.status === 'in_review') return 'review'
  return doc.visibility === 'personal' ? 'personal' : 'draft'
}

const noteOf = (doc: Doc): string =>
  doc.status === 'team'
    ? `스냅샷 r${doc.approvedRevision} · MCP 배포 중`
    : doc.status === 'in_review'
      ? '승인 대기 — 배포되지 않음'
      : doc.visibility === 'personal'
        ? '소유자에게만 보입니다'
        : '초안'

export function DocHub({ session }: { session: Session }) {
  const hub = useDocHub()
  const [busy, setBusy] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [showSkillLauncher, setShowSkillLauncher] = useState(false)

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key)
    try {
      await fn()
    } finally {
      setBusy(null)
    }
  }

  return (
    <main
      aria-label="문서 허브"
      className="flex flex-1 flex-col gap-5 overflow-auto bg-canvas px-6 pb-7 pt-[22px]"
    >
      <div className="flex flex-wrap items-end gap-3.5">
        <div>
          <h1 className="m-0 text-display">문서 허브</h1>
          <p className="mb-0 mt-1 text-body-sm text-ink-secondary">
            팀이 확인한 문서만 팀원의 AI가 참고합니다.
          </p>
        </div>
        {hub.offline && <OfflineBadge onRetry={() => void hub.reload()} />}
        <Button
          variant="outline"
          className="ml-auto"
          aria-disabled={!hub.projectId || busy !== null}
          onClick={() =>
            void run('doc', async () => {
              const created = await hub.createDoc('새 문서.md', '')
              if (created) setEditing(created.id)
            })
          }
        >
          새 문서
        </Button>
        <Button
          variant="secondary"
          aria-disabled={!hub.projectId || busy !== null}
          onClick={() => setShowSkillLauncher((v) => !v)}
        >
          스킬로 생성
        </Button>
      </div>

      <DocQueryPanel projectId={hub.projectId} />

      {showSkillLauncher && (
        <SkillLauncher onClose={() => setShowSkillLauncher(false)} />
      )}

      {hub.error && (
        <div role="alert" className="rounded-md border border-line bg-danger-surface px-3 py-2.5 text-body-sm text-danger">
          {hub.error}
        </div>
      )}

      <McpConnectCard />

      {!hub.loading && !hub.projectId && (
        <div className="flex flex-col items-start gap-3 rounded-lg border border-line bg-panel p-6">
          <p className="m-0 text-body-sm text-ink-secondary">
            아직 프로젝트가 없습니다. 문서·작업·알림은 모두 프로젝트 안에 있으니 먼저 하나 만드세요.
          </p>
          <Button
            variant="primary"
            aria-disabled={busy !== null}
            onClick={() => void run('proj', () => hub.createProject('WGL', '컨텍스트 유통망'))}
          >
            프로젝트 만들기
          </Button>
        </div>
      )}

      {editing && (
        <DocEditor
          docId={editing}
          onClose={() => setEditing(null)}
          onChanged={() => void hub.reload()}
        />
      )}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(340px,1fr))] items-start gap-5">
        <section className="flex flex-col gap-2.5">
          <SectionHeading count={String(hub.docs.length)}>문서</SectionHeading>
          {hub.loading ? (
            <div className="flex flex-col gap-px overflow-hidden rounded-lg border border-line bg-line">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-14 animate-pulse bg-panel" />
              ))}
            </div>
          ) : hub.docs.length === 0 ? (
            <p className="m-0 rounded-lg border border-line bg-panel px-4 py-6 text-body-sm text-ink-secondary">
              아직 문서가 없습니다. 오른쪽 위 “새 문서”로 시작하세요.
            </p>
          ) : (
            <div className="flex flex-col gap-px overflow-hidden rounded-lg border border-line bg-line">
              {hub.docs.map((doc) => (
                <div key={doc.id} className="flex items-center gap-3 bg-panel px-3.5 py-3">
                  <span className="flex size-7 flex-none items-center justify-center rounded-md bg-card text-ink-muted">
                    <Icon paths={icons.detail} size={14} />
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditing(editing === doc.id ? null : doc.id)}
                    className="flex min-w-[140px] flex-1 cursor-pointer flex-col gap-0.5 text-left"
                  >
                    <span className="text-body-sm font-medium text-ink hover:text-accent">
                      {doc.title}
                    </span>
                    <span className="text-mono-sm text-ink-muted">{noteOf(doc)}</span>
                  </button>
                  {/* 문서 내용이 보이는 모든 곳에 등급 배지가 동행한다. */}
                  <DocStatusBadge grade={gradeOf(doc)} />
                  {/* 스킬 실행 산출물인 경우 provenance-chip으로 실행 출처 표시 (AD-17, FR-27) */}
                  {doc.originRunId && (
                    <ProvenanceChip label={`런 ${doc.originRunId.slice(-6)}`} />
                  )}
                  <span className="min-w-9 text-right font-mono text-mono-sm text-ink-muted">
                    r{doc.headRevision}
                  </span>
                  {doc.ownerId === session.id && doc.status === 'draft' && (
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-disabled={busy !== null}
                      onClick={() => void run(doc.id, () => hub.requestPromotion(doc.id))}
                    >
                      팀에 공유 요청
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="flex flex-col gap-2.5">
          <SectionHeading count={String(hub.approvals.length)}>승격 요청 큐</SectionHeading>
          {hub.approvals.length === 0 ? (
            <p className="m-0 rounded-lg border border-line bg-panel px-4 py-6 text-body-sm text-ink-secondary">
              처리할 승인 요청이 없습니다.
            </p>
          ) : (
            hub.approvals.map((req: ApprovalRequest) => (
              <PromotionRequest
                key={req.id}
                request={req}
                selfRequested={req.requesterId === session.id}
                busy={busy !== null}
                onResolve={(d, reason) => void run(req.id, () => hub.resolveApproval(req.id, d, reason))}
              />
            ))
          )}
        </section>
      </div>
    </main>
  )
}

/** 반려는 **사유 입력이 필수**다(FR-2) — 사유 없이는 버튼이 동작하지 않는다. */
function PromotionRequest({
  request,
  selfRequested,
  busy,
  onResolve,
}: {
  request: ApprovalRequest
  selfRequested: boolean
  busy: boolean
  onResolve: (decision: 'approve' | 'reject', reason?: string) => void
}) {
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')

  if (selfRequested) {
    // 본인 요청은 본인이 처리할 수 없다 — 버튼을 렌더하지 않는다(비활성이 아니라 부재).
    return (
      <div className="flex flex-col gap-2 rounded-md border border-line border-l-2 border-l-accent bg-panel p-3.5">
        <span className="text-body-sm font-semibold">{request.subjectLabel}</span>
        <span className="text-label text-ink-secondary">
          내가 요청한 승격입니다. 확정은 다른 구성원이 합니다.
        </span>
      </div>
    )
  }

  return (
    <ApprovalRequestCard
      title={request.subjectLabel}
      immune={request.immune}
      meta={
        <>
          <span>요청 주체 · {request.requesterName}</span>
          <span className="flex items-center gap-1.5">
            근거 정책 ·
            <span className="rounded-sm bg-card px-1.5 py-px font-mono text-mono-sm text-ink-secondary">
              {request.actionType}
            </span>
          </span>
        </>
      }
      actions={
        <>
          <Button variant="primary" aria-disabled={busy} onClick={() => onResolve('approve')}>
            승인
          </Button>
          {rejecting ? (
            <>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="반려 사유 (필수)"
                aria-label="반려 사유"
                className="min-w-[160px] flex-1 rounded-md border border-line bg-card px-2.5 py-1.5 text-body-sm text-ink outline-none placeholder:text-ink-muted"
              />
              {/* 사유가 비면 버튼이 동작하지 않는다 — 서버도 400 으로 거부한다(이중 방어). */}
              <Button
                variant="secondary"
                aria-disabled={busy || reason.trim().length === 0}
                onClick={() => onResolve('reject', reason.trim())}
              >
                반려 확정
              </Button>
            </>
          ) : (
            <Button variant="secondary" onClick={() => setRejecting(true)}>
              반려
            </Button>
          )}
        </>
      }
    />
  )
}
