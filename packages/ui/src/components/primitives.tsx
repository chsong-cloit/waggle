import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { color, type ColorRef } from '@/lib/tokens'
/** 필터 칩 데이터 — 화면 전용 형태다. */
interface FilterChipData {
  label: string
  active: boolean
  count?: string
}

/** 대문자 소제목 + 구분선 — 여러 서피스가 공유하는 섹션 헤더. */
export function SectionHeading({
  children,
  count,
  rule = true,
  accent = false,
}: {
  children: ReactNode
  count?: string
  rule?: boolean
  accent?: boolean
}) {
  return (
    <div className="flex items-center gap-2">
      <h2
        className={cn(
          'm-0 text-label font-semibold uppercase tracking-[0.06em]',
          accent ? 'text-accent' : 'text-ink-muted',
        )}
      >
        {children}
      </h2>
      {count !== undefined && <span className="font-mono text-mono-sm text-ink-muted">{count}</span>}
      {rule && <span className="h-px flex-1 bg-line" />}
    </div>
  )
}

/** 구조 필터 칩 (FR-6 담당자·상태·라벨·스프린트). */
export function FilterChip({ label, active }: FilterChipData) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-label font-medium',
        active ? 'border-line-strong bg-inset text-ink' : 'border-line bg-panel text-ink-secondary',
      )}
    >
      {label}
    </span>
  )
}

/** 사람 이니셜 아바타. */
export function Avatar({ initial, size = 20 }: { initial: string; size?: number }) {
  return (
    <span
      className="flex flex-none items-center justify-center rounded-full bg-inset font-semibold text-ink-secondary"
      style={{ width: size, height: size, fontSize: size <= 20 ? '0.625rem' : '0.6875rem' }}
      aria-hidden="true"
    >
      {initial}
    </span>
  )
}

/** 키보드 단축키 표기. */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-sm border border-line px-1.5 font-mono text-mono-sm text-ink-muted">
      {children}
    </span>
  )
}

/** 토큰 색 도트/바 — 텍스트가 얹히지 않는 소면적 색 신호. */
export function Dot({ colorVar, size = 7, round = 'sm' }: { colorVar: ColorRef; size?: number; round?: 'sm' | 'full' }) {
  return (
    <span
      className={cn('flex-none', round === 'full' ? 'rounded-full' : 'rounded-[2px]')}
      style={{ width: size, height: size, background: color(colorVar) }}
      aria-hidden="true"
    />
  )
}

/** 상태 칩 — 항상 상태 텍스트를 동반한다(색 단독 전달 금지). */
export function StatusPill({
  children,
  surface,
  fg,
  border,
  spinner = false,
}: {
  children: ReactNode
  surface: ColorRef
  fg: ColorRef
  border?: ColorRef
  spinner?: boolean
}) {
  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-[3px] text-label font-medium"
      style={{
        background: color(surface),
        color: color(fg),
        ...(border ? { border: `1px solid ${color(border)}` } : {}),
      }}
    >
      {spinner && (
        <span
          className="animate-w-spin size-2 flex-none rounded-full border-2 border-current border-t-transparent"
          aria-hidden="true"
        />
      )}
      {children}
    </span>
  )
}
