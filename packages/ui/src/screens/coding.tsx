import { useCallback, useEffect, useRef, useState, useMemo } from 'react'
import type { CodingTurn, ProjectCodingConfig } from '@waggle/contracts'
import { desktop } from '@waggle/contracts/desktop'
import { Button } from '@/components/button'
import { OfflineBadge } from '@/components/offline-badge'
import { cn } from '@/lib/cn'
import { useBoard } from '@/lib/use-board'
import { useCoding } from '@/lib/use-coding'
import { useSelectedWorkItem } from '@/lib/selection'

const TOOL_LABEL: Record<string, string> = {
  list_files: '파일 목록',
  read_file: '파일 읽기',
  search_code: '코드 검색',
  edit_file: '파일 편집',
  run_command: '명령 실행',
  git_status: 'git 상태',
  git_diff: 'git 변경사항',
  git_log: 'git 커밋 이력',
  exit_plan_mode: '플랜 제시',
}

/* ═══ 도구 상태 표시 ═══ */
function toolStateLabel(state: string): { text: string; color: string } {
  switch (state) {
    case 'done': return { text: '완료', color: 'text-success' }
    case 'awaiting_approval': return { text: '승인 대기', color: 'text-accent' }
    case 'plan_pending': return { text: '플랜 대기', color: 'text-running' }
    case 'rejected': return { text: '거부됨', color: 'text-danger' }
    case 'failed': return { text: '오류', color: 'text-danger' }
    default: return { text: '실행 중', color: 'text-accent' }
  }
}

/* ═══ 도구 카드 ═══ */
function ToolCard({ turn, onApprove, onReject }: {
  turn: CodingTurn
  onApprove?: (turnId: string) => void
  onReject?: (turnId: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const isPlan = turn.toolName === 'exit_plan_mode'
  const isPending = turn.state === 'awaiting_approval' || turn.state === 'plan_pending'
  const label = toolStateLabel(turn.state)

  return (
    <div
      className={cn(
        'overflow-hidden rounded-lg border bg-card',
        isPlan ? 'border-running' : 'border-line',
        turn.state === 'awaiting_approval' && 'border-accent',
      )}
    >
      <button
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12.5px] hover:bg-inset"
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="flex-none text-accent">{isPlan ? '📋' : '🔧'}</span>
        <span className="flex-none font-semibold text-ink">
          {TOOL_LABEL[turn.toolName ?? ''] ?? turn.toolName}
        </span>
        {turn.toolInput && typeof turn.toolInput === 'object' && 'path' in turn.toolInput && (
          <span className="flex-none font-mono text-[10.5px] text-ink-muted/60">
            {String((turn.toolInput as Record<string, unknown>).path)}
          </span>
        )}
        <span className={cn('flex-none font-mono text-[10.5px]', label.color)}>{label.text}</span>
      </button>

      {expanded && turn.toolResult != null && (
        <div className="border-t border-dashed border-line-mid">
          <div className="px-2.5 pt-2">
            <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted/60">결과</div>
            <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-md border border-line-mid bg-inset px-2.5 py-2 font-mono text-[11.5px] leading-relaxed">
              {typeof turn.toolResult === 'string' ? turn.toolResult : JSON.stringify(turn.toolResult, null, 2)}
            </pre>
          </div>
        </div>
      )}

      {expanded && turn.toolBefore != null && (
        <div className="border-t border-dashed border-line-mid px-2.5 pt-2">
          <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted/60">변경 전</div>
          <pre className="mb-2 max-h-32 overflow-auto whitespace-pre-wrap rounded-md border border-line-mid bg-inset px-2.5 py-2 font-mono text-[11.5px] text-ink-muted">
            {turn.toolBefore}
          </pre>
        </div>
      )}

      {/* 승인 카드 */}
      {isPending && onApprove && onReject && (
        <div className={cn(
          'flex items-center gap-2 border-t px-2.5 py-2 text-[12px]',
          isPlan ? 'border-line-mid bg-running/10' : 'border-line-mid bg-accent/10',
        )}>
          <span className="flex-1 text-ink-muted">
            {isPlan ? '이 계획을 승인하면 구현을 시작합니다' : '이 작업을 승인하시겠습니까?'}
          </span>
          <Button
            variant="primary"
            size="sm"
            onClick={() => onApprove(turn.id)}
          >
            {isPlan ? '승인 → 구현 시작' : '승인'}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onReject(turn.id)}
          >
            거부
          </Button>
        </div>
      )}
    </div>
  )
}

/* ═══ 메시지 ═══ */
function Message({ turn }: { turn: CodingTurn }) {
  if (turn.role === 'user') {
    return (
      <div className="flex justify-end px-3.5 py-2">
        <div className="max-w-[88%] rounded-[14px_14px_4px_14px] border border-line-mid bg-card px-3 py-2 text-[13.5px] leading-relaxed break-words">
          {turn.content}
        </div>
      </div>
    )
  }

  if (turn.role === 'assistant') {
    return (
      <div className="flex gap-2.5 px-3.5 py-2">
        <span className="mt-0.5 flex-none text-sm text-accent select-none">✳</span>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {turn.content && (
            <div className="text-[13.5px] leading-relaxed text-ink whitespace-pre-wrap">{turn.content}</div>
          )}
        </div>
      </div>
    )
  }

  return null
}

/* ═══ ⚙ 프로젝트 설정 모달 ═══ */
function SettingsModal({
  config,
  onSave,
  onClose,
}: {
  config: ProjectCodingConfig | null
  onSave: (input: Partial<ProjectCodingConfig>) => void
  onClose: () => void
}) {
  const [autoApproved, setAutoApproved] = useState(config?.autoApproved ?? false)
  const [approvalMode, setApprovalMode] = useState(config?.approvalMode ?? 'smart')
  const [effort, setEffort] = useState<'low' | 'medium' | 'high'>(config?.effort ?? 'medium')
  const [temperature, setTemperature] = useState(config?.temperature?.toString() ?? '')
  const [maxTokens, setMaxTokens] = useState(config?.maxTokens?.toString() ?? '')
  const [topP, setTopP] = useState(config?.topP?.toString() ?? '')
  const [systemPrompt, setSystemPrompt] = useState(config?.systemPrompt ?? '')
  const [autoContext, setAutoContext] = useState(config?.autoContext ?? true)
  const [localWorkdir, setLocalWorkdir] = useState(config?.localWorkdir ?? '')

  const handleSave = () => {
    onSave({
      autoApproved,
      approvalMode: approvalMode as 'smart' | 'manual' | 'off',
      effort,
      temperature: temperature ? Number(temperature) : null,
      maxTokens: maxTokens ? Number(maxTokens) : null,
      topP: topP ? Number(topP) : null,
      systemPrompt,
      autoContext,
      localWorkdir: localWorkdir || null,
    })
    onClose()
  }

  const connectLocal = async () => {
    const bridge = desktop()
    if (!bridge) return
    const result = await bridge.selectWorkdir()
    if (result) setLocalWorkdir(result)
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55">
      <div className="max-h-[80vh] w-[580px] overflow-y-auto rounded-xl border border-line bg-panel shadow-2xl">
        <div className="flex items-center border-b border-line px-4 py-3">
          <span className="font-semibold text-ink">프로젝트 코딩 설정</span>
          <div className="flex-1" />
          <button className="text-ink-muted hover:text-ink" onClick={onClose}>✕</button>
        </div>

        <div className="flex flex-col gap-3.5 px-4 py-4">
          {/* 자율 코딩 */}
          <label className="flex items-center gap-2 text-[13px] text-ink cursor-pointer">
            <input type="checkbox" checked={autoApproved} onChange={(e) => setAutoApproved(e.target.checked)} className="size-3.5 accent-accent" />
            자율 코딩 <span className="text-[12px] text-ink-muted/60">(쓰기·실행 자동 승인)</span>
          </label>

          {/* 승인 모드 */}
          <div className="flex flex-col gap-1">
            <label className="text-[12px] font-semibold text-ink">승인 모드</label>
            <select
              value={approvalMode}
              onChange={(e) => setApprovalMode(e.target.value as 'smart' | 'manual' | 'off')}
              className="rounded-md border border-line bg-card px-2 py-1.5 text-[13px] text-ink"
            >
              <option value="smart">smart (보조 LLM 위험 평가)</option>
              <option value="manual">manual (모든 쓰기·실행 승인)</option>
              <option value="off">off (모두 자동)</option>
            </select>
          </div>

          {/* 모델 파라미터 */}
          <div className="flex flex-col gap-1">
            <label className="text-[12px] font-semibold text-ink">모델 파라미터</label>
            <div className="flex gap-2">
              <select value={effort} onChange={(e) => setEffort(e.target.value as 'low' | 'medium' | 'high')}
                className="rounded-md border border-line bg-card px-2.5 py-1.5 font-mono text-[12px] text-ink">
                <option value="low">effort: low</option>
                <option value="medium">effort: medium</option>
                <option value="high">effort: high</option>
              </select>
              <input type="number" placeholder="temperature" value={temperature} onChange={(e) => setTemperature(e.target.value)}
                className="w-28 rounded-md border border-line bg-card px-2.5 py-1.5 font-mono text-[12px] text-ink" />
              <input type="number" placeholder="max_tokens" value={maxTokens} onChange={(e) => setMaxTokens(e.target.value)}
                className="w-28 rounded-md border border-line bg-card px-2.5 py-1.5 font-mono text-[12px] text-ink" />
              <input type="number" placeholder="top_p" value={topP} onChange={(e) => setTopP(e.target.value)}
                className="w-28 rounded-md border border-line bg-card px-2.5 py-1.5 font-mono text-[12px] text-ink" />
            </div>
            <p className="text-[11px] text-ink-muted/60">비우면 vLLM 기본값.</p>
          </div>

          {/* 시스템 프롬프트 */}
          <div className="flex flex-col gap-1">
            <label className="text-[12px] font-semibold text-ink">시스템 프롬프트</label>
            <textarea rows={4} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)}
              className="rounded-md border border-line bg-card px-2.5 py-1.5 text-[13px] text-ink" />
          </div>

          {/* 로컬 프로젝트 경로 */}
          <div className="flex flex-col gap-1">
            <label className="text-[12px] font-semibold text-ink">로컬 프로젝트 경로</label>
            <div className="flex gap-2">
              <input type="text" placeholder="/Users/.../my-project" value={localWorkdir} onChange={(e) => setLocalWorkdir(e.target.value)}
                className="flex-1 rounded-md border border-line bg-card px-2.5 py-1.5 font-mono text-[12px] text-ink" />
              <Button variant="outline" size="sm" onClick={() => void connectLocal()}>디렉토리 선택</Button>
            </div>
          </div>

          {/* 자동 컨텍스트 */}
          <label className="flex items-center gap-2 text-[13px] text-ink cursor-pointer">
            <input type="checkbox" checked={autoContext} onChange={(e) => setAutoContext(e.target.checked)} className="size-3.5 accent-accent" />
            자동 컨텍스트 수집 <span className="text-[12px] text-ink-muted/60">(AGENTS.md + git status + 파일 트리)</span>
          </label>
        </div>

        <div className="flex justify-end gap-2 border-t border-line px-4 py-3">
          <Button variant="ghost" size="sm" onClick={onClose}>취소</Button>
          <Button variant="primary" size="sm" onClick={handleSave}>저장</Button>
        </div>
      </div>
    </div>
  )
}

/* ═══ 메인 화면 ═══ */
export function Coding() {
  const coding = useCoding()
  const selectedWorkItem = useSelectedWorkItem()
  const [draft, setDraft] = useState('')
  const [showStart, setShowStart] = useState(false)
  const [epicId, setEpicId] = useState('')
  // 에픽 목록 — 세션 범위를 고르는 데만 쓰므로 보드에서 에픽만 걸러 온다.
  const board = useBoard()
  const epics = useMemo(
    () => board.items.filter((i) => i.kind === 'epic'),
    [board.items],
  )
  const [showSettings, setShowSettings] = useState(false)
  const chatRef = useRef<HTMLDivElement>(null)
  const [optimisticTurns, setOptimisticTurns] = useState<CodingTurn[]>([])
  const [sending, setSending] = useState(false)

  // 대화 영역 하단으로 자동 스크롤
  useEffect(() => {
    const el = chatRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [coding.active?.turns, optimisticTurns, coding.thinking])

  const startSession = useCallback(async () => {
    const epic = epicId ? epics.find((e) => e.id === epicId) : null
    await coding.start({
      title: epic ? `${epic.title} 코딩` : selectedWorkItem ? '작업 코딩 세션' : '코딩 세션',
      workItemId: selectedWorkItem ?? undefined,
      epicId: epicId || undefined,
    })
    setShowStart(false)
  }, [coding, selectedWorkItem, epicId, epics])

  const sendMessage = useCallback(async () => {
    if (!draft.trim() || sending) return
    const content = draft.trim()
    setDraft('')
    setSending(true)

    // 즉시 화면에 표시 — optimistic user turn
    const optimistic: CodingTurn = {
      id: 'optimistic-' + Date.now(),
      sessionId: coding.active?.id ?? '',
      role: 'user',
      content,
      toolName: null,
      toolInput: {},
      toolResult: null,
      toolBefore: null,
      approvalRequestId: null,
      state: 'done',
      degraded: false,
      createdAt: new Date().toISOString(),
    }
    setOptimisticTurns((prev) => [...prev, optimistic])

    // 활성 세션이 없으면 새 세션을 자동 시작한다.
    try {
      if (!coding.active) {
        await coding.start({ title: content.slice(0, 40) })
      }
      await coding.send(content)
    } finally {
      // 실제 턴이 들어오면 optimistic 제거
      setOptimisticTurns([])
      setSending(false)
    }
  }, [coding, draft, sending])

  if (coding.loading) {
    return <div className="flex h-full items-center justify-center text-ink-muted">불러오는 중…</div>
  }

  if (coding.offline) {
    return (
      <div className="flex h-full items-center justify-center">
        <OfflineBadge onRetry={() => void coding.reload()} />
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col bg-canvas">
      {/* ── 상단 바 ── */}
      <header className="flex h-11 items-center justify-between border-b border-line bg-panel px-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-mono font-bold text-accent">❯</span>
          <span className="font-mono text-[13px] font-bold text-ink">코딩</span>
          {coding.config?.localWorkdir && (
            <span className="truncate font-mono text-[10px] text-ink-muted/60 max-w-[160px]">
              📁 {coding.config.localWorkdir.length > 24 ? '…' + coding.config.localWorkdir.slice(-22) : coding.config.localWorkdir}
            </span>
          )}
          {coding.active?.worktreeBranch && (
            <span className="rounded-full border border-warning bg-warning/10 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-warning">
              ⎇ {coding.active.worktreeBranch}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-accent" />
          <span className="font-mono text-[12px] text-ink-muted">GLM-5.2</span>
          <button className="rounded-md px-2 py-1 text-ink-muted hover:bg-inset hover:text-ink" onClick={() => setShowSettings(true)} title="프로젝트 설정">
            ⚙
          </button>
        </div>
      </header>

      {/* ── 2패널 — 세션 사이드바 + 에이전트 채팅 ── */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* ── 좌: 세션 사이드바 ── */}
        <aside className="flex w-[224px] flex-none flex-col overflow-hidden border-r border-line bg-panel">
          <div className="flex items-center gap-2 px-3 pt-3 pb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">세션</span>
            <div className="flex-1" />
            <button className="text-ink-muted hover:text-ink" onClick={() => setShowStart((v) => !v)} title="새 세션">+</button>
          </div>

          {showStart && (
            <div className="m-2 flex flex-col gap-2 rounded-lg border border-line bg-card p-3">
              <p className="m-0 text-[12px] leading-relaxed text-ink-muted">
                {coding.config?.autoApproved ? '자율 코딩: ON · ' : '승인 필요 · '}
                {coding.config?.approvalMode ?? 'smart'} 모드
              </p>
              {/*
                에픽을 고르면 그 에픽의 승인된 팀 문서와 하위 이슈가 EPIC.md 로 깔린 채
                세션이 열린다 — 한 작업이 아니라 에픽 전체를 근거로 코딩하는 경로다(FR-26).
              */}
              <label className="flex flex-col gap-1 text-[12px] text-ink-muted">
                에픽 범위
                <select
                  aria-label="에픽 범위"
                  value={epicId}
                  onChange={(e) => setEpicId(e.target.value)}
                  className="cursor-pointer rounded-md border border-line bg-panel px-2 py-1 text-[12px] text-ink focus:border-accent focus:outline-none"
                >
                  <option value="">프로젝트 전체</option>
                  {epics.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.title}
                    </option>
                  ))}
                </select>
              </label>
              <Button variant="primary" size="sm" onClick={() => void startSession()}>세션 시작</Button>
            </div>
          )}

          <div className="flex-1 overflow-y-auto px-1.5">
            {coding.sessions.map((s) => (
              <button
                key={s.id}
                className={cn(
                  'flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] hover:bg-inset',
                  coding.active?.id === s.id && 'bg-inset text-accent',
                )}
                onClick={() => void coding.select(s.id)}
              >
                <span className={cn('h-1.5 w-1.5 flex-none rounded-full', s.state === 'open' ? 'bg-success' : 'bg-ink-muted/40')} />
                <span className="flex-1 truncate text-ink">{s.title}</span>
              </button>
            ))}
            {coding.sessions.length === 0 && (
              <div className="px-2 py-4 text-center text-[12px] text-ink-muted/60">세션이 없습니다</div>
            )}
          </div>
        </aside>

        {/* ── 우: 에이전트 패널 (나머지 전체) ── */}
        <section className="flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
          {/* 헤더 */}
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">에이전트</span>
            <span className="font-mono text-[10px] text-ink-muted/60">GLM-5.2</span>
            <div className="flex-1" />
            {/* 컨텍스트 배지 */}
            {coding.active?.tree && coding.active.tree.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-sm bg-inset px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                📄 {coding.active.tree.filter((e) => e.kind === 'file').length}개
              </span>
            )}
            {coding.config?.mcpServers && coding.config.mcpServers.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-sm bg-inset px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                🔌 {coding.config.mcpServers.length}개
              </span>
            )}
            {/* 플랜 모드 토글 */}
            {coding.active && coding.active.state === 'open' && (
              <button
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] cursor-pointer',
                  coding.active.planMode
                    ? 'border-solid border-accent bg-accent/10 text-accent'
                    : 'border-dashed border-line text-ink-muted/60 hover:border-ink-muted',
                )}
                onClick={() => void coding.update(coding.active!.id, { planMode: !coding.active!.planMode })}
                title="읽기 전용 조사 후 플랜 승인"
              >
                📋 플랜 모드
              </button>
            )}
            <button className="text-ink-muted hover:text-ink" onClick={() => setShowSettings(true)} title="프로젝트 설정">⚙</button>
          </div>

          {/* 대화 영역 */}
          <div ref={chatRef} className="min-h-0 flex-1 overflow-y-auto">
            {[...optimisticTurns, ...(coding.active?.turns ?? [])].length > 0 ? (
              [...optimisticTurns, ...(coding.active?.turns ?? [])].map((turn) => (
                <div key={turn.id}>
                  <Message turn={turn} />
                  {turn.role === 'tool' && (
                    <div className="px-3.5 pb-2">
                      <ToolCard turn={turn} />
                    </div>
                  )}
                </div>
              ))
            ) : (
              <div className="flex flex-col items-center gap-2 px-6 pt-14 text-center">
                <div className="text-[30px] text-accent">✳</div>
                <div className="text-[15px] font-bold text-ink">AI 코딩 에이전트</div>
                <div className="max-w-[300px] text-[12.5px] leading-relaxed text-ink-muted">
                  프로젝트를 직접 읽고 · 검색하고 · 수정할 수 있습니다
                </div>
                <div className="mt-3.5 flex w-full max-w-[320px] flex-col gap-2">
                  <button className="rounded-lg border border-line bg-card px-3 py-2 text-left text-[12.5px] text-ink-muted hover:border-accent hover:text-ink"
                    onClick={() => void coding.send('이 프로젝트의 전체 구조를 정리해줘')}>
                    프로젝트 구조 정리
                  </button>
                  <button className="rounded-lg border border-line bg-card px-3 py-2 text-left text-[12.5px] text-ink-muted hover:border-accent hover:text-ink"
                    onClick={() => void coding.send('실행·빌드 방법을 파악해서 알려줘')}>
                    실행·빌드 방법 파악
                  </button>
                  <button className="rounded-lg border border-line bg-card px-3 py-2 text-left text-[12.5px] text-ink-muted hover:border-accent hover:text-ink"
                    onClick={() => void coding.send('TODO와 FIXME를 모아서 정리해줘')}>
                    TODO·FIXME 정리
                  </button>
                  <button className="rounded-lg border border-line bg-card px-3 py-2 text-left text-[12.5px] text-ink-muted hover:border-accent hover:text-ink"
                    onClick={() => void coding.send('테스트 상태를 점검해줘')}>
                    테스트 상태 점검
                  </button>
                </div>
              </div>
            )}
            {coding.thinking && (
              <div className="flex items-center gap-2 px-3.5 py-2 text-[12px] text-ink-muted">
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-accent border-t-transparent" />
                생각하는 중…
              </div>
            )}
          </div>

          {/* 입력 바 — 항상 표시 */}
          <div className="flex-none border-t border-line px-3 pt-2 pb-2.5">
              {/* 플랜 모드 표시 */}
              {coding.active?.planMode && (
                <div className="mb-2 rounded-md bg-accent/10 px-2.5 py-1 text-[11px] text-accent">
                  플랜 모드 — 읽기 전용으로 조사하고 계획을 제시합니다
                </div>
              )}
              <div className="flex items-end gap-2 rounded-[13px] border border-line bg-card px-3 py-2 focus-within:border-accent">
                <textarea
                  rows={1}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      void sendMessage()
                    }
                  }}
                  placeholder={coding.active ? '무엇이든 물어보거나, / 로 스킬 실행 (Enter 전송 · Shift+Enter 줄바꿈)' : '새 세션을 시작하려면 메시지를 입력하세요 (Enter 전송)'}
                  className="max-h-[180px] flex-1 resize-none border-none bg-transparent text-[13.5px] leading-relaxed text-ink outline-none placeholder:text-ink-muted/60"
                />
                <select
                  value={coding.config?.effort ?? 'medium'}
                  onChange={(e) => void coding.updateConfig({ effort: e.target.value as 'low' | 'medium' | 'high' })}
                  className="h-[34px] rounded-lg border border-line bg-inset px-2 font-mono text-[11px] text-ink-muted hover:text-ink"
                  title="모델 추론 강도"
                >
                  <option value="low">low</option>
                  <option value="medium">medium</option>
                  <option value="high">high</option>
                </select>
                <button
                  className="flex h-[34px] w-[34px] items-center justify-center rounded-lg bg-accent text-white"
                  onClick={() => void sendMessage()}
                  title="전송"
                >
                  ▶
                </button>
              </div>
            </div>
        </section>
      </div>

      {/* ── ⚙ 설정 모달 ── */}
      {showSettings && (
        <SettingsModal
          config={coding.config}
          onSave={(input) => void coding.updateConfig(input)}
          onClose={() => setShowSettings(false)}
        />
      )}

      {coding.error && (
        <div className="fixed bottom-4 right-4 rounded-lg border border-danger bg-danger/10 px-3 py-2 text-[12px] text-danger">
          {coding.error}
        </div>
      )}
    </div>
  )
}
