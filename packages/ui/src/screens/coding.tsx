import { useState } from 'react'
import type { CodingTurn } from '@waggle/contracts'
import { Button } from '@/components/button'
import { Icon, icons } from '@/components/icon'
import { OfflineBadge } from '@/components/offline-badge'
import { cn } from '@/lib/cn'
import { useCoding } from '@/lib/use-coding'
import { useSelectedWorkItem } from '@/lib/selection'

const TOOL_LABEL: Record<string, string> = {
  list_files: '파일 목록 보기',
  read_file: '파일 읽기',
  search_code: '코드 검색',
  edit_file: '파일 고치기',
  run_command: '명령 실행',
}

/**
 * 코딩 세션 (FR-26).
 *
 * Claude Code 를 쓰던 사람이 그대로 앉을 수 있어야 한다: 대화 스트림, 에이전트가 무엇을
 * 하려는지 보이는 도구 카드, 파일 변경 전후 비교, 그리고 **승인 전에는 아무것도 반영되지
 * 않는다**는 것이 화면에서 보이는 것.
 *
 * 외부 API 가 막힌 환경에서는 이 화면이 개발자가 AI 를 쓰는 유일한 경로다.
 */
export function Coding() {
  const coding = useCoding()
  const selectedWorkItem = useSelectedWorkItem()
  const [draft, setDraft] = useState('')

  const send = () => {
    const text = draft.trim()
    if (!text || coding.thinking) return
    setDraft('')
    void coding.send(text)
  }

  const awaiting = coding.active?.turns.filter((t) => t.state === 'awaiting_approval') ?? []

  return (
    <main aria-label="코딩 세션" className="flex min-h-0 flex-1 bg-canvas">
      <div className="flex w-56 flex-none flex-col gap-[3px] border-r border-line bg-panel px-2.5 py-4">
        <div className="flex items-center gap-2 px-2 pb-2.5">
          <span className="text-mono-sm font-semibold uppercase tracking-[0.05em] text-ink-muted">
            세션
          </span>
          <button
            type="button"
            aria-label="새 세션"
            className="ml-auto cursor-pointer text-base leading-none text-ink-muted"
            onClick={() =>
              void coding.start(
                selectedWorkItem ? '작업 코딩 세션' : '코딩 세션',
                selectedWorkItem ?? undefined,
              )
            }
          >
            +
          </button>
        </div>

        {coding.sessions.length === 0 && !coding.loading && (
          <p className="m-0 px-2.5 py-4 text-mono-sm leading-relaxed text-ink-muted">
            세션이 없습니다. <strong className="text-ink-secondary">+</strong> 를 누르면 격리된
            작업공간에서 AI와 코드를 씁니다.
          </p>
        )}

        {coding.sessions.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => void coding.select(s.id)}
            className={cn(
              'flex cursor-pointer flex-col gap-0.5 rounded-md px-2.5 py-2.5 text-left transition-colors',
              coding.active?.id === s.id ? 'bg-card' : 'hover:bg-card',
            )}
          >
            <span
              className={cn(
                'truncate text-body-sm',
                coding.active?.id === s.id ? 'font-semibold text-ink' : 'text-ink-secondary',
              )}
            >
              {s.title}
            </span>
            <span className="text-mono-sm text-ink-muted">
              {s.state === 'closed' ? '닫힘' : new Date(s.updatedAt).toLocaleDateString('ko-KR')}
            </span>
          </button>
        ))}
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-none flex-wrap items-center gap-2 border-b border-line px-6 py-3">
          <h1 className="m-0 truncate text-body font-semibold">
            {coding.active?.title ?? '코딩 세션'}
          </h1>
          {coding.offline && <OfflineBadge onRetry={() => void coding.reload()} />}
          <span className="text-label text-ink-muted">
            사내 AI · 네트워크 없는 격리 작업공간 · 파일 변경과 명령은 승인 후 실행
          </span>
          {coding.active && coding.active.state === 'open' && (
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              onClick={() => void coding.close(coding.active!.id)}
            >
              세션 닫기
            </Button>
          )}
        </header>

        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-auto px-6 py-5">
            {coding.loading && <p className="m-0 text-body-sm text-ink-muted">불러오는 중…</p>}

            {!coding.loading && !coding.active && (
              <div className="flex max-w-[42rem] flex-col gap-2 rounded-lg border border-line bg-panel p-5">
                <h2 className="m-0 text-heading-sm">사내 AI로 코드 작업하기</h2>
                <p className="m-0 text-body-sm leading-relaxed text-ink-secondary">
                  외부 AI 서비스에 코드를 보내지 않습니다. 사내 모델이 격리된 작업공간에서
                  파일을 읽고 고치며, <strong className="text-ink">파일 변경과 명령 실행은
                  사람이 승인해야</strong> 반영됩니다. 작업 상세에서 세션을 열면 그 작업의
                  참고 자료가 함께 올라갑니다.
                </p>
              </div>
            )}

            {awaiting.length > 0 && (
              <p
                role="status"
                className="m-0 rounded-md border border-accent bg-accent-surface px-3 py-2 text-body-sm text-accent"
              >
                에이전트가 {awaiting.length}건의 승인을 기다리고 있습니다. 알림에서 확인하면
                이어서 진행됩니다.
              </p>
            )}

            {coding.active?.turns.map((turn) => (
              <TurnView key={turn.id} turn={turn} />
            ))}

            {coding.thinking && (
              <p className="m-0 text-body-sm text-ink-muted">생각하는 중…</p>
            )}
          </div>

          {coding.active && coding.active.tree.length > 0 && (
            <aside className="flex w-56 flex-none flex-col gap-1 overflow-auto border-l border-line bg-panel px-3 py-4">
              <span className="px-1 pb-1 text-mono-sm font-semibold uppercase tracking-[0.05em] text-ink-muted">
                작업공간
              </span>
              {coding.active.tree.map((e) => (
                <span
                  key={e.path}
                  className={cn(
                    'truncate rounded-sm px-1 py-0.5 font-mono text-mono-sm',
                    e.kind === 'dir' ? 'text-ink-muted' : 'text-ink-secondary',
                  )}
                  title={e.path}
                >
                  {e.kind === 'dir' ? '▸ ' : '  '}
                  {e.path}
                </span>
              ))}
            </aside>
          )}
        </div>

        <div className="flex flex-none items-center gap-2 border-t border-line px-6 py-3.5">
          <input
            aria-label="에이전트에게 보낼 메시지"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && send()}
            placeholder={
              coding.active ? '무엇을 만들까요?' : '왼쪽 + 로 세션을 먼저 시작하세요'
            }
            className="min-w-[200px] flex-1 rounded-md border border-line-mid bg-card px-3 py-2 text-body-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
          />
          <Button
            variant="primary"
            aria-disabled={!coding.active || coding.thinking || draft.trim().length === 0}
            onClick={send}
          >
            보내기
          </Button>
        </div>
      </div>
    </main>
  )
}

/** 한 턴 — 사용자 말풍선, 에이전트 답, 또는 도구 카드. */
function TurnView({ turn }: { turn: CodingTurn }) {
  if (turn.role === 'user') {
    return (
      <div className="max-w-[70%] self-end whitespace-pre-wrap rounded-[12px_12px_4px_12px] bg-inset px-[15px] py-2.5 text-body">
        {turn.content}
      </div>
    )
  }

  if (turn.role === 'assistant') {
    return (
      <div className="flex max-w-[80%] flex-col gap-1.5 self-start">
        {turn.degraded && (
          <span className="w-fit rounded-sm bg-warning-surface px-[7px] py-px text-label font-semibold text-warning">
            AI 응답 실패
          </span>
        )}
        <div className="whitespace-pre-wrap rounded-[12px_12px_12px_4px] border border-line bg-card px-[15px] py-2.5 text-body">
          {turn.content}
        </div>
      </div>
    )
  }

  return <ToolCard turn={turn} />
}

/**
 * 도구 카드.
 *
 * 승인이 필요한 도구는 **무엇이 바뀌는지 전부 보여준 채로** 대기한다 — 접어 두면
 * 읽지 않고 승인하게 되고, 그러면 게이트가 형식만 남는다.
 */
function ToolCard({ turn }: { turn: CodingTurn }) {
  const [open, setOpen] = useState(turn.state === 'awaiting_approval')
  const input = turn.toolInput as Record<string, unknown>
  const gated = turn.state === 'awaiting_approval'
  const path = typeof input.path === 'string' ? input.path : null
  const command =
    typeof input.command === 'string'
      ? `${input.command} ${(input.args as string[] | undefined)?.join(' ') ?? ''}`.trim()
      : null

  return (
    <section
      className={cn(
        'flex max-w-[80%] flex-col gap-2 self-start rounded-md border bg-card px-3 py-2.5',
        gated ? 'border-accent' : 'border-line',
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Icon paths={icons.code} size={13} className="text-ink-muted" />
        <span className="text-body-sm font-medium">
          {TOOL_LABEL[turn.toolName ?? ''] ?? turn.toolName}
        </span>
        {(path || command) && (
          <span className="font-mono text-mono-sm text-ink-secondary">{path ?? command}</span>
        )}
        {gated && (
          <span className="rounded-sm bg-accent-surface px-1.5 py-px text-label font-semibold text-accent">
            승인 대기
          </span>
        )}
        {turn.state === 'failed' && (
          <span className="rounded-sm bg-danger-surface px-1.5 py-px text-label font-semibold text-danger">
            실패
          </span>
        )}
        {!gated && (
          <button
            type="button"
            onClick={() => setOpen(!open)}
            className="ml-auto cursor-pointer text-label text-ink-muted hover:text-ink"
          >
            {open ? '접기' : '자세히'}
          </button>
        )}
      </div>

      {gated && (
        <p className="m-0 text-label text-ink-secondary">
          알림에서 승인해야 반영됩니다. 승인 전에는 파일이 바뀌지 않습니다.
        </p>
      )}

      {open && turn.toolName === 'edit_file' && (
        <div className="flex flex-col gap-1.5">
          {turn.toolBefore !== null && (
            <div className="flex flex-col gap-0.5">
              <span className="text-mono-sm text-ink-muted">이전</span>
              <pre className="m-0 max-h-40 overflow-auto rounded-md bg-sunken px-2.5 py-2 font-mono text-mono-sm text-ink-muted">
                {turn.toolBefore}
              </pre>
            </div>
          )}
          <div className="flex flex-col gap-0.5">
            <span className="text-mono-sm text-ink-muted">
              {turn.toolBefore === null ? '새 파일' : '이후'}
            </span>
            <pre className="m-0 max-h-64 overflow-auto rounded-md bg-sunken px-2.5 py-2 font-mono text-mono-sm text-ink-secondary">
              {String(input.content ?? '')}
            </pre>
          </div>
        </div>
      )}

      {open && turn.toolName !== 'edit_file' && turn.toolResult !== null && (
        <pre className="m-0 max-h-56 overflow-auto whitespace-pre-wrap rounded-md bg-sunken px-2.5 py-2 font-mono text-mono-sm text-ink-secondary">
          {typeof turn.toolResult === 'string'
            ? turn.toolResult
            : JSON.stringify(turn.toolResult, null, 2)}
        </pre>
      )}
    </section>
  )
}
