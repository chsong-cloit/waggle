import { cn } from '@/lib/cn'

/**
 * 저하 동작(NFR-4)의 **유일한** 표시.
 *
 * 경고이지 오류가 아니므로 danger 계열을 쓰지 않는다. 저하 중인 서피스의 상단에 나타나고,
 * 재연결에 성공하면 자동 소멸한다 — 사용자가 닫는 버튼을 두지 않는다.
 */
export function OfflineBadge({ className, onRetry }: { className?: string; onRetry?: () => void }) {
  return (
    <span
      role="status"
      className={cn(
        'inline-flex items-center gap-2 rounded-sm bg-warning-surface px-2 py-1 text-label font-medium text-warning',
        className,
      )}
    >
      오프라인 — 마지막 동기화본
      {onRetry && (
        <button type="button" onClick={onRetry} className="cursor-pointer underline underline-offset-2">
          다시 시도
        </button>
      )}
    </span>
  )
}
