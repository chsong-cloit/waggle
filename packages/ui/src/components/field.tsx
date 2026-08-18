import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

/**
 * 편집 가능한 필드들.
 *
 * 공통 규칙: **저장 버튼을 누르지 않아도 반영된다.** 텍스트는 포커스가 빠질 때,
 * 선택지는 고르는 즉시. 별도 "편집 모드"를 만들지 않는 이유는 Jira·Linear 가 그렇듯
 * 보드 작업이 초 단위로 일어나기 때문이다 — 모드 전환이 끼면 아무도 값을 안 고친다.
 *
 * 실패하면 화면 값을 서버 값으로 되돌린다. 낙관적으로 남겨 두면 새로고침 때 사라져서
 * 사용자가 "고쳤는데 안 됐다"를 뒤늦게 안다.
 */

export function InlineText({
  value,
  onSave,
  placeholder,
  multiline = false,
  className,
  ariaLabel,
}: {
  value: string
  onSave: (next: string) => Promise<void>
  placeholder?: string
  multiline?: boolean
  className?: string
  ariaLabel: string
}) {
  const [draft, setDraft] = useState(value)
  const [saving, setSaving] = useState(false)
  const committed = useRef(value)

  // 서버 값이 바뀌면(다른 사람이 고쳤거나 재조회) 편집 중이 아닐 때만 따라간다.
  useEffect(() => {
    if (!saving && value !== committed.current) {
      committed.current = value
      setDraft(value)
    }
  }, [saving, value])

  const commit = async () => {
    const next = draft.trim()
    if (next === committed.current || (!next && !multiline)) {
      setDraft(committed.current)
      return
    }
    setSaving(true)
    try {
      await onSave(next)
      committed.current = next
    } catch {
      setDraft(committed.current)
    } finally {
      setSaving(false)
    }
  }

  const base = cn(
    'w-full rounded-md border border-transparent bg-transparent px-2 py-1 text-ink',
    'hover:border-line focus:border-accent focus:bg-card focus:outline-none',
    saving && 'opacity-60',
    className,
  )

  if (multiline) {
    return (
      <textarea
        aria-label={ariaLabel}
        value={draft}
        placeholder={placeholder}
        rows={Math.max(4, draft.split('\n').length + 1)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        className={cn(base, 'resize-y whitespace-pre-wrap leading-[1.7]')}
      />
    )
  }

  return (
    <input
      aria-label={ariaLabel}
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          setDraft(committed.current)
          e.currentTarget.blur()
        }
      }}
      className={base}
    />
  )
}

export function InlineSelect<T extends string>({
  value,
  options,
  onSave,
  ariaLabel,
  className,
  renderOption,
}: {
  value: T
  options: ReadonlyArray<T>
  onSave: (next: T) => Promise<void>
  ariaLabel: string
  className?: string
  renderOption: (option: T) => string
}) {
  const [saving, setSaving] = useState(false)

  return (
    <select
      aria-label={ariaLabel}
      value={value}
      disabled={saving}
      onChange={(e) => {
        const next = e.target.value as T
        setSaving(true)
        void onSave(next).finally(() => setSaving(false))
      }}
      className={cn(
        'cursor-pointer rounded-md border border-line bg-card px-2 py-1 text-body-sm text-ink',
        'hover:border-line-strong focus:border-accent focus:outline-none disabled:opacity-60',
        className,
      )}
    >
      {options.map((o) => (
        <option key={o} value={o}>
          {renderOption(o)}
        </option>
      ))}
    </select>
  )
}

/** 라벨 목록 — 쉼표로 나눠 입력받는다. 태그 UI 는 과하고, 라벨은 대개 1–2개다. */
export function LabelsField({
  labels,
  onSave,
}: {
  labels: string[]
  onSave: (next: string[]) => Promise<void>
}) {
  return (
    <InlineText
      ariaLabel="라벨 (쉼표로 구분)"
      value={labels.join(', ')}
      placeholder="라벨 추가 (쉼표로 구분)"
      onSave={(next) =>
        onSave(
          next
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        )
      }
      className="text-body-sm"
    />
  )
}

/** 상세 화면의 속성 행. 라벨과 값을 정렬해 스캔 가능하게 한다. */
export function FieldRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-2 py-1">
      <span className="text-label text-ink-muted">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  )
}
