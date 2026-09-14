import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, blobUrl } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'

/**
 * `trace` — 실행 이력(R-86~R-99). 시안 Trace1~3.
 *
 * **근거를 끝까지 따라간다.** AI가 무엇을 보고 그 답을 냈는지 되짚을 수 없으면
 * 그 답을 검증할 방법이 없다. 그래서 실행 한 건은 다섯 가지를 함께 보여 준다 —
 * 그때 실린 문서 스냅샷 · 그때의 스킬 버전 · 입력값 · 도구 호출 · 승인.
 *
 * **그때 것과 지금 것을 대조할 수 있다**(시안 Trace2). 문서는 계속 바뀌므로
 * 「지금 문서」를 보여 주면 그 실행이 실제로 읽은 것과 다른 것을 보게 된다.
 */

interface RunRow { id: string; kind: string; state: string; actorId: string; startedAt: string; endedAt: string | null }
interface Ground { id: string; kind: string; refId: string; quote: string }
interface Artifact { id: string; kind: string; payload: Record<string, unknown>; accepted: boolean; grounds: Ground[] }
interface Step { id: string; seq: number; kind: string; label: string; state: string; detail: unknown }
interface RunDetail {
  id: string; kind: string; state: string; terminalReason: string | null
  actorId: string; input: unknown; startedAt: string; endedAt: string | null
  steps: Step[]
  artifacts: Artifact[]
  skillVersion: { id: string; seq: number; steps: unknown; skill: { name: string } } | null
}
interface AuditRow {
  id: string; actorKind: string; actorId: string | null; action: string
  targetKind: string; targetId: string; detail: unknown; createdAt: string
}
interface Member { id: string; name: string }

/**
 * 실행 종류를 사람 말로 — **그리고 이 목록이 「행위」 거르개의 선택지다.**
 *
 * 그래서 여기 없는 값이 서버에 있으면 표에 `sprint_plan` 같은 날것이 찍히고,
 * 여기에만 있는 값은 **아무것도 안 걸리는 선택지**가 된다. 전에는 둘 다 있었다 —
 * `estimate`(실제 값은 `issue_estimate`)·`retro`·`notes`·`rule` 은 그런 값을
 * 만드는 코드가 아예 없어서 골라도 늘 빈 목록이었고, `sprint_plan` 은 빠져 있었다.
 * 고르면 아무것도 안 나오는 거르개는 「기록이 없다」는 거짓말을 한다.
 *
 * 서버가 만드는 값과 **같게 둔다**(`createRun({ kind })`).
 */
const RUN_KIND_LABEL: Record<string, string> = {
  epic_draft: '에픽 채우기', split: '이슈로 쪼개기', subtask_split: '하위 이슈로 쪼개기',
  issue_estimate: '크기 추정', issue_draft: '설명 채우기', sprint_plan: '주기 계획',
  session_turn: '세션 턴', query_draft: '조건 만들기', skill_draft: '스킬 초안',
}
/** 근거 종류를 사람 말로. 표에 `doc_section` 이 그대로 뜨면 읽는 사람이 코드를 봐야 한다. */
const GROUND_KIND_LABEL: Record<string, string> = {
  doc_section: '문서 절', issue: '이슈', image: '그림', user_input: '적어 준 말',
  run: '다른 실행', symbol: '코드', calendar_event: '일정',
}
const RUN_STATE_LABEL: Record<string, string> = {
  queued: '대기', running: '도는 중', awaiting: '되묻는 중', done: '완료', failed: '실패', cancelled: '취소됨',
}
const AUDIT_ACTION_LABEL: Record<string, string> = {
  'doc.rejected': '문서 반려 — 사유 있음',
  'doc.promoted': '문서 승격 승인',
  'grant.created': '로컬 폴더 승인',
  'issue.transition_override': '예외 전이',
  'issue.created': '이슈 생성',
  'issue.transitioned': '상태 전이',
}

export function Trace() {
  const [view, setView] = useState<'runs' | 'audit'>('runs')
  const [runs, setRuns] = useState<RunRow[]>([])
  const [audit, setAudit] = useState<AuditRow[]>([])
  const [members, setMembers] = useState<Member[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [actor, setActor] = useState('')
  const [kind, setKind] = useState('')
  const [failed, setFailed] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const [auditDenied, setAuditDenied] = useState(false)

  const me = getMe()
  const canSeeAll = me?.user.role === 'lead' || me?.user.role === 'admin'

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams()
      if (actor) q.set('actorId', actor)
      if (kind) q.set('kind', kind)
      const list = await api.get<RunRow[]>(`/api/runs${q.toString() ? `?${q}` : ''}`)
      setRuns(list)
      setSelected((cur) => cur ?? list[0]?.id ?? null)
      setOffline(false); setFailed(null)
    } catch (e) {
      const err = e as ApiError
      setOffline(err.isOffline); setFailed(err.message)
    }
  }, [actor, kind])

  useEffect(() => { void load() }, [load])
  useEffect(() => { void api.get<Member[]>('/api/members').then(setMembers).catch(() => undefined) }, [])

  useEffect(() => {
    if (view !== 'audit') return
    void api.get<AuditRow[]>('/api/audit')
      .then((r) => { setAudit(r); setAuditDenied(false) })
      .catch((e) => { setAuditDenied((e as ApiError).code === 'forbidden'); setFailed((e as ApiError).message) })
  }, [view])

  const nameOf = (id: string | null) => members.find((m) => m.id === id)?.name ?? '—'

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 text-heading text-foreground">실행 이력</h1>
        <span className="text-body-sm text-ink-secondary">근거를 끝까지 따라갑니다</span>
        <div className="flex-1" />
        <select value={actor} onChange={(e) => setActor(e.target.value)} aria-label="사람" className="rounded-md border border-line bg-canvas px-2 py-1 text-label text-foreground">
          <option value="">사람 전체</option>
          {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="행위" className="rounded-md border border-line bg-canvas px-2 py-1 text-label text-foreground">
          <option value="">행위 전체</option>
          {Object.entries(RUN_KIND_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        {canSeeAll && (
          <div className="flex gap-1" role="group" aria-label="보기">
            {([['runs', 'AI 실행'], ['audit', '전체 조회']] as const).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setView(id)}
                aria-pressed={view === id}
                className={cn('rounded-md px-2.5 py-1 text-label', view === id ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset')}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </header>

      {offline && (
        <p className="m-0 flex flex-none items-center gap-2 border-b border-line bg-warning-surface px-4 py-2 text-body-sm text-warning">
          <Icon paths={icons.warning} size={14} className="flex-none" />
          오프라인 — 마지막으로 받은 내용입니다.
        </p>
      )}
      {failed && !offline && !auditDenied && (
        <p className="m-0 flex-none border-b border-line bg-danger-surface px-4 py-2 text-body-sm text-danger">{failed}</p>
      )}

      {view === 'audit'
        ? (
          <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4">
            {auditDenied
              ? <p className="m-0 text-body-sm text-ink-secondary">전체 조회는 팀장 이상만 볼 수 있습니다.</p>
              : audit.length === 0
                ? <p className="m-0 text-body-sm text-ink-secondary">기록된 행위가 없습니다.</p>
                : (
                  <table className="w-full border-collapse text-body-sm">
                    <thead>
                      <tr className="border-b border-line text-left">
                        {['시각', '주체', '행위', '대상'].map((h) => (
                          <th key={h} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {audit.map((a) => (
                        <tr key={a.id} className="border-b border-line">
                          <td className="whitespace-nowrap px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">
                            {new Date(a.createdAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                          </td>
                          <td className="px-2 py-1.5">
                            <span className="text-foreground">{nameOf(a.actorId)}</span>
                            {a.actorKind === 'ai' && <span className="ml-1.5 rounded-sm bg-ai-surface px-1.5 py-0.5 text-label text-ai">AI</span>}
                            {a.actorKind === 'automation' && <span className="ml-1.5 rounded-sm bg-warning-surface px-1.5 py-0.5 text-label text-warning">자동화</span>}
                          </td>
                          <td className="px-2 py-1.5 text-foreground">{AUDIT_ACTION_LABEL[a.action] ?? a.action}</td>
                          <td className="px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">{a.targetKind} · {a.targetId.slice(-6)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
          </div>
        )
        : (
          <div className="flex min-h-0 min-w-0 flex-1">
            <div className="min-h-0 w-80 flex-none overflow-y-auto border-r border-border">
              {runs.length === 0
                ? <p className="m-0 px-4 py-6 text-body-sm text-ink-secondary">실행 기록이 없습니다.</p>
                : (
                  <ul className="m-0 list-none">
                    {runs.map((r) => (
                      <li key={r.id}>
                        <button
                          onClick={() => setSelected(r.id)}
                          aria-current={selected === r.id ? 'page' : undefined}
                          className={cn(
                            'flex w-full flex-col items-start gap-0.5 border-b border-line px-4 py-2 text-left',
                            selected === r.id ? 'bg-inset' : 'hover:bg-inset',
                          )}
                        >
                          <span className={cn('text-body-sm', selected === r.id ? 'font-semibold text-foreground' : 'text-foreground')}>
                            {RUN_KIND_LABEL[r.kind] ?? r.kind}
                          </span>
                          <span className="font-mono text-mono-sm text-ink-secondary">
                            {new Date(r.startedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                            {' · '}{RUN_STATE_LABEL[r.state] ?? r.state}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
            </div>

            <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4">
              {selected ? <RunView runId={selected} nameOf={nameOf} /> : <p className="m-0 text-body-sm text-ink-secondary">실행을 고르세요.</p>}
            </div>
          </div>
        )}
    </div>
  )
}

function RunView({ runId, nameOf }: { runId: string; nameOf: (id: string | null) => string }) {
  const [run, setRun] = useState<RunDetail | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [openStep, setOpenStep] = useState<string | null>(null)
  const [compare, setCompare] = useState<{ ground: Ground; then: string; now: string } | null>(null)
  const [image, setImage] = useState<{ groundId: string; label: string } | null>(null)

  useEffect(() => {
    setRun(null); setErr(null); setCompare(null); setImage(null)
    void api.get<RunDetail>(`/api/runs/${runId}`).then(setRun).catch((e) => setErr((e as ApiError).message))
  }, [runId])

  if (err) return <p className="m-0 text-body-sm text-danger">{err}</p>
  if (!run) return <p className="m-0 text-body-sm text-ink-secondary">불러오는 중입니다.</p>

  const seconds = run.endedAt
    ? ((new Date(run.endedAt).getTime() - new Date(run.startedAt).getTime()) / 1000).toFixed(1)
    : null
  const grounds = run.artifacts.flatMap((a) => a.grounds)

  return (
    <>
      <div className="flex items-baseline gap-2">
        <h2 className="m-0 text-body font-semibold text-foreground">{RUN_KIND_LABEL[run.kind] ?? run.kind}</h2>
        <span className="font-mono text-mono-sm text-ink-secondary">
          {new Date(run.startedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
          {' · '}{nameOf(run.actorId)}
          {seconds ? ` · ${seconds}초` : ''}
        </span>
      </div>
      {run.terminalReason && <p className="m-0 mt-1 text-body-sm text-warning">{run.terminalReason}</p>}

      {/* 그때 실린 문서 스냅샷 — 지금 문서가 아니라 그때 읽은 판 */}
      <Section title="그때 실린 근거">
        {grounds.length === 0
          ? <p className="m-0 text-body-sm text-ink-secondary">근거 없음 — 이 실행은 문서를 읽지 않았습니다.</p>
          : (
            <ul className="m-0 list-none">
              {grounds.map((g) => (
                <li key={g.id} className="flex items-center gap-2 border-b border-line py-1.5 text-body-sm last:border-b-0">
                  <span className="flex-1 truncate text-foreground">{g.quote || g.refId}</span>
                  <span className="flex-none text-label text-ink-secondary">{GROUND_KIND_LABEL[g.kind] ?? g.kind}</span>
                  {g.kind === 'image' ? (
                    <button
                      onClick={() => setImage({ groundId: g.id, label: g.quote || g.refId })}
                      className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset"
                    >
                      그때 본 그림
                    </button>
                  ) : (
                    <button
                      onClick={async () => {
                        try {
                          const r = await api.get<{ then?: string; now?: string; body?: string }>(`/api/runs/${runId}/grounds/${run.artifacts.find((a) => a.grounds.some((x) => x.id === g.id))?.id ?? ''}`)
                          setCompare({ ground: g, then: r.then ?? r.body ?? '', now: r.now ?? '' })
                        } catch (e) { setErr((e as ApiError).message) }
                      }}
                      className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset"
                    >
                      승인 당시 원문
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
      </Section>

      {image && <GroundImage groundId={image.groundId} label={image.label} onClose={() => setImage(null)} />}

      {compare && (
        <div className="mt-2 rounded-lg border border-line bg-panel p-3">
          <div className="flex items-center gap-2">
            <span className="text-body-sm font-semibold text-foreground">{compare.ground.quote || compare.ground.refId}</span>
            <span className="text-label text-ink-secondary">실행이 읽은 판</span>
            <div className="flex-1" />
            <button onClick={() => setCompare(null)} className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:text-foreground">닫기</button>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-3">
            <div>
              <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">그때 것 (실행이 읽은 것)</p>
              <pre className="m-0 mt-1 overflow-x-auto rounded-md border border-line bg-code-surface p-2 font-mono text-mono-sm text-foreground">{compare.then || '내용이 없습니다.'}</pre>
            </div>
            <div>
              <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">지금</p>
              <pre className="m-0 mt-1 overflow-x-auto rounded-md border border-line bg-code-surface p-2 font-mono text-mono-sm text-foreground">{compare.now || '지금 판을 가져오지 못했습니다.'}</pre>
            </div>
          </div>
        </div>
      )}

      {/* 그때의 스킬 — 스킬은 계속 바뀌므로 «그때 v3» 을 가리켜야 한다 */}
      <Section title="그때의 스킬">
        {run.skillVersion
          ? (
            <p className="m-0 text-body-sm text-foreground">
              {run.skillVersion.skill.name} · v{run.skillVersion.seq}
            </p>
          )
          : <p className="m-0 text-body-sm text-ink-secondary">스킬을 거치지 않은 실행입니다.</p>}
      </Section>

      <Section title="입력값">
        <pre className="m-0 overflow-x-auto rounded-md border border-line bg-code-surface p-2 font-mono text-mono-sm text-foreground">
          {run.input ? JSON.stringify(run.input, null, 2) : '입력값이 없습니다.'}
        </pre>
      </Section>

      <Section title={`도구 호출 ${run.steps.length}건`}>
        {run.steps.length === 0
          ? <p className="m-0 text-body-sm text-ink-secondary">기록된 호출이 없습니다.</p>
          : (
            <ul className="m-0 list-none">
              {run.steps.map((s) => (
                <li key={s.id} className="border-b border-line py-1.5 last:border-b-0">
                  <div className="flex items-center gap-2 text-body-sm">
                    <span className="w-4 flex-none font-mono text-mono-sm text-ink-secondary">{s.seq}</span>
                    <span className="flex-1 text-foreground">{s.label}</span>
                    <span className="flex-none text-label text-ink-secondary">{s.state}</span>
                    {s.detail != null && (
                      <button
                        onClick={() => setOpenStep((c) => (c === s.id ? null : s.id))}
                        aria-expanded={openStep === s.id}
                        className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset"
                      >
                        입출력 펼치기
                      </button>
                    )}
                  </div>
                  {openStep === s.id && s.detail != null && (
                    <pre className="m-0 mt-1 overflow-x-auto rounded-md border border-line bg-code-surface p-2 font-mono text-mono-sm text-foreground">
                      {JSON.stringify(s.detail, null, 2)}
                    </pre>
                  )}
                </li>
              ))}
            </ul>
          )}
      </Section>

      <Section title="산출물">
        {run.artifacts.length === 0
          ? <p className="m-0 text-body-sm text-ink-secondary">산출물이 없습니다.</p>
          : (
            <ul className="m-0 list-none">
              {run.artifacts.map((a) => (
                <li key={a.id} className="border-b border-line py-1.5 last:border-b-0">
                  <div className="flex items-center gap-2 text-body-sm">
                    <span className="text-label uppercase tracking-[0.06em] text-ink-secondary">{a.kind}</span>
                    <div className="flex-1" />
                    <span className="text-label text-ink-secondary">{a.accepted ? '사람이 받아들임' : '반영 안 됨'}</span>
                  </div>
                  <pre className="m-0 mt-1 overflow-x-auto font-mono text-mono-sm text-foreground">
                    {JSON.stringify(a.payload, null, 2).slice(0, 600)}
                  </pre>
                </li>
              ))}
            </ul>
          )}
      </Section>
    </>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-4">
      <div className="flex items-center gap-2">
        <h3 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{title}</h3>
        <span className="h-px flex-1 bg-line" />
      </div>
      <div className="mt-1.5">{children}</div>
    </section>
  )
}

/**
 * 근거로 쓰인 그림 한 장.
 *
 * **첨부가 지워진 뒤에도 뜬다.** 근거는 「그때 이 그림을 보고 만들었다」는 기록이라
 * 원본을 지웠다고 사라지면 되짚기가 성립하지 않는다(A-12). 서버는 근거로 쓰인 파일을
 * 첨부 삭제에서 건너뛰고, 여기서는 그 파일을 `grounds/:id/image` 로 가져온다.
 *
 * 원본이 없어졌으면 **그 사실을 적는다** — 「원본 첨부 열기」를 내밀어 놓고 눌렀을 때
 * 아무 일도 안 일어나는 것이 제일 나쁘다.
 */
function GroundImage({ groundId, label, onClose }: { groundId: string; label: string; onClose: () => void }) {
  const [src, setSrc] = useState<string | null>(null)
  const [meta, setMeta] = useState<{ attachmentGone?: boolean; issueId?: string; attachmentId?: string } | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  useEffect(() => {
    let url: string | null = null
    let alive = true

    void api.get<{ attachmentGone?: boolean; issueId?: string; attachmentId?: string }>(`/api/grounds/${groundId}`)
      .then((r) => { if (alive) setMeta(r) })
      .catch(() => undefined)

    void blobUrl(`/api/grounds/${groundId}/image`)
      .then((u) => {
        url = u
        // 이미 닫혔으면 바로 놓는다 — 안 그러면 탭을 닫을 때까지 남는다.
        if (alive) setSrc(u)
        else URL.revokeObjectURL(u)
      })
      .catch((e) => { if (alive) setFailed((e as ApiError).text) })

    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [groundId])

  return (
    <div className="mt-2 rounded-lg border border-line bg-panel p-3">
      <div className="flex items-center gap-2">
        <span className="text-body-sm font-semibold text-foreground">{label}</span>
        <span className="text-label text-ink-secondary">실행이 본 그림</span>
        <div className="flex-1" />
        <button onClick={onClose} className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:text-foreground">닫기</button>
      </div>

      {meta?.attachmentGone && (
        <p className="m-0 mt-2 rounded-md bg-warning-surface px-2 py-1 text-label text-warning">
          원본 첨부는 삭제되었습니다 — 근거로 보관된 그림입니다.
        </p>
      )}

      {failed
        ? <p className="m-0 mt-2 text-body-sm text-danger">{failed}</p>
        : src
          ? <img src={src} alt={label} className="mt-2 max-h-[28rem] max-w-full rounded-md border border-line object-contain" />
          : <p className="m-0 mt-2 text-body-sm text-ink-secondary">불러오는 중…</p>}

      {meta?.issueId && !meta.attachmentGone && (
        <p className="m-0 mt-2 text-label text-ink-secondary">
          <a href={`#issue?id=${meta.issueId}`} className="text-accent hover:underline">원본이 붙은 이슈 열기</a>
        </p>
      )}
    </div>
  )
}
