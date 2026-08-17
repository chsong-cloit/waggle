import { cn } from '@/lib/cn'
import type { DocGrade } from '@/lib/view-types'

const GRADES: Record<DocGrade, { label: string; className: string }> = {
  // 승인 게이트를 통과해 팀 전체 AI에 배포되는 유일한 등급.
  team: { label: '팀 문서', className: 'bg-doc-team-surface text-doc-team' },
  // 소유자에게만 보이는 사적 등급 — 채도를 뺀 스톤으로 조용하게.
  personal: { label: '개인 문서', className: 'bg-doc-personal-surface text-doc-personal' },
  review: { label: '검토 중', className: 'bg-inset text-ink-secondary' },
  draft: { label: '초안', className: 'bg-inset text-ink-secondary' },
}

/**
 * 문서 등급 배지. **문서 내용이 보이는 모든 곳**(허브·번들 패널·워크스페이스 첨부)에
 * 반드시 동행한다 — 등급 없는 문서 노출은 금지다(UX-DR11).
 * 텍스트 라벨이 필수이며 색 단독으로 등급을 전달하지 않는다.
 */
export function DocStatusBadge({ grade, className }: { grade: DocGrade; className?: string }) {
  const g = GRADES[grade]
  return (
    <span
      className={cn(
        'inline-flex whitespace-nowrap rounded-sm px-2 py-0.5 text-label font-semibold',
        g.className,
        className,
      )}
    >
      {g.label}
    </span>
  )
}
