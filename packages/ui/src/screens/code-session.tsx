import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { SERVER_WORKSPACE_PREFIX, STEP_STATE_LABEL, runReasonLabel } from '@waggle/contracts'
import { desktop, type BrowserPaneActivity, type BrowserPaneState } from '@waggle/contracts/desktop'
import { api, ApiError, errorText, getAccessToken } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useStickToBottom } from '@/lib/stick-to-bottom'
import { useSlashSkills } from '@/components/slash-skills'
import { Icon, icons } from '@/components/icon'
import { Markdown } from '@/components/markdown'
import { CopyButton, OfflineNotice } from '@/components/primitives'
import { DocPins } from '@/components/doc-pins'
import { HandoffDialog } from '@/components/handoff-dialog'
import { DocReport } from '@/components/doc-report'
import {
  Composer, ComposerButton, ConversationScroll, Elapsed, HeadChip, LineButton, MainMessage, MenuButton,
  NoticeLine, PaneSection, PaneToggles, PendingTag, Picker, RunTag, SessionFrame, SessionGroup, SessionHead,
  SessionLayout, SessionList, SessionRow, SidePane, StartScreen, readSessionParam, titleFrom, usePane,
  useTurnRuns, writeSessionParam, type EpicRow, type RunArtifact, type RunDetail,
} from '@/components/session-frame'

/**
 * `code-session` — 코딩 세션. 기획서 `docs-v2/06-screens/code-session.md`.
 *
 * 배치는 Claude 데스크톱 앱 Code 탭과 같다 — **왼쪽 세션 목록 · 가운데 대화 · 아래 입력(모드·대상
 * 고르기 포함) · 오른쪽에 여닫는 판.** 사람은 Claude Code·Cursor 를 쓰다가 온다. 같은 일을 하는
 * 자리가 그 도구들과 다른 곳에 있으면 기능이 있어도 못 찾는다. 전에는 파일·브라우저·로컬 접근이
 * 대화 자리를 갈아 끼웠고, 승인 토글이 오른쪽 «세션 정보» 아홉 칸 사이에 묻혀 있었다.
 *
 * **읽는 일은 승인을 묻지 않는다** — 폴더 승인이 이미 그 권한을 줬다. 대신 범위 밖 접근은 조용히
 * 실패하지 않고 «차단 기록»에 남는다. 쓰기·명령은 사람이 누른다(카드).
 */

interface IssueRef { id: string; key: string; title: string; statusId: string | null }
interface CurrentIssue extends IssueRef {
  /** 이슈 화면의 그 체크리스트. 완료 조건 대조가 보는 바로 그 목록이다. */
  dod: Array<{ id: string; text: string; checked: boolean }>
  epicId: string | null
}

interface Session {
  id: string
  kind: string
  /** 에픽에 안 묶인 이슈에서 열면 비어 있다 — 그 세션은 이슈 하나만 본다. */
  epicId: string | null
  currentIssue?: CurrentIssue | null
  /** 서버가 받는 것은 **id** 다. 화면 모델(`currentIssue`)을 그대로 보내면 조용히 무시된다. */
  currentIssueId?: string | null
  title: string
  autoApprove: boolean
  planMode: boolean
  /** 권한 무시 모드 — 파일 쓰기·명령·MCP·프로세스를 묻지 않고 바로 한다. */
  bypassPermissions?: boolean
  resumeNote: string
  worktreeBranch: string | null
  worktreePath: string | null
  closedAt: string | null
  isClosed?: boolean
  /** 지금 도는 턴이 있는가 — 목록이 서버에서 받아 온다. */
  running?: boolean
  /** 작업 폴더가 서버 작업 공간인가 — 이슈를 AI에게 맡겨 선 세션이다. 그 세션은 데스크탑 앱 없이 돈다. */
  workspace?: 'server' | 'local'
}

/** 서버 작업 공간의 경로인가 — 화면은 그 경로 대신 이름을 보인다. 사람 컴퓨터의 폴더가 아니다. */
const isServerWorkspace = (path: string | undefined): boolean => !!path && path.startsWith(SERVER_WORKSPACE_PREFIX)
const SERVER_WORKSPACE_LABEL = '서버 작업 공간'
/** 목록 한 줄. 승인 대기 수·에픽 이름은 서버가 곧 내려 준다 — 없으면 그 표시를 그리지 않는다. */
interface SessionItem extends Session {
  pendingCount?: number
  epicTitle?: string | null
}

interface Turn { id: string; seq: number; input: string; runId: string | null; state: string; createdAt: string }
interface Grant { id: string; path: string; mode: 'read' | 'write'; tier: string; grantedAt: string; revokedAt: string | null }
interface Exclusion { id: string; pattern: string; sessionId: string | null; builtin?: boolean; alreadyThere?: boolean }
interface Denied { id: string; path: string; reason: string; createdAt: string }
interface Process {
  id: string; command: string; state: string; startedAt: string; stoppedAt: string | null
  pid?: number | null; exitCode?: number | null; uptimeMs?: number; output?: string | null
}
interface IndexStatus { state: string; symbolCount: number; fileCount: number; rootPath?: string }
interface Checkpoint {
  id: string
  turnId: string
  files: string[]
  restorable: boolean
  revertedAt: string | null
  createdAt: string
}
interface Progress { path: string; content: string; hasProgress: boolean }
interface ContextRef { id: string; title?: string | null; key?: string | null; link?: string | null }
interface Context {
  /** 사람이 고정한 팀 문서. 나머지는 턴마다 요청에 맞춰 고른다. */
  docs: Array<ContextRef & { kind: string }>
  /** 이 세션이 닿는 팀 문서(이 에픽 + 전체 공통의 승인본) 수. */
  docScope?: number
  issues: ContextRef[]
  comments: Array<{ id: string }>
  notes: ContextRef[]
  /** 이 팀의 컨벤션 — 매 턴 실리는 그 문장들(R-144) */
  conventions: Array<{ rule: string }>
  codeIndex: { state: string; symbolCount: number; fileCount: number } | null
  /** 서버가 아는 «이 사람의 앱이 붙어 있는가». 창과 무관하다. */
  broker?: { attached: boolean }
  /** 맥락이 창의 얼마를 먹는가. 서버가 어림해 판정까지 내려 준다. */
  budget?: { used: number; limit: number; level: 'ok' | 'near' | 'full'; docs: number; issues: number }
}
interface GitState {
  reachable: boolean
  branch: string | null
  changed: number
  issueKey: string | null
  commitMessage: string | null
}

type CodePane = 'changes' | 'files' | 'browser' | 'terminal' | 'info'
const PANES: ReadonlyArray<{ id: CodePane; label: string }> = [
  { id: 'changes', label: '변경' },
  { id: 'files', label: '파일' },
  { id: 'browser', label: '브라우저' },
  { id: 'terminal', label: '터미널' },
  { id: 'info', label: '정보' },
]
const PANE_IDS = PANES.map((p) => p.id)
/** 파일 목록과 원문, 브라우저 화면은 좁은 판에 안 들어간다 — 두 판만 넓게 연다. */
const WIDE_PANES: ReadonlySet<CodePane> = new Set(['files', 'browser'])
const SCREEN = 'code-session'

/**
 * 승인 방식 — **셋 중 하나다.** Claude Code 의 모드 고르기와 같다. 서버 설정 두 칸
 * (`autoApprove` · `planMode`)을 한 자리에서 고른다. 계획 모드는 쓰기 도구를 빼므로 자동 승인과
 * 함께 켤 이유가 없다.
 */
type Mode = 'ask' | 'auto' | 'bypass' | 'plan'
const MODES: ReadonlyArray<{ id: Mode; label: string }> = [
  { id: 'ask', label: '매번 묻기' },
  { id: 'auto', label: '자동 승인: 파일 쓰기' },
  { id: 'bypass', label: '권한 무시: 묻지 않고 전부 실행' },
  { id: 'plan', label: '계획 모드: 쓰기 도구 제외' },
]
/** 모드 하나는 세 칸을 **함께** 정한다 — 한 칸만 보내면 앞 모드의 칸이 남아 «권한 무시인데 계획 모드» 같은 상태가 된다. */
const MODE_PATCH: Record<Mode, { autoApprove: boolean; planMode: boolean; bypassPermissions: boolean }> = {
  ask: { autoApprove: false, planMode: false, bypassPermissions: false },
  auto: { autoApprove: true, planMode: false, bypassPermissions: false },
  bypass: { autoApprove: true, planMode: false, bypassPermissions: true },
  plan: { autoApprove: false, planMode: true, bypassPermissions: false },
}
const modeOf = (s: { autoApprove: boolean; planMode: boolean; bypassPermissions?: boolean }): Mode =>
  (s.planMode ? 'plan' : s.bypassPermissions ? 'bypass' : s.autoApprove ? 'auto' : 'ask')

/** 시작 화면에서 보낸 첫 말 — 세션이 생긴 뒤 그 세션 화면이 이어서 보낸다. */
interface Kickoff { sessionId: string; input: string; mode: Mode }

/** 첫 말에서 서버가 정한 자리 — 이슈와 에픽을 새로 세웠는지, 있던 것에 붙였는지. */
interface Placed {
  by: 'model' | 'fallback'
  issue: { id: string; key: string; title: string; created: boolean }
  epic: { id: string; key: string; title: string; created: boolean }
}

/**
 * 고칠 수 있는 폴더가 승인돼 있으면 브로커를 켠다.
 *
 * 예전에는 아무도 이 다리를 놓지 않아, 폴더를 승인해도 서버는 파일에 닿을 수 없었다 —
 * 세션이 «도는 중»에서 멈추던 이유의 절반이다.
 * 웹으로 열었으면 데스크탑 브리지가 없으므로 **그 사실을 그대로 알린다.**
 */
function useBroker(workPath: string | undefined, serverSaysAttached?: boolean): { on: boolean; reason: string | null } {
  const [state, setState] = useState<{ on: boolean; reason: string | null }>({ on: false, reason: null })

  useEffect(() => {
    // 서버 작업 공간의 세션은 앱을 거치지 않는다 — 앱에 그 경로를 열라고 하지 않는다(사람 컴퓨터에 없는 폴더다).
    if (isServerWorkspace(workPath)) {
      setState(serverSaysAttached === false
        ? { on: false, reason: '서버 작업 공간에 닿지 못했습니다.' }
        : { on: true, reason: null })
      return
    }
    const bridge = desktop()
    if (!bridge) {
      /**
       * **이 창에 브리지가 없다고 로컬에 못 닿는 것은 아니다.** 붙어 있음의 주인은 창이 아니라
       * 사람이다(A-14) — 앱을 켜 둔 채 웹으로 같은 세션을 열면 파일 도구는 멀쩡히 돈다.
       * 서버가 아는 사실을 그대로 전한다.
       */
      setState(serverSaysAttached
        ? { on: true, reason: null }
        : { on: false, reason: '데스크탑 앱을 켜야 파일을 읽을 수 있습니다.' })
      return
    }
    if (!workPath) {
      setState({ on: false, reason: '편집 가능한 폴더가 승인되지 않았습니다.' })
      return
    }
    let alive = true
    const token = getAccessToken()
    if (!token) {
      setState({ on: false, reason: '로그인이 필요합니다.' })
      return
    }
    const base = brokerBase()

    void bridge.startBroker(base, token, workPath)
      .then(() => { if (alive) setState({ on: true, reason: null }) })
      .catch((e: unknown) => {
        if (alive) setState({ on: false, reason: `데스크탑 앱에 붙지 못했습니다. ${String(e)}` })
      })

    /**
     * **켜진 뒤에도 계속 본다.** 연결은 나중에 끊긴다 — 세션이 만료되거나, 노트북이 자거나,
     * 서버가 내려간다. 재는 것은 「앱이 켜져 있는가」가 아니라 **「이 세션의 폴더를 열고 있는가」** 다.
     * 앱이 상한을 넘겨 이 세션의 폴더를 닫았으면 다시 열어 달라고만 하면 된다.
     */
    const tick = setInterval(() => {
      void bridge.brokerStatus().then((s) => {
        if (!alive) return
        if (!s.running) {
          setState({ on: false, reason: s.error ?? '데스크탑 앱 연결이 끊겼습니다.' })
          return
        }
        const open = s.workdirs ?? (s.workdir ? [s.workdir] : [])
        // 목록을 아예 안 주는 예전 앱이면 「돌고 있음」을 그대로 믿는다.
        if (open.length > 0 && !open.some((w) => sameFolder(w, workPath))) {
          void bridge.startBroker(base, token, workPath).catch(() => undefined)
          return
        }
        setState((prev) => (prev.on ? prev : { on: true, reason: null }))
      })
    }, 5_000)

    return () => { alive = false; clearInterval(tick) }
  }, [workPath, serverSaysAttached])

  return state
}

/** 끝 빗금만 털고 견준다 — 경로를 제대로 견주는 일은 서버와 앱이 한다. */
function sameFolder(a: string, b: string): boolean {
  const norm = (p: string) => p.trim().replace(/\/+$/, '')
  return norm(a) === norm(b)
}

/**
 * 개발 빌드에서만 쓰이는 값이다 — 패키징된 앱은 빌드 시점에 박힌 서버 주소를 쓴다.
 * 개발에서는 화면과 같은 곳(Vite dev 서버의 `/api` 프록시)을 가리켜야 한다.
 */
function brokerBase(): string {
  return (import.meta.env?.VITE_API_BASE as string | undefined) || window.location.origin
}

/**
 * 작업 폴더 고르기 — **앱에서는 OS 의 폴더 고르기 창을 띄운다.** 경로를 손으로 치게 하면 오타 하나로
 * «붙었는데 아무것도 안 읽힌다» 가 된다(`~/…` 를 그대로 받아 엉뚱한 곳을 열었다). 웹에는 그 창이 없어
 * 경로를 적는다 — 웹으로 연 세션도 켜 둔 앱을 통해 돈다(A-14).
 */
function FolderField({
  value, onPick, disabled, compact,
}: {
  value: string
  onPick: (path: string) => void | Promise<void>
  disabled?: boolean
  /** 한 줄 안에 끼워 넣을 때 — 이름표를 감춘다. */
  compact?: boolean
}) {
  const bridge = desktop()
  const [typed, setTyped] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)

  if (bridge) {
    const choose = async () => {
      setBusy(true)
      try {
        const path = await bridge.selectWorkdir()
        if (path) await onPick(path)
      } finally { setBusy(false) }
    }
    return (
      <span className="flex min-w-0 items-center gap-2">
        {!compact && <span className="flex-none text-label text-ink-secondary">작업 폴더</span>}
        {value && <span className="min-w-0 truncate font-mono text-mono-sm text-foreground" title={value}>{value}</span>}
        <button
          type="button"
          onClick={() => void choose()}
          disabled={disabled || busy}
          className={cn(
            'flex-none rounded-md px-2.5 py-1 text-label disabled:cursor-not-allowed disabled:opacity-60',
            value ? 'border border-line text-foreground hover:bg-inset' : 'bg-accent font-medium text-accent-fg hover:bg-accent-hover',
          )}
        >
          {value ? '폴더 변경' : '폴더 선택'}
        </button>
      </span>
    )
  }

  const commit = async () => {
    const clean = typed.trim()
    if (!clean) return
    setBusy(true)
    try { await onPick(clean); setTyped(''); setEditing(false) } finally { setBusy(false) }
  }
  // 고른 뒤에는 앱과 같은 모양이다 — 경로와 «폴더 변경». 적는 칸은 고르는 동안에만 선다.
  if (value && !editing) {
    return (
      <span className="flex min-w-0 items-center gap-2">
        {!compact && <span className="flex-none text-label text-ink-secondary">작업 폴더</span>}
        <span className="min-w-0 truncate font-mono text-mono-sm text-foreground" title={value}>{value}</span>
        <button
          type="button"
          onClick={() => { setTyped(value); setEditing(true) }}
          disabled={disabled}
          className="flex-none rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:cursor-not-allowed disabled:opacity-60"
        >
          폴더 변경
        </button>
      </span>
    )
  }
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <label className="flex min-w-0 flex-1 items-center gap-2">
        <span className={compact ? 'sr-only' : 'flex-none text-label text-ink-secondary'}>작업 폴더</span>
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void commit() } }}
          placeholder="/Users/me/work/project"
          disabled={disabled}
          className="min-w-0 flex-1 rounded-md border border-line bg-canvas px-2.5 py-1 font-mono text-mono-sm text-foreground"
        />
      </label>
      <button
        type="button"
        onClick={() => void commit()}
        disabled={disabled || busy || !typed.trim()}
        className="flex-none rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:cursor-not-allowed disabled:opacity-60"
      >
        폴더 선택
      </button>
    </span>
  )
}

/** 이슈에 남기는 카드 — 턴이 끝나면 서버가 저절로 반영한다(`settleShared`). */
const SHARED_KINDS: ReadonlySet<string> = new Set(['dod_check', 'issue_comment', 'issue_transition'])

const INDEX_STATE_LABEL: Record<string, string> = {
  none: '아직 만들지 않음', building: '만드는 중', ready: '완료', degraded: '일부만 색인됨, 문자열 검색만',
}

export function CodeSession() {
  const [sessions, setSessions] = useState<SessionItem[] | null>(null)
  const [epics, setEpics] = useState<EpicRow[] | null>(null)
  /**
   * 이슈 화면의 «AI로 짓기»가 `#/code-session?session=…` 로 보낸다.
   * 이걸 안 읽으면 세션을 새로 만들어 놓고 **엉뚱한 세션이 열린다.**
   */
  const [openId, setOpenId] = useState<string | null>(readSessionParam)
  const [starting, setStarting] = useState(false)
  const [kickoff, setKickoff] = useState<Kickoff | null>(null)
  /** 새 세션이 앞 세션의 폴더 승인을 물려받았을 때 그 사실을 한 번 알린다. */
  const [inherited, setInherited] = useState<{ sessionId: string; paths: string[] } | null>(null)
  /** 첫 말에서 자동으로 정한 자리(이슈·에픽) — 새 세션에 들어가며 한 번 알린다. */
  const [placed, setPlaced] = useState<{ sessionId: string; placed: Placed } | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  /** 주소가 세션을 가리키지 않으면 **처음 한 번만** 최근 세션을 연다 — 폴링마다 열면 시작 화면이 밀려난다. */
  const auto = useRef(readSessionParam() === null)

  const loadSessions = useCallback(async () => {
    try {
      const list = await api.get<SessionItem[]>('/api/sessions')
      const code = list.filter((s) => s.kind === 'code')
      setSessions(code)
      setOffline(false); setFailed(null)
      if (auto.current) {
        auto.current = false
        const first = code.find((s) => !s.closedAt)
        if (first) setOpenId((cur) => cur ?? first.id)
      }
    } catch (e) {
      const err = e as ApiError
      setOffline(err.isOffline); setFailed(errorText(err))
    }
  }, [])

  useEffect(() => { void loadSessions() }, [loadSessions])
  useEffect(() => { void api.get<EpicRow[]>('/api/epics').then(setEpics).catch(() => setEpics([])) }, [])

  /**
   * 도는 세션이 하나라도 있으면 목록을 따라가게 한다 — 열어 둔 세션은 스스로 따라가지만,
   * **다른 세션의 표식은 아무도 갱신하지 않는다.** 다 끝나면 멈춘다.
   */
  const anyRunning = (sessions ?? []).some((x) => x.running)
  useEffect(() => {
    if (!anyRunning) return
    const t = setInterval(() => void loadSessions(), 6000)
    return () => clearInterval(t)
  }, [anyRunning, loadSessions])

  useEffect(() => { writeSessionParam(SCREEN, openId) }, [openId])

  const open = (id: string | null) => {
    auto.current = false
    setOpenId(id)
    setStarting(id === null)
  }

  const epicName = (s: { epicId: string | null; epicTitle?: string | null }) =>
    s.epicTitle ?? (s.epicId ? epics?.find((e) => e.id === s.epicId)?.title ?? null : null)

  // 에픽별로 묶는다 — 최근 세션이 있는 에픽이 위로. 이름을 모르는 에픽은 «에픽 없음»으로.
  const groups: Array<{ key: string; title: string; items: SessionItem[] }> = []
  const orphan: SessionItem[] = []
  for (const s of sessions ?? []) {
    const name = epicName(s)
    if (!s.epicId || !name) { orphan.push(s); continue }
    let g = groups.find((x) => x.key === s.epicId)
    if (!g) { g = { key: s.epicId, title: name, items: [] }; groups.push(g) }
    g.items.push(s)
  }

  /**
   * 이 에픽에서 **앞서 쓰던 작업 폴더** — 시작 화면이 미리 보여 준다. 서버가 새 세션에 물려줄 폴더와 같은 것이다
   * (같은 주인 · 같은 에픽의 가장 최근 세션). 없으면 사람이 고른다.
   */
  const folderOf = useCallback(async (epicId: string): Promise<string | null> => {
    // 에픽을 «자동» 으로 두면(빈 값) 에픽을 가리지 않고 가장 최근에 쓰던 폴더를 제안한다.
    const recent = (sessions ?? []).filter((x) => !epicId || x.epicId === epicId).slice(0, 3)
    for (const x of recent) {
      try {
        const grants = await api.get<Grant[]>(`/api/sessions/${x.id}/grants`)
        const work = grants.find((g) => g.tier === 'work')
        // 맡긴 세션의 서버 작업 공간은 내 컴퓨터의 폴더가 아니다 — 제안하지 않고 다음 세션을 본다
        if (work && isServerWorkspace(work.path)) continue
        if (work) return work.path
        if (grants.length > 0) return null
      } catch { /* 다음 세션을 본다 */ }
    }
    return null
  }, [sessions])

  /**
   * 첫 말을 보내는 순간 세션이 생기고 그 턴이 돈다 — 이름은 첫 말로 정한다.
   *
   * **폴더를 먼저 건다.** 전에는 시작 화면에 폴더 자리가 없어 첫 턴이 반드시 「승인된 폴더가 없습니다」로
   * 실패했고, 그 뒤에야 정보 판에서 폴더를 정할 수 있었다.
   */
  const start = async (epicId: string, input: string, mode: Mode, folder: string) => {
    /*
      에픽을 안 골랐으면(«자동») 첫 말과 폴더를 함께 보낸다 — 서버가 그 말이 어느 이슈·어느 에픽의 일인지 정하고,
      없으면 세운다. 무엇을 세우고 어디에 붙였는지는 돌려받아 세션 화면에서 말한다(조용히 묶지 않는다).
    */
    const s = await api.post<{
      id: string; inheritedGrants?: number; inheritedPaths?: Array<{ path: string }>; placed?: Placed
    }>(
      '/api/sessions',
      epicId ? { epicId, title: titleFrom(input), kind: 'code' } : { title: titleFrom(input), kind: 'code', input, folder },
    )
    setPlaced(s.placed ? { sessionId: s.id, placed: s.placed } : null)
    try {
      const grants = await api.get<Grant[]>(`/api/sessions/${s.id}/grants`)
      const work = grants.filter((g) => g.tier === 'work')
      if (work.some((g) => sameFolder(g.path, folder))) {
        // 폴더 승인이 자동으로 따라왔으면 **말해 준다.** 조용히 이어받으면 어느 폴더가 열려 있는지 모른 채 돌리게 된다.
        const paths = (s.inheritedPaths ?? []).map((g) => g.path)
        setInherited(paths.length > 0 ? { sessionId: s.id, paths } : null)
      } else {
        // 고칠 폴더는 하나다 — 물려받은 것과 다른 곳을 골랐으면 물려받은 것을 거두고 건다.
        for (const g of work) await api.delete(`/api/grants/${g.id}`)
        await api.post(`/api/sessions/${s.id}/grants`, { path: folder, mode: 'write', tier: 'work' })
        setInherited(null)
      }
    } finally {
      void loadSessions()
    }
    setKickoff({ sessionId: s.id, input, mode })
    open(s.id)
  }

  const row = (s: SessionItem) => (
    <SessionRow
      key={s.id}
      title={s.title || '제목 없는 세션'}
      running={!!s.running}
      runningText="도는 중 "
      pending={s.pendingCount ? <PendingTag>승인 대기 {s.pendingCount}</PendingTag> : null}
      closed={!!s.closedAt}
      on={openId === s.id}
      onOpen={() => open(s.id)}
    />
  )
  const item = sessions?.find((s) => s.id === openId) ?? null

  return (
    <SessionFrame
      banner={offline ? <OfflineNotice /> : null}
      list={(
        <SessionList
          heading="내 세션"
          newLabel="새 세션"
          onNew={() => open(null)}
          newActive={!openId && (starting || sessions?.length === 0)}
          newDisabled={offline}
        >
          {sessions === null && <p className="m-0 px-3 py-1 text-body-sm text-ink-secondary">{failed && !offline ? failed : '불러오는 중입니다.'}</p>}
          {sessions?.length === 0 && (
            <p className="m-0 px-3 py-1 text-body-sm text-ink-secondary">세션이 없습니다.</p>
          )}
          {groups.map((g) => (
            <SessionGroup key={g.key} title={g.title} count={g.items.length}>{g.items.map(row)}</SessionGroup>
          ))}
          {orphan.length > 0 && <SessionGroup title="에픽 없음" count={orphan.length}>{orphan.map(row)}</SessionGroup>}
        </SessionList>
      )}
    >
      {openId
        ? (
          <SessionView
            key={openId}
            sessionId={openId}
            epicTitle={item ? epicName(item) : null}
            epics={epics}
            offline={offline}
            inherited={inherited?.sessionId === openId ? inherited.paths : null}
            onInheritedDone={() => setInherited(null)}
            placed={placed?.sessionId === openId ? placed.placed : null}
            onPlacedDone={() => setPlaced(null)}
            kickoff={kickoff?.sessionId === openId ? kickoff : null}
            onKickoffDone={() => setKickoff(null)}
            onChanged={() => void loadSessions()}
          />
        )
        : starting || sessions?.length === 0
          ? <CodeStart epics={epics} offline={offline} folderOf={folderOf} onStart={start} />
          : <MainMessage>{sessions === null ? (failed && !offline ? failed : '불러오는 중입니다.') : '세션을 선택하거나 새로 만드세요.'}</MainMessage>}
    </SessionFrame>
  )
}

// ────────────────────────── 시작 화면 ──────────────────────────

/**
 * «새 세션» — 모달 없이 대화 자리에 선다. 작업 폴더 + 입력 + 승인 방식.
 *
 * **에픽은 고르지 않아도 된다.** 기본은 «자동» 이다 — 첫 말이 어느 이슈·어느 에픽의 일인지 서버가 정하고,
 * 없으면 세운다. 관리(에픽·이슈 만들기)가 코딩의 입장권이 아니게. 특정 에픽에 못 박고 싶을 때만 고른다.
 */
function CodeStart({
  epics, offline, folderOf, onStart,
}: {
  epics: EpicRow[] | null
  offline: boolean
  folderOf: (epicId: string) => Promise<string | null>
  onStart: (epicId: string, input: string, mode: Mode, folder: string) => Promise<void>
}) {
  const [epicId, setEpicId] = useState('')
  const [input, setInput] = useState('')
  const [mode, setMode] = useState<Mode>('ask')
  const [folder, setFolder] = useState('')
  /** 사람이 직접 고른 폴더는 에픽을 바꿔도 덮지 않는다 — 앞서 쓰던 폴더는 «제안» 이다. */
  const picked = useRef(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const slash = useSlashSkills({ input, setInput })

  const epic = epics?.find((e) => e.id === epicId)

  // 앞서 쓰던 폴더를 미리 채운다(고른 에픽의 것, «자동» 이면 가장 최근 것) — 매번 같은 폴더를 다시 찾아 들어가지 않게.
  useEffect(() => {
    if (picked.current) return
    let alive = true
    void folderOf(epicId).then((path) => { if (alive && !picked.current) setFolder(path ?? '') })
    return () => { alive = false }
  }, [epicId, folderOf])

  const send = async () => {
    if (!input.trim() || busy || offline) return
    if (!folder) { setErr('작업 폴더를 선택하세요.'); return }
    setBusy(true); setErr(null)
    try { await onStart(epicId, input.trim(), mode, folder) }
    catch (e) { setErr(errorText(e)); setBusy(false) }
  }

  return (
    <StartScreen ariaLabel="새 코딩 세션" title="새 코딩 세션" lead="바로 시작하세요. 이슈와 에픽은 첫 요청에서 자동으로 정해집니다.">
      {epics === null
        ? <p className="m-0 text-center text-body-sm text-ink-secondary">불러오는 중입니다.</p>
        : (
            <>
              {err && <NoticeLine tone="error">{err}</NoticeLine>}
              <div className="flex items-center gap-2 rounded-lg border border-line bg-panel px-3 py-2">
                <FolderField value={folder} onPick={(path) => { picked.current = true; setFolder(path); setErr(null) }} disabled={offline || busy} />
              </div>
              <Composer
                bare
                autoFocus
                value={input}
                onChange={setInput}
                onSubmit={() => void send()}
                disabled={offline}
                placeholder="무엇을 할지 입력하세요. / 로 스킬"
                slash={slash}
                top={(
                  <Picker
                    label="에픽"
                    // 보이는 글이 «에픽 · …» 로 이미 이름을 말한다 — 낭독이 «에픽 에픽 · …» 이 되지 않게
                    hideLabel
                    placement="down"
                    display={<>에픽: {epic?.title ?? '자동'}</>}
                    options={[
                      { key: 'auto', value: '', label: '자동: 첫 요청으로 정하기', selected: !epicId },
                      ...epics.map((e) => ({ key: e.id, value: e.id, label: e.title, selected: e.id === epicId })),
                    ]}
                    onPick={(v) => setEpicId(v)}
                  />
                )}
                left={<ModePicker mode={mode} onPick={setMode} disabled={offline} />}
                right={(
                  <ComposerButton kind="primary" onClick={() => void send()} disabled={offline || busy || !input.trim() || !folder}>
                    {busy ? '전송 중' : '보내기'}
                  </ComposerButton>
                )}
                hint={busy
                  // 첫 말을 보내면 서버가 어느 이슈와 에픽의 일인지부터 정한다(모델을 한 번 부른다) — 그 십여 초 동안 단추 글자만 바뀌어 있었다
                  ? '세션을 여는 중입니다. 이 요청이 어느 이슈의 일인지 먼저 정합니다. 십여 초 걸릴 수 있습니다.'
                  : folder ? '엔터로 보냅니다. 줄바꿈은 Shift+Enter' : 'AI가 읽고 고칠 작업 폴더를 먼저 선택하세요.'}
              />
            </>
          )}
    </StartScreen>
  )
}

/** 승인 방식 고르기 — 이 세션에만 적용된다. */
function ModePicker({ mode, onPick, disabled }: { mode: Mode; onPick: (m: Mode) => void | Promise<void>; disabled?: boolean }) {
  return (
    <Picker
      label="승인 방식"
      display={MODES.find((m) => m.id === mode)?.label}
      options={MODES.map((m) => ({ key: m.id, value: m.id, label: m.label, selected: m.id === mode }))}
      onPick={onPick}
      disabled={disabled}
      footer={() => (
        <p className="m-0 text-label text-ink-secondary">
          이 세션에만 적용됩니다. '권한 무시'가 아니면 계획 승인과 되돌릴 수 없는 명령은 직접 누릅니다.
          '권한 무시'는 파일 쓰기, 명령, MCP 호출, 프로세스를 묻지 않고 실행합니다. 프로젝트가 막아 둔 것(deny 규칙, 제외 경로)은 그대로 막힙니다.
        </p>
      )}
    />
  )
}

/**
 * 지금 이 이슈 — 이 세션이 **지금 무슨 이슈를 하는 중인지.** 못 박은 것이 아니라 가리키는 것이라
 * 바꿀 수 있다. 고를 수 있는 목록은 **서버가 준다** — 세션의 경계를 화면이 다시 계산하면 어긋난다.
 */
function IssuePicker({
  session, offline, onPatch,
}: { session: Session; offline: boolean; onPatch: (b: Partial<Session>) => Promise<void> }) {
  const [candidates, setCandidates] = useState<IssueRef[] | null>(null)
  const cur = session.currentIssue ?? null

  const load = () => {
    if (candidates) return
    void api.get<IssueRef[]>(`/api/sessions/${session.id}/issues`).then(setCandidates).catch(() => setCandidates([]))
  }

  const options = [
    ...(cur ? [{ key: '__none', value: null as string | null, label: '가리키지 않기' }] : []),
    ...(candidates ?? []).map((c) => ({
      key: c.id,
      value: c.id as string | null,
      label: <><span className="font-mono text-mono-sm text-ink-secondary">{c.key}</span> {c.title}</>,
      selected: c.id === cur?.id,
    })),
  ]

  return (
    <Picker
      label="지금 이 이슈"
      hideLabel
      display={cur ? <>지금 이 이슈: <span className="font-mono">{cur.key}</span></> : '지금 이 이슈: 고르기'}
      options={options}
      onOpen={load}
      status={candidates === null ? '불러오는 중입니다.' : candidates.length === 0 && !cur ? '이 에픽에 이슈가 없습니다.' : undefined}
      onPick={(v) => onPatch({ currentIssueId: v })}
      disabled={offline}
      footer={(close) => (
        <button type="button" onClick={close} className="rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground">
          닫기
        </button>
      )}
    />
  )
}

// ────────────────────────── 세션 한 장 ──────────────────────────

interface PendingEdit { turnId: string; runId: string; artifact: RunArtifact }

function SessionView({
  sessionId, epicTitle, epics, offline, inherited, onInheritedDone, placed, onPlacedDone, kickoff, onKickoffDone, onChanged,
}: {
  sessionId: string
  epicTitle: string | null
  epics: EpicRow[] | null
  offline: boolean
  inherited: string[] | null
  onInheritedDone: () => void
  /** 첫 말에서 자동으로 정한 이슈·에픽 — 한 번 알린다. */
  placed: Placed | null
  onPlacedDone: () => void
  kickoff: Kickoff | null
  onKickoffDone: () => void
  onChanged: () => void
}) {
  const [session, setSession] = useState<Session | null>(null)
  const [missing, setMissing] = useState(false)
  const [turns, setTurns] = useState<Turn[]>([])
  const [context, setContext] = useState<Context | null>(null)
  const [index, setIndex] = useState<IndexStatus | null>(null)
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([])
  const [grants, setGrants] = useState<Grant[]>([])
  /** 폴더 목록을 한 번이라도 받았는가 — 받기 전에 «폴더가 없습니다» 를 띄우지 않는다. */
  const [grantsReady, setGrantsReady] = useState(false)
  const [processes, setProcesses] = useState<Process[]>([])
  const [progress, setProgress] = useState<Progress | null>(null)
  const [git, setGit] = useState<GitState | null>(null)
  const [resumeDismissed, setResumeDismissed] = useState(false)
  const [input, setInput] = useState('')
  /** 안내(끼어들기·작업 사본) — 중립 줄. 오류와 같은 빨강 띠에 섞지 않는다. */
  const [info, setInfo] = useState<string | null>(null)
  /** «인계 남기기» 창이 열려 있나 (R-143) */
  const [handoff, setHandoff] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [pane, setPane] = usePane<CodePane>('waggle-code-pane', PANE_IDS, 'info')
  const [infoView, setInfoView] = useState<'summary' | 'access'>('summary')
  /** «변경 판에서 보기»가 가리킨 편집 — `n` 은 같은 편집을 두 번 눌러도 다시 그 자리로 가게 하는 값. */
  const [focusEdit, setFocusEdit] = useState<{ id: string; n: number } | null>(null)
  const scroll = useStickToBottom<HTMLDivElement, HTMLDivElement>()
  const slash = useSlashSkills({ input, setInput })

  /**
   * 읽기 순번 — **늦게 온 옛 응답은 버린다.** 읽기는 여러 길로 겹쳐 나간다(StrictMode 의 첫 읽기 두 번 ·
   * 도는 동안 4초 · 실행이 끝날 때 · 누른 뒤). 순서 보장이 없어서, 앞서 나간 읽기가 늦게 오면 사람이 방금 바꾼
   * 값(승인 방식·이름·지금 이 이슈)을 옛 값으로 덮었다. 가장 나중에 건 읽기의 답만 그린다.
   */
  const loadSeq = useRef(0)
  const load = useCallback(async () => {
    const mine = ++loadSeq.current
    const [s, t, c, i, cp, g, p, pr] = await Promise.allSettled([
      api.get<Session>(`/api/sessions/${sessionId}`),
      api.get<Turn[]>(`/api/sessions/${sessionId}/turns`),
      api.get<Context>(`/api/sessions/${sessionId}/context`),
      api.get<IndexStatus>(`/api/sessions/${sessionId}/index`),
      api.get<Checkpoint[]>(`/api/sessions/${sessionId}/checkpoints`),
      api.get<Grant[]>(`/api/sessions/${sessionId}/grants`),
      api.get<Process[]>(`/api/sessions/${sessionId}/processes`),
      api.get<Progress>(`/api/sessions/${sessionId}/progress`),
    ])
    if (mine !== loadSeq.current) return
    if (s.status === 'fulfilled') { setSession(s.value); setMissing(false) }
    else {
      const err = s.reason as ApiError
      // 남의 세션 id 로 들어왔다 — 있는지 없는지를 가르지 않는다.
      if (err?.status === 403 || err?.status === 404) setMissing(true)
      else if (s.reason) setError(errorText(s.reason))
    }
    if (t.status === 'fulfilled') setTurns(t.value)
    if (c.status === 'fulfilled') setContext(c.value)
    if (i.status === 'fulfilled') setIndex(i.value)
    if (cp.status === 'fulfilled') setCheckpoints(cp.value)
    if (g.status === 'fulfilled') { setGrants(g.value); setGrantsReady(true) }
    if (p.status === 'fulfilled') setProcesses(p.value)
    if (pr.status === 'fulfilled') setProgress(pr.value)
  }, [sessionId])

  useEffect(() => { void load() }, [load])

  /**
   * 지금 어느 브랜치 위에서 도는가 — 머리줄의 브랜치 칩과 변경 판의 git 이 같은 값을 본다.
   * 브랜치는 세션 도중에 바뀐다(격리 트리로 옮겨 갈 때). 가끔 다시 본다.
   */
  useEffect(() => {
    let alive = true
    const get = () => {
      api.get<GitState>(`/api/sessions/${sessionId}/git`)
        .then((r) => { if (alive) setGit(r) })
        .catch(() => { if (alive) setGit(null) })
    }
    get()
    const t = setInterval(get, 15_000)
    return () => { alive = false; clearInterval(t) }
  }, [sessionId])

  /**
   * **순서는 화면이 정한다.** 서버는 `seq: 'desc' · take 50` 으로 준다. 받은 순서를 그대로 그리면
   * 방금 한 말이 맨 위에 선다. `seq` 로 정렬하면 어느 쪽이 오든 같다.
   */
  const ordered = useMemo(() => [...turns].sort((a, b) => a.seq - b.seq), [turns])
  /** 지금 도는 턴이 있는가 — 있으면 보내는 말은 «새 턴»이 아니라 «끼어들기»다. */
  const runningTurn = ordered.find((t) => t.state === 'running') ?? null
  const running = runningTurn !== null

  /**
   * 도는 동안만 «새 턴이 생겼는지»를 따라간다 — 한 번에 여덟 곳을 부르는 호출이라 간격을 넓게 둔다.
   * 실행(단계·답)은 아래 `useTurnRuns` 가 짧은 주기로 따라간다.
   */
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => void load(), 4000)
    return () => clearInterval(t)
  }, [running, load])

  /*
    도는 동안은 자주 본다 — 생각이 한 줄씩 자라는 것이 보여야 «흐른다»고 느낀다. 1.5초에 한 번이면
    글이 덩어리로 툭툭 나타난다. 끝나면 오른쪽 판(복원 지점·실행 중인 명령)도 새로 받는다.
  */
  const { runs, reload } = useTurnRuns(ordered, { interval: 700, onSettled: () => { void load(); onChanged() } })

  // 터미널 판을 보고 있는 동안은 출력이 흐르게 한다 — 오래 도는 명령은 턴이 끝난 뒤에도 돈다.
  const procLive = pane === 'terminal' && processes.some((x) => x.state === 'running')
  useEffect(() => {
    if (!procLive) return
    const t = setInterval(() => {
      void api.get<Process[]>(`/api/sessions/${sessionId}/processes`).then(setProcesses).catch(() => undefined)
    }, 2000)
    return () => clearInterval(t)
  }, [procLive, sessionId])

  const workPath = grants.find((g) => g.tier === 'work')?.path
  const broker = useBroker(workPath, context?.broker?.attached)

  /** 시작 화면에서 고른 승인 방식을 걸고 첫 턴을 보낸다. 한 번만. */
  const kicked = useRef(false)
  /** 시작 화면에서 넘어왔으면 입력 칸에 커서를 둔다 — 키보드만으로 이어서 답을 다루게. */
  const focusOnLoad = useRef(kickoff !== null)
  useEffect(() => {
    if (!kickoff || kicked.current) return
    kicked.current = true
    onKickoffDone()
    void (async () => {
      setBusy(true)
      try {
        if (kickoff.mode !== 'ask') await api.patch(`/api/sessions/${sessionId}`, MODE_PATCH[kickoff.mode])
        /*
          **앱이 이 폴더를 연 뒤에 보낸다.** 턴은 worker 가 곧바로 집는다 — 앱이 폴더를 열기 전에 집으면
          「앱이 이 세션의 승인 폴더를 열고 있지 않습니다」로 첫 턴이 실패한다. 못 열어도 보내기는 한다 —
          왜 안 되는지는 턴이 말한다.
        */
        const bridge = desktop()
        const token = getAccessToken()
        if (bridge && token) {
          const work = (await api.get<Grant[]>(`/api/sessions/${sessionId}/grants`).catch(() => [])).find((g) => g.tier === 'work')
          if (work) await bridge.startBroker(brokerBase(), token, work.path).catch(() => undefined)
        }
        await api.post(`/api/sessions/${sessionId}/turns`, { input: kickoff.input })
        await load()
        onChanged()
        scroll.toBottom()
      } catch (e) {
        setError(errorText(e))
        setInput(kickoff.input)
      } finally {
        setBusy(false)
      }
    })()
    // 첫 말은 한 번만 보낸다 — 나머지 의존은 이 세션 화면이 사는 동안 그대로다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kickoff])

  if (missing) return <MainMessage>세션을 찾을 수 없습니다.</MainMessage>
  if (!session) return <MainMessage>{error ?? '불러오는 중입니다.'}</MainMessage>

  const closed = !!session.closedAt
  const epicName = epicTitle ?? (session.epicId ? epics?.find((e) => e.id === session.epicId)?.title ?? null : null)

  /** 고칠 폴더가 없다 — 보내도 턴이 「승인된 폴더가 없습니다」로 실패한다. 보내기 전에 고르게 한다. */
  const needsFolder = grantsReady && !workPath && !closed

  /** 작업 폴더를 정한다 — 읽기 전용으로 승인해 둔 같은 폴더는 편집 가능으로 올린다. */
  const pickFolder = async (path: string) => {
    try {
      const same = grants.find((g) => sameFolder(g.path, path))
      if (same) await api.patch(`/api/grants/${same.id}`, { mode: 'write' })
      else await api.post(`/api/sessions/${sessionId}/grants`, { path, mode: 'write', tier: 'work' })
      setError(null)
      await load()
    } catch (e) { setError(errorText(e)) }
  }

  const send = async () => {
    if (!input.trim() || busy || closed || offline || needsFolder) return
    setBusy(true); setError(null)
    try {
      // 도는 중이면 새 턴이 아니라 **끼어들기**로 간다. 서버가 알려 주므로 화면은 그 사실을 옮긴다.
      const r = await api.post<{ steered?: boolean; note?: string }>(
        `/api/sessions/${sessionId}/turns`, { input: input.trim() },
      )
      setInput('')
      if (r.steered) setInfo(r.note ?? '다음 판단부터 반영됩니다.')
      await load()
      onChanged() // 목록의 «도는 중» 표식도 바로 켜지게
      scroll.toBottom()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const patchSession = async (body: Partial<Session>) => {
    try {
      await api.patch(`/api/sessions/${sessionId}`, body)
      await load(); onChanged()
    } catch (e) {
      setError(errorText(e))
    }
  }

  /**
   * **둘은 다른 일이다.** «탐색 중지»(턴 상태 줄)는 갈래 조사만 접고 턴은 계속 돈다.
   * «멈춤»은 턴을 끝낸다 — 실행이 죽은 채 `running` 으로 굳은 턴도 여기서 끝낸다.
   */
  const stop = async () => {
    if (!runningTurn) return
    setStopping(true)
    try { await api.post(`/api/sessions/${sessionId}/turns/${runningTurn.id}/cancel`, {}); await load(); onChanged() }
    catch (e) { setError(errorText(e)) }
    finally { setStopping(false) }
  }

  /** 작업 사본에서 나온다 — 가져오기(내 폴더로) · 버리기 · 남겨두기. AI 가 정하지 않는다. */
  const exitWorktree = async (action: 'apply' | 'discard' | 'keep') => {
    try {
      const r = await api.post<{ done: string[] }>(`/api/sessions/${sessionId}/worktree/exit`, { action })
      setInfo(r.done.join(', '))
      await load()
    } catch (e) { setError(errorText(e)) }
  }

  const openAccess = () => { setInfoView('access'); setPane('info') }
  const showEdit = (id: string) => { setFocusEdit((cur) => ({ id, n: (cur?.n ?? 0) + 1 })); setPane('changes') }

  // 반영을 기다리는 편집 — 이 세션의 모든 턴에서 모은다.
  const pendingEdits: PendingEdit[] = ordered.flatMap((t) => {
    const r = t.runId ? runs[t.runId] : undefined
    return r
      ? r.artifacts
        .filter((a) => a.kind === 'edit' && !a.accepted && (a.payload as { declined?: unknown } | null)?.declined !== true)
        .map((a) => ({ turnId: t.id, runId: r.id, artifact: a }))
      : []
  })
  const applyEdit = async (e: PendingEdit) => {
    try {
      await api.post(`/api/turns/${e.turnId}/edits/${e.artifact.id}/apply`, { excludeLines: [] })
      void reload(e.runId)
      void load()
    } catch (err) { setError(errorText(err)) }
  }

  const branch = session.worktreeBranch ?? (git?.reachable ? git.branch : null)
  const paneLabel = PANES.find((p) => p.id === pane)?.label ?? ''

  return (
    <SessionLayout
      head={(
        <SessionHead
          title={session.title || '제목 없는 세션'}
          closed={closed}
          onRename={(next) => patchSession({ title: next })}
          chips={(
            <>
              {epicName && session.epicId && <HeadChip href={`#/epics?epic=${session.epicId}`}>{epicName}</HeadChip>}
              {workPath && (
                <HeadChip
                  mono={!isServerWorkspace(workPath)} onClick={openAccess} tone={broker.on ? undefined : 'warning'}
                  title={broker.on ? (isServerWorkspace(workPath) ? undefined : workPath) : broker.reason ?? undefined}
                >
                  {!broker.on && <Icon paths={icons.warning} size={11} className="flex-none" />}
                  <span className="truncate">{isServerWorkspace(workPath) ? SERVER_WORKSPACE_LABEL : workPath}</span>
                </HeadChip>
              )}
              {/* 폴더가 없을 때도 들어가는 길은 있어야 한다 — 칩이 없으면 정보 판을 열고 한 번 더 눌러야 했다 */}
              {needsFolder && (
                <HeadChip onClick={openAccess} tone="warning">
                  <Icon paths={icons.warning} size={11} className="flex-none" />
                  작업 폴더 없음
                </HeadChip>
              )}
              {/* 격리 트리에서 일하는 중이면 칩이 메뉴다 — 작업 사본을 내 폴더로 가져오거나 버리거나 남겨 둔다 */}
              {session.worktreeBranch
                ? (
                  <MenuButton
                    button={<span className="truncate font-mono">{session.worktreeBranch}</span>}
                    buttonClassName="inline-flex min-w-0 max-w-[14rem] items-center gap-1 rounded-sm border border-line-mid bg-inset px-2 py-0.5 text-caption text-ink-secondary hover:text-foreground"
                    items={[
                      { key: 'apply', label: '가져오기', onSelect: () => exitWorktree('apply') },
                      { key: 'discard', label: '버리기', onSelect: () => exitWorktree('discard') },
                      { key: 'keep', label: '남겨두기', onSelect: () => exitWorktree('keep') },
                    ]}
                  />
                )
                : branch && <HeadChip mono>{branch}</HeadChip>}
            </>
          )}
          toggles={<PaneToggles panes={PANES} open={pane} onToggle={setPane} />}
          menu={(
            <MenuButton
              label="세션 메뉴"
              button={<span aria-hidden="true">⋯</span>}
              items={[
                // 세션은 개인 소유다 — 다음 사람에게 넘길 것은 이슈의 코멘트로 내놓는다(R-143). 닫힌 세션에서도 남긴다
                { key: 'handoff', label: '인계 남기기', onSelect: () => setHandoff(true) },
                ...(closed ? [] : [{
                  key: 'close',
                  label: '세션 닫기',
                  onSelect: async () => {
                    try { await api.post(`/api/sessions/${sessionId}/close`, {}); await load(); onChanged() }
                    catch (e) { setError(errorText(e)) }
                  },
                }]),
              ]}
            />
          )}
        />
      )}
      notices={(
        <>
          {/*
            폴더 승인이 자동으로 따라온 것을 **조용히 넘기지 않는다.** 승인은 사람이 하는 일인데
            이어받기는 서버가 한다 — 어느 폴더가 열려 있는지 모른 채 에이전트를 돌리게 두지 않는다.
          */}
          {/*
            **자동으로 세우고 묶은 것을 말한다.** 이슈·에픽은 팀이 보는 것이다 — 사람이 모르는 사이에 생기면
            보드에 «누가 만든 건지 모르는 줄» 이 선다. 틀렸으면 입력 아래 «지금 이 이슈» 에서 바꾼다.
          */}
          {placed && (
            <NoticeLine tone="info" actions={<LineButton onClick={onPlacedDone}>닫기</LineButton>}>
              {placed.issue.created ? '이슈를 만들었습니다. ' : '하던 이슈에 이어서 합니다. '}
              <a href={`#/issue?key=${placed.issue.key}`} className="font-mono text-mono-sm text-accent-on-surface underline-offset-2 hover:underline">{placed.issue.key}</a>
              {' '}{placed.issue.title}
              {', '}
              {placed.epic.created ? '새 에픽 ' : '에픽 '}
              <a href={`#/epics?epic=${placed.epic.id}`} className="text-accent-on-surface underline-offset-2 hover:underline">{placed.epic.title}</a>
            </NoticeLine>
          )}
          {inherited && (
            <NoticeLine
              tone="info"
              actions={(
                <>
                  <LineButton onClick={() => { onInheritedDone(); openAccess() }}>바꾸기</LineButton>
                  <LineButton onClick={onInheritedDone}>닫기</LineButton>
                </>
              )}
            >
              앞 세션의 폴더를 그대로 이어받았습니다.{' '}
              {inherited.map((p) => <code key={p} className="mr-2 font-mono text-mono-sm">{p}</code>)}
            </NoticeLine>
          )}
          {info && <NoticeLine tone="info" actions={<LineButton onClick={() => setInfo(null)}>닫기</LineButton>}>{info}</NoticeLine>}
          {error && <NoticeLine tone="error" actions={<LineButton onClick={() => setError(null)}>닫기</LineButton>}>{error}</NoticeLine>}
          {handoff && (
            <HandoffDialog
              sessionId={sessionId}
              onClose={() => setHandoff(false)}
              onPosted={(key) => { setHandoff(false); setInfo(`${key} 에 인계를 남겼습니다.`) }}
            />
          )}
        </>
      )}
      body={(
        <ConversationScroll scroll={scroll} jump={ordered.length > 0}>
          {/* 이어가기 — 지난 세션이 스스로 남긴 것이 있을 때만. «지난번에 어디까지 했는지»다. */}
          {progress?.hasProgress && ordered.length === 0 && !resumeDismissed && (
            <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-accent-bar bg-accent-surface px-3 py-2.5">
              <Icon paths={icons.info} size={15} className="mt-0.5 flex-none text-accent" />
              <div className="min-w-0 flex-1">
                <p className="m-0 text-body-sm text-foreground">이전 세션에 진행 중인 작업이 있습니다.</p>
                <p className="m-0 mt-0.5 line-clamp-2 text-label text-ink-secondary">
                  {progress.content.split('\n').filter((l) => l.trim() && !l.startsWith('#')).slice(0, 2).join(', ')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => { setInput(`이전 진행 상황을 이어서 계속해 줘.\n\n${progress.content.slice(0, 2000)}`); setResumeDismissed(true) }}
                className="flex-none rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover"
              >
                이어가기
              </button>
              <button
                type="button"
                onClick={() => setResumeDismissed(true)}
                className="flex-none rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset"
              >
                새로 시작
              </button>
            </div>
          )}
          {ordered.length === 0
            ? <p className="m-0 text-body-sm text-ink-secondary">무엇을 할지 입력하세요.</p>
            : (
              <ul className="m-0 flex list-none flex-col gap-6 p-0">
                {ordered.map((t) => (
                  <TurnBlock
                    key={t.id}
                    turn={t}
                    run={t.runId ? runs[t.runId] : undefined}
                    onChanged={() => { if (t.runId) void reload(t.runId); void load() }}
                    onShowEdit={showEdit}
                  />
                ))}
              </ul>
            )}
        </ConversationScroll>
      )}
      composer={(
        <Composer
          autoFocus={focusOnLoad.current}
          value={input}
          onChange={setInput}
          onSubmit={() => void send()}
          disabled={closed || offline}
          placeholder={closed ? '닫힌 세션입니다.' : running ? '진행 중인 작업에 지시를 추가합니다' : '무엇을 할지 입력하세요. / 로 스킬'}
          slash={slash}
          band={(
            <>
              {/* 폴더가 없으면 **보내기 전에** 여기서 고른다 — 보내고 실패한 뒤에야 알게 두지 않는다 */}
              {needsFolder && (
                <div className="mb-2 flex flex-wrap items-center gap-2 rounded-sm border border-warning/40 bg-warning-surface px-2 py-1.5">
                  <Icon paths={icons.warning} size={12} className="flex-none text-warning" />
                  <span className="text-caption text-foreground">AI가 읽고 고칠 작업 폴더를 먼저 선택하세요.</span>
                  {/* 좁으면 아래 줄로 내려간다 — 경로를 적는 칸이 몇 글자로 눌리지 않게 */}
                  <span className="flex min-w-[16rem] flex-1 justify-end">
                    <FolderField compact value="" onPick={pickFolder} disabled={offline} />
                  </span>
                </div>
              )}
              {/* 묻지 않고 나가는 중이라는 것을 **늘 보이게** 둔다 — 켜 놓은 것을 잊으면 되돌릴 수 없는 명령도 그냥 나간다 */}
              {modeOf(session) === 'bypass' && (
                <p className="m-0 mb-2 flex items-center gap-2 rounded-sm border border-danger bg-danger-surface px-2 py-1 text-caption text-danger">
                  <Icon paths={icons.warning} size={12} className="flex-none" />
                  권한 무시 모드: 파일 쓰기, 명령, MCP 호출을 묻지 않고 실행합니다.
                </p>
              )}
              {session.planMode && (
                <p className="m-0 mb-2 flex items-center gap-2 rounded-sm border border-dashed border-ai-border bg-ai-surface px-2 py-1 text-caption text-ai">
                  <Icon paths={icons.lock} size={12} className="flex-none" />
                  계획 모드: 읽기만 합니다. 고치거나 실행하지 않습니다.
                </p>
              )}
            </>
          )}
          left={(
            <>
              <ModePicker mode={modeOf(session)} onPick={(m) => patchSession(MODE_PATCH[m])} disabled={closed || offline} />
              <IssuePicker session={session} offline={offline || closed} onPatch={patchSession} />
            </>
          )}
          right={(
            <>
              <ComposerButton
                kind={running ? 'outline' : 'primary'}
                onClick={() => void send()}
                disabled={closed || offline || busy || !input.trim() || needsFolder}
              >
                {busy ? '전송 중' : running ? '지시 추가' : '보내기'}
              </ComposerButton>
              {running && (
                <ComposerButton kind="danger" onClick={() => void stop()} disabled={stopping}>멈춤</ComposerButton>
              )}
            </>
          )}
          hint={<>엔터로 보냅니다. 줄바꿈은 Shift+Enter{running && ', 실행 중에는 다음 도구 호출 시점에 전달됩니다'}</>}
        />
      )}
      pane={pane && (
        <SidePane
          label={paneLabel}
          widthClass={WIDE_PANES.has(pane) ? 'w-[48rem]' : 'w-[22.5rem]'}
          flush={WIDE_PANES.has(pane)}
          actions={pane === 'info' && infoView === 'access' && (
            <button
              type="button"
              onClick={() => setInfoView('summary')}
              className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset"
            >
              뒤로
            </button>
          )}
        >
          {pane === 'changes' && (
            <ChangesPane
              sessionId={sessionId}
              edits={pendingEdits}
              focus={focusEdit}
              checkpoints={checkpoints}
              git={git}
              offline={offline}
              onApply={applyEdit}
              onChanged={() => void load()}
            />
          )}
          {pane === 'files' && <FilesPane sessionId={sessionId} />}
          {pane === 'browser' && <BrowserPane />}
          {pane === 'terminal' && (
            <TerminalPane sessionId={sessionId} processes={processes} offline={offline} onChanged={() => void load()} onError={setError} />
          )}
          {pane === 'info' && (infoView === 'access'
            ? <AccessPane sessionId={sessionId} grants={grants} offline={offline} onChanged={() => void load()} />
            : (
              <InfoPane
                session={session}
                broker={broker}
                context={context}
                index={index}
                grants={grants}
                offline={offline}
                onManageAccess={() => setInfoView('access')}
                onChanged={() => void load()}
              />
            ))}
        </SidePane>
      )}
    />
  )
}

// ────────────────────────── 턴 한 개 ──────────────────────────

function TurnBlock({
  turn, run, onChanged, onShowEdit,
}: {
  turn: Turn
  run: RunDetail | undefined
  onChanged: () => void
  onShowEdit: (artifactId: string) => void
}) {
  const [err, setErr] = useState<string | null>(null)
  /**
   * 카드를 눌렀다가 막힌 사유 — **그 카드 바로 아래에** 둔다. 턴 맨 위에 두면 긴 턴에서는 화면 밖이라
   * 「눌렀는데 아무 일도 없다」로 보인다.
   */
  const [cardErr, setCardErr] = useState<{ id: string; text: string } | null>(null)
  /** 사람이 이 턴의 갈래 조사를 접었는가 — 서버가 받은 즉시 버튼이 그렇게 보인다. */
  const [probesOff, setProbesOff] = useState(false)

  const done = run != null && run.state !== 'running' && run.state !== 'queued'
  /*
    **도는 동안은 단계를 펴 둔다.** 접혀 있으면 AI 가 지금 무엇을 하는지가 한 번 눌러야 보인다 — 사람은 그동안
    «돌고는 있나» 를 알 길이 없었다. 끝나면 접는다. 사람이 한 번이라도 손댄 뒤에는 그 선택을 따른다.
  */
  const [stepsPicked, setStepsPicked] = useState<boolean | null>(null)
  const stepsOpen = stepsPicked ?? !done
  /*
    **턴이 끝난 직후 한 번 더 읽는다.** 이슈에 남길 것(완료 조건 · 코멘트 · 상태 이동)은 서버가 턴이 끝난 «뒤» 에
    반영한다 — 끝났다는 소식과 반영 사이에 틈이 있어, 그대로 두면 이미 반영된 카드에 단추가 남아 보인다.
  */
  const sharedLeft = done && (run?.artifacts ?? []).some((a) => !a.accepted && SHARED_KINDS.has(a.kind))
  useEffect(() => {
    if (!sharedLeft) return
    const t = setTimeout(onChanged, 2500)
    return () => clearTimeout(t)
    // 남은 카드가 생긴 순간에 한 번만 — onChanged 는 매 렌더 새로 온다(규칙이 막아 남은 카드로 되풀이하지 않는다)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedLeft])
  /*
    멈춘 턴은 턴 상태(`cancelled`)로 말한다 — 서버는 멈춘 턴의 실행을 «실패» 로 닫고 이유에 기계 값 `cancelled` 를
    적는다. 실행 상태를 그대로 그리면 «실패 — cancelled» 가 된다. **이유는 실패에만** 붙인다(문서 세션과 같은 규칙).
  */
  const state = turn.state === 'cancelled' ? 'cancelled' : run?.state ?? turn.state
  // 기록 이름(`llm_format` 등)은 사람 말로 — 표에 없으면 원문 그대로(contracts `runReasonLabel`)
  const reason = state === 'failed' && run?.terminalReason ? runReasonLabel(run.terminalReason) : null
  const took = run?.startedAt && (!done || (run.endedAt && Date.parse(run.endedAt) - Date.parse(run.startedAt) >= 1000))

  return (
    <li>
      {/* 내가 한 말은 **면을 가진 덩어리**로 둔다 — 길게 스크롤해도 어디서부터 누구 말인지 보인다. */}
      <div className="flex justify-end">
        <p className="m-0 max-w-[85%] whitespace-pre-wrap rounded-xl rounded-tr-sm border border-line bg-inset px-3 py-2 text-body text-foreground">
          {turn.input}
        </p>
      </div>

      <div className="mt-3 flex flex-col gap-2">
        {err && <p className="m-0 text-body-sm text-danger">{err}</p>}

        <div className="flex flex-wrap items-center gap-2 text-caption text-ink-muted">
          <RunTag state={state} />
          {reason && <span className="text-body-sm text-warning">{reason}</span>}
          {/* 얼마나 붙잡고 있는지 — 「몇 분이나 물고 있는 건지 모르겠다」는 여기서 답한다 */}
          {took && run?.startedAt && (
            <span>이 턴에 걸린 시간: <Elapsed from={run.startedAt} to={done ? run.endedAt ?? null : null} live={!done} inline /></span>
          )}
          {/*
            누른 것은 **바로** 보여야 한다. 루프는 다음 도구 호출 경계에서 접는데, 그때까지 버튼이 멀쩡히
            눌리는 모습이면 사람은 또 누른다 — 서버가 받았다는 것만이라도 즉시 말한다.
          */}
          {run && !done && (
            <button
              type="button"
              onClick={async () => {
                try { await api.post(`/api/turns/${turn.id}/probes/stop`, {}); setProbesOff(true); onChanged() }
                catch (e) { setErr(errorText(e)) }
              }}
              disabled={probesOff}
              className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:cursor-not-allowed disabled:opacity-50"
            >
              {probesOff ? '탐색 접음' : '탐색 중지'}
            </button>
          )}
        </div>

        {/*
          무엇을 알아보고 있었는지와 카드를 **일어난 순서대로** 그린다. 전에는 단계를 한 상자에 모으고 카드를 전부 그 아래에
          두어서, 생각하고 명령을 내고 그 결과를 보고 또 생각한 흐름이 화면에서는 «생각 전부, 그다음 명령 전부» 로 보였다
          (2026-11-20 — 「왜 실행한 명령이 밑에 뜨고 그 위에서 작업을 해」). 단계를 접으면 카드만 순서대로 남는다.
        */}
        {run && run.steps.length > 0 && (
          <StepsToggle count={run.steps.length} open={stepsOpen} onToggle={() => setStepsPicked(!stepsOpen)} />
        )}
        {run && timelineOf(run, stepsOpen).map((part) => (
          part.kind === 'steps'
            ? <StepRows key={`s-${part.steps[0]!.id}`} steps={part.steps} />
            : (
              <Fragment key={part.artifact.id}>
                <ArtifactBlock
                  turnId={turn.id} artifact={part.artifact} live={!done}
                  onChanged={() => { setCardErr((cur) => (cur?.id === part.artifact.id ? null : cur)); onChanged() }}
                  onError={(m) => setCardErr({ id: part.artifact.id, text: m })}
                  onShowEdit={onShowEdit}
                />
                {cardErr?.id === part.artifact.id && <p role="alert" className="m-0 text-body-sm text-danger">{cardErr.text}</p>}
              </Fragment>
            )
        ))}

        <TurnFoot state={state} reason={reason} run={run} done={done} />
      </div>
    </li>
  )
}

/** 이 턴에서 실제로 한 일 — 카드에서 센다. 서버가 따로 주는 값이 아니다. */
function workDone(artifacts: RunDetail['artifacts']) {
  const w = { commands: 0, failed: 0, edits: 0, waiting: 0 }
  for (const a of artifacts) {
    const p = (a.payload ?? {}) as Record<string, unknown>
    const card = a.kind === 'command' || a.kind === 'edit' || a.kind === 'mcp_call' || a.kind === 'process'
    if (card && !a.accepted && !p.declined) w.waiting += 1
    if (!a.accepted) continue
    if (a.kind === 'edit') w.edits += 1
    if (a.kind === 'command') {
      w.commands += 1
      const code = ((p.result ?? p) as { exitCode?: unknown }).exitCode
      if (typeof code === 'number' && code !== 0) w.failed += 1
    }
  }
  return w
}

/**
 * **턴의 끝 줄** — 이 턴이 지금 도는지, 끝났는지, 실패했는지를 턴 «맨 아래» 에서 말한다.
 *
 * 상태 줄은 턴 맨 위에 있다. 카드가 서너 장만 서도 화면 밖이라, 사람은 마지막 카드 아래의 빈자리를 보며
 * «아직 도는 건가» 를 묻게 된다(실제로 끝난 턴에 「아직?」 이라고 물었다). 눈이 있는 자리에 한 번 더 말한다.
 */
function TurnFoot({ state, reason, run, done }: { state: string; reason: string | null; run: RunDetail | undefined; done: boolean }) {
  if (!run) return null
  if (!done) {
    const now = [...run.steps].reverse().find((st) => st.state === 'running')
    // 답이 흘러나오기 시작했으면 «생각하는 중» 이 아니라 «쓰는 중» 이다(단계는 답이 끝날 때까지 진행 중으로 남는다)
    const writing = run.artifacts.some((a) => a.kind === 'answer')
    return (
      <p className="m-0 flex items-center gap-2 rounded-md border border-running/30 bg-running-surface px-2.5 py-1.5 text-body-sm text-running" aria-live="polite">
        <span className="inline-block size-2 flex-none animate-pulse rounded-full bg-current" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{writing ? '답을 쓰고 있습니다.' : now ? `지금 하는 일: ${now.label}` : 'AI 가 다음에 할 일을 정하고 있습니다.'}</span>
        {now?.startedAt && <Elapsed from={now.startedAt} to={null} live inline />}
      </p>
    )
  }
  const w = workDone(run.artifacts)
  const did = [
    w.commands > 0 ? `명령 ${w.commands}개 실행${w.failed > 0 ? `, 그중 ${w.failed}개 실패` : ''}` : '',
    w.edits > 0 ? `파일 변경 ${w.edits}건 반영` : '',
  ].filter(Boolean).join(', ')
  if (state === 'failed') {
    return (
      <div role="alert" className="rounded-md border border-danger bg-danger-surface px-2.5 py-2 text-body-sm text-danger">
        <p className="m-0 font-semibold">이 턴은 실패로 끝났습니다. 답을 내지 못했습니다.</p>
        {reason && <p className="m-0 mt-0.5">{reason}</p>}
        {did && <p className="m-0 mt-0.5 text-ink-secondary">끝나기 전에 한 일: {did}</p>}
      </div>
    )
  }
  if (state === 'cancelled') {
    return <p className="m-0 rounded-md border border-line bg-inset px-2.5 py-1.5 text-body-sm text-ink-secondary">이 턴은 멈췄습니다.{did && ` 멈추기 전에 한 일: ${did}`}</p>
  }
  return (
    <p className="m-0 rounded-md border border-line bg-inset px-2.5 py-1.5 text-body-sm text-ink-secondary">
      {w.waiting > 0
        ? `이 턴은 끝났습니다. 카드 ${w.waiting}장이 승인을 기다립니다.`
        : '이 턴은 끝났습니다. 지금 도는 일이 없습니다.'}
      {did && ` 한 일: ${did}`}
    </p>
  )
}

/** 단계와 카드를 일어난 순서로 엮은 한 토막 — 이어진 단계들은 한 상자로 묶는다. */
type TimelinePart =
  | { kind: 'steps'; steps: RunDetail['steps'] }
  | { kind: 'artifact'; artifact: RunArtifact }

/** 카드가 그대로 보여 주는 단계 — 바로 뒤에 그 카드가 서면 줄을 또 그리지 않는다. */
const CARD_STEP = /^(명령 제안|프로세스 시작 제안|파일 편집 제안|부분 수정 제안|파일 쓰기 제안): /

/**
 * 단계와 카드를 **일어난 순서대로** 엮는다.
 *
 * 단계는 시작한 때, 카드는 생긴 때로 줄 세운다(같은 때면 단계가 먼저 — 「명령 제안」 단계가 선 뒤에 그 카드가 선다).
 * 단계를 접었으면 카드만 남는다. 서버가 카드의 때를 주지 않으면(옛 서버) 전처럼 단계 전부 뒤에 카드를 둔다.
 */
function timelineOf(run: RunDetail, withSteps: boolean): TimelinePart[] {
  const timed = run.artifacts.every((a) => !!a.createdAt)
  type Item = { at: number; order: number; step?: RunDetail['steps'][number]; artifact?: RunArtifact }
  const items: Item[] = []
  if (withSteps) {
    run.steps.forEach((st, i) => items.push({ at: timed && st.startedAt ? Date.parse(st.startedAt) : 0, order: i, step: st }))
  }
  run.artifacts.forEach((a, i) => items.push({
    at: timed ? Date.parse(a.createdAt!) : Number.MAX_SAFE_INTEGER, order: run.steps.length + i, artifact: a,
  }))
  items.sort((x, y) => x.at - y.at || Number(!!x.artifact) - Number(!!y.artifact) || x.order - y.order)

  const parts: TimelinePart[] = []
  items.forEach((item, i) => {
    if (item.artifact) { parts.push({ kind: 'artifact', artifact: item.artifact }); return }
    const st = item.step!
    // 바로 뒤에 그 카드가 서는 제안 단계는 건너뛴다 — 카드가 같은 것을 더 자세히 보여 준다
    if (timed && CARD_STEP.test(st.label) && items[i + 1]?.artifact) return
    const last = parts[parts.length - 1]
    if (last?.kind === 'steps') last.steps.push(st)
    else parts.push({ kind: 'steps', steps: [st] })
  })
  return parts
}

/** 살펴본 것 — 접고 펴는 단추. 편 것은 폴링이 다시 접지 않는다(상태는 턴이 들고 있다). */
function StepsToggle({ count, open, onToggle }: { count: number; open: boolean; onToggle: () => void }) {
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
      >
        <Icon paths={icons.chevronRight} size={11} className={cn('flex-none', open && 'rotate-90')} />
        살펴본 것 {count}단계
      </button>
    </div>
  )
}

/** 이어진 단계들 한 상자 — 단계가 한 줄씩. */
function StepRows({ steps }: { steps: RunDetail['steps'] }) {
  return (
    <ol className="m-0 list-none rounded-lg border border-line p-0">
      {steps.map((s) => (
        <li key={s.id} className="border-b border-line px-2.5 py-1.5 text-body-sm last:border-b-0">
          <div className="flex items-start gap-2">
            <span className="w-4 flex-none font-mono text-mono-sm text-ink-secondary">{s.seq}</span>
            <span className="flex-1 text-foreground">{s.label}</span>
            {/* 어느 단계가 오래 걸렸는지 — 「몇 분이나 물고 있나」에 답하는 자리 */}
            {s.startedAt && <Elapsed from={s.startedAt} to={s.endedAt ?? null} live={s.state === 'running'} />}
            <span className="flex-none text-label text-ink-secondary">{STEP_STATE_LABEL[s.state] ?? s.state}</span>
          </div>
          {s.kind === 'think' && <Think detail={s.detail} running={s.state === 'running'} />}
          {s.kind === 'note' && <DocReport detail={s.detail} />}
        </li>
      ))}
    </ol>
  )
}

/**
 * **모델이 답하기 전에 한 생각.** 추론 모델은 첫 도구 호출까지 수십 초를 쓰는데, 이게 없으면 그동안
 * 멈춘 턴과 생각하는 턴이 화면에서 똑같이 생겼다. 사람이 위로 올려 읽고 있으면 끝을 따라가지 않는다.
 */
function Think({ detail, running }: { detail: unknown; running: boolean }) {
  const text = String((detail as { text?: unknown } | null)?.text ?? '')
  const box = useRef<HTMLDivElement | null>(null)
  const stick = useRef(true)

  useEffect(() => {
    const el = box.current
    if (!el || !running || !stick.current) return
    el.scrollTop = el.scrollHeight
  }, [text, running])

  if (!text.trim()) {
    return <p className="m-0 mt-1 pl-6 text-label text-ink-secondary">…</p>
  }

  return (
    <div
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
      }}
      className="mt-1 max-h-44 overflow-y-auto whitespace-pre-wrap break-words border-l-2 border-line pl-2.5 font-mono text-mono-sm leading-relaxed text-ink-secondary"
    >
      {text}
    </div>
  )
}

/**
 * 이슈에 남길 것(완료 조건 · 코멘트 · 상태 이동)의 한 줄 — **턴이 끝나면 저절로 반영된다.**
 * 끝났는데도 카드가 남아 있으면 규칙이 막은 것이다(예: 완료 조건이 다 안 켜져 옮길 수 없다) — 그때만 사람이 누른다.
 */
function SharedHint({ live }: { live: boolean }) {
  return (
    <p className="m-0 mt-1.5 text-label text-ink-secondary">
      {live ? '턴이 끝나면 자동으로 반영됩니다.' : '자동으로 반영하지 못했습니다. 이슈를 확인한 뒤 직접 반영하세요.'}
    </p>
  )
}

/**
 * 산출물 한 개. **종류마다 물어야 할 것이 다르다** — 계획은 사람이 누르고(자동 승인 면역), 편집은
 * 줄 단위로 뺄 수 있고, 되돌릴 수 없는 명령은 자동 승인이 켜져 있어도 사람이 누른다.
 * 받은 것을 통째로 그리지 않는다 — 종류 이름이나 JSON 을 사람 앞에 내놓지 않는다.
 */
function ArtifactBlock({
  turnId, artifact, live, onChanged, onError, onShowEdit,
}: {
  turnId: string
  artifact: RunArtifact
  /** 이 턴이 아직 도는가 — 「멈춰」류 버튼은 도는 동안에만 뜻이 있다. */
  live: boolean
  onChanged: () => void
  onError: (m: string) => void
  onShowEdit: (artifactId: string) => void
}) {
  const p = artifact.payload as Record<string, any>
  /** 사람이 검증을 접었는가 — 누른 것이 바로 보이게. 턴 상태 줄의 «탐색 중지»와 같은 규칙이다. */
  const [verifyOff, setVerifyOff] = useState(false)

  const call = async (path: string, body?: unknown) => {
    try { await api.post(path, body ?? {}); onChanged() }
    catch (e) { onError(errorText(e)) }
  }

  /*
    **모델이 최종적으로 한 말은 상자에 넣지 않는다.** 답은 승인 대상이 아니다 — 이 턴의 본문이다.
    아직 쓰이는 중이면 «복사»를 감춘다 — 반만 쓰인 글을 복사해 가면 그건 답이 아니다.
  */
  if (artifact.kind === 'answer') {
    const text = String(p.text ?? '').trim()
    if (!text) return null
    const writing = p.streaming === true
    return (
      <section className="group/answer">
        <Markdown text={text} size="md" />
        {writing
          ? (
            <p className="m-0 mt-1 flex items-center gap-1.5 text-label text-ink-secondary">
              <span className="size-1.5 animate-pulse rounded-full bg-accent" aria-hidden="true" />
              쓰는 중
            </p>
          )
          : (
            <div className="mt-2 flex items-center gap-2">
              <CopyButton text={text} label="답 복사" />
              {artifact.grounds.length > 0 && (
                <span className="text-label text-ink-secondary">근거 {artifact.grounds.length}건</span>
              )}
            </div>
          )}
      </section>
    )
  }

  /** 대화 안 안내 — 산출물 글 그대로. 원문 JSON 이 아니라 글로 보인다. */
  if (artifact.kind === 'note') {
    const text = String(p.text ?? '').trim()
    if (!text) return null
    return (
      <div className="flex items-start gap-2 rounded-md border border-line bg-inset px-3 py-2">
        <Icon paths={icons.info} size={13} className="mt-1 flex-none text-ink-secondary" />
        <Markdown text={text} size="sm" className="min-w-0 flex-1" />
      </div>
    )
  }

  /**
   * 완료 조건 대조 — **이슈의 체크박스를 대신 켜 주겠다는 제안.** 항목마다 «왜 그렇게 봤는지»가
   * 반드시 붙는다(접지 않는다). 켜지는 것은 «만족»뿐이다. «판단 불가»는 **남은 일**이다.
   */
  if (artifact.kind === 'dod_check') {
    const items: Array<{ id: string; text: string; verdict: 'met' | 'unmet' | 'unknown'; why: string }> = p.items ?? []
    if (items.length === 0) return null
    const met = items.filter((i) => i.verdict === 'met')
    return (
      <section className="rounded-lg border border-line bg-panel p-3">
        <div className="flex items-center gap-2">
          <span className="text-body-sm font-semibold text-foreground">완료 조건</span>
          <a href={`#/issue?key=${p.issueKey}`} className="font-mono text-mono-sm text-ink-secondary no-underline hover:underline">
            {p.issueKey}
          </a>
          <div className="flex-1" />
          <span className="font-mono text-mono-sm text-ink-secondary">{met.length} / {items.length}</span>
        </div>

        <ul className="m-0 mt-2 list-none p-0">
          {items.map((it) => (
            <li key={it.id} className="border-b border-line py-1.5 last:border-b-0">
              <div className="flex items-start gap-2 text-body-sm">
                {/* 상태를 색만으로 말하지 않는다 — 형태와 글자가 같이 간다 */}
                <span
                  className={cn(
                    'mt-0.5 flex size-4 flex-none items-center justify-center rounded-sm',
                    it.verdict === 'met' ? 'bg-success-surface text-success'
                    : it.verdict === 'unmet' ? 'border border-line text-ink-secondary'
                    : 'border border-dashed border-line-strong text-ink-secondary',
                  )}
                  aria-hidden="true"
                >
                  {it.verdict === 'met' ? <Icon paths={icons.check} size={10} /> : it.verdict === 'unknown' ? '?' : ''}
                </span>
                <span className="min-w-0 flex-1 text-foreground">{it.text}</span>
              </div>
              {it.why && (
                <p className="m-0 ml-6 mt-0.5 text-label text-ink-secondary">
                  {it.verdict === 'met' ? '← ' : '→ '}{it.why}
                </p>
              )}
            </li>
          ))}
        </ul>

        {artifact.accepted
          ? <p className="m-0 mt-2 text-label text-ink-secondary">이슈에 반영했습니다.</p>
          : met.length > 0
            ? (
              <button
                type="button"
                onClick={() => void call(`/api/turns/${turnId}/dod/apply`, { artifactId: artifact.id, ids: met.map((i) => i.id) })}
                className="mt-3 rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover"
              >
                체크 {met.length}개 켜기
              </button>
            )
            : <p className="m-0 mt-2 text-label text-ink-secondary">켤 수 있는 항목이 없습니다.</p>}

        {!artifact.accepted && met.length > 0 && <SharedHint live={live} />}
      </section>
    )
  }

  /**
   * 이슈에 남길 코멘트 — **제안**이다. 세션 안에서 한 말은 세션 밖에서 안 보인다.
   * 본문을 접지 않는다. 접으면 사람은 안 펴고 누른다 — 그러면 확인이 아니라 통과다.
   */
  if (artifact.kind === 'issue_comment') {
    const body = String(p.body ?? '').trim()
    if (!body) return null
    return (
      <section className="rounded-lg border border-line bg-panel p-3">
        <div className="flex items-center gap-2">
          <span className="text-body-sm font-semibold text-foreground">이슈에 남길 말</span>
          <a href={`#/issue?key=${p.issueKey}`} className="font-mono text-mono-sm text-ink-secondary no-underline hover:underline">
            {p.issueKey}
          </a>
        </div>

        <p className="m-0 mt-2 whitespace-pre-wrap text-body-sm text-foreground">{body}</p>

        {artifact.accepted
          ? <p className="m-0 mt-2 text-label text-ink-secondary">이슈에 남겼습니다.</p>
          : (
            <button
              type="button"
              onClick={() => void call(`/api/turns/${turnId}/comments/${artifact.id}/apply`)}
              className="mt-3 rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover"
            >
              이슈에 남기기
            </button>
          )}

        {!artifact.accepted && <SharedHint live={live} />}
      </section>
    )
  }

  /**
   * 상태 이동 — **제안**이다. 보드는 팀이 보는 화면이라 카드가 저절로 옮겨 다니면 안 된다.
   * 근거를 접지 않는다. 상태 이름은 서버가 준 그대로(프로젝트가 소유한다).
   */
  if (artifact.kind === 'issue_transition') {
    return (
      <section className="rounded-lg border border-line bg-panel p-3">
        <div className="flex items-center gap-2">
          <span className="text-body-sm font-semibold text-foreground">상태 이동</span>
          <a href={`#/issue?key=${p.issueKey}`} className="font-mono text-mono-sm text-ink-secondary no-underline hover:underline">
            {p.issueKey}
          </a>
        </div>

        <p className="m-0 mt-2 flex items-center gap-2 text-body-sm">
          <span className="rounded-sm bg-inset px-1.5 py-0.5 text-ink-secondary">{p.fromName ?? '상태 없음'}</span>
          <span aria-hidden="true" className="text-ink-secondary">→</span>
          <span className="rounded-sm bg-accent-surface px-1.5 py-0.5 font-medium text-foreground">{p.toName}</span>
        </p>

        {p.why && <p className="m-0 mt-1.5 text-label text-ink-secondary">← {p.why}</p>}

        {artifact.accepted
          ? <p className="m-0 mt-2 text-label text-ink-secondary">옮겼습니다.</p>
          : (
            <button
              type="button"
              onClick={() => void call(`/api/turns/${turnId}/transitions/${artifact.id}/apply`)}
              className="mt-3 rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover"
            >
              '{p.toName}'로 옮기기
            </button>
          )}

        {!artifact.accepted && <SharedHint live={live} />}
      </section>
    )
  }

  if (artifact.kind === 'plan') {
    const steps: Array<{ text: string; files?: string[] }> = p.steps ?? []
    return (
      <section className="rounded-lg border border-dashed border-ai-line bg-ai-surface p-3">
        <div className="flex items-center gap-2">
          <span className="text-body-sm font-semibold text-foreground">계획</span>
          {artifact.grounds.length > 0 && (
            <span className="text-label text-ink-secondary">근거 {artifact.grounds.length}건</span>
          )}
        </div>
        <ol className="m-0 mt-2 list-decimal pl-5 text-body-sm text-foreground">
          {steps.map((s, i) => (
            <li key={i} className="py-0.5">
              {s.text}
              {s.files?.length ? <span className="ml-1.5 font-mono text-mono-sm text-ink-secondary">{s.files.join(', ')}</span> : null}
            </li>
          ))}
        </ol>
        {p.verify && (
          <p className="m-0 mt-2 text-body-sm text-ink-secondary">
            검증 계획: <span className="font-mono text-mono-sm">{Array.isArray(p.verify) ? p.verify.join(', ') : String(p.verify)}</span>
          </p>
        )}
        {/* **누른 것이 화면에 보여야 한다.** 버튼을 닫고 어느 쪽으로 갔는지 한 줄 남긴다. */}
        {artifact.accepted
          ? <p className="m-0 mt-2 text-label text-ink-secondary">승인했습니다. 이어서 진행합니다.</p>
          : p.rejected
            ? <p className="m-0 mt-2 text-label text-ink-secondary">다시 세워 달라고 했습니다.</p>
            : (
              <>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void call(`/api/turns/${turnId}/plan/approve`, { steps })}
                    className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover"
                  >
                    이대로 진행
                  </button>
                  <button
                    type="button"
                    onClick={() => void call(`/api/turns/${turnId}/plan/approve`, { steps: steps.slice(0, -1) })}
                    disabled={steps.length < 2}
                    className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    마지막 단계 제외
                  </button>
                  <button
                    type="button"
                    onClick={() => void call(`/api/turns/${turnId}/plan/reject`)}
                    className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset"
                  >
                    다시 계획
                  </button>
                </div>
                <p className="m-0 mt-1.5 text-label text-ink-secondary">
                  자동 승인이 켜져 있어도 <strong className="font-semibold text-foreground">계획 승인은 직접 하셔야 합니다</strong>.
                </p>
              </>
            )}
      </section>
    )
  }

  if (artifact.kind === 'edit') {
    const lines: DiffLine[] = p.lines ?? []
    return (
      <Diff
        title="파일 편집 제안"
        lines={lines}
        path={String(p.path ?? '파일')}
        impact={p.impact}
        safetyBlock={p.safetyBlock ? String(p.safetyBlock) : null}
        actions={artifact.accepted
          ? <p className="m-0 text-label text-success">반영했습니다.</p>
          : p.declined
            ? <p className="m-0 text-label text-ink-secondary">건너뛰었습니다. 반영하지 않았습니다.</p>
            : (
            <>
              <button
                type="button"
                onClick={() => void call(`/api/turns/${turnId}/edits/${artifact.id}/apply`, { excludeLines: [] })}
                className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover"
              >
                반영
              </button>
              <button
                type="button"
                onClick={() => {
                  const nos = lines.filter((l) => l.kind === 'add' && l.no !== undefined).map((l) => l.no as number)
                  void call(`/api/turns/${turnId}/edits/${artifact.id}/apply`, { excludeLines: nos.slice(-1) })
                }}
                className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset"
              >
                마지막 줄 제외하고 반영
              </button>
              {/* 「건너뛰기」는 이 변경을 **쓰지 않는다**는 말이다 — 없으면 원하지 않는 변경이 영영 대기로 남는다 */}
              <button
                type="button"
                onClick={() => void call(`/api/turns/${turnId}/edits/${artifact.id}/decline`)}
                className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset"
              >
                건너뛰기
              </button>
              <button
                type="button"
                onClick={() => onShowEdit(artifact.id)}
                className="rounded-md px-1 text-label text-accent-on-surface underline-offset-2 hover:underline"
              >
                변경 판에서 보기
              </button>
            </>
          )}
      />
    )
  }

  if (artifact.kind === 'command') {
    const irreversible = p.irreversible === true
    // 사람이 눌러 돌린 것은 `result` 에, 규칙으로 바로 돈 것은 산출물 바로 아래에 결과가 있다
    const res = (p.result ?? p) as { exitCode?: number; stdout?: unknown; stderr?: unknown }
    const ran = {
      exitCode: typeof res.exitCode === 'number' ? res.exitCode : null,
      output: [res.stdout, res.stderr].map((v) => String(v ?? '').trim()).filter(Boolean).join('\n'),
    }
    /*
      **돌린 뒤에는 결과가 머리다.** 전에는 이미 돈 명령도 «되돌릴 수 없는 명령 · 언제나 직접 승인해야 합니다» 라는
      빨강 카드로 남아, 승인을 기다리는 카드와 끝난 카드가 똑같이 보였다. 빨강은 «아직 누르지 않은 위험» 에만 쓴다.
    */
    const ranOk = artifact.accepted && (ran.exitCode == null || ran.exitCode === 0)
    const ranBad = artifact.accepted && !ranOk
    const waitingDanger = irreversible && !artifact.accepted && !p.declined
    return (
      <section className={cn('rounded-lg border p-3', waitingDanger ? 'border-danger bg-danger-surface' : ranBad ? 'border-warning bg-panel' : 'border-line bg-panel')}>
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn('text-body-sm font-semibold', waitingDanger ? 'text-danger' : 'text-foreground')}>
            {artifact.accepted ? '실행한 명령' : irreversible ? '되돌릴 수 없는 명령' : '명령 실행 요청'}
          </span>
          {ranOk && <span className="rounded-sm border border-success/30 bg-success-surface px-1.5 py-0.5 text-label text-success">성공{ran.exitCode != null && `, 종료 코드 ${ran.exitCode}`}</span>}
          {ranBad && <span className="rounded-sm border border-danger/30 bg-danger-surface px-1.5 py-0.5 text-label text-danger">실패, 종료 코드 {ran.exitCode}</span>}
          {artifact.accepted && typeof p.autoRanBy === 'string' && p.autoRanBy && (
            <span className="text-label text-ink-secondary">묻지 않고 실행: {p.autoRanBy}</span>
          )}
        </div>
        <pre className="m-0 mt-2 overflow-x-auto rounded-md border border-line bg-code-surface px-2 py-1.5 font-mono text-mono-sm text-foreground">
          {String(p.command ?? '')}
        </pre>
        {(p.cwd || p.effect) && (
          <p className="m-0 mt-1.5 text-label text-ink-secondary">
            {p.cwd ? <>돌아간 곳: <span className="font-mono">{String(p.cwd)}</span></> : null}
            {p.effect ? `${p.cwd ? ', ' : ''}예상 영향: ${String(p.effect)}` : ''}
          </p>
        )}
        {p.safetyBlock
          ? (
            <p className="m-0 mt-1 flex items-start gap-1.5 text-body-sm text-danger">
              <Icon paths={icons.lock} size={13} className="mt-0.5 flex-none" />
              {String(p.safetyBlock)}
            </p>
          )
          : waitingDanger && (
            <p className="m-0 mt-1 text-body-sm text-danger">되돌릴 수 없는 명령은 언제나 직접 승인해야 합니다.</p>
          )}
        {artifact.accepted
          ? (
            <>
              {/* 돌린 결과를 사람도 본다 — 전에는 모델만 받았고, 사람은 «실행했습니다» 한 줄뿐이었다 */}
              {ran.output && (
                <pre className="m-0 mt-1.5 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-md bg-inset px-2 py-1.5 font-mono text-mono-sm text-foreground">{ran.output}</pre>
              )}
            </>
          )
          : p.declined
            ? <p className="m-0 mt-2 text-label text-ink-secondary">건너뛰었습니다. 돌리지 않았습니다.</p>
            : (
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => void call(`/api/turns/${turnId}/commands/${artifact.id}/approve`)}
                  className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover"
                >
                  실행
                </button>
                {/* 「건너뛰기」는 이 명령을 **안 돌린다**는 말이다. */}
                <button
                  type="button"
                  onClick={() => void call(`/api/turns/${turnId}/commands/${artifact.id}/decline`)}
                  className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset"
                >
                  건너뛰기
                </button>
              </div>
            )}
      </section>
    )
  }

  /** MCP 도구 호출 제안 — 읽기 전용이라고 밝히지 않은 도구는 사람이 누른다(A-6·A-11). */
  if (artifact.kind === 'mcp_call') {
    const result = p.result !== undefined ? JSON.stringify(p.result, null, 2) : null
    return (
      <section className="rounded-lg border border-line bg-panel p-3">
        <div className="flex items-center gap-2">
          <span className="text-body-sm font-semibold text-foreground">MCP 도구 호출</span>
          <span className="rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">{String(p.server ?? '')}</span>
          {artifact.accepted && <span className="text-label text-ink-secondary">호출됨</span>}
        </div>
        <pre className="m-0 mt-2 overflow-x-auto rounded-md border border-line bg-code-surface px-2 py-1.5 font-mono text-mono-sm text-foreground">
          {String(p.tool ?? '')}({JSON.stringify(p.args ?? {})})
        </pre>
        {p.error && <p className="m-0 mt-1 text-body-sm text-danger">{String(p.error)}</p>}
        {artifact.accepted
          ? null
          : p.declined
            ? <p className="m-0 mt-2 text-label text-ink-secondary">건너뛰었습니다. 돌리지 않았습니다.</p>
            : (
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => void call(`/api/turns/${turnId}/mcp/${artifact.id}/approve`)}
                  className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover"
                >
                  실행
                </button>
                {/* 명령 카드와 같은 반대편 버튼 — 없으면 부르고 싶지 않은 호출이 영영 «대기» 로 남는다 */}
                <button
                  type="button"
                  onClick={() => void call(`/api/turns/${turnId}/mcp/${artifact.id}/decline`)}
                  className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset"
                >
                  건너뛰기
                </button>
              </div>
            )}
        {result && (
          <pre className="m-0 mt-2 max-h-60 overflow-auto rounded-md bg-inset px-2 py-1.5 font-mono text-mono-sm text-foreground">{result}</pre>
        )}
      </section>
    )
  }

  // 끝나지 않는 것을 띄우는 제안 — 언제나 사람이 누른다. 띄운 뒤의 출력은 터미널 판에 흐른다.
  if (artifact.kind === 'process') {
    return (
      <section className="rounded-lg border border-line bg-panel p-3">
        <div className="flex items-center gap-2">
          <span className="text-body-sm font-semibold text-foreground">프로세스 시작 제안</span>
        </div>
        {p.why && <p className="m-0 mt-1 text-body-sm text-foreground">{p.why}</p>}
        <pre className="m-0 mt-1.5 overflow-x-auto rounded-md bg-inset px-2 py-1.5 font-mono text-mono-sm text-foreground">{p.command}</pre>
        <p className="m-0 mt-1 text-label text-ink-secondary">오래 도는 명령입니다. 터미널 판에서 멈출 수 있습니다.</p>
        {artifact.accepted
          ? <p className="m-0 mt-2 text-label text-success">시작했습니다.</p>
          : p.declined
            ? <p className="m-0 mt-2 text-label text-ink-secondary">건너뛰었습니다. 띄우지 않았습니다.</p>
            : (
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => void call(`/api/turns/${turnId}/processes/${artifact.id}/start`)}
                  className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover"
                >
                  시작
                </button>
                <button
                  type="button"
                  onClick={() => void call(`/api/turns/${turnId}/processes/${artifact.id}/decline`)}
                  className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset"
                >
                  건너뛰기
                </button>
              </div>
            )}
      </section>
    )
  }

  if (artifact.kind === 'todos') {
    const todos: Array<{ text: string; state: string }> = p.todos ?? []
    const doneCount = todos.filter((t) => t.state === 'done').length
    return (
      <section className="rounded-lg border border-line bg-panel p-3">
        <div className="flex items-center gap-2">
          <span className="text-body-sm font-semibold text-foreground">할 일</span>
          <span className="font-mono text-mono-sm text-ink-secondary">{doneCount} / {todos.length}</span>
        </div>
        <ul className="m-0 mt-2 list-none p-0">
          {todos.map((t, i) => (
            <li key={i} className="flex items-center gap-2 py-0.5 text-body-sm">
              {/* 상태를 형태로도 가른다 — 색만으로는 흑백에서 사라진다 */}
              <span
                className={cn(
                  'flex size-4 flex-none items-center justify-center rounded-sm',
                  t.state === 'done' ? 'bg-success-surface text-success'
                  : t.state === 'doing' ? 'bg-inset text-foreground'
                  : 'border border-line text-ink-secondary',
                )}
                aria-hidden="true"
              >
                {t.state === 'done' ? <Icon paths={icons.check} size={10} /> : t.state === 'doing' ? <span className="block h-1 w-1 rounded-full bg-current" /> : ''}
              </span>
              <span className={cn('flex-1', t.state === 'done' && 'text-ink-secondary line-through')}>{t.text}</span>
            </li>
          ))}
        </ul>
      </section>
    )
  }

  if (artifact.kind === 'verify') {
    const checks: Array<{ command: string; ok: boolean; note?: string; output?: string }> = p.checks ?? []
    return (
      <section className="rounded-lg border border-line bg-panel p-3">
        <div className="flex items-center gap-2">
          <span className="text-body-sm font-semibold text-foreground">검증</span>
          {p.attempt != null && <span className="font-mono text-mono-sm text-ink-secondary">{p.attempt}회차</span>}
          <div className="flex-1" />
          {/* 끝난 턴에는 접을 루프가 없다 — 그려 두면 눌러도 아무 일이 없고, 그게 「고장」으로 읽힌다. */}
          {live && (
            <button
              type="button"
              onClick={async () => {
                // 거절당했으면 「접음」으로 보이면 안 된다 — `call` 은 오류를 삼키므로 직접 부른다
                try { await api.post(`/api/turns/${turnId}/verify/stop`, {}); setVerifyOff(true); onChanged() }
                catch (e) { onError(errorText(e)) }
              }}
              disabled={verifyOff}
              className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:cursor-not-allowed disabled:opacity-50"
            >
              {verifyOff ? '검증 접음' : '여기서 멈춰'}
            </button>
          )}
        </div>
        <ul className="m-0 mt-2 list-none p-0">
          {checks.map((c, i) => (
            <li key={i} className="border-b border-line py-1.5 last:border-b-0">
              <div className="flex items-center gap-2 text-body-sm">
                <span
                  className={cn('flex size-4 flex-none items-center justify-center rounded-full', c.ok ? 'bg-success-surface text-success' : 'bg-danger-surface text-danger')}
                  aria-hidden="true"
                >
                  <Icon paths={c.ok ? icons.check : icons.close} size={10} />
                </span>
                <span className="font-mono text-mono-sm text-foreground">{c.command}</span>
                <span className="text-ink-secondary">{c.note ?? (c.ok ? '통과' : '실패')}</span>
              </div>
              {/* 실패 출력은 **원문 그대로** — 요약하면 고칠 단서가 사라진다 */}
              {!c.ok && c.output && (
                <pre className="m-0 mt-1 overflow-x-auto rounded-md border border-line bg-code-surface p-2 font-mono text-mono-sm text-foreground">
                  {c.output}
                </pre>
              )}
            </li>
          ))}
        </ul>
        {p.retryNote && <p className="m-0 mt-2 text-body-sm text-warning">{String(p.retryNote)}</p>}
      </section>
    )
  }

  // 모르는 종류 — 글이 있으면 글로 보이고, 없으면 그리지 않는다(종류 이름·JSON 을 내놓지 않는다).
  const text = typeof p.text === 'string' ? p.text.trim() : ''
  return text ? <Markdown text={text} size="sm" /> : null
}

// ────────────────────────── 변경 대조 ──────────────────────────

interface DiffLine { kind: 'add' | 'del' | 'same'; text: string; no?: number }

/** 바뀐 줄 위아래로 남겨 두는 줄 수. 세 줄이면 무엇을 고쳤는지 알아볼 만하다. */
const CONTEXT = 3
/** 이보다 짧으면 접을 이유가 없다 — 접는 버튼이 접히는 내용보다 길어진다. */
const MIN_FOLD = 4

type Piece = { fold: boolean; from: number; to: number }

/**
 * 서버는 **파일 전체**를 준다 — 안 바뀐 줄까지 `same` 으로 다 실어 보낸다(«반영» 때 줄 번호를
 * 대조하려면 그래야 한다). 그래서 **접는 일은 화면의 몫이다.** 받은 것을 그대로 다 그리면
 * README 한 곳을 고친 산출물이 231줄로 그려진다 — 그건 대조가 아니라 그냥 파일이다.
 */
function pieces(lines: DiffLine[]): Piece[] {
  const keep = new Array<boolean>(lines.length).fill(false)
  lines.forEach((l, i) => {
    if (l.kind === 'same') return
    for (let j = Math.max(0, i - CONTEXT); j <= Math.min(lines.length - 1, i + CONTEXT); j++) keep[j] = true
  })
  // 바뀐 줄이 하나도 없으면 접지 않는다 — 빈 화면을 내놓느니 있는 그대로 보인다
  if (!keep.some(Boolean)) return [{ fold: false, from: 0, to: lines.length - 1 }]

  const out: Piece[] = []
  let i = 0
  while (i < lines.length) {
    const on = keep[i]
    let j = i
    while (j + 1 < lines.length && keep[j + 1] === on) j++
    // 짧은 틈은 접지 말고 그냥 보여 준다
    out.push({ fold: !on && j - i + 1 >= MIN_FOLD, from: i, to: j })
    i = j + 1
  }
  return out
}

function DiffDelta({ lines }: { lines: DiffLine[] }) {
  const adds = lines.filter((l) => l.kind === 'add').length
  const dels = lines.filter((l) => l.kind === 'del').length
  // 얼마나 바뀌었는지는 **숫자로 먼저** 말한다. 색만으로 말하지 않도록 +/− 기호가 항상 함께 간다.
  return (
    <span className="flex-none font-mono text-mono-sm">
      <span className="text-diff-add-line">+{adds}</span>
      {' '}
      <span className="text-diff-del-line">−{dels}</span>
    </span>
  )
}

/**
 * 파일 하나의 변경 대조. 대화의 편집 카드(`title`)와 변경 판(`bare` — 머리를 판의 행이 대신한다)이
 * 같은 조각을 쓴다.
 */
function Diff({
  title, lines, path, impact, safetyBlock, actions, bare,
}: {
  title?: string
  lines: DiffLine[]
  path: string
  impact?: { references?: number; tests?: number }
  safetyBlock: string | null
  actions?: ReactNode
  bare?: boolean
}) {
  const [opened, setOpened] = useState<ReadonlySet<number>>(() => new Set())
  const [all, setAll] = useState(false)

  const parts = all ? [{ fold: false, from: 0, to: lines.length - 1 }] : pieces(lines)
  const hidden = parts.reduce((n, x) => n + (x.fold && !opened.has(x.from) ? x.to - x.from + 1 : 0), 0)

  return (
    <section className={bare ? 'mt-1.5' : 'rounded-lg border border-line bg-panel'}>
      <div className={cn('flex flex-wrap items-center gap-2', !bare && 'border-b border-line px-3 py-2')}>
        {!bare && (
          <>
            {title && <span className="flex-none text-body-sm font-semibold text-foreground">{title}</span>}
            <span className="min-w-0 flex-1 break-all font-mono text-mono-sm text-ink-secondary">{path}</span>
            <DiffDelta lines={lines} />
          </>
        )}
        {impact && (
          <span className="flex-none text-label text-ink-secondary">
            {impact.references ?? 0}곳에서 사용, 테스트 {impact.tests ?? 0}개
          </span>
        )}
        {bare && <div className="flex-1" />}
        {hidden > 0 && (
          <button
            type="button"
            onClick={() => setAll(true)}
            className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
          >
            파일 전체 보기
          </button>
        )}
        {all && (
          <button
            type="button"
            onClick={() => { setAll(false); setOpened(new Set()) }}
            className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
          >
            바뀐 곳만
          </button>
        )}
      </div>

      <div className={cn(!bare && 'flex flex-col gap-2 px-3 py-2')}>
        {safetyBlock && (
          <p className="m-0 flex items-start gap-1.5 text-body-sm text-danger">
            <Icon paths={icons.lock} size={13} className="mt-0.5 flex-none" />
            {safetyBlock}
          </p>
        )}

        {/* 대화에서는 이 칸을 넘지 않는다 — 산출물 하나가 대화를 통째로 밀어내지 않게. 판에서는 다 편다. */}
        <div className={cn('overflow-y-auto rounded-md border border-line bg-code-surface font-mono text-mono-sm', bare ? 'mt-1.5' : 'max-h-96')}>
          {parts.map((part) => {
            const n = part.to - part.from + 1
            if (part.fold && !opened.has(part.from)) {
              return (
                <button
                  type="button"
                  key={`f${part.from}`}
                  onClick={() => setOpened((cur) => new Set(cur).add(part.from))}
                  className="flex w-full items-center gap-2 border-y border-line bg-inset px-2 py-1 text-left text-label text-ink-secondary first:border-t-0 last:border-b-0 hover:text-foreground"
                >
                  <span className="w-9 flex-none text-right font-mono text-mono-sm">⋯</span>
                  안 바뀐 {n}줄: 펼치기
                </button>
              )
            }
            return lines.slice(part.from, part.to + 1).map((l, k) => (
              <div
                key={`${part.from}-${k}`}
                className={cn(
                  'flex gap-2 border-l-2 pr-2',
                  l.kind === 'add' ? 'border-l-diff-add-line bg-diff-add-surface text-diff-add-line'
                  : l.kind === 'del' ? 'border-l-diff-del-line bg-diff-del-surface text-diff-del-line'
                  : 'border-l-transparent text-ink-secondary',
                )}
              >
                {/* 줄 번호 — 편집기에서 그 줄을 찾아가려면 이게 있어야 한다 */}
                <span className="w-9 flex-none select-none pl-1 text-right text-mono-sm text-ink-muted">{l.no ?? ''}</span>
                <span aria-hidden="true" className="flex-none select-none">
                  {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}
                </span>
                <span className="min-w-0 whitespace-pre-wrap break-all">{l.text || ' '}</span>
              </div>
            ))
          })}
        </div>

        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </section>
  )
}

// ────────────────────────── 판: 변경 ──────────────────────────

/**
 * 변경 — 반영을 기다리는 편집(전체 diff·반영) · 복원 지점(되돌리기) · git(브랜치·변경 수·커밋 메시지 복사).
 */
function ChangesPane({
  sessionId, edits, focus, checkpoints, git, offline, onApply, onChanged,
}: {
  sessionId: string
  edits: PendingEdit[]
  focus: { id: string; n: number } | null
  checkpoints: Checkpoint[]
  git: GitState | null
  offline: boolean
  onApply: (e: PendingEdit) => Promise<void>
  onChanged: () => void
}) {
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set(focus ? [focus.id] : []))
  const [revertNote, setRevertNote] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  // «변경 판에서 보기» — 그 편집을 펴고 그 자리로 간다.
  useEffect(() => {
    if (!focus) return
    setOpenIds((cur) => new Set(cur).add(focus.id))
    const t = setTimeout(() => document.getElementById(`wg-edit-${focus.id}`)?.scrollIntoView({ block: 'start' }), 0)
    return () => clearTimeout(t)
  }, [focus])

  const toggle = (id: string) => setOpenIds((cur) => {
    const next = new Set(cur)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })

  return (
    <>
      <PaneSection title="반영을 기다리는 편집">
        {edits.length === 0
          ? <p className="m-0 text-body-sm text-ink-secondary">반영을 기다리는 편집이 없습니다.</p>
          : (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {edits.map((e) => {
                const p = e.artifact.payload as Record<string, any>
                const lines: DiffLine[] = p.lines ?? []
                const path = String(p.path ?? '파일')
                const open = openIds.has(e.artifact.id)
                return (
                  <li key={e.artifact.id} id={`wg-edit-${e.artifact.id}`}>
                    <div className="flex items-center gap-2 text-body-sm">
                      <button
                        type="button"
                        onClick={() => toggle(e.artifact.id)}
                        aria-expanded={open}
                        title={path}
                        className="flex min-w-0 flex-1 items-center gap-1 text-left font-mono text-mono-sm text-foreground hover:underline"
                      >
                        <Icon paths={icons.chevronRight} size={10} className={cn('flex-none text-ink-secondary', open && 'rotate-90')} />
                        <span className="truncate">{path}</span>
                      </button>
                      <DiffDelta lines={lines} />
                      <button
                        type="button"
                        onClick={() => void onApply(e)}
                        disabled={offline}
                        className="flex-none rounded-md bg-accent px-2.5 py-0.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
                      >
                        반영
                      </button>
                    </div>
                    {open && (
                      <Diff bare lines={lines} path={path} impact={p.impact} safetyBlock={p.safetyBlock ? String(p.safetyBlock) : null} />
                    )}
                  </li>
                )
              })}
            </ul>
          )}
      </PaneSection>

      <PaneSection title="복원 지점">
        <p className="m-0 text-label text-ink-secondary">변경을 반영하기 직전 상태가 자동으로 저장됩니다.</p>
        {checkpoints.length > 0 && (
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {checkpoints.slice(0, 6).map((cp) => (
              <li key={cp.id} className="flex items-start justify-between gap-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-mono-sm text-foreground">{cp.files.join(', ') || '파일 없음'}</span>
                  <span className="block text-label text-ink-secondary">
                    {new Date(cp.createdAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    {cp.revertedAt ? ', 되돌림' : ''}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    const r = await api
                      .post<{ restored: string[]; failed: Array<{ path: string; error: string }> }>(
                        `/api/sessions/${sessionId}/checkpoints/${cp.id}/revert`, {},
                      )
                      .catch((e) => { setRevertNote(e?.text ?? '복원하지 못했습니다.'); return null })
                    if (!r) return
                    setRevertNote(
                      r.failed.length > 0
                        ? `${r.restored.length}개 복원, ${r.failed.length}개 실패: ${r.failed[0].error}`
                        : `${r.restored.join(', ')}  복원 완료. 명령으로 변경된 내용은 복원되지 않습니다.`,
                    )
                    onChanged()
                  }}
                  disabled={offline || !cp.restorable}
                  title={cp.restorable ? '이 시점 상태로 파일을 복원합니다' : '복원할 내용이 없습니다'}
                  className="shrink-0 rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-50"
                >
                  되돌리기
                </button>
              </li>
            ))}
          </ul>
        )}
        {revertNote && <p className="m-0 text-label text-foreground">{revertNote}</p>}
      </PaneSection>

      {/*
        **왜 브랜치를 보여 주나** — 내 브랜치를 직접 고치는 중인지, 격리 트리로 옮겨 갔는지 모르는 채로
        «반영»을 누르면 안 된다. **왜 커밋 메시지인가** — 파일이 바뀐 다음 사람이 하는 일은 이슈 키를
        복사해 커밋 메시지에 붙이는 것이다. 이 제품이 없애려던 복붙이 마지막 한 걸음에서 되살아난다.
      */}
      {git && (
        <PaneSection title="git">
          {!git.reachable
            ? <p className="m-0 text-body-sm text-ink-secondary">git 상태를 읽지 못했습니다.</p>
            : (
              <>
                <p className="m-0 flex items-center gap-2 text-body-sm text-foreground">
                  <span className="min-w-0 flex-1 truncate font-mono text-mono-sm">{git.branch ?? '(브랜치 없음)'}</span>
                  <span className="flex-none text-label text-ink-secondary">{git.changed > 0 ? `변경 ${git.changed}개` : '변경 없음'}</span>
                </p>
                {git.branch?.startsWith('agent/') && (
                  <p className="m-0 text-label text-ink-secondary">따로 떼어 둔 작업 사본입니다. 내 폴더는 건드리지 않습니다.</p>
                )}
                {git.commitMessage && (
                  <>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(git.commitMessage ?? '')
                          setCopied(true)
                          setTimeout(() => setCopied(false), 1500)
                        } catch { /* 클립보드가 막혀 있으면 아래 원문을 직접 고르면 된다 */ }
                      }}
                      className="self-start rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset"
                    >
                      {copied ? '복사했습니다' : '커밋 메시지 복사'}
                    </button>
                    <p className="m-0 select-all break-all font-mono text-mono-sm text-ink-secondary">{git.commitMessage}</p>
                    {!git.issueKey && (
                      <p className="m-0 text-label text-ink-secondary">이 세션이 가리키는 이슈가 없어 키를 넣지 못했습니다.</p>
                    )}
                  </>
                )}
              </>
            )}
        </PaneSection>
      )}
    </>
  )
}

// ────────────────────────── 판: 터미널 ──────────────────────────

/** 실행 중인 명령 — 명령어 · pid · 경과 · 출력 · 중지. 오래 도는 프로세스의 출력이 여기 흐른다. */
function TerminalPane({
  sessionId, processes, offline, onChanged, onError,
}: { sessionId: string; processes: Process[]; offline: boolean; onChanged: () => void; onError: (m: string) => void }) {
  const live = processes.filter((x) => x.state === 'running')
  return (
    <PaneSection title="실행 중">
      {live.length === 0
        ? <p className="m-0 text-body-sm text-ink-secondary">실행 중인 명령이 없습니다.</p>
        : (
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {live.map((x) => (
              <li key={x.id} className="flex flex-col gap-1">
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 flex-1">
                    <span className="block break-all font-mono text-mono-sm text-foreground">{x.command}</span>
                    <span className="block text-label text-ink-secondary">
                      {x.pid ? `pid ${x.pid}` : '실행되지 않음'}
                      {typeof x.uptimeMs === 'number' ? `, ${Math.round(x.uptimeMs / 1000)}초째` : ''}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      try { await api.post(`/api/sessions/${sessionId}/processes/${x.id}/stop`, {}) }
                      catch (e) { onError(errorText(e)) }
                      onChanged()
                    }}
                    disabled={offline}
                    className="shrink-0 rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-50"
                  >
                    중지
                  </button>
                </div>
                {x.output && (
                  <pre className="m-0 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md bg-code-surface px-2 py-1.5 font-mono text-mono-sm leading-relaxed text-ink-secondary">
                    {x.output.split('\n').slice(-200).join('\n')}
                  </pre>
                )}
              </li>
            ))}
          </ul>
        )}
      <p className="m-0 text-label text-ink-secondary">오래 도는 명령은 대화를 막지 않습니다.</p>
    </PaneSection>
  )
}

// ────────────────────────── 판: 정보 ──────────────────────────

/**
 * 정보 — 지금 이 이슈 · AI 가 읽는 것 · 코드 색인 · 로컬 접근(요약 + «로컬 접근 관리») · 이어가기 메모.
 * 이 판이 없으면 AI 의 답이 왜 그런지, 무엇을 못 하는지 알 수 없다.
 */
function InfoPane({
  session, broker, context, index, grants, offline, onManageAccess, onChanged,
}: {
  session: Session
  broker: { on: boolean; reason: string | null }
  context: Context | null
  index: IndexStatus | null
  grants: Grant[]
  offline: boolean
  onManageAccess: () => void
  onChanged: () => void
}) {
  const [indexing, setIndexing] = useState(false)
  const [indexNote, setIndexNote] = useState<string | null>(null)
  const [pinNote, setPinNote] = useState<string | null>(null)
  const cur = session.currentIssue ?? null
  const done = cur ? cur.dod.filter((d) => d.checked).length : 0
  const work = grants.find((g) => g.tier === 'work')
  const refs = grants.filter((g) => g.tier !== 'work')

  return (
    <>
      {/* **제일 위다.** 지금 무슨 이슈를 하는 중인지가 제일 자주 보는 것이고, 완료 조건 대조도 여기를 보고 돈다. */}
      <PaneSection title="지금 이 이슈">
        {cur
          ? (
            <>
              {/* 키와 제목 사이를 글자로 띄운다 — 여백만 두면 낭독 이름이 «WGL-1제목» 으로 붙어 읽힌다 */}
              <a href={`#/issue?key=${cur.key}`} className="block no-underline">
                <span className="font-mono text-mono-sm text-ink-secondary">{cur.key}</span>{' '}
                <span className="ml-0.5 text-body-sm text-foreground hover:underline">{cur.title}</span>
              </a>
              {cur.dod.length > 0 && (
                <p className="m-0 text-label text-ink-secondary">
                  완료 조건 <span className="font-mono">{done} / {cur.dod.length}</span>
                  {done === cur.dod.length ? ', 다 됐습니다' : ''}
                </p>
              )}
            </>
          )
          : <p className="m-0 text-body-sm text-ink-secondary">아직 없습니다. 고르면 그 이슈를 먼저 읽습니다.</p>}
      </PaneSection>

      <PaneSection title="AI 가 읽는 것">
        {context
          ? (
            <>
              {/*
                **무엇이 실렸는지 열어 볼 수 있어야 한다.** 이 자리의 약속은 «실린 것이 보임. 누르면 원문».
                코멘트는 여는 자리가 따로 없어 숫자로만 둔다 — 없는 링크를 만들어 붙이지 않는다.
                팀 컨벤션은 펴면 문장이 그대로 보인다 — AI 가 무엇을 지키는 중인지(R-144).
              */}
              <ul className="m-0 list-none p-0 text-body-sm text-foreground">
                <li>팀 문서 {context.docScope ?? context.docs.length}</li>
                <ContextGroup label="이슈" items={context.issues} />
                <li>코멘트 {context.comments.length}</li>
                <ContextGroup label="개인 문서" items={context.notes} />
                <ConventionGroup rules={context.conventions} />
              </ul>
              <p className="m-0 text-label text-ink-secondary">이 에픽과 전체 공통의 팀 문서만 읽습니다.</p>
              <DocPins session={{ kind: 'code', id: session.id }} onError={setPinNote} className="mt-1" />
              {pinNote && <p className="m-0 text-label text-danger">{pinNote}</p>}
              {context.budget && <ContextBudget budget={context.budget} />}
            </>
          )
          : <p className="m-0 text-body-sm text-ink-secondary">아직 없습니다.</p>}
      </PaneSection>

      <PaneSection title="코드 색인">
        <p className="m-0 text-body-sm text-foreground">
          {INDEX_STATE_LABEL[index?.state ?? 'none'] ?? index?.state}
          {index && index.symbolCount > 0 && (
            <span className="ml-1.5 font-mono text-mono-sm text-ink-secondary">
              파일 {index.fileCount.toLocaleString('ko-KR')}, 심볼 {index.symbolCount.toLocaleString('ko-KR')}
            </span>
          )}
        </p>
        {index?.state !== 'ready' && (
          <p className="m-0 text-label text-ink-secondary">
            색인이 끝나야 코드를 찾아볼 수 있습니다. 그전에도 <strong className="font-semibold text-foreground">문자열 검색은 됩니다</strong>.
          </p>
        )}
        {/* **색인을 사람도 쓴다** — 「이걸 고치면 어디가 흔들리나」는 AI 에게 묻기 전에 사람이 먼저 보고 싶은 것이다. */}
        {index?.state === 'ready' && <SymbolLookup sessionId={session.id} />}
        {index?.state === 'ready' && <RepoMap sessionId={session.id} />}
        <button
          type="button"
          onClick={async () => {
            setIndexing(true)
            setIndexNote(null)
            try {
              // **실패를 삼키지 않는다** — 색인이 안 되는 이유를 사람이 알 수 있어야 한다.
              // 앱이 없으면 서버는 `{ state: 'none', reason }` 으로 왜 못 했는지 말한다(`code-index.service.ts` offline) —
              // 그 말을 그대로 옮긴다. 앱이 만들다 실패하면 `error` 로 온다.
              const r = await api.post<{ state: string; symbolCount?: number; fileCount?: number; error?: string; reason?: string; truncated?: boolean }>(
                `/api/sessions/${session.id}/index/rebuild`, {},
              )
              setIndexNote(
                r.state === 'ready'
                  ? `파일 ${r.fileCount ?? 0}개에서 심볼 ${r.symbolCount ?? 0}개를 찾았습니다.${r.truncated ? ' (파일 수가 많아 일부만 색인)' : ''}`
                  : `색인 실패: ${r.reason ?? r.error ?? '원인 미상'}`,
              )
            } catch (e) {
              setIndexNote(errorText(e))
            } finally {
              setIndexing(false)
              onChanged()
            }
          }}
          disabled={offline || indexing}
          className="self-start rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
        >
          {indexing ? '색인 중' : '다시 색인'}
        </button>
        {indexNote && <p className="m-0 text-label text-foreground">{indexNote}</p>}
      </PaneSection>

      <PaneSection
        title="로컬 접근"
        action={(
          <button
            type="button"
            onClick={onManageAccess}
            className="rounded px-1 text-label text-accent-on-surface underline-offset-2 hover:underline"
          >
            로컬 접근 관리
          </button>
        )}
      >
        {work
          ? isServerWorkspace(work.path)
            ? <p className="m-0 text-body-sm text-foreground">{SERVER_WORKSPACE_LABEL}. 내 앱이 꺼져 있어도 돕니다. 바뀐 것은 턴이 끝날 때 브랜치에 올라갑니다.</p>
            : <p className="m-0 break-all font-mono text-mono-sm text-foreground">{work.path}</p>
          : refs.length > 0
            // **무엇이 문제인지 말한다.** 「없습니다」만 있으면 읽기로 승인해 둔 사람은 「승인했는데?」 하고 막힌다.
            ? <p className="m-0 text-body-sm text-warning">읽기 전용입니다. 정보 판의 '로컬 접근 관리'에서 편집을 허용하세요.</p>
            : <p className="m-0 text-body-sm text-ink-secondary">승인된 폴더가 없습니다.</p>}
        {refs.length > 0 && <p className="m-0 text-label text-ink-secondary">읽기 전용 {refs.length}개</p>}
        <p className={cn('m-0 text-label', broker.on ? 'text-ink-secondary' : 'text-warning')}>
          {broker.on ? '데스크탑 앱이 붙어 있어 파일을 읽을 수 있습니다.' : broker.reason ?? '데스크탑 앱이 붙어 있지 않습니다.'}
        </p>
      </PaneSection>

      <ResumeNote session={session} offline={offline} onChanged={onChanged} />
    </>
  )
}

function ResumeNote({ session, offline, onChanged }: { session: Session; offline: boolean; onChanged: () => void }) {
  const [note, setNote] = useState(session.resumeNote)
  const saved = useRef(session.resumeNote)
  useEffect(() => { setNote(session.resumeNote); saved.current = session.resumeNote }, [session.resumeNote])

  return (
    <section className="flex flex-col gap-1.5 pb-4">
      <label className="m-0 block text-caption font-medium text-ink-muted" htmlFor="wg-resume">이어가기 메모</label>
      <textarea
        id="wg-resume"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onBlur={async () => {
          if (note === saved.current) return
          await api.post(`/api/sessions/${session.id}/resume-note`, { note }).catch(() => undefined)
          saved.current = note
          onChanged()
        }}
        rows={3}
        disabled={offline}
        className="w-full rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground"
      />
      <p className="m-0 text-label text-ink-secondary">다음 세션에서 이어갈 지점을 적어 둡니다.</p>
    </section>
  )
}

/**
 * 실린 것 한 묶음 — 개수를 누르면 목록이 펴지고, 항목을 누르면 원문으로 간다.
 * 기본은 접힌 상태다. 에픽에 이슈가 서른 개면 판이 그걸로 가득 찬다.
 */
/** 팀 컨벤션 — 펴면 지금 따르는 문장이 한 줄씩. 고치는 자리는 프로젝트 설정이다(팀장·관리자). */
function ConventionGroup({ rules }: { rules: Array<{ rule: string }> }) {
  const [open, setOpen] = useState(false)
  if (rules.length === 0) return <li>팀 컨벤션 0</li>
  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="rounded px-0 text-body-sm text-foreground hover:underline"
      >
        팀 컨벤션 {rules.length}
        <span aria-hidden="true" className="ml-1 text-ink-secondary">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <ul className="m-0 mb-1 ml-2 mt-0.5 list-none border-l border-line pl-2" aria-label="팀 컨벤션">
          {rules.map((r, i) => <li key={i} className="py-0.5 text-label text-ink-secondary">{r.rule}</li>)}
        </ul>
      )}
    </li>
  )
}

function ContextGroup({ label, items }: { label: string; items: ContextRef[] }) {
  const [open, setOpen] = useState(false)
  const openable = items.some((i) => i.link)

  if (items.length === 0 || !openable) return <li>{label} {items.length}</li>

  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="rounded px-0 text-body-sm text-foreground hover:underline"
      >
        {label} {items.length}
        <span aria-hidden="true" className="ml-1 text-ink-secondary">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <ul className="m-0 mb-1 ml-2 mt-0.5 list-none border-l border-line pl-2">
          {items.map((i) => (
            <li key={i.id} className="truncate py-0.5">
              {i.link
                ? (
                  <a href={i.link} className="text-label text-ink-secondary no-underline hover:text-foreground hover:underline">
                    {i.key ? <span className="font-mono">{i.key} </span> : null}
                    {i.title ?? i.id}
                  </a>
                )
                : <span className="text-label text-ink-secondary">{i.title ?? i.id}</span>}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

/**
 * 맥락이 창의 얼마를 먹는가 — **벽에 부딪히기 전에 보인다.** 에픽이 길어지면 어느 날 상한에 닿는다.
 * 숫자는 어림이다. 여기서 필요한 것은 정확한 토큰 수가 아니라 **거의 찼는가**다.
 */
function ContextBudget({ budget }: { budget: NonNullable<Context['budget']> }) {
  const pct = Math.min(100, Math.round((budget.used / budget.limit) * 100))
  const tone =
    budget.level === 'full' ? 'text-danger' : budget.level === 'near' ? 'text-accent' : 'text-ink-secondary'

  return (
    <div className="mt-1">
      <div className="flex items-center gap-1.5">
        <span className={cn('font-mono text-mono-sm', tone)}>{pct}%</span>
        <span className="text-label text-ink-secondary">
          {(budget.used / 1000).toFixed(0)}k / {(budget.limit / 1000).toFixed(0)}k 토큰 (어림)
        </span>
      </div>
      {/* 막대는 색만 있는 신호라 위 숫자가 같은 말을 한다 — 색 단독 전달 금지 */}
      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-inset" aria-hidden="true">
        <div
          className={cn('h-full', budget.level === 'full' ? 'bg-danger' : budget.level === 'near' ? 'bg-accent' : 'bg-success')}
          style={{ width: `${pct}%` }}
        />
      </div>
      {budget.level !== 'ok' && (
        <p className="m-0 mt-1 text-label text-ink-secondary">
          {budget.level === 'full'
            ? '거의 찼습니다. 에픽에서 끝난 이슈를 정리하거나 에픽을 쪼개세요.'
            : `문서 ${budget.docs}건, 이슈 ${budget.issues}건이 실려 있습니다. 에픽이 더 자라면 상한에 닿습니다.`}
        </p>
      )}
    </div>
  )
}

/**
 * 심볼 찾기 · 영향 분석 — 색인이 선 뒤에만 뜬다.
 * 「이 이름이 어디 있나」와 「고치면 어디가 흔들리나」를 한 자리에서 답한다.
 */
function SymbolLookup({ sessionId }: { sessionId: string }) {
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [hits, setHits] = useState<Array<{ name: string; path?: string; line?: number; kind?: string }> | null>(null)
  const [impact, setImpact] = useState<{ symbol: string; definitions: unknown[]; usedBy: unknown[]; tests: unknown[] } | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const find = async () => {
    if (!q.trim()) return
    setBusy(true); setErr(null); setImpact(null)
    try {
      const r = await api.get<{ symbols: Array<{ name: string; path?: string; line?: number; kind?: string }> }>(
        `/api/sessions/${sessionId}/index/symbols?name=${encodeURIComponent(q.trim())}`,
      )
      setHits(r.symbols ?? [])
    } catch (e) { setErr(errorText(e)) } finally { setBusy(false) }
  }

  const askImpact = async (name: string) => {
    setBusy(true); setErr(null)
    try {
      setImpact(await api.get(`/api/sessions/${sessionId}/index/impact?symbolName=${encodeURIComponent(name)}`))
    } catch (e) { setErr(errorText(e)) } finally { setBusy(false) }
  }

  return (
    <div>
      <div className="flex gap-1">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void find() }}
          placeholder="심볼 이름"
          aria-label="심볼 찾기"
          className="min-w-0 flex-1 rounded-md border border-line bg-canvas px-2 py-1 text-label text-foreground"
        />
        <button type="button" onClick={() => void find()} disabled={busy || !q.trim()} className="flex-none rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60">
          찾기
        </button>
      </div>
      {err && <p className="m-0 mt-1 text-label text-danger">{err}</p>}

      {hits && hits.length === 0 && <p className="m-0 mt-1 text-label text-ink-secondary">그런 이름이 없습니다.</p>}
      {hits && hits.length > 0 && (
        <ul className="m-0 mt-1 max-h-40 list-none overflow-auto p-0">
          {hits.slice(0, 20).map((h, i) => (
            <li key={`${h.path}-${h.line}-${i}`} className="flex items-center gap-1.5 py-0.5 text-label">
              <span className="truncate text-foreground">{h.name}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-mono-sm text-ink-secondary">{h.path}{h.line ? `:${h.line}` : ''}</span>
              <button type="button" onClick={() => void askImpact(h.name)} className="flex-none rounded text-ink-secondary hover:text-foreground hover:underline">영향</button>
            </li>
          ))}
        </ul>
      )}

      {impact && (
        <p className="m-0 mt-1 text-label text-ink-secondary">
          <b className="text-foreground">{impact.symbol}</b>: 정의 {impact.definitions.length}, 쓰는 곳 {impact.usedBy.length}, 테스트 {impact.tests.length}
        </p>
      )}
    </div>
  )
}

/** 저장소 뼈대 — 「어디부터 볼까」. 심볼은 **객체로 온다**(문자열로 알고 `join` 하면 `[object Object]`). */
interface RepoMapFile {
  path: string
  score?: number
  symbols?: Array<{ name: string; kind: string; line: number }>
}

function RepoMap({ sessionId }: { sessionId: string }) {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<RepoMapFile[] | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const load = async () => {
    setErr(null)
    try {
      const r = await api.get<{ files?: RepoMapFile[] }>(`/api/sessions/${sessionId}/repo-map`)
      setRows(r.files ?? [])
    } catch (e) { setErr(errorText(e)) }
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => { setOpen((v) => !v); if (!rows) void load() }}
        aria-expanded={open}
        className="rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
      >
        저장소 뼈대 {open ? '접기' : '보기'}
      </button>
      {err && <p className="m-0 mt-1 text-label text-danger">{err}</p>}
      {open && rows && rows.length === 0 && <p className="m-0 mt-1 text-label text-ink-secondary">뼈대를 뽑지 못했습니다.</p>}
      {open && rows && rows.length > 0 && (
        <ul className="m-0 mt-1 max-h-48 list-none overflow-auto p-0">
          {rows.slice(0, 30).map((f) => (
            <li key={f.path} className="py-0.5">
              <p className="m-0 truncate font-mono text-mono-sm text-foreground">{f.path}</p>
              {f.symbols && f.symbols.length > 0 && (
                <p className="m-0 truncate text-label text-ink-secondary">{f.symbols.slice(0, 6).map((sym) => sym.name).join(', ')}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ────────────────────────── 로컬 접근 관리 ──────────────────────────

/**
 * 승인한 폴더 밖은 읽지도 고치지도 못한다. «읽기만» 폴더에는 **고치는 도구 자체가 없다** —
 * 거절당하는 게 아니라 부를 수가 없다. 막힌 접근은 **조용히 실패하지 않는다** — 차단 기록에 남는다.
 */
function AccessPane({
  sessionId, grants, offline, onChanged,
}: { sessionId: string; grants: Grant[]; offline: boolean; onChanged: () => void }) {
  const [exclusions, setExclusions] = useState<Exclusion[]>([])
  const [denied, setDenied] = useState<Denied[]>([])
  const [pattern, setPattern] = useState('')
  const [newPath, setNewPath] = useState('')
  // **기본은 «고칠 수 있게»다.** 처음 승인하는 폴더는 대개 일할 폴더다.
  const [newTier, setNewTier] = useState<'work' | 'reference'>('work')
  const [err, setErr] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [x, d] = await Promise.allSettled([
      api.get<Exclusion[]>(`/api/grants/exclusions?sessionId=${sessionId}`),
      api.get<Denied[]>(`/api/sessions/${sessionId}/denied-access`),
    ])
    if (x.status === 'fulfilled') setExclusions(x.value)
    if (d.status === 'fulfilled') setDenied(d.value)
  }, [sessionId])

  useEffect(() => { void load() }, [load])

  /** 무늬 하나를 더한다 — **이미 있으면 그렇게 말한다.** 조용히 넘기면 또 누른다. */
  const addPattern = async () => {
    const clean = pattern.trim()
    if (!clean) return
    try {
      const r = await api.post<{ alreadyThere?: boolean }>('/api/grants/exclusions', { sessionId, pattern: clean })
      setPattern('')
      setErr(r.alreadyThere ? `${clean}: 이미 등록된 규칙입니다.` : null)
      await load()
    } catch (e) { setErr(errorText(e)) }
  }

  return (
    <>
      <h3 className="m-0 pb-2 text-body-sm font-semibold text-foreground">로컬 접근 관리</h3>
      <p className="m-0 pb-3 text-body-sm text-ink-secondary">승인된 폴더 밖은 읽지도 고치지도 못합니다.</p>
      {err && <p className="m-0 pb-3 text-body-sm text-danger">{err}</p>}

      <PaneSection title="승인된 폴더" action={<span className="font-mono text-mono-sm text-ink-secondary">{grants.length}</span>}>
        {grants.length === 0
          ? <p className="m-0 text-body-sm text-ink-secondary">승인된 폴더가 없습니다.</p>
          : (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {grants.map((g) => (
                <li key={g.id} className="flex flex-col gap-1 border-b border-line pb-2 last:border-b-0">
                  {isServerWorkspace(g.path)
                    ? <span className="text-body-sm text-foreground">{SERVER_WORKSPACE_LABEL}</span>
                    : <span className="break-all font-mono text-mono-sm text-foreground">{g.path}</span>}
                  <span className="flex flex-wrap items-center gap-1.5">
                    {/* 권한과 등급은 사람에게 축이 하나다 — 고칠 수 있는가, 읽기만인가. 모양(아이콘)과 글자가 같이 말한다. */}
                    <span className={cn(
                      'inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-label',
                      g.tier === 'work' ? 'border-line-strong bg-inset text-foreground' : 'border-line bg-transparent text-ink-secondary',
                    )}>
                      <Icon paths={g.tier === 'work' ? icons.code : icons.lock} size={11} />
                      {g.tier === 'work' ? '편집 가능' : '읽기 전용'}
                    </span>
                    <span className="font-mono text-mono-sm text-ink-secondary">
                      {new Date(g.grantedAt).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })}
                    </span>
                    <span className="flex-1" />
                    {/* 서버 작업 공간은 이 세션의 작업 폴더로 못 박혀 있다 — 바꾸거나 해제하는 단추가 없다 */}
                    {!isServerWorkspace(g.path) && <>
                    <button
                      type="button"
                      onClick={async () => {
                        try { await api.patch(`/api/grants/${g.id}`, { mode: g.mode === 'write' ? 'read' : 'write' }); onChanged(); await load() }
                        catch (e) { setErr(errorText(e)) }
                      }}
                      disabled={offline}
                      className="whitespace-nowrap rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
                    >
                      {g.mode === 'write' ? '읽기 전용으로' : '편집 허용'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try { await api.delete(`/api/grants/${g.id}`); onChanged(); await load() }
                        catch (e) { setErr(errorText(e)) }
                      }}
                      disabled={offline}
                      className="whitespace-nowrap rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
                    >
                      해제
                    </button>
                    </>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        <p className="m-0 text-body-sm text-ink-secondary">
          코딩 세션에는 <strong className="font-semibold text-foreground">편집 가능 폴더가 하나</strong> 있어야 합니다.
          읽기 전용 폴더는 AI 가 고치지 못합니다.
        </p>

        <div className="flex items-end gap-2">
          <label className="block min-w-0 flex-1">
            <span className="block text-label text-ink-secondary">폴더 경로</span>
            <input value={newPath} onChange={(e) => setNewPath(e.target.value)} placeholder="/Users/me/work/project" className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 font-mono text-mono-sm text-foreground" />
          </label>
          {/* 앱에서는 OS 의 폴더 고르기 창으로 채운다 — 경로를 손으로 치지 않게 */}
          {desktop() && (
            <button
              type="button"
              onClick={async () => {
                const path = await desktop()?.selectWorkdir()
                if (path) { setNewPath(path); setErr(null) }
              }}
              disabled={offline}
              className="flex-none rounded-md border border-line px-2.5 py-1.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
            >
              폴더 선택
            </button>
          )}
        </div>
        <div className="flex items-end gap-2">
          <label className="flex-1">
            <span className="block text-label text-ink-secondary">권한</span>
            <select value={newTier} onChange={(e) => setNewTier(e.target.value as 'work' | 'reference')} className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground">
              <option value="work">편집 가능</option>
              <option value="reference">읽기 전용</option>
            </select>
          </label>
          <button
            type="button"
            onClick={async () => {
              if (!newPath.trim()) { setErr('폴더 경로를 입력하세요.'); return }
              try {
                await api.post(`/api/sessions/${sessionId}/grants`, {
                  path: newPath.trim(), mode: newTier === 'work' ? 'write' : 'read', tier: newTier,
                })
                setNewPath(''); setErr(null); onChanged(); await load()
              } catch (e) { setErr(errorText(e)) }
            }}
            disabled={offline}
            className="rounded-md border border-line px-2.5 py-1.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            폴더 승인
          </button>
        </div>
      </PaneSection>

      <PaneSection title="제외 규칙">
        <p className="m-0 text-label text-ink-secondary">승인된 폴더 안이어도 제외됩니다</p>
        <div className="flex flex-wrap gap-1.5">
          {exclusions.map((x) => (
            <span key={x.id} className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas py-0.5 pl-2 pr-1 font-mono text-mono-sm text-foreground">
              {x.pattern}
              {x.sessionId === null
                ? <span className="ml-1 font-sans text-label text-ink-secondary">기본</span>
                : (
                  <button
                    type="button"
                    onClick={async () => {
                      try { await api.delete('/api/grants/exclusions', { id: x.id }); await load() }
                      catch (e) { setErr(errorText(e)) }
                    }}
                    aria-label={`${x.pattern} 제외 해제`}
                    className="rounded p-0.5 text-ink-secondary hover:text-foreground"
                  >
                    <Icon paths={icons.close} size={10} />
                  </button>
                )}
            </span>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            value={pattern}
            onChange={(e) => setPattern(e.target.value)}
            onKeyDown={async (e) => {
              if (e.key !== 'Enter' || !pattern.trim()) return
              await addPattern()
            }}
            placeholder="예: *.pem, secrets/, **/fixtures/**"
            aria-label="제외 규칙 추가"
            className="min-w-0 flex-1 rounded-md border border-line bg-canvas px-2.5 py-1.5 font-mono text-mono-sm text-foreground"
          />
          <button
            type="button"
            onClick={() => void addPattern()}
            disabled={offline}
            className="rounded-md border border-line px-2.5 py-1.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            추가
          </button>
        </div>
      </PaneSection>

      <PaneSection title="차단 기록" action={<span className="font-mono text-mono-sm text-ink-secondary">{denied.length}</span>}>
        {denied.length === 0
          ? <p className="m-0 text-body-sm text-ink-secondary">차단된 접근이 없습니다.</p>
          : (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {denied.map((d) => (
                <li key={d.id} className="flex flex-col border-b border-line pb-1.5 last:border-b-0">
                  <span className="flex items-baseline gap-2">
                    <span className="flex-none font-mono text-mono-sm text-ink-secondary">
                      {new Date(d.createdAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <span className="min-w-0 break-all font-mono text-mono-sm text-foreground">{d.path}</span>
                  </span>
                  <span className="text-label text-ink-secondary">{d.reason}</span>
                </li>
              ))}
            </ul>
          )}
        <p className="m-0 text-body-sm text-ink-secondary">막힌 접근은 여기 남습니다.</p>
      </PaneSection>
    </>
  )
}

// ────────────────────────── 판: 파일 ──────────────────────────

/**
 * 저장소를 열어 보는 자리. AI 가 무엇을 읽었는지 확인하려고 편집기를 따로 켜게 하지 않는다.
 * 목록은 접어 두고 누른 것만 편다 — 저장소가 수천 개 파일이면 판이 그걸로 찬다.
 */
function FilesPane({ sessionId }: { sessionId: string }) {
  const [tree, setTree] = useState<string[] | null>(null)
  const [open, setOpen] = useState<{ path: string; text: string } | null>(null)
  const [q, setQ] = useState('')
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    void api.get<{ tree?: Array<{ path: string }> | string[] }>(`/api/sessions/${sessionId}/tree`)
      .then((r) => {
        const list = Array.isArray(r) ? r : r.tree ?? []
        setTree(list.map((x) => (typeof x === 'string' ? x : x.path)))
      })
      .catch((e) => setErr(errorText(e)))
  }, [sessionId])

  const shown = (tree ?? []).filter((p) => !q.trim() || p.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 400)

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex w-64 flex-none flex-col border-r border-line">
        <div className="flex-none border-b border-line p-2">
          <input
            value={q} onChange={(e) => setQ(e.target.value)} placeholder="경로로 좁히기"
            aria-label="파일 좁히기"
            className="w-full rounded-md border border-line bg-canvas px-2 py-1 text-label text-foreground"
          />
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-1">
          {err && <p className="m-0 p-2 text-body-sm text-danger">{err}</p>}
          {!tree && !err && <p className="m-0 p-2 text-body-sm text-ink-secondary">불러오는 중입니다.</p>}
          {tree?.length === 0 && <p className="m-0 p-2 text-body-sm text-ink-secondary">앱이 붙어 있지 않거나 승인된 폴더가 없습니다.</p>}
          <ul className="m-0 list-none p-0">
            {shown.map((path) => (
              <li key={path}>
                <button
                  type="button"
                  onClick={async () => {
                    setErr(null)
                    try {
                      const r = await api.get<{ text?: string; content?: string }>(`/api/sessions/${sessionId}/file?path=${encodeURIComponent(path)}`)
                      setOpen({ path, text: r.text ?? r.content ?? '' })
                    } catch (e) { setErr(errorText(e)) }
                  }}
                  className={cn(
                    'block w-full truncate rounded px-2 py-0.5 text-left font-mono text-mono-sm hover:bg-inset',
                    open?.path === path ? 'bg-inset text-foreground' : 'text-ink-secondary',
                  )}
                >
                  {path}
                </button>
              </li>
            ))}
          </ul>
          {(tree?.length ?? 0) > shown.length && (
            <p className="m-0 p-2 text-label text-ink-secondary">{(tree?.length ?? 0) - shown.length}개 더 있습니다. 경로로 좁히세요.</p>
          )}
        </div>
      </div>

      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        {open
          ? (
            <>
              <p className="sticky top-0 m-0 border-b border-line bg-panel px-3 py-1.5 font-mono text-mono-sm text-ink-secondary">{open.path}</p>
              <pre className="m-0 whitespace-pre-wrap break-words p-3 font-mono text-mono-sm text-foreground">{open.text}</pre>
            </>
          )
          : <p className="m-0 p-4 text-body-sm text-ink-secondary">왼쪽에서 파일을 고르면 여기 펼쳐집니다. 읽기 전용입니다.</p>}
      </div>
    </div>
  )
}

/* ═══ 공유 브라우저 ═════════════════════════════════════════
 *
 * 크로미움 화면은 **renderer 위에 얹히는 네이티브 면**이다. 그래서 여기서 그리는 것은
 * «브라우저» 가 아니라 **브라우저가 앉을 자리**와 그 둘레의 손잡이뿐이다. 자리는 아래 `slot` 의
 * 실제 좌표를 재서 main 에 알려 주고, 판을 닫으면 감춘다 — 안 감추면 대화 위에 웹페이지가 떠 있다.
 *
 * 승인은 여기에 있다. **넘기기 버튼이 이 기능의 승인 파이프라인이다**(A-6) —
 * 사람이 누르기 전까지 AI 는 주소조차 읽지 못한다.
 */

function BrowserPane() {
  /**
   * 다리가 **있는 것과 이 기능을 아는 것은 다른 이야기다.** 화면과 데스크탑 껍데기는 따로 갱신된다.
   * 옛 껍데기에서 `browserState()` 를 그냥 부르면 TypeError 가 effect 안에서 터져 화면 전체가 내려간다.
   */
  const bridge = desktop()
  const pane = bridge && typeof bridge.browserOpen === 'function' ? bridge : null
  const slot = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<BrowserPaneState | null>(null)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(false)
  const [activity, setActivity] = useState<BrowserPaneActivity[]>([])
  const [note, setNote] = useState<string | null>(null)

  /** 자리를 재서 알린다. 창 크기·판 열고 닫기 — 무엇이든 바뀌면 다시 잰다. */
  const report = useCallback(() => {
    const el = slot.current
    if (!pane || !el) return
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2) return
    void pane.browserSetBounds({ x: r.left, y: r.top, width: r.width, height: r.height })
  }, [pane])

  useEffect(() => {
    if (!pane) return
    const el = slot.current
    if (!el) return
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    window.addEventListener('resize', report)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', report)
      // 판을 닫는다 — 네이티브 면을 내려야 대화가 다시 보인다.
      void pane.browserSetBounds(null)
    }
  }, [pane, report])

  useEffect(() => {
    if (!pane) return
    void pane.browserState().then(setState)
    const offState = pane.onBrowserState((s) => {
      setState(s)
      // 열린 직후에는 자리를 아직 모른다 — 상태가 올 때마다 한 번 더 알린다.
      report()
    })
    const offActivity = pane.onBrowserActivity((a) => setActivity((prev) => [...prev, a].slice(-40)))
    return () => { offState(); offActivity() }
  }, [pane, report])

  // 주소창은 사람이 고치는 동안에는 건드리지 않는다 — 치는 중에 값이 되돌아가면 못 친다.
  useEffect(() => {
    if (!editing) setDraft(state?.url ?? '')
  }, [state?.url, editing])

  /** 웹으로 열었으면 **없는 기능이다.** 비활성 버튼을 보여 주지 않는다 — 연동이 없으면 컨트롤을 그리지 않는다. */
  if (!pane) {
    return (
      <div className="min-h-0 flex-1 overflow-auto px-4 py-4">
        <div className="mx-auto mt-16 max-w-md rounded-xl border border-line bg-panel p-5 text-center">
          <p className="m-0 text-body-sm text-foreground">
            {bridge ? '이 앱은 공유 브라우저를 모릅니다.' : '공유 브라우저는 데스크탑 앱에서만 열립니다.'}
          </p>
          <p className="m-0 mt-1.5 text-label text-ink-secondary">
            {bridge ? '앱을 다시 띄우면 이 자리에 브라우저가 뜹니다.' : '브라우저는 이 컴퓨터에서 뜹니다.'}
          </p>
        </div>
      </div>
    )
  }

  const open = async (raw: string) => {
    const url = raw.trim()
    if (!url) return
    setNote(null)
    try {
      setState(await pane.browserOpen(url))
      setEditing(false)
      report()
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)) }
  }

  const granted = state?.granted === true
  const blockedRecently = activity.filter((a) => a.blocked).slice(-1)[0]

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* 주소줄 — 사람의 손. AI 는 이 줄을 못 만진다. */}
      <div className="flex flex-none items-center gap-1.5 border-b border-line bg-panel px-3 py-2">
        {(['back', 'forward', 'reload'] as const).map((where) => (
          <button
            type="button"
            key={where}
            onClick={() => void pane.browserGo(where)}
            disabled={where === 'back' ? !state?.canGoBack : where === 'forward' ? !state?.canGoForward : !state?.open}
            className="rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset disabled:opacity-40"
          >
            {where === 'back' ? '뒤로' : where === 'forward' ? '앞으로' : '새로고침'}
          </button>
        ))}
        <input
          value={draft}
          onChange={(e) => { setDraft(e.target.value); setEditing(true) }}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => { if (e.key === 'Enter') void open(draft) }}
          placeholder="주소를 입력하고 Enter. 예: localhost:5173"
          aria-label="주소"
          className="min-w-0 flex-1 rounded-md border border-line bg-canvas px-2.5 py-1.5 font-mono text-mono-sm text-foreground"
        />
        {state?.open && (
          <button
            type="button"
            onClick={() => { void pane.browserClose(); setActivity([]) }}
            className="rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset"
          >
            닫기
          </button>
        )}
      </div>

      {/* 넘기기 — **이 줄이 승인이다.** 무엇을 넘기는지 오리진을 그대로 보여 준다. */}
      <div className={cn(
        'flex flex-none items-center gap-2 border-b px-3 py-2',
        granted ? 'border-ai-line bg-ai-surface' : 'border-line bg-panel',
      )}>
        <Icon paths={granted ? icons.check : icons.info} size={13} className={cn('flex-none', granted ? 'text-accent' : 'text-ink-secondary')} />
        <p className="m-0 min-w-0 flex-1 text-label text-foreground">
          {!state?.open
            ? '내 컴퓨터 주소(localhost)는 AI 가 직접 엽니다.'
            : state.auto
            ? <>내 컴퓨터입니다. <span className="font-mono text-mono-sm font-semibold">{state.origin}</span> 는 넘기기 없이 AI 가 읽고 조작합니다.</>
            : granted
            ? <>이 세션이 <span className="font-mono text-mono-sm font-semibold">{state.origin}</span> 를 읽고 조작할 수 있습니다.</>
            : <>AI 는 아직 이 페이지를 보지 못합니다. <span className="font-mono text-mono-sm">{state.origin}</span> 를 넘겨야 주소부터 보입니다.</>}
        </p>
        {/* 루프백은 «거둘» 수 없다 — 자기 컴퓨터라서 열린 것이지 사람이 넘겨서가 아니다. */}
        {state?.open && !state.auto && (
          <button
            type="button"
            // 화면이 보여 주던 오리진을 같이 보낸다 — 읽는 사이 페이지가 옮겨 갔으면 앱이 넘기지 않는다
            onClick={async () => setState(await pane.browserGrant(!granted, state.origin))}
            className={cn(
              'flex-none rounded-md px-2.5 py-1 text-label font-semibold',
              granted ? 'border border-line text-foreground hover:bg-inset' : 'bg-accent text-accent-fg hover:bg-accent-hover',
            )}
          >
            {granted ? '넘기기 거두기' : 'AI에 넘기기'}
          </button>
        )}
        {granted && (
          <label className="flex flex-none items-center gap-1.5 text-label text-ink-secondary">
            <input
              type="checkbox"
              checked={state?.evalAllowed === true}
              onChange={async (e) => setState(await pane.browserAllowEval(e.target.checked, state?.origin ?? null))}
            />
            값, 스크립트 허용
          </label>
        )}
      </div>

      {note && <p className="m-0 flex-none border-b border-line bg-danger-surface px-3 py-2 text-body-sm text-danger">{note}</p>}
      {blockedRecently && (
        <p className="m-0 flex-none border-b border-line bg-warning-surface px-3 py-2 text-label text-warning">
          AI 가 '{blockedRecently.blocked}'에서 멈췄습니다. 위 스위치를 켜 주면 이어서 합니다.
          {blockedRecently.detail ? ` (${blockedRecently.detail})` : ''}
        </p>
      )}

      {/* 브라우저가 앉을 자리. **비어 있는 것이 정상이다** — 네이티브 면이 이 위를 덮는다. */}
      <div ref={slot} className="relative min-h-0 min-w-0 flex-1 bg-canvas">
        {!state?.open && (
          <div className="absolute inset-0 grid place-items-center px-6 text-center">
            <div className="max-w-md">
              <p className="m-0 text-body-sm text-foreground">브라우저가 열려 있지 않습니다.</p>
              <p className="m-0 mt-1.5 text-label text-ink-secondary">
                내 컴퓨터에서 도는 주소(localhost)는 <strong className="font-semibold text-foreground">AI 가 스스로 엽니다</strong>.
                '방금 만든 화면 봐 줘'라고 하면 됩니다. 바깥 주소는 여기서 열고 넘기세요.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* AI 가 방금 한 일. 대화 쪽 타임라인과 별개로, **창 옆에** 있어야 하는 줄이다. */}
      {activity.length > 0 && (
        <div className="max-h-28 flex-none overflow-y-auto border-t border-line bg-panel px-3 py-2">
          {activity.slice().reverse().map((a, i) => (
            <p key={`${a.at}-${i}`} className="m-0 flex gap-2 text-label text-ink-secondary">
              <span className="flex-none font-mono text-mono-sm">{new Date(a.at).toLocaleTimeString()}</span>
              <span className={cn('flex-none font-semibold', a.blocked ? 'text-warning' : 'text-foreground')}>{a.action}</span>
              <span className="min-w-0 truncate">{a.detail ?? ''}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  )
}
