import type { ReactNode } from 'react'
import { Button } from '@/components/button'
import { Icon, icons } from '@/components/icon'
import { cn } from '@/lib/cn'

interface ApprovalRequestCardProps {
  title: string
  aside?: string
  /** 요청 주체·검토자·근거 정책 등 — 승인 판단에 필요한 사실만. */
  meta?: ReactNode
  /**
   * 우회 불가 액션(워크 아이템 삭제 · 외부 발신 · 팀 문서 승격 확정).
   * 관리 화면 정책 편집기에서 "허용" 옵션이 **부재**한다 — 비활성이 아니라 렌더 자체가 없다.
   */
  immune?: boolean
  /** 액션을 직접 공급하면 기본 승인/반려 푸터를 대체한다(사유 입력 등 화면별 흐름용). */
  actions?: ReactNode
  className?: string
}

/**
 * 승인 요청의 표준 컨테이너 — 문서 승격, 우회 불가 액션, 코드인터프리터 실행 계획 공용.
 * 반려는 **사유 입력이 필수**이며(FR-2) 승인·반려 모두 감사 로그 기록을 카드에 인라인 고지한다.
 * 장식하지 않는다: 중성 표면, 표준 테두리, 텍스트 중심(DESIGN.md Do's and Don'ts).
 */
export function ApprovalRequestCard({
  title,
  aside,
  meta,
  immune = false,
  actions,
  className,
}: ApprovalRequestCardProps) {
  return (
    <div
      className={cn(
        'flex flex-col gap-2.5 rounded-md border border-line border-l-2 border-l-accent bg-panel p-3.5',
        className,
      )}
    >
      <div className="flex items-center gap-2.5">
        <span className="text-body-sm font-semibold">{title}</span>
        {aside && <span className="ml-auto text-mono-sm text-ink-muted">{aside}</span>}
      </div>

      {meta && <div className="flex flex-col gap-1.5 text-label text-ink-secondary">{meta}</div>}

      {immune && (
        <div className="flex items-center gap-[7px] rounded-md bg-card px-2.5 py-2 text-label text-ink-secondary">
          <Icon paths={icons.lock} size={13} />
          이 작업은 항상 사람의 승인이 필요합니다.
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2.5">
        {actions ?? (
          <>
            <Button variant="primary">승인</Button>
            <Button variant="secondary">반려</Button>
          </>
        )}
        <span className="text-mono-sm text-ink-muted">반려는 사유 필수</span>
      </div>
    </div>
  )
}
