import { useLayoutEffect, useRef, useState, type ReactNode, type TextareaHTMLAttributes } from 'react'
import { PRIORITY_LABEL, TYPE_LABEL } from '@waggle/contracts'
import { cn } from '@/lib/cn'
import { color, type ColorRef } from '@/lib/tokens'
import { Icon, icons } from '@/components/icon'
import { localYmd } from '@/lib/local-date'
/** 필터 칩 데이터 — 화면 전용 형태다. */
interface FilterChipData {
  label: string
  active: boolean
  count?: string
}

/**
 * 오프라인 띠 — **아홉 화면이 이 줄을 각자 베껴 쓰고 있었다.**
 *
 * 문구가 셋으로 갈라졌고(«처리할 수 있습니다» · «옮길 수 있습니다» · 없음),
 * 마크업도 갈라졌다 — 어디는 `<p>` 에 `px-4`·아이콘 14, 어디는 `<div>` 에
 * `px-6`·아이콘 15. 같은 상태를 화면마다 다르게 그리면 그건 다른 상태로 읽힌다.
 *
 * 첫 문장은 모든 화면이 같다. **그 화면에서 막힌 일**이 있으면 `then` 으로 한 문장을 덧붙인다 —
 * 홈은 인라인 승인·반려가 막히므로 «연결되면 처리할 수 있습니다.»(today §5·§7). 읽기만 하는 화면
 * (실행 이력 등)에 «처리할 수 있습니다»를 붙이면 처리할 것이 없는데 처리하라고 말하게 된다 —
 * 그래서 기본값은 첫 문장뿐이다(epics §5 도 첫 문장까지).
 */
export function OfflineNotice({ then }: { then?: string } = {}) {
  return (
    <p className="m-0 flex flex-none items-center gap-2 border-b border-line bg-warning-surface px-4 py-2 text-body-sm text-warning">
      <Icon paths={icons.warning} size={14} className="flex-none" />
      {then ? `오프라인입니다. 마지막으로 받은 내용입니다. ${then}` : '오프라인입니다. 마지막으로 받은 내용입니다.'}
    </p>
  )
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

/**
 * 이슈 타입 배지 — `IssueType`(story · task · bug · subtask) 전용.
 *
 * 색만으로 구분하지 않는다. 한글 라벨이 항상 함께 간다(이중 부호화).
 * **라벨은 계약이 소유한다** — 화면마다 다른 이름을 쓰면(작업/태스크) 같은 값이
 * 두 이름으로 불린다. 여기는 색만 정한다.
 */
const TYPE_STYLE: Record<string, { cls: string }> = {
  story: { cls: 'bg-doc-team-surface text-doc-team' },
  task: { cls: 'bg-inset text-ink-secondary' },
  bug: { cls: 'bg-danger-surface text-danger' },
  subtask: { cls: 'bg-inset text-ink-muted' },
}

export function TypeBadge({ type }: { type: string }) {
  const cls = TYPE_STYLE[type]?.cls ?? 'bg-inset text-ink-muted'
  return (
    <span className={cn('inline-flex items-center rounded-sm px-1.5 py-0.5 text-label font-medium', cls)}>
      {TYPE_LABEL[type] ?? type}
    </span>
  )
}

/**
 * 우선순위 배지 — `Priority`(highest · high · normal · low · lowest) 전용.
 *
 * 막대 높이 + 색 + 라벨 3중 부호화. 색각 이상에서도 막대 개수로 읽힌다.
 */
const PRIORITY_STYLE: Record<string, { bars: number; cls: string }> = {
  highest: { bars: 3, cls: 'text-danger' },
  high: { bars: 3, cls: 'text-warning' },
  normal: { bars: 2, cls: 'text-ink-secondary' },
  low: { bars: 1, cls: 'text-ink-muted' },
  lowest: { bars: 1, cls: 'text-ink-muted' },
}

export function PriorityBadge({ priority }: { priority: string }) {
  const s = PRIORITY_STYLE[priority] ?? { bars: 0, cls: 'text-ink-muted' }
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-label', s.cls)}>
      <span className="flex items-end gap-px" aria-hidden="true">
        {[3, 6, 9].map((h, i) => (
          <span
            key={h}
            className="w-[3px] rounded-[1px]"
            style={{ height: h, background: i < s.bars ? 'currentColor' : 'transparent', opacity: i < s.bars ? 1 : 0.25, boxShadow: i < s.bars ? undefined : 'inset 0 0 0 1px currentColor' }}
          />
        ))}
      </span>
      {PRIORITY_LABEL[priority] ?? priority}
    </span>
  )
}

/**
 * 상태 배지 — 워크플로 상태는 프로젝트마다 이름이 다르다.
 * 색은 `StatusCategory`(todo · doing · done) 3종에서만 나온다. 이름은 서버가 준 그대로 쓴다.
 */
const CATEGORY_CLS: Record<string, string> = {
  todo: 'bg-inset text-ink-secondary',
  doing: 'bg-running-surface text-running',
  done: 'bg-success-surface text-success',
}

export function StatusBadge({ name, category }: { name: string; category?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-label font-medium',
        CATEGORY_CLS[category ?? ''] ?? 'bg-inset text-ink-secondary',
      )}
    >
      {name}
    </span>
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

/**
 * 오늘 — **현지 날짜**다. `toISOString()` 은 UTC 로 옮기므로 KST(+9)에서는 자정부터
 * 오전 9시까지 «어제»를 오늘이라고 말한다. 그 시간대에 어제 마감이 지남으로 안 잡혔다.
 */
function todayLocal(): string {
  return localYmd(new Date())
}

/**
 * 마감일. **목록·판·백로그가 같은 컴포넌트를 쓴다** — 같은 사실을 화면마다 다른
 * 모양으로 그리면 어느 쪽이 맞는지 사람이 판단해야 한다.
 *
 * 지난 마감은 색만으로 말하지 않는다(색 단독 금지) — 경고 아이콘이 함께 서고,
 * 자리가 있는 곳에서는 «마감 지남»이라고 적는다. 좁은 줄(`compact`)에서는 글자를
 * 접되 낭독은 그대로 «마감 지남»으로 들린다.
 */
export function DueChip({ due, compact = false }: {
  due: string | null
  compact?: boolean
}) {
  if (!due) return <span className="text-ink-secondary">-</span>
  const over = due < todayLocal()
  const label = due.slice(5).replace('-', '/')
  return (
    <span
      aria-label={over ? `마감 지남 ${label}` : `마감 ${label}`}
      className={cn('inline-flex items-center gap-1 font-mono text-mono-sm', over ? 'text-danger' : 'text-ink-secondary')}
    >
      {over && <Icon paths={icons.warning} size={12} className="flex-none" />}
      {label}
      {over && !compact && <span className="font-sans text-label">마감 지남</span>}
    </span>
  )
}

/**
 * 가져가기. **답에 코드가 나왔는데 손으로 긁어야 한다면 절반만 준 것이다.**
 *
 * 복사가 막힌 자리가 있다(보안 컨텍스트가 아닐 때). 조용히 넘기지 않고 그렇게 말한다 —
 * 눌렀는데 아무 일도 없으면 사람은 눌린 줄 알고 붙여넣기부터 한다.
 */
export function CopyButton({ text, label = '복사' }: { text: string; label?: string }) {
  const [said, setSaid] = useState<string | null>(null)

  return (
    <button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setSaid('복사했습니다')
        } catch {
          setSaid('복사하지 못했습니다')
        }
        setTimeout(() => setSaid(null), 1600)
      }}
      className="rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
    >
      {said ?? label}
    </button>
  )
}

/**
 * 스스로 키가 자라는 입력 칸.
 *
 * `rows={2}` 로 못 박혀 있었다. 세션에 넣는 지시가 두 줄로 끝나는 일은 드문데,
 * 세 줄째부터는 자기가 방금 쓴 것을 스크롤해서 봐야 했다 —
 * **보내기 전에 읽어 볼 수가 없는 입력 칸이었다.**
 *
 * 다만 무한정 자라지도 않는다. 입력 칸이 화면을 먹으면 무엇에 답하는 중인지가
 * 위로 밀려 사라진다. 열 줄에서 멈추고 그 뒤로는 칸 안에서 스크롤한다.
 */
export function AutoTextarea({
  value, maxRows = 10, className, ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string; maxRows?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const cs = getComputedStyle(el)
    const line = parseFloat(cs.lineHeight) || 20
    const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom)
    const chrome = el.offsetHeight - el.clientHeight // 테두리
    const max = line * maxRows + pad + chrome

    el.style.height = 'auto' // 줄인 뒤라야 scrollHeight 가 줄어든 값을 준다
    const want = el.scrollHeight + chrome
    el.style.height = `${Math.min(want, max)}px`
    el.style.overflowY = want > max ? 'auto' : 'hidden'
  }, [value, maxRows])

  return <textarea ref={ref} value={value} rows={2} className={className} {...rest} />
}
