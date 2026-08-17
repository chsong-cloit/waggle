import { cn } from '@/lib/cn'

export type ProvenanceKind = 'doc_anchor' | 'work_item' | 'code_path'

interface ProvenanceChipProps {
  /** 출처 표기. `출처 없음`이면 missing 을 켠다. */
  label: string
  /** 근거 부재 — 칩을 생략해 숨기지 않고 같은 자리에 명시한다(AD-14, UX-DR10). */
  missing?: boolean
  className?: string
}

/**
 * 근거 출처 칩. AI 초안·번들 항목·추정 근거의 **유일한** 근거 표현 형식.
 *
 * 출처 3형(문서 앵커 / 워크 아이템 ID / 코드 경로) 모두 JetBrains Mono 로 렌더한다 —
 * 모노스페이스는 "기계가 정확히 참조하는 값"의 신호로 예약되어 있다(DESIGN.md Typography).
 * 근거가 없을 때는 비클릭 텍스트가 되고 AI 초안 색으로 표시해 부재를 드러낸다.
 */
export function ProvenanceChip({ label, missing = false, className }: ProvenanceChipProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-sm bg-sunken px-[7px] py-0.5 font-mono text-mono-sm',
        missing ? 'text-ai' : 'text-ink-secondary',
        className,
      )}
    >
      {label}
    </span>
  )
}
