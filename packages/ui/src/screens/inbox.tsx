import { useState } from 'react'
import type { ApprovalRequest, Notification } from '@waggle/contracts'
import { ApprovalRequestCard } from '@/components/approval-request-card'
import { Button } from '@/components/button'
import { OfflineBadge } from '@/components/offline-badge'
import { SectionHeading } from '@/components/primitives'
import { cn } from '@/lib/cn'
import { useInbox } from '@/lib/use-inbox'
import type { ScreenId } from '@/lib/screens'

const KIND_CHIP: Record<Notification['kind'], { label: string; className: string }> = {
  approval_request: { label: '처리 필요', className: 'bg-accent-surface text-accent' },
  promotion_proposal: { label: '처리 필요', className: 'bg-accent-surface text-accent' },
  run_question: { label: '스킬 질문', className: 'bg-accent-surface text-accent' },
  approval_resolved: { label: '정보', className: 'bg-inset text-ink-secondary' },
  doc_promoted: { label: '정보', className: 'bg-inset text-ink-secondary' },
  job_completed: { label: '완료', className: 'bg-success-surface text-success' },
  job_failed: { label: '실패', className: 'bg-danger-surface text-danger' },
  meeting_soon: { label: '회의', className: 'bg-accent-surface text-accent-strong' },
  meeting_changed: { label: '회의', className: 'bg-inset text-ink-secondary' },
  // FR-36 알림 스킴이 발화시키는 워크 그래프 노티. 전부 정보성이다.
  item_assigned: { label: '배정', className: 'bg-inset text-ink-secondary' },
  item_changed: { label: '변경', className: 'bg-inset text-ink-secondary' },
  sprint_changed: { label: '스프린트', className: 'bg-inset text-ink-secondary' },
  release_created: { label: '릴리스', className: 'bg-inset text-ink-secondary' },
  dod_completed: { label: 'DoD', className: 'bg-inset text-ink-secondary' },
}

const ACTION_LABEL: Record<string, string> = {
  'doc.promote_confirm': '팀 문서 승격 확정',
  'work_item.update': '워크 아이템 변경',
  'work_item.delete': '워크 아이템 삭제',
  'code.execute': '샌드박스 코드 실행',
  'external.send': '외부 발신',
}

/** 딥링크를 화면 id 로 옮긴다 — 수신함은 목록이지 처리 장소가 아니다. */
function screenFor(deepLink: string): ScreenId {
  if (deepLink.startsWith('/docs')) return 'docs'
  if (deepLink.startsWith('/runs') || deepLink.startsWith('/jobs')) return 'jobs'
  if (deepLink.startsWith('/work-items')) return 'detail'
  if (deepLink.startsWith('/releases')) return 'releases'
  return 'board'
}

export function Inbox({ onNavigate }: { onNavigate: (id: ScreenId) => void }) {
  const inbox = useInbox()
  const [busy, setBusy] = useState<string | null>(null)

  return (
    <main aria-label="알림" className="flex-1 overflow-auto bg-canvas px-6 pb-7 pt-[22px]">
      <div className="flex max-w-[820px] flex-col gap-[18px]">
        <div className="flex flex-wrap items-end gap-3.5">
          <div>
            <h1 className="m-0 text-display">알림</h1>
            <p className="mb-0 mt-1 text-body-sm text-ink-secondary">
              승인 요청과 작업 결과가 여기로 모입니다.
            </p>
          </div>
          {inbox.offline && <OfflineBadge onRetry={() => void inbox.reload()} />}
          <span className="ml-auto text-label text-ink-muted">
            미읽음 {inbox.unread} · 처리 필요 {inbox.pending.length}
          </span>
        </div>

        {/* 처리 필요 항목은 처리 전까지 상단 고정 — 읽어도 내려가지 않는다(UX-DR16). */}
        <section className="flex flex-col gap-2">
          <SectionHeading accent>내가 처리할 일</SectionHeading>
          {inbox.pending.length === 0 ? (
            <p className="m-0 rounded-md border border-line bg-panel px-3.5 py-5 text-center text-body-sm text-ink-secondary">
              {inbox.loading ? '불러오는 중…' : '처리할 승인 요청이 없습니다.'}
            </p>
          ) : (
            inbox.pending.map((req) => (
              <PendingApproval
                key={req.id}
                request={req}
                busy={busy === req.id}
                onResolve={async (decision, reason) => {
                  setBusy(req.id)
                  try {
                    await inbox.resolve(req.id, decision, reason)
                  } finally {
                    setBusy(null)
                  }
                }}
              />
            ))
          )}
        </section>

        <section className="flex flex-col gap-2">
          <SectionHeading>최근</SectionHeading>
          {inbox.notifications.length === 0 ? (
            <p className="m-0 rounded-md border border-line bg-panel px-3.5 py-5 text-center text-body-sm text-ink-secondary">
              알림이 없습니다.
            </p>
          ) : (
            <div className="flex flex-col gap-px overflow-hidden rounded-md border border-line bg-line">
              {inbox.notifications.map((n) => {
                const chip = KIND_CHIP[n.kind]
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      void inbox.markRead(n.id)
                      onNavigate(screenFor(n.deepLink))
                    }}
                    className="flex w-full cursor-pointer items-center gap-3 bg-panel px-3.5 py-3 text-left transition-colors hover:bg-card"
                  >
                    <span
                      className={cn(
                        'size-[7px] flex-none rounded-full',
                        n.readAt === null ? 'bg-accent' : 'bg-transparent',
                      )}
                      aria-hidden="true"
                    />
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span
                        className={cn(
                          'text-body-sm',
                          n.readAt === null ? 'text-ink' : 'text-ink-secondary',
                        )}
                      >
                        {n.readAt === null && <span className="sr-only">읽지 않음. </span>}
                        {n.title}
                      </span>
                      <span className="truncate text-mono-sm text-ink-muted">
                        {n.body || new Date(n.createdAt).toLocaleString('ko-KR')}
                      </span>
                    </div>
                    <span
                      className={cn(
                        'ml-auto inline-flex whitespace-nowrap rounded-full px-2.5 py-[3px] text-label font-semibold',
                        chip.className,
                      )}
                    >
                      {chip.label}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </section>
      </div>
    </main>
  )
}

/**
 * 승인 카드.
 *
 * **반려는 사유가 필수다**(FR-2) — 계약도 그렇고 화면도 그렇다. 사유 입력 없이 바로
 * 반려하는 경로를 두면 서버가 400 을 돌려주고 사용자는 이유를 모른 채 막힌다.
 */
function PendingApproval({
  request,
  busy,
  onResolve,
}: {
  request: ApprovalRequest
  busy: boolean
  onResolve: (decision: 'approve' | 'reject', reason?: string) => Promise<void>
}) {
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')

  return (
    <ApprovalRequestCard
      title={request.subjectLabel}
      aside={new Date(request.createdAt).toLocaleString('ko-KR')}
      immune={request.immune}
      meta={
        <span className="flex flex-wrap items-center gap-1.5">
          요청 주체 {request.requesterName}
          {request.requesterKind === 'agent' && (
            <span className="rounded-sm bg-ai-surface px-1.5 py-px text-label font-semibold text-ai">
              에이전트
            </span>
          )}
          · 액션
          <span className="rounded-sm bg-card px-1.5 py-px font-mono text-mono-sm text-ink-secondary">
            {ACTION_LABEL[request.actionType] ?? request.actionType}
          </span>
          {request.subjectRevision !== null && (
            <span className="font-mono text-mono-sm text-ink-muted">r{request.subjectRevision}</span>
          )}
        </span>
      }
      actions={
        rejecting ? (
          <div className="flex w-full flex-wrap items-center gap-2">
            <input
              aria-label="반려 사유"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="반려 사유 (필수)"
              autoFocus
              className="min-w-[200px] flex-1 rounded-md border border-line-mid bg-card px-3 py-1.5 text-body-sm text-ink placeholder:text-ink-muted"
            />
            <Button
              variant="destructive"
              size="sm"
              aria-disabled={busy || reason.trim().length === 0}
              onClick={() => reason.trim() && void onResolve('reject', reason.trim())}
            >
              반려 확정
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setRejecting(false)}>
              취소
            </Button>
          </div>
        ) : (
          <>
            <Button variant="primary" aria-disabled={busy} onClick={() => void onResolve('approve')}>
              승인
            </Button>
            <Button variant="secondary" aria-disabled={busy} onClick={() => setRejecting(true)}>
              반려
            </Button>
          </>
        )
      }
    />
  )
}
