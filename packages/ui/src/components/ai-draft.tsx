import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

/**
 * "AI 초안" 라벨 배지. 모든 미확정 AI 산출물에 부착되며 항상 provenance-chip 과 동행한다.
 * 배지 자체는 비인터랙티브. 스크린리더는 "AI 초안, 사람 확정 전"으로 낭독한다(UX-DR19).
 */
export function AiDraftBadge({ children = 'AI 초안', className }: { children?: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-sm border border-ai-border bg-ai-surface px-[7px] py-px',
        'text-label font-semibold text-ai',
        className,
      )}
    >
      <span aria-hidden="true">{children}</span>
      <span className="sr-only">AI 초안, 사람 확정 전</span>
    </span>
  )
}

/**
 * 미확정 AI 산출물의 컨테이너.
 *
 * 이중 부호화 3중 표시(UX-DR9): 바이올렛 계열 + ai-draft-badge + **파선** 테두리.
 * 파선은 "아직 굳지 않은 것"의 형태 언어이며 색각과 무관하게 초안 여부를 전달한다 —
 * 그래서 파선은 AI 초안 전용이고 다른 용도로 쓰지 않는다.
 * 사람이 승인하는 순간 일반 카드로 전환되고 바이올렛은 제거된다.
 */
export function AiDraftCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'flex flex-col gap-2 rounded-md border border-dashed border-ai-border bg-card p-3',
        className,
      )}
    >
      {children}
    </div>
  )
}
