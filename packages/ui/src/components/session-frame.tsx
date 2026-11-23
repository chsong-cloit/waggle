import {
  useCallback, useEffect, useId, useRef, useState,
  type KeyboardEvent, type ReactNode, type RefObject,
} from 'react'
import { RUN_STATE_LABEL } from '@waggle/contracts'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { Icon, icons } from '@/components/icon'
import { AutoTextarea } from '@/components/primitives'

/**
 * 세션 화면 뼈대 — 코딩 세션과 문서 세션이 **같은 자리에 같은 것을 둔다.**
 *
 * 왼쪽은 세션 목록만, 가운데는 대화(또는 시작 화면)와 입력, 머리줄의 판 토글이 오른쪽 판
 * 하나를 연다(docs-v2/06-screens/code-session.md · doc-session.md §3). 사람은 Claude 데스크톱
 * 앱을 쓰다가 온다 — 같은 일을 하는 자리가 그 앱과 다르면 기능이 있어도 못 찾는다.
 *
 * 두 화면이 각자 그리면 세션 목록의 «도는 중» 표식부터 갈라진다. 그래서 뼈대는 여기 한 벌이고,
 * 화면은 판에 무엇을 담을지만 정한다. 화면 문구는 부르는 쪽이 넘긴다 — 뼈대가 문구를 지어내지 않는다.
 */

// ────────────────────────── 실행 ──────────────────────────

export interface RunStep {
  id: string; seq: number; kind: string; label: string; state: string; detail: unknown
  startedAt?: string; endedAt?: string | null
}
export interface RunArtifact {
  id: string; kind: string; payload: Record<string, unknown>; accepted: boolean
  /** 생긴 때 — 단계와 섞어 일어난 순서대로 그릴 때 쓴다. 옛 서버는 주지 않는다. */
  createdAt?: string
  grounds: Array<{ id: string; kind: string; refId: string; quote: string }>
}
export interface RunDetail {
  id: string; kind?: string; state: string; terminalReason: string | null
  startedAt?: string; endedAt?: string | null
  steps: RunStep[]
  artifacts: RunArtifact[]
}
export interface EpicRow { id: string; title: string }

/** 아직 끝나지 않은 실행 — 이 상태인 동안만 짧은 주기로 다시 읽는다. */
const OPEN_RUN = new Set(['queued', 'running'])

/**
 * 턴마다 매달린 실행을 **화면이 한 곳에서** 들고 있는다.
 *
 * 전에는 턴 블록이 저마다 자기 실행을 불렀다. 그러면 오른쪽 판(진행·결과물·반영을 기다리는
 * 편집)이 같은 실행을 다시 불러야 하고, 대화와 판이 서로 다른 순간의 실행을 그린다.
 *
 * - 처음 보는 실행, 턴 상태가 바뀐 실행은 한 번 읽는다(멈춤을 누르면 `runId` 는 그대로다).
 * - 도는 것만 `interval` 마다 다시 읽고, 끝나면 멈춘다 — 가만한 실행을 두드릴 이유가 없다.
 * - 도는 실행이 끝나는 순간 `onSettled` 를 부른다(복원 지점·실행 중인 명령을 새로 받게).
 */
export function useTurnRuns(
  turns: ReadonlyArray<{ id: string; runId: string | null; state: string }>,
  { interval, onSettled }: { interval: number; onSettled?: () => void },
) {
  const [runs, setRuns] = useState<Record<string, RunDetail>>({})
  const runsRef = useRef(runs)
  runsRef.current = runs
  const seen = useRef<Record<string, string>>({})
  const settled = useRef(onSettled)
  settled.current = onSettled

  const reload = useCallback(async (runId: string) => {
    try {
      const r = await api.get<RunDetail>(`/api/runs/${runId}`)
      const prev = runsRef.current[runId]
      setRuns((cur) => ({ ...cur, [runId]: r }))
      if (prev && OPEN_RUN.has(prev.state) && !OPEN_RUN.has(r.state)) settled.current?.()
    } catch { /* 다음 차례가 다시 본다 */ }
  }, [])

  useEffect(() => {
    for (const t of turns) {
      if (!t.runId || seen.current[t.runId] === t.state) continue
      seen.current[t.runId] = t.state
      void reload(t.runId)
    }
  }, [turns, reload])

  const liveKey = turns
    .filter((t) => t.runId && (t.state === 'running' || OPEN_RUN.has(runs[t.runId]?.state ?? '')))
    .map((t) => t.runId as string)
    .join(',')

  useEffect(() => {
    if (!liveKey) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const ids = liveKey.split(',')
    const tick = async () => {
      await Promise.all(ids.map((id) => reload(id)))
      if (alive) timer = setTimeout(tick, interval)
    }
    timer = setTimeout(tick, interval)
    return () => { alive = false; if (timer) clearTimeout(timer) }
  }, [liveKey, interval, reload])

  return { runs, reload }
}

/** 실행 상태 꼬리표 — 색과 글자가 같이 간다(색 단독 금지). 글자는 계약이 소유한다. */
const RUN_TAG: Record<string, string> = {
  queued: 'border-line bg-inset text-ink-secondary',
  running: 'border-running/30 bg-running-surface text-running',
  awaiting: 'border-accent-on-surface/30 bg-accent-surface text-accent-on-surface',
  done: 'border-success/30 bg-success-surface text-success',
  failed: 'border-danger/30 bg-danger-surface text-danger',
  cancelled: 'border-line bg-inset text-ink-secondary',
}

export function RunTag({ state }: { state: string }) {
  return (
    <span className={cn('inline-flex flex-none items-center rounded-sm border px-1.5 py-0.5 text-label', RUN_TAG[state] ?? RUN_TAG.queued)}>
      {RUN_STATE_LABEL[state] ?? state}
    </span>
  )
}

/** 사람 승인을 기다리는 수 — 실행 상태 «확인 대기»와 같은 색을 입는다. */
export function PendingTag({ children }: { children: ReactNode }) {
  return (
    <span className={cn('inline-flex flex-none items-center rounded-sm border px-1.5 py-0.5 text-label', RUN_TAG.awaiting)}>
      {children}
    </span>
  )
}

/**
 * 걸린 시간 한 조각. **도는 동안에는 흐른다** — 멈춰 있는 숫자는 「이게 지금 도는 건가」에
 * 답하지 못한다. 1초 아래는 적지 않는다.
 */
export function Elapsed({ from, to, live, inline }: { from: string; to: string | null; live: boolean; inline?: boolean }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!live) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [live])

  const start = Date.parse(from)
  const end = to ? Date.parse(to) : now
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  const sec = Math.max(0, (end - start) / 1000)
  // 판의 단계 줄은 1초 아래를 적지 않는다(순간에 끝난 단계마다 0.1초가 붙으면 읽을 것이 는다).
  // 문장 안(「이 턴에 걸린 시간 — 」)에서는 비우면 문장이 «—» 로 끝나므로 그대로 적는다.
  if (!live && sec < 1 && !inline) return null

  const text = sec < 60 ? `${sec.toFixed(sec < 10 ? 1 : 0)}초` : `${Math.floor(sec / 60)}분 ${Math.round(sec % 60)}초`
  if (inline) return <span className="font-mono text-mono-sm text-foreground">{text}</span>
  return (
    <span className={cn('flex-none font-mono text-mono-sm', sec >= 30 ? 'text-warning' : 'text-ink-secondary')}>
      {text}
    </span>
  )
}

// ────────────────────────── 주소 · 판 기억 ──────────────────────────

/** `#/code-session?session=…` 의 세션 id — 이슈 화면 «AI로 짓기»·홈의 되묻기가 이 주소로 보낸다. */
export function readSessionParam(): string | null {
  return new URLSearchParams(window.location.hash.split('?')[1] || '').get('session')
}

/**
 * 연 세션을 주소에 적는다. `replaceState` 라 화면이 다시 그려지지 않는다(셸은 `hashchange` 만 듣는다).
 * 새로고침해도, 주소를 남에게 건네도 같은 세션이 열린다 — 주인이 아니면 «세션을 찾을 수 없습니다».
 */
export function writeSessionParam(screen: string, id: string | null): void {
  const next = id ? `#/${screen}?session=${id}` : `#/${screen}`
  if (window.location.hash !== next) {
    try { window.history.replaceState(window.history.state, '', next) } catch { /* 주소를 못 고쳐도 화면은 그대로 산다 */ }
  }
}

/** 열어 둔 판은 이 기계에 남는다 — 세션을 옮길 때마다 다시 열 이유가 없다. */
export function usePane<P extends string>(key: string, valid: readonly P[], fallback: P | null) {
  const [pane, setPaneState] = useState<P | null>(() => {
    try {
      const v = localStorage.getItem(key)
      if (v === 'none') return null
      return v && (valid as readonly string[]).includes(v) ? (v as P) : fallback
    } catch { return fallback }
  })
  const setPane = useCallback((p: P | null) => {
    setPaneState(p)
    try { localStorage.setItem(key, p ?? 'none') } catch { /* 저장 못 해도 이번 창에서는 그대로 */ }
  }, [key])
  return [pane, setPane] as const
}

/** 첫 말로 정하는 세션 이름 — 첫 줄, 길면 자른다. */
export function titleFrom(input: string): string {
  const line = input.trim().split('\n')[0]?.trim() ?? ''
  return line.length > 60 ? line.slice(0, 60).trimEnd() : line
}

// ────────────────────────── 뼈대 ──────────────────────────

/**
 * 목록 · 가운데 · 판 — 바깥 틀. `banner` 는 맨 위 한 줄(공용 오프라인 줄).
 *
 * 창이 좁으면(xl 아래) **판이 열린 동안 세션 목록을 접는다.** 1024 폭에서 목록·대화·판이
 * 함께 서면 대화 칸이 제목 한 글자 너비로 줄고, 판이 대화를 덮게 하면 오른쪽에 붙는 내 말이
 * 가려진다 — 판이 열려도 대화는 그 자리에 남아야 한다. 판을 닫으면 목록이 돌아온다.
 */
export function SessionFrame({ banner, list, children }: { banner?: ReactNode; list: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {banner}
      {/* 접는 규칙은 tokens.css 의 `.session-frame:has([data-side-pane])` — 판 상태는 안쪽 화면이 쥔다. */}
      <div className="session-frame flex min-h-0 min-w-0 flex-1">
        <div className="session-list-slot flex flex-none">{list}</div>
        {children}
      </div>
    </div>
  )
}

/**
 * 왼쪽 세션 목록. **세션만 둔다** — 스킬을 여기 늘어놓으면 세션이 화면 밖으로 밀린다.
 * ↑↓ 로 행을 옮겨 다니고 Enter 로 연다.
 */
export function SessionList({
  heading, newLabel, onNew, newActive, newDisabled, children,
}: {
  heading: string
  newLabel: string
  onNew: () => void
  /** 시작 화면이 떠 있다 — 버튼이 눌린 모양으로 선다. */
  newActive: boolean
  newDisabled?: boolean
  children: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const rows = Array.from(box.current?.querySelectorAll<HTMLElement>('[data-session-row]') ?? [])
    const at = rows.indexOf(document.activeElement as HTMLElement)
    if (at < 0 || rows.length === 0) return
    e.preventDefault()
    rows[(at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus()
  }

  return (
    <nav aria-label={heading} className="flex w-60 flex-none flex-col border-r border-border bg-panel">
      <div className="flex h-12 flex-none items-center border-b border-line px-3">
        <h2 className="m-0 text-body-sm font-semibold text-foreground">{heading}</h2>
      </div>
      <div className="flex-none px-3 py-2">
        <button
          type="button"
          onClick={onNew}
          disabled={newDisabled}
          className={cn(
            'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-body-sm text-foreground hover:bg-inset disabled:opacity-60',
            newActive && 'bg-inset font-semibold',
          )}
        >
          <Icon paths={icons.plus} size={14} className="flex-none text-ink-secondary" />
          {newLabel}
        </button>
      </div>
      <div ref={box} onKeyDown={onKeyDown} className="min-h-0 flex-1 overflow-y-auto pb-2">
        {children}
      </div>
    </nav>
  )
}

/**
 * 목록 안의 묶음 — 머리에 에픽 이름과 세션 수. 묶음은 **이름을 가진 무리**(`group` + 에픽 이름)다 —
 * 낭독기가 행 사이를 오갈 때 어느 에픽의 세션인지 함께 읽힌다.
 */
export function SessionGroup({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <div role="group" aria-label={title} className="pb-1">
      <p className="m-0 flex gap-2 px-3 pb-1 pt-3 text-caption text-ink-muted">
        <span className="min-w-0 truncate">{title}</span>
        <span className="flex-none font-mono">{count}</span>
      </p>
      {children}
    </div>
  )
}

/**
 * 세션 한 줄. **앞자리는 늘 비워 둔다** — 도는 세션에만 표식을 넣고 나머지를 밀면 제목이
 * 들쭉날쭉해 눈으로 못 따라간다. 도는 중은 가운데가 뚫린 고리(모양)로, 낭독에는 글자로 간다.
 */
export function SessionRow({
  title, sub, running, runningText, pending, closed, on, onOpen,
}: {
  title: string
  sub?: string | null
  running: boolean
  /** 화면 낭독기가 도는 세션 앞에 읽는 말. */
  runningText: string
  /** 꼬리에 붙는 승인 대기 표시 — 없으면 그리지 않는다. */
  pending?: ReactNode
  closed: boolean
  on: boolean
  onOpen: () => void
}) {
  return (
    <button
      type="button"
      data-session-row=""
      onClick={onOpen}
      aria-current={on ? 'page' : undefined}
      title={running ? '실행 중입니다' : undefined}
      /* `relative` 는 아래 `sr-only` 를 이 버튼 안에 가둔다 — 없으면 절대 위치의 기준이 페이지가
         되어, 세션이 쌓인 만큼 앱 전체에 스크롤이 생긴다. */
      className={cn(
        'relative flex w-full items-center gap-2 px-3 py-1.5 text-left text-body-sm',
        on ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset hover:text-foreground',
      )}
    >
      <span className="flex size-3 flex-none items-center justify-center" aria-hidden="true">
        {running && <span className="animate-w-spin size-2.5 rounded-full border-2 border-running border-r-transparent" />}
      </span>
      {running && <span className="sr-only">{runningText}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{title}</span>
        {sub && <span className="block truncate text-caption font-normal text-ink-muted">{sub}</span>}
      </span>
      {pending}
      {closed && <span className="flex-none rounded-sm bg-inset px-1.5 py-0.5 text-label font-normal text-ink-secondary">닫힘</span>}
    </button>
  )
}

/** 가운데(머리줄 · 안내 · 대화 · 입력)와 오른쪽 판. 판이 열려도 대화는 그 자리에 남는다. */
export function SessionLayout({
  head, notices, body, composer, pane,
}: { head: ReactNode; notices?: ReactNode; body: ReactNode; composer?: ReactNode; pane?: ReactNode }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-canvas">
        {head}
        {notices}
        {body}
        {composer}
      </section>
      {pane}
    </div>
  )
}

/** 머리줄 — 제목(고치기) · 칩 · 판 토글 · 세션 메뉴. */
export function SessionHead({
  title, onRename, closed, chips, toggles, menu,
}: {
  title: string
  onRename?: (next: string) => Promise<void> | void
  closed: boolean
  chips?: ReactNode
  toggles?: ReactNode
  menu?: ReactNode
}) {
  return (
    // 머리줄이 좁으면(넓은 판이 열린 1024 폭 등) 칩을 접는다 — 판 토글은 늘 온전히 보여야 하고,
    // 칩이 남아 있으면 제목과 칩이 한두 글자로 같이 찌그러진다. 칩이 가리키는 것은 정보 판에도 있다.
    // 이름을 가진 영역으로 둔다(«세션 머리줄») — 판·시작 화면처럼 낭독기의 영역 목록에서 바로 간다.
    <header role="region" aria-label="세션 머리줄" className="@container flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
      <EditableTitle value={title} onSave={onRename} />
      {closed && <span className="flex-none rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">닫힘</span>}
      {chips && <div className="flex min-w-0 items-center gap-1 @max-3xl:hidden">{chips}</div>}
      <div className="ml-auto flex flex-none items-center gap-1">
        {toggles}
        {menu}
      </div>
    </header>
  )
}

/** 머리줄 칩 — 에픽·폴더·브랜치. 링크면 `href`, 누르는 것이면 `onClick`. */
export function HeadChip({
  children, href, onClick, mono, tone, title,
}: {
  children: ReactNode
  href?: string
  onClick?: () => void
  mono?: boolean
  tone?: 'warning'
  title?: string
}) {
  const cls = cn(
    'inline-flex min-w-0 max-w-[16rem] flex-shrink items-center gap-1 truncate rounded-md px-1.5 py-0.5 text-caption no-underline',
    tone === 'warning' ? 'bg-warning-surface text-warning' : 'text-ink-secondary hover:bg-inset hover:text-foreground',
    mono && 'font-mono',
  )
  if (href) return <a href={href} className={cls} title={title}>{children}</a>
  if (onClick) return <button type="button" onClick={onClick} className={cls} title={title}>{children}</button>
  return <span className={cls} title={title}>{children}</span>
}

/** 세션 이름 — 눌러 고친다. Enter 저장 · Esc 취소. */
export function EditableTitle({ value, onSave }: { value: string; onSave?: (next: string) => Promise<void> | void }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const [saving, setSaving] = useState(false)
  const done = useRef(false)
  const btn = useRef<HTMLButtonElement>(null)
  /** 고치기를 키보드로 끝냈으면 제목으로 돌아온다 — 포커스가 페이지 밖으로 새지 않게. */
  const refocus = useRef(false)

  useEffect(() => { if (!editing) setDraft(value) }, [value, editing])
  useEffect(() => {
    if (!editing && refocus.current) { refocus.current = false; btn.current?.focus() }
  }, [editing])

  if (!onSave) return <h1 className="m-0 min-w-[7rem] truncate text-heading text-foreground">{value}</h1>

  const commit = async () => {
    if (done.current) return
    done.current = true
    const next = draft.trim()
    if (next && next !== value) {
      setSaving(true)
      try { await onSave(next) } finally { setSaving(false) }
    }
    setEditing(false)
  }

  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        disabled={saving}
        aria-label="세션 이름 바꾸기"
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); refocus.current = true; void commit() }
          if (e.key === 'Escape') { e.preventDefault(); refocus.current = true; done.current = true; setDraft(value); setEditing(false) }
        }}
        className="min-w-[7rem] max-w-[24rem] flex-1 rounded-md border border-line-strong bg-canvas px-2 py-0.5 text-heading text-foreground"
      />
    )
  }

  return (
    <h1 className="m-0 min-w-[7rem] flex-shrink">
      <button
        ref={btn}
        type="button"
        onClick={() => { done.current = false; setEditing(true) }}
        className="relative block max-w-full truncate rounded-md px-1 text-left text-heading text-foreground hover:bg-inset"
      >
        {value}
        <span className="sr-only"> 세션 이름 바꾸기</span>
      </button>
    </h1>
  )
}

/** 판 토글 — 그 판을 연다 · 열린 판을 다시 누르면 닫힌다. */
export function PaneToggles<P extends string>({
  panes, open, onToggle,
}: { panes: ReadonlyArray<{ id: P; label: string }>; open: P | null; onToggle: (p: P | null) => void }) {
  return (
    // 묶음 이름은 «판» — 안의 버튼이 «{판} 판 열기/닫기» 라 무리 이름까지 길게 읽히지 않게.
    <div role="group" aria-label="판" className="flex flex-none items-center gap-0.5">
      {panes.map((p) => {
        const on = open === p.id
        return (
          <button
            key={p.id}
            type="button"
            aria-pressed={on}
            aria-label={on ? `${p.label} 판 닫기` : `${p.label} 판 열기`}
            onClick={() => onToggle(on ? null : p.id)}
            className={cn(
              'whitespace-nowrap rounded-md px-2 py-1 text-label',
              on ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset hover:text-foreground',
            )}
          >
            {p.label}
          </button>
        )
      })}
    </div>
  )
}

/** 오른쪽 판 하나 — 열린 판은 이름을 가진 영역이다. */
export function SidePane({
  label, widthClass, live, flush, actions, children,
}: {
  label: string
  /** 판의 너비 — 판마다 담는 것이 달라 부르는 쪽이 정한다. */
  widthClass: string
  /** 진행 판처럼 바뀌는 대로 읽혀야 하는 판. */
  live?: boolean
  /** 안쪽 여백 없이 판을 꽉 채운다(브라우저·파일). */
  flush?: boolean
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <aside
      role="region"
      data-side-pane=""
      aria-label={`${label} 판`}
      aria-live={live ? 'polite' : undefined}
      className={cn('flex min-h-0 max-w-[60%] flex-none flex-col border-l border-border bg-panel max-xl:max-w-[50%]', widthClass)}
    >
      <div className="flex h-12 flex-none items-center gap-2 border-b border-border px-3">
        <h2 className="m-0 flex-1 text-heading-sm text-foreground">{label}</h2>
        {actions}
      </div>
      <div className={cn('min-h-0 flex-1', flush ? 'flex flex-col' : 'overflow-y-auto px-3 py-3')}>
        {children}
      </div>
    </aside>
  )
}

/** 판 안의 한 묶음 — 작은 머리 + 내용. */
export function PaneSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5 pb-4">
      <div className="flex items-center gap-2">
        <h3 className="m-0 flex-1 text-caption font-medium text-ink-muted">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}

/**
 * 안내 줄(중립)과 오류 줄(빨강)은 **따로 선다.** 같은 빨강 띠에 «이어받았습니다»와 «실패했습니다»가
 * 번갈아 뜨면 사람은 둘을 가르지 못한다. 색 + 머리 모양(정보 원 · 경고 삼각)이 같이 간다.
 */
export function NoticeLine({ tone, children, actions }: { tone: 'info' | 'error'; children: ReactNode; actions?: ReactNode }) {
  const error = tone === 'error'
  return (
    <div
      role={error ? 'alert' : 'status'}
      className={cn(
        'mx-4 mt-2 flex flex-none items-start gap-2 rounded-md px-3 py-1.5 text-body-sm',
        error ? 'border border-danger/30 bg-danger-surface text-danger' : 'border border-line bg-inset text-ink-secondary',
      )}
    >
      <Icon paths={error ? icons.warning : icons.info} size={14} className="mt-0.5 flex-none" />
      <div className="min-w-0 flex-1 break-words">{children}</div>
      {actions && <div className="flex flex-none items-center gap-1">{actions}</div>}
    </div>
  )
}

/** 안내·오류 줄 안의 작은 버튼. */
export function LineButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:bg-panel hover:text-foreground">
      {children}
    </button>
  )
}

/**
 * 대화 — 바닥에 붙어 따라 내려가되, 위로 올리면 놓아준다. 돌아갈 길(«맨 아래로»)은 남긴다.
 * `scroll` 은 부르는 쪽이 `useStickToBottom` 으로 들고 있는다(보낸 뒤 바닥으로 붙이려고).
 */
export function ConversationScroll({
  scroll, jump, children,
}: {
  scroll: {
    scrollRef: (n: HTMLDivElement | null) => void
    contentRef: (n: HTMLDivElement | null) => void
    stuck: boolean
    toBottom: () => void
    onScroll: () => void
  }
  /** «맨 아래로»를 그릴 만큼 내용이 있는가. */
  jump: boolean
  children: ReactNode
}) {
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref={scroll.scrollRef} onScroll={scroll.onScroll} className="min-h-0 min-w-0 flex-1 overflow-auto px-6 py-4">
        <div ref={scroll.contentRef} className="mx-auto w-full max-w-[48rem]">{children}</div>
      </div>
      {!scroll.stuck && jump && (
        <button
          type="button"
          onClick={() => scroll.toBottom()}
          className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-line-strong bg-card px-3 py-1 text-label text-foreground shadow-sm hover:bg-inset"
        >
          <Icon paths={icons.chevronRight} size={11} className="flex-none rotate-90" />
          맨 아래로
        </button>
      )}
    </div>
  )
}

/**
 * 입력 — 말하기 칸 하나에 고르는 것(모드·대상)과 보내기/멈춤이 같이 산다.
 *
 * Enter 로 보내고 Shift+Enter 는 줄바꿈, 한글 조합 중의 Enter 는 무시한다.
 * `/` 메뉴가 열려 있으면 화살표·Enter 는 메뉴 것이다.
 */
export function Composer({
  value, onChange, onSubmit, disabled, placeholder, slash, band, top, left, right, hint, boxRef, bare, autoFocus,
}: {
  value: string
  onChange: (v: string) => void
  /** Enter 를 눌렀다 — 보낼 수 있는지는 부르는 쪽이 판단한다. */
  onSubmit: () => void
  disabled?: boolean
  placeholder: string
  slash: { menu: ReactNode; open: boolean; onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean }
  /** 입력 위 띠(계획 모드). */
  band?: ReactNode
  /** 상자 맨 위 줄(시작 화면의 에픽 고르기). */
  top?: ReactNode
  left?: ReactNode
  right?: ReactNode
  hint?: ReactNode
  /** 바로가기가 글을 넣은 뒤 칸에 커서를 돌려주려고. */
  boxRef?: RefObject<HTMLDivElement | null>
  /** 시작 화면 — 바깥 여백 없이. */
  bare?: boolean
  /** 서자마자 커서를 둔다 — «새 세션»을 누른 뒤, 첫 말을 보낸 뒤. 키보드만으로 이어 가게. */
  autoFocus?: boolean
}) {
  return (
    <div className={cn('flex-none', bare ? '' : 'px-6 pb-4 pt-2')}>
      <div className={cn(bare ? '' : 'mx-auto w-full max-w-[48rem]')}>
        {band}
        <div className="relative">
          {slash.menu}
          <div
            ref={boxRef}
            className="flex flex-col gap-2 rounded-xl border border-line-mid bg-card px-3 py-2 shadow-[0_1px_2px_rgb(28_26_24/0.05)] focus-within:border-focus-ring"
          >
            {top && <div className="flex flex-wrap items-center gap-2">{top}</div>}
            <AutoTextarea
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={(e) => {
                if (slash.onKeyDown(e)) return
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); onSubmit() }
              }}
              disabled={disabled}
              autoFocus={autoFocus}
              placeholder={placeholder}
              aria-label="세션 입력"
              role="combobox"
              aria-expanded={slash.open}
              aria-controls="wg-slash-menu"
              className="w-full resize-none border-0 bg-transparent px-0 py-1 text-body text-foreground outline-none placeholder:text-ink-muted disabled:opacity-60"
            />
            <div className="flex flex-wrap items-center gap-2">
              {left}
              <div className="flex-1" />
              {right}
            </div>
          </div>
        </div>
        {hint && <p className="m-0 mt-1 text-label text-ink-muted">{hint}</p>}
      </div>
    </div>
  )
}

/** 입력 줄의 버튼 — 주 버튼(보내기)·보조(지시 추가)·멈춤. */
export function ComposerButton({
  children, onClick, disabled, kind, label,
}: { children: ReactNode; onClick: () => void; disabled?: boolean; kind: 'primary' | 'outline' | 'danger'; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={cn(
        'flex-none rounded-md px-3 py-1 text-label font-medium',
        kind === 'primary' && 'bg-accent text-accent-fg hover:bg-accent-hover disabled:bg-inset disabled:text-ink-muted',
        kind !== 'primary' && 'disabled:opacity-60',
        kind === 'outline' && 'border border-line-strong text-foreground hover:bg-inset',
        kind === 'danger' && 'bg-danger text-danger-fg hover:opacity-90',
      )}
    >
      {children}
    </button>
  )
}

/** 시작 화면 — 모달 없이 대화 자리에 선다. 첫 말을 보내는 순간 세션이 생긴다. */
export function StartScreen({ ariaLabel, title, lead, children }: { ariaLabel: string; title: string; lead?: string; children: ReactNode }) {
  return (
    <div role="region" aria-label={ariaLabel} className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-auto px-6 py-6">
      <h2 className="m-0 text-center text-display text-foreground">{title}</h2>
      {lead && <p className="m-0 text-center text-body-sm text-ink-secondary">{lead}</p>}
      <div className="flex w-full max-w-[44rem] flex-col gap-3">{children}</div>
    </div>
  )
}

/** 에픽이 하나도 없을 때의 시작 화면 내용. */
export function NoEpics() {
  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <p className="m-0 text-body-sm text-foreground">먼저 에픽이 있어야 합니다.</p>
      <a href="#/epics" className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg no-underline hover:bg-accent-hover">에픽으로</a>
    </div>
  )
}

/** 대화 자리의 한 줄 글 — 불러오는 중 · 찾을 수 없음 · 고르라는 말. */
export function MainMessage({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
      <p className="m-0 text-body-sm text-ink-secondary">{children}</p>
    </div>
  )
}

// ────────────────────────── 고르기 · 메뉴 ──────────────────────────

export interface PickerOption<V> { key: string; value: V; label: ReactNode; selected?: boolean }

/**
 * 고르기 — 버튼을 누르면 목록(listbox)이 뜬다. Tab 으로 닿고 ↑↓ 로 옮겨 Enter 로 고른다.
 * Esc 는 닫고 버튼으로 돌아온다. 입력 줄에서 쓰므로 기본은 위로 연다.
 */
export function Picker<V>({
  label, hideLabel, display, options, onPick, onOpen, status, footer, disabled, placement = 'up',
}: {
  /** 낭독 이름 — 버튼과 목록에 같이 붙는다. */
  label: string
  /** 보이는 글이 이미 이름으로 시작한다(«지금 이 이슈 · …») — 버튼에 이름을 두 번 싣지 않는다. */
  hideLabel?: boolean
  display: ReactNode
  options: ReadonlyArray<PickerOption<V>>
  onPick: (v: V) => void | Promise<void>
  onOpen?: () => void
  /** 목록 대신 보일 글(불러오는 중 · 비어 있음). */
  status?: ReactNode
  footer?: (close: () => void) => ReactNode
  disabled?: boolean
  placement?: 'up' | 'down'
}) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const btn = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const id = useId()

  const close = useCallback((refocus: boolean) => {
    setOpen(false)
    if (refocus) btn.current?.focus()
  }, [])

  const show = () => {
    onOpen?.()
    setActive(Math.max(0, options.findIndex((o) => o.selected)))
    setOpen(true)
  }

  useEffect(() => {
    if (!open) return
    ;(list.current ?? panel.current)?.focus()
    // 목록이 늦게 왔으면(이슈 후보) 고른 것에 다시 선다
    if (!status) setActive(Math.max(0, options.findIndex((o) => o.selected)))
    // 목록 자체는 렌더마다 새 배열이다 — 열릴 때·상태 글이 바뀔 때만 다시 선다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, status])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const pick = (o: PickerOption<V>) => { close(true); void onPick(o.value) }

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return }
    if (e.key === 'Tab') { setOpen(false); return }
    if (status || options.length === 0 || e.target !== list.current) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => (a + 1) % options.length) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a - 1 + options.length) % options.length) }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0) }
    else if (e.key === 'End') { e.preventDefault(); setActive(options.length - 1) }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (options[active]) pick(options[active]) }
  }

  return (
    <div ref={box} className="relative flex-none">
      <button
        ref={btn}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? close(false) : show())}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); show() }
        }}
        className="relative inline-flex max-w-[20rem] items-center gap-1 rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground disabled:opacity-60"
      >
        {!hideLabel && <span className="sr-only">{label} </span>}
        <span className="min-w-0 truncate">{display}</span>
        <Icon paths={icons.chevronDown} size={12} className="flex-none text-ink-muted" />
      </button>
      {open && (
        <div
          ref={panel}
          tabIndex={-1}
          onKeyDown={onKey}
          className={cn(
            'absolute left-0 z-30 w-[22rem] max-w-[80vw] rounded-lg border border-line-strong bg-card p-1 shadow-lg outline-none',
            placement === 'up' ? 'bottom-full mb-1' : 'top-full mt-1',
          )}
        >
          {status
            ? <div className="px-2 py-1.5 text-label text-ink-secondary">{status}</div>
            : (
              <ul
                ref={list}
                role="listbox"
                aria-label={label}
                tabIndex={0}
                aria-activedescendant={options[active] ? `${id}-${active}` : undefined}
                className="m-0 max-h-64 list-none overflow-y-auto p-0 outline-none"
              >
                {options.map((o, i) => (
                  <li
                    key={o.key}
                    id={`${id}-${i}`}
                    role="option"
                    aria-selected={!!o.selected}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => pick(o)}
                    className={cn(
                      'flex cursor-pointer items-baseline gap-2 rounded-md px-2 py-1.5 text-body-sm',
                      i === active && 'bg-inset',
                      i === active || o.selected ? 'text-foreground' : 'text-ink-secondary',
                      o.selected && 'font-semibold',
                    )}
                  >
                    <span className="flex w-3 flex-none self-center text-ink-secondary">{o.selected && <Icon paths={icons.check} size={12} />}</span>
                    <span className="min-w-0 flex-1">{o.label}</span>
                  </li>
                ))}
              </ul>
            )}
          {footer && <div className="border-t border-line px-2 pb-1 pt-1.5">{footer(() => close(true))}</div>}
        </div>
      )}
    </div>
  )
}

/** 메뉴 — 세션 메뉴(⋯)·브랜치 칩. 항목은 ↑↓ 로 옮기고 Enter 로 누른다. Esc 는 닫는다. */
export function MenuButton({
  label, button, items, buttonClassName,
}: {
  /** 낭독 이름 — 버튼에 글자가 없을 때(⋯). */
  label?: string
  button: ReactNode
  items: ReadonlyArray<{ key: string; label: ReactNode; onSelect: () => void | Promise<void>; disabled?: boolean }>
  buttonClassName?: string
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus()
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); btn.current?.focus(); return }
    if (e.key === 'Tab') { setOpen(false); return }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const all = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])
    const at = all.indexOf(document.activeElement as HTMLButtonElement)
    all[(at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
  }

  return (
    <div ref={box} className="relative flex-none">
      <button
        ref={btn}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={buttonClassName ?? 'rounded-sm px-2 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground'}
      >
        {button}
      </button>
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label={label}
          onKeyDown={onKey}
          className="absolute right-0 top-full z-30 mt-1 min-w-[10rem] rounded-lg border border-line-strong bg-card p-1 shadow-lg"
        >
          {items.map((it) => (
            <button
              key={it.key}
              type="button"
              role="menuitem"
              disabled={it.disabled}
              onClick={() => { setOpen(false); btn.current?.focus(); void it.onSelect() }}
              className="block w-full rounded-md px-2 py-1.5 text-left text-body-sm text-foreground hover:bg-inset focus:bg-inset disabled:opacity-50"
            >
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
