import { useState } from 'react'
import type { CodeExecution } from '@waggle/contracts'
import { AiDraftBadge } from '@/components/ai-draft'
import { Button } from '@/components/button'
import { Icon, icons } from '@/components/icon'
import { OfflineBadge } from '@/components/offline-badge'
import { ProvenanceChip } from '@/components/provenance-chip'
import { Kbd } from '@/components/primitives'
import { cn } from '@/lib/cn'
import { useWorkspace } from '@/lib/use-workspace'

const STATE_LABEL: Record<CodeExecution['state'], string> = {
  planned: '승인 대기',
  approved: '승인됨',
  running: '실행 중',
  succeeded: '완료',
  failed: '실패',
  discarded: '폐기',
}

/**
 * 비개발자 워크스페이스 (FR-18·19).
 *
 * 코드 실행 카드가 이 화면의 핵심이다: **계획과 코드가 승인 전에 전부 보인다.**
 * 접어 두거나 "자세히" 뒤에 숨기면 사용자는 읽지 않고 승인하게 되고, 그러면
 * "계획 승인"은 형식만 남는다(AD-13).
 */
export function Workspace() {
  const ws = useWorkspace()
  const [draft, setDraft] = useState('')
  const [codeRequest, setCodeRequest] = useState('')
  const [busy, setBusy] = useState(false)

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
    }
  }

  const send = () => {
    const text = draft.trim()
    if (!text || busy) return
    setDraft('')
    void run(() => ws.send(text))
  }

  return (
    <main aria-label="워크스페이스" className="flex min-h-0 flex-1 bg-canvas">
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
              void run(() => ws.createSession(`새 대화 ${new Date().toLocaleTimeString('ko-KR')}`))
            }
          >
            +
          </button>
        </div>

        {ws.sessions.length === 0 && !ws.loading && (
          <p className="m-0 px-2.5 py-4 text-mono-sm text-ink-muted">세션이 없습니다.</p>
        )}
        {ws.sessions.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => void ws.selectSession(s.id)}
            className={cn(
              'flex cursor-pointer flex-col gap-0.5 rounded-md px-2.5 py-2.5 text-left transition-colors',
              ws.active?.id === s.id ? 'bg-card' : 'hover:bg-card',
            )}
          >
            <span
              className={cn(
                'truncate text-body-sm',
                ws.active?.id === s.id ? 'font-semibold text-ink' : 'text-ink-secondary',
              )}
            >
              {s.title}
            </span>
            <span className="text-mono-sm text-ink-muted">
              {new Date(s.updatedAt).toLocaleDateString('ko-KR')}
            </span>
          </button>
        ))}
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-none flex-wrap items-center gap-2 border-b border-line px-7 py-3">
          <h1 className="m-0 truncate text-body font-semibold">{ws.active?.title ?? '워크스페이스'}</h1>
          {ws.offline && <OfflineBadge onRetry={() => void ws.reload()} />}

          {/* 첨부 목록은 승인된 팀 문서만 담는다 — 실패할 선택지를 보여주지 않는다(AD-8). */}
          {ws.active && (
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              {ws.active.docs.map((d) => (
                <ProvenanceChip key={d.docId} label={`${d.title} r${d.revision}`} />
              ))}
              <select
                aria-label="팀 문서 첨부"
                value=""
                onChange={(e) => e.target.value && void run(() => ws.attachDoc(e.target.value))}
                className="rounded-md border border-line-mid bg-card px-2 py-1 text-label text-ink-secondary"
              >
                <option value="">팀 문서 첨부…</option>
                {ws.teamDocs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            </div>
          )}
        </header>

        <div className="mx-auto flex w-full max-w-[900px] flex-1 flex-col gap-4 overflow-auto px-7 py-6">
          {ws.loading && <p className="m-0 text-body-sm text-ink-muted">불러오는 중…</p>}
          {!ws.loading && !ws.active && (
            <p className="m-0 rounded-lg border border-line bg-panel px-4 py-8 text-center text-body-sm text-ink-secondary">
              왼쪽 <strong className="font-semibold text-ink">+</strong> 로 새 대화를 시작하세요.
            </p>
          )}

          {ws.active?.messages.map((m) =>
            m.role === 'user' ? (
              <div
                key={m.id}
                className="max-w-[70%] self-end whitespace-pre-wrap rounded-[12px_12px_4px_12px] bg-inset px-[15px] py-2.5 text-body"
              >
                {m.content}
              </div>
            ) : (
              <div key={m.id} className="flex max-w-[80%] flex-col gap-1.5 self-start">
                {/* 저하 상태에서 만들어진 답은 사후에도 구분된다(NFR-4). */}
                {m.degraded && (
                  <span className="w-fit rounded-sm bg-warning-surface px-[7px] py-px text-label font-semibold text-warning">
                    AI 응답 실패
                  </span>
                )}
                <div className="whitespace-pre-wrap rounded-[12px_12px_12px_4px] border border-line bg-card px-[15px] py-2.5 text-body">
                  {m.content}
                </div>
                {m.provenance.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {m.provenance.map((p, i) => (
                      <ProvenanceChip key={`${p.ref}-${i}`} label={p.ref} />
                    ))}
                  </div>
                )}
              </div>
            ),
          )}

          {ws.active?.executions.map((ex) => (
            <ExecutionCard
              key={ex.id}
              execution={ex}
              busy={busy}
              onAmend={(code) => void run(() => ws.amendCode(ex.id, code))}
            />
          ))}
        </div>

        <div className="flex flex-none flex-col gap-2 border-t border-line px-7 py-3.5">
          {ws.policy && (
            <p className="m-0 text-label text-ink-muted">
              코드 실행 샌드박스: 네트워크 차단 · CPU {ws.policy.cpuSeconds}초 · 메모리{' '}
              {ws.policy.memoryMb}MB · 실행 {ws.policy.wallSeconds}초 · 작업 디렉터리 격리
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <input
              aria-label="메시지"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && send()}
              placeholder="보드·문서·캘린더와 엮어 물어보세요"
              className="min-w-[200px] flex-1 rounded-md border border-line-mid bg-card px-3 py-2 text-body-sm text-ink placeholder:text-ink-muted"
            />
            <Kbd>Enter</Kbd>
            <Button variant="primary" aria-disabled={!ws.active || busy} onClick={send}>
              보내기
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Icon paths={icons.code} size={13} className="text-ink-muted" />
            <input
              aria-label="코드 실행 요청"
              value={codeRequest}
              onChange={(e) => setCodeRequest(e.target.value)}
              placeholder="분석을 요청하면 실행 계획을 만들어 드립니다 (승인 후 실행)"
              className="min-w-[200px] flex-1 rounded-md border border-line-mid bg-card px-3 py-2 text-body-sm text-ink placeholder:text-ink-muted"
            />
            <Button
              variant="outline"
              aria-disabled={!ws.active || busy || codeRequest.trim().length < 2}
              onClick={() => {
                const req = codeRequest.trim()
                if (!req) return
                setCodeRequest('')
                void run(() => ws.planCode(req))
              }}
            >
              실행 계획 만들기
            </Button>
          </div>
        </div>
      </div>
    </main>
  )
}

/**
 * 코드 실행 카드.
 *
 * 승인 전에는 계획·코드가 **펼쳐진 채로** 보이고 수정할 수 있다. 승인 후에는 코드가
 * 잠긴다 — 승인한 것과 실행되는 것이 달라지면 승인의 의미가 없다.
 */
function ExecutionCard({
  execution,
  busy,
  onAmend,
}: {
  execution: CodeExecution
  busy: boolean
  onAmend: (code: string) => void
}) {
  const [code, setCode] = useState(execution.code)
  const editable = execution.state === 'planned'
  const shown = editable ? code : execution.code

  return (
    <section
      aria-label={`코드 실행 ${STATE_LABEL[execution.state]}`}
      className="flex flex-col gap-2 rounded-md border border-dashed border-ai-border bg-card p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <AiDraftBadge>실행 계획</AiDraftBadge>
        <span className="text-label font-semibold text-ink-secondary">
          {STATE_LABEL[execution.state]}
        </span>
        {execution.state === 'planned' && (
          <span className="text-label text-ink-muted">
            알림에서 승인해야 실행됩니다. 승인 전에는 코드가 돌지 않습니다
          </span>
        )}
        {execution.durationMs !== null && (
          <span className="ml-auto font-mono text-mono-sm text-ink-muted">
            {execution.durationMs}ms
          </span>
        )}
      </div>

      <p className="m-0 whitespace-pre-wrap text-body-sm text-ink-secondary">{execution.plan}</p>

      <textarea
        aria-label="실행할 코드"
        value={shown}
        readOnly={!editable}
        onChange={(e) => setCode(e.target.value)}
        rows={Math.min(14, shown.split('\n').length + 1)}
        className="w-full resize-y rounded-md border border-line bg-sunken px-3 py-2 font-mono text-mono-sm text-ink"
      />

      {editable && (
        <div className="flex gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            aria-disabled={busy || code === execution.code}
            onClick={() => onAmend(code)}
          >
            코드 저장
          </Button>
        </div>
      )}

      {(execution.stdout || execution.stderr) && (
        <pre className="m-0 max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-sunken px-3 py-2 font-mono text-mono-sm text-ink-secondary">
          {execution.stdout}
          {execution.stderr && `\n${execution.stderr}`}
        </pre>
      )}

      {execution.error && (
        <p className="m-0 rounded-md bg-danger-surface px-3 py-2 text-body-sm text-danger">
          {execution.error}
        </p>
      )}

      {execution.artifacts.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-label font-semibold uppercase tracking-[0.04em] text-ink-secondary">
            산출물 {execution.artifacts.length}건
          </span>
          {execution.artifacts.map((a) => (
            <figure key={a.name} className="m-0 flex flex-col gap-1">
              <figcaption className="flex items-center gap-1.5 font-mono text-mono-sm text-ink-muted">
                {a.name}
                <span>({a.bytes.toLocaleString('ko-KR')}B)</span>
              </figcaption>
              {a.kind === 'chart' && a.preview ? (
                <img
                  src={a.preview}
                  alt={a.name}
                  className="max-w-full rounded-md border border-line"
                />
              ) : a.preview ? (
                <pre className="m-0 max-h-48 overflow-auto rounded-md bg-sunken px-3 py-2 font-mono text-mono-sm text-ink-secondary">
                  {a.preview}
                </pre>
              ) : (
                <p className="m-0 text-body-sm text-ink-muted">미리보기가 너무 큽니다.</p>
              )}
            </figure>
          ))}
        </div>
      )}
    </section>
  )
}
