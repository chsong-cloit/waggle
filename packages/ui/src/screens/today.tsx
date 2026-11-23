import { Fragment, useCallback, useEffect, useId, useRef, useState } from 'react'
import { WAITING_KIND_LABEL } from '@waggle/contracts'
import { api, ApiError, errorText } from '@/lib/api'
import { browserTimeZone } from '@/lib/local-date'
import { cn } from '@/lib/cn'
import { useStream } from '@/lib/use-stream'
import { useAuth, getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'
import { StandupCard } from '@/components/standup-card'
import { OfflineNotice } from '@/components/primitives'

/**
 * `home` — 홈 (T-19 · R-10 · R-77 · R-78 · R-85).
 *
 * 로그인 후 착지 화면. **기다리는 것이 맨 위에 못 박혀 있고**, 처리하기 전까지 내려가지
 * 않는다(읽어도 내려가지 않는다). 나머지(내 이슈 · 오늘 일정)의 차례는 사람이 정한다
 * (R-132 «대시보드 위젯 구성» — 기획서 §3·§9-3 을 이 규칙으로 고쳤다).
 *
 * **섹션은 서로 독립이다.** 서버가 섹션별 오류를 따로 주므로(`errors[{section}]`)
 * 한 섹션이 죽어도 나머지는 그려진다. 착지 화면이 통째로 죽으면 갈 곳이 없어진다.
 * 응답이 통째로 실패해도(500) 섹션마다 «불러오지 못했습니다. 다시 시도» 를 세운다 —
 * 예전에는 오프라인일 때만 표시를 세우고 나머지는 삼켜, 섹션 넷이 아무 말 없이 빈 채로 남았다.
 *
 * **«오늘»은 보는 사람의 하루다.** 서버는 UTC 로 돌아서, 시간대를 안 보내면 한국 시각 0~9시에
 * 오늘 오후 일정이 빠졌다. 브라우저 시간대 이름을 `tz` 로 실어 보낸다.
 */

/** 인라인 처리의 결과 — 그 자리에 남는 글. `stale` 은 남이 먼저 처리해 서버가 줄만 닫은 것. */
interface Settled { text: string; stale?: boolean }

/**
 * 다시 받은 «나를 기다리는 것»에 **방금 처리한 줄을 남긴다.**
 *
 * 처리하면 서버가 줄을 닫고 스트림으로 알린다 → 화면이 다시 받는다 → 그 줄이 목록에서 빠진다.
 * 그러면 «처리했습니다»(§9-8 «그 세션에서 결과가 확정 표시»)가 눈 깜짝할 사이에 사라지고,
 * 키보드로 처리한 사람의 포커스도 같이 사라진다(§8). 이 화면을 떠나기 전까지는 제자리에 둔다.
 */
function keepSettled(prev: WaitingItem[] | null, next: WaitingItem[] | null, settled: Record<string, Settled>): WaitingItem[] | null {
  if (!prev || !next) return next
  const inNext = new Set(next.map((w) => w.id))
  const out = [...next]
  prev.forEach((w, at) => {
    if (!settled[w.id] || inNext.has(w.id)) return
    // 앞에 있던 줄 바로 뒤에 끼운다 — 원래 자리 근처.
    let insert = 0
    for (let i = at - 1; i >= 0; i--) {
      const j = out.findIndex((x) => x.id === prev[i]!.id)
      if (j >= 0) { insert = j + 1; break }
    }
    out.splice(insert, 0, w)
  })
  return out
}

interface WaitingItem {
  id: string
  kind: string
  title: string
  deepLink: string
  notice?: string
  inlineApprovable: boolean
  createdAt: string
}
interface MyIssueRow {
  id: string; key: string; title: string; statusName: string
  epicTitle: string | null; startsOn: string | null; dueOn: string | null; overdue: boolean
}
interface ScheduleRow { id: string; at: string; title: string; source: 'team'; deepLink?: string }
interface SprintSummary {
  id: string; name: string; endsOn: string; daysLeft: number
  sizeCommitted: number; sizeDone: number
  /** 담긴 이슈 수 · 끝난 수. */
  issueCount?: number; issueDone?: number
  /** 지금 진행 중인 일 — `coding` 은 그 이슈로 도는 코딩 세션이 지금 있다는 뜻. */
  working?: Array<{ key: string; title: string; assignee: string | null; coding: boolean }>
  /** 최근 움직임 — `byAi` 는 코딩 세션이 저절로 반영한 것. */
  recent?: Array<{ at: string; key: string; title: string; text: string; byAi: boolean }>
}
/**
 * 주 열에 놓이는 묶음과 그 이름.
 *
 * **순서를 바꿀 수 있는 묶음의 목록이기도 하다.** 서버가 주는 `homeLayout` 에는
 * «이번 스프린트»처럼 오른쪽 레일에 사는 것도 섞여 오는데, 그걸 거르지 않으면
 * 순서 목록에 이름만 뜨고 아래에는 아무것도 안 그려진다 — 눌러도 안 움직이는
 * 줄이 하나 생기는 셈이다.
 */
const SECTION_LABEL: Record<string, string> = {
  waiting: '나를 기다리는 것', myIssues: '내 이슈', schedule: '오늘 일정',
}

interface HomeResponse {
  waiting: WaitingItem[] | null
  myIssues: MyIssueRow[] | null
  schedule: ScheduleRow[] | null
  sprint: SprintSummary | null
  teamDocs: { count: number } | null
  errors: Array<{ section: string; code: string; message: string }>
}

export function Today() {
  const auth = useAuth()
  const me = getMe()
  const [home, setHome] = useState<HomeResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [offline, setOffline] = useState(false)
  /** 인라인 처리 결과 — 그 자리에서 확정 표시한다(수용 기준 8). */
  const [settled, setSettled] = useState<Record<string, Settled>>({})
  /** `load` 가 다시 받은 목록에 처리한 줄을 남길 때 읽는다(콜백이 옛 값을 쥐지 않게). */
  const settledRef = useRef(settled)
  settledRef.current = settled
  /** 응답이 통째로 실패했다(오프라인이 아닌데) — 받은 것이 없으면 섹션마다 오류를 세운다. */
  const [failedAll, setFailedAll] = useState(false)
  /** 이 줄을 처리했다 — 그 뒤에 포커스를 옮길 곳을 찾는다(§8 «처리 후 포커스가 사라지지 않는다»). */
  const [focusAfter, setFocusAfter] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  /** 처리하지 못한 건과 이유. 「처리했습니다」와 같은 자리에 반대 사실을 적는다. */
  const [failed, setFailed] = useState<Record<string, string>>({})
  /** 주 열의 순서. 서버가 «나를 기다리는 것»을 맨 앞에 못 박아 준다. */
  const [layout, setLayout] = useState<string[]>(() => getMe()?.homeLayout ?? ['waiting', 'myIssues', 'schedule'])
  const [editing, setEditing] = useState(false)

  /** 주 열이 실제로 그리는 묶음만 순서의 대상이다([[SECTION_LABEL]]). */
  const columnOrder = layout.filter((id) => id in SECTION_LABEL)

  const move = async (at: number, dir: -1 | 1) => {
    const to = at + dir
    // 0번은 «나를 기다리는 것» — 서버가 어차피 맨 앞으로 되돌린다. 여기서도 못 민다.
    if (at <= 0 || to <= 0 || to >= columnOrder.length) return
    const shown = [...columnOrder]
    ;[shown[at], shown[to]] = [shown[to]!, shown[at]!]
    // 레일 것(스프린트)은 건드리지 않고 뒤에 붙여 보낸다 — 서버가 아는 목록을 줄이지 않는다.
    const next = [...shown, ...layout.filter((id) => !(id in SECTION_LABEL))]
    setLayout(next)
    try { await api.put('/api/me/home-layout', { widgets: next.map((id, i) => ({ id, order: i })) }) }
    catch { setLayout(layout) }
  }
  const [rejecting, setRejecting] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const tz = browserTimeZone()
      const data = await api.get<HomeResponse>(`/api/home${tz ? `?tz=${encodeURIComponent(tz)}` : ''}`)
      setHome((prev) => ({ ...data, waiting: keepSettled(prev?.waiting ?? null, data.waiting, settledRef.current) }))
      setOffline(false)
      setFailedAll(false)
    } catch (e) {
      // 마지막으로 받은 내용을 지우지 않는다 — 저하 상태로 계속 보여 준다.
      // 연결은 됐는데 서버가 실패했으면(500) 받은 것이 없을 때 섹션마다 «불러오지 못했습니다» 를 세운다.
      if (e instanceof ApiError && e.isOffline) setOffline(true)
      else setFailedAll(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { if (auth.token) void load() }, [auth.token, load])

  // 「나를 기다리는 것」은 남이 만드는 것이라, 내 화면이 가만히 있으면 영영 안 보인다.
  useStream(['promotion', 'change', 'inbox', 'mention', 'suggestion', 'issue'], () => { if (auth.token) void load() })

  /*
    **처리한 뒤 포커스를 잃지 않는다**(§8 인라인 처리 «다음 항목으로»).

    처리하면 단추 자리가 «처리했습니다» 글로 바뀐다 — 포커스를 받던 단추가 없어져 몸통으로
    떨어졌다. 키보드로 처리하던 사람은 Tab 을 처음부터 다시 눌러야 했다. 다음 처리 안 한 줄의
    첫 칸(제목 링크)으로 옮기고, 다음 줄이 없으면 방금 처리한 줄의 결과 글로 옮긴다.
    사람이 그 사이 다른 곳으로 옮겨 갔으면 건드리지 않는다.
  */
  useEffect(() => {
    if (!focusAfter) return
    setFocusAfter(null)
    const list = listRef.current
    if (!list) return
    const rows = [...list.querySelectorAll<HTMLElement>('[data-waiting-row]')]
    const at = rows.findIndex((r) => r.dataset.waitingRow === focusAfter)
    const here = document.activeElement
    if (here && here !== document.body && !(at >= 0 && rows[at]!.contains(here))) return
    const next = rows.slice(at + 1).find((r) => !r.hasAttribute('data-settled'))
    const target = next?.querySelector<HTMLElement>('a[href], button:not([disabled])') ?? rows[at]?.querySelector<HTMLElement>('[data-result]')
    target?.focus()
  }, [focusAfter, settled])

  if (!auth.user) return null

  /** 응답이 통째로 실패했고 받은 것이 없으면 모든 섹션이 오류다 — 아무 말 없이 빈 채로 두지 않는다. */
  const sectionError = (name: string) =>
    home ? home.errors.find((e) => e.section === name) : failedAll ? { message: '불러오지 못했습니다.' } : undefined

  const settle = (id: string, result: Settled) => {
    setSettled((s) => ({ ...s, [id]: result }))
    setFailed((f) => { const n = { ...f }; delete n[id]; return n })
    setFocusAfter(id)
  }

  const approve = async (id: string) => {
    setBusy(id)
    try {
      await api.post(`/api/inbox/${id}/approve`)
      settle(id, { text: '처리했습니다.' })
    } catch (e) {
      // 남이 먼저 처리했다 — 서버가 줄을 닫았으니 «실패»가 아니라 그 사실을 그 자리에 적는다.
      if (e instanceof ApiError && e.code === 'already_settled') settle(id, { text: e.text, stale: true })
      // 승인은 **되돌릴 수 없는 쪽**이다. 실패를 삼키면 승인된 줄 알고 넘어간다.
      else setFailed((f) => ({ ...f, [id]: errorText(e) }))
    } finally { setBusy(null) }
  }

  const reject = async (id: string) => {
    if (!reason.trim()) { setReasonError(true); return }
    setBusy(id)
    try {
      await api.post(`/api/inbox/${id}/reject`, { reason })
      setRejecting(null); setReason(''); setReasonError(false)
      settle(id, { text: '처리했습니다.' })
    } catch (e) {
      if (e instanceof ApiError && e.code === 'already_settled') {
        setRejecting(null); setReason(''); setReasonError(false)
        settle(id, { text: e.text, stale: true })
      } else {
        // 사유는 지우지 않는다 — 다시 쓰게 만들지 않는다
        setFailed((f) => ({ ...f, [id]: errorText(e) }))
      }
    } finally { setBusy(null) }
  }

  /** 스프린트를 시작할 수 있는 사람에게만 «스프린트 시작» 을 건넨다 — 권한 밖 컨트롤은 부재(A-13.1). */
  const canStartSprint = !!me?.permissions?.some((p) => p === '*' || p === 'sprint_manage')
  const pendingCount = home?.waiting ? home.waiting.filter((w) => !settled[w.id]).length : undefined

  const today = new Date().toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' })
  const allEmpty =
    home !== null &&
    (home.waiting?.length ?? 0) === 0 &&
    (home.myIssues?.length ?? 0) === 0 &&
    (home.schedule?.length ?? 0) === 0 &&
    home.sprint === null

  /** 주 열의 묶음들. 순서는 서버가 준다(`homeLayout`). */
  const BLOCKS: Record<string, React.ReactNode> = {
    // 처리 전까지 상단에 남는다 — 서버가 맨 앞에 못 박는 이유다.
    waiting: (
        <Section title="나를 기다리는 것" count={pendingCount} error={sectionError('waiting')} onRetry={load} loading={loading && !home}>
          {home?.waiting && home.waiting.length > 0 && (
            <div ref={listRef} className="overflow-hidden rounded-lg border border-border bg-card" aria-live="polite">
              {home.waiting.map((w) => (
                <div
                  key={w.id}
                  data-waiting-row={w.id}
                  data-settled={settled[w.id] ? '' : undefined}
                  className="flex items-center gap-3 border-b border-l-2 border-line border-l-accent-bar px-3 py-2 last:border-b-0"
                >
                  <span className="flex-none whitespace-nowrap rounded-sm border border-border px-1.5 py-0.5 text-center text-label text-ink-secondary">
                    {WAITING_KIND_LABEL[w.kind] ?? w.kind}
                  </span>
                  <a href={w.deepLink} className="min-w-0 flex-1 text-body-sm text-foreground hover:text-accent-strong">
                    {w.title}
                    {w.notice && <span className="mt-0.5 block text-caption text-ink-secondary">{w.notice}</span>}
                  </a>

                  {failed[w.id] && (
                    <span className="flex flex-none items-center gap-1 text-label text-danger">
                      <Icon paths={icons.warning} size={14} />처리하지 못했습니다. {failed[w.id]}
                    </span>
                  )}

                  {settled[w.id] ? (
                    // 포커스를 받을 수 있게 둔다(-1) — 마지막 줄을 처리했을 때 포커스가 여기로 온다.
                    <span
                      data-result
                      tabIndex={-1}
                      className={cn(
                        'flex flex-none items-center gap-1 text-label focus:outline-none',
                        settled[w.id]!.stale ? 'text-ink-secondary' : 'text-success',
                      )}
                    >
                      <Icon paths={settled[w.id]!.stale ? icons.warning : icons.check} size={14} />{settled[w.id]!.text}
                    </span>
                  ) : w.inlineApprovable ? (
                    rejecting === w.id ? (
                      <span className="flex flex-none items-center gap-2">
                        <input
                          autoFocus
                          value={reason}
                          onChange={(e) => { setReason(e.target.value); setReasonError(false) }}
                          aria-label="반려 사유"
                          aria-invalid={reasonError || undefined}
                          className={cn(
                            'w-48 rounded-md border bg-inset px-2 py-1 text-body-sm text-foreground focus:outline-none',
                            reasonError ? 'border-danger' : 'border-border focus:border-accent',
                          )}
                        />
                        {reasonError && <span className="text-label text-danger">반려 사유를 적어야 합니다.</span>}
                        <button
                          onClick={() => void reject(w.id)}
                          disabled={busy === w.id || offline}
                          className="rounded-md border border-border px-2.5 py-1 text-label font-medium text-danger hover:bg-danger-surface disabled:opacity-50"
                        >
                          반려
                        </button>
                        <button
                          onClick={() => { setRejecting(null); setReason(''); setReasonError(false) }}
                          className="rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset"
                        >
                          취소
                        </button>
                      </span>
                    ) : (
                      <span className="flex flex-none gap-2">
                        <button
                          onClick={() => void approve(w.id)}
                          disabled={busy === w.id || offline}
                          className="rounded-md border border-border px-2.5 py-1 text-label font-medium text-success hover:bg-success-surface disabled:opacity-50"
                        >
                          승인
                        </button>
                        <button
                          onClick={() => setRejecting(w.id)}
                          disabled={busy === w.id || offline}
                          className="rounded-md border border-border px-2.5 py-1 text-label font-medium text-danger hover:bg-danger-surface disabled:opacity-50"
                        >
                          반려
                        </button>
                      </span>
                    )
                  ) : (
                    <a href={w.deepLink} className="inline-flex h-7 w-7 flex-none items-center justify-center rounded-md text-ink-secondary hover:bg-inset hover:text-foreground" aria-label="처리 지점으로 이동"><Icon paths={icons.arrowRight} size={15} /></a>
                  )}
                </div>
              ))}
            </div>
          )}
        </Section>
    ),
    myIssues: (
        <Section
          title="내 이슈"
          count={home?.myIssues?.length}
          error={sectionError('myIssues')}
          onRetry={load}
          loading={loading && !home}
          empty={home?.myIssues?.length === 0 ? '지금 맡은 이슈가 없습니다.' : undefined}
          emptyLink={{ href: '#/issues', label: '이슈 목록' }}
        >
          {home?.myIssues && home.myIssues.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-border bg-card">
              <table className="w-full min-w-[34rem] table-fixed text-body-sm">
                <thead className="bg-panel">
                  <tr className="text-label text-ink-secondary">
                    <th className="w-24 px-3 py-2 text-left font-medium">키</th>
                    <th className="px-3 py-2 text-left font-medium">제목</th>
                    <th className="w-24 px-3 py-2 text-left font-medium">상태</th>
                    <th className="w-32 px-3 py-2 text-left font-medium">에픽</th>
                    <th className="w-24 px-3 py-2 text-left font-medium">마감</th>
                  </tr>
                </thead>
                <tbody>
                  {home.myIssues.map((i) => (
                    <tr key={i.id} className="border-t border-line hover:bg-inset">
                      <td className="px-3 py-2"><span className="font-mono text-mono-sm text-ink-secondary">{i.key}</span></td>
                      <td className="max-w-0 px-3 py-2">
                        <a href={`#/issue?key=${i.key}`} className="block truncate text-foreground hover:text-accent-strong" title={i.title}>{i.title}</a>
                      </td>
                      <td className="truncate px-3 py-2 text-ink-secondary">{i.statusName}</td>
                      <td className="truncate px-3 py-2 text-ink-secondary" title={i.epicTitle ?? undefined}>{i.epicTitle ?? '-'}</td>
                      <td className="whitespace-nowrap px-3 py-2">
                        {i.overdue ? (
                          <span className="inline-flex items-center gap-1 text-label text-danger">
                            <Icon paths={icons.warning} size={13} className="flex-none" />마감 지남
                          </span>
                        ) : (
                          <span className="font-mono text-mono-sm text-ink-secondary">{i.dueOn ?? '-'}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
    ),
    schedule: (
            <Section
              title="오늘 일정"
              error={sectionError('schedule')}
              onRetry={load}
              loading={loading && !home}
              empty={home?.schedule?.length === 0 ? '오늘 일정이 없습니다.' : undefined}
            >
              {home?.schedule && home.schedule.length > 0 && (
                <div className="overflow-x-auto rounded-lg border border-border bg-card">
                  <table className="w-full min-w-[26rem] table-fixed text-body-sm">
                    <thead className="bg-panel">
                      <tr className="text-label text-ink-secondary">
                        <th className="w-20 px-3 py-2 text-left font-medium">시각</th>
                        <th className="px-3 py-2 text-left font-medium">일정</th>
                        <th className="w-16 px-3 py-2 text-left font-medium">출처</th>
                        <th className="w-20 px-3 py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {home.schedule.map((s) => (
                        <tr key={s.id} className="border-t border-line hover:bg-inset">
                          <td className="px-3 py-2">
                            <span className="font-mono text-mono-sm text-ink-secondary">
                              {new Date(s.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </td>
                          <td className="max-w-0 px-3 py-2">
                            <a href={s.deepLink ?? '#/calendar'} className="block truncate text-foreground hover:text-accent-strong" title={s.title}>{s.title}</a>
                          </td>
                          <td className="px-3 py-2">
                            <span className="rounded-sm border border-border px-1.5 py-0.5 text-label text-ink-secondary">팀</span>
                          </td>
                          {/*
                            **일정에서 바로 이슈를 만든다.**

                            회의에서 나온 할 일을 적으려면 이슈 화면으로 건너가 제목을
                            다시 치고, 그 일이 어느 회의에서 나왔는지는 사라졌다.
                            여기서 만들면 일정 제목이 그대로 따라간다.
                          */}
                          <td className="px-3 py-2 text-right">
                            <button
                              onClick={async () => {
                                try {
                                  const made = await api.post<{ key: string }>('/api/issues', {
                                    type: 'task', title: s.title, description: `일정 '${s.title}'에서 만들었습니다.`,
                                  })
                                  window.location.hash = `#/issue?key=${made.key}`
                                } catch (e) { setFailed((f) => ({ ...f, [s.id]: errorText(e) })) }
                              }}
                              className="rounded-md border border-border px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
                            >
                              이슈로
                            </button>
                            {/* 못 만들었으면 그 줄에서 말한다 — 예전에는 사유를 적어 두고 아무 데도 안 그렸다 */}
                            {failed[s.id] && (
                              <span className="mt-1 block text-left text-label text-danger">처리하지 못했습니다. {failed[s.id]}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>
    ),
  }


  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      {/* AI 미연결 — 상시 고지. 재연결 컨트롤을 두지 않는다(서버 설정이다) */}
      {me && !me.aiConnected && (
        <div className="flex flex-none items-center gap-2 border-b border-line bg-warning-surface px-6 py-2 text-body-sm text-warning">
          <Icon paths={icons.warning} size={15} className="flex-none" />
          AI가 연결되지 않았습니다. 관리자에게 문의하세요. 나머지 기능은 정상 동작합니다.
        </div>
      )}
      {/* 홈에서 막히는 것은 인라인 승인·반려다 — 그래서 «처리할 수 있습니다» 까지 말한다(§5·§7) */}
      {offline && <OfflineNotice then="연결되면 처리할 수 있습니다." />}

      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-6 py-4">
        <div className="flex items-baseline justify-between">
          <h1 className="m-0 text-heading text-foreground">홈</h1>
          <span className="font-mono text-mono-sm text-ink-secondary">{today}</span>
        </div>

        {allEmpty && (
          <p className="m-0 rounded-lg border border-border bg-card px-4 py-6 text-center text-body-sm text-ink-secondary">
            오늘 처리할 것이 없습니다. <a href="#/issues" className="text-accent-strong underline">이슈 목록</a>
          </p>
        )}

        {/*
          **순서는 사람이 정한다.**

          `PUT /api/me/home-layout` 은 있었는데 부팅 응답이 그 값을 안 줘서, 저장해도
          새로 고치면 원래대로 돌아갔다 — 저장되는 것처럼 보이는데 안 남는 것이 제일
          나쁘다. 이제 서버가 순서를 주고 여기서 그대로 그린다.

          «나를 기다리는 것»은 서버가 맨 앞에 못 박는다 — 처리 안 한 것이 화면에서
          밀려 내려가면 안 본다.
        */}
        {/*
          **두 칸이다.** 예전에는 묶음을 전부 세로로 쌓은 «뒤에» 빈 칸 하나와
          너비 80짜리 칸을 나란히 놓아서, 오른쪽 레일이 본문 오른쪽이 아니라
          **페이지 맨 아래 오른쪽 구석**에 앉았다 — 옆에는 아무것도 없는 빈 칸이
          한 칸 만큼 자리를 차지했다. 좁은 창에서는 아래로 쌓인다.
        */}
        <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <div className="flex justify-end">
              <button
                onClick={() => setEditing((v) => !v)}
                aria-pressed={editing}
                className="rounded-md border border-border px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
              >
                {editing ? '순서 바꾸기 끝' : '순서 바꾸기'}
              </button>
            </div>

            {columnOrder.map((id, at) => (
              <Fragment key={id}>
                {editing && at > 0 && (
                  // 아래 묶음에 붙은 손잡이처럼 보이게 둔다 — 버튼 두 개만 떠 있으면
                  // 어느 것을 미는 건지 알 수 없다.
                  <div className="-mb-2 flex items-center gap-1 rounded-t-lg border border-b-0 border-border bg-inset px-2 py-1">
                    <span className="text-label text-ink-secondary">{SECTION_LABEL[id]}</span>
                    <button
                      onClick={() => void move(at, -1)}
                      disabled={at <= 1}
                      aria-label={`${SECTION_LABEL[id]} 위로`}
                      className="rounded-md border border-border bg-card px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-40"
                    >위로</button>
                    <button
                      onClick={() => void move(at, 1)}
                      disabled={at >= columnOrder.length - 1}
                      aria-label={`${SECTION_LABEL[id]} 아래로`}
                      className="rounded-md border border-border bg-card px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-40"
                    >아래로</button>
                  </div>
                )}
                {BLOCKS[id]}
              </Fragment>
            ))}

            {/*
              스탠드업 초안 — 어제 한 일 · 오늘 할 일 · 막힌 것(R-147). 순서를 바꾸는 묶음이 아니다:
              하루에 한 번 보는 것이라 늘 주 열의 끝에 선다. 혼자 불러오고 혼자 실패한다(홈의 다른 묶음과 독립).
            */}
            <StandupCard />
          </div>

          {/* 요약 카드는 레일에 둔다 — 순서를 바꾸는 대상이 아니다. */}
          <aside className="flex w-full flex-none flex-col gap-3 xl:w-80">
            {/*
              **이 팀이 아는 것.**

              처음 들어온 사람이 제일 먼저 묻는 것은 「우리 팀 컨벤션 문서 어디 있어요?」다.
              그런데 물을 필요가 없다 — 승인된 문서는 이미 그 사람의 AI 에 실려 있다.
              그 사실을 숫자로 띄워 두면 묻는 대신 눌러 본다.

              승인본만 센다. 개인 문서와 검토 중은 세션에 안 흐르므로, 그것까지 세면
              이 카드가 「AI 가 아는 것」을 부풀려 말하게 된다.
            */}
            {home?.teamDocs && home.teamDocs.count > 0 && (
              <a
                href="#/knowledge"
                className="flex items-center gap-3 rounded-lg border border-border bg-card p-3 no-underline hover:border-accent"
              >
                <div className="min-w-0 flex-1">
                  <p className="m-0 text-body-sm font-medium text-foreground">팀 문서 {home.teamDocs.count}건</p>
                  <p className="m-0 mt-0.5 text-label text-ink-secondary">내 AI 세션에 이미 실려 있습니다.</p>
                </div>
                <span aria-hidden="true" className="flex-none text-ink-secondary">→</span>
              </a>
            )}

            <Section title="이번 스프린트" error={sectionError('sprint')} onRetry={load} loading={loading && !home}>
              {home && (home.sprint ? (
                <>
                <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card p-3">
                  <div className="min-w-0">
                    <div className="truncate text-body-sm text-foreground">
                      {home.sprint.name}, 남은 {home.sprint.daysLeft}일
                    </div>
                    <div className="font-mono text-mono-sm text-ink-secondary">
                      {home.sprint.issueCount !== undefined && <>이슈 {home.sprint.issueDone ?? 0} / {home.sprint.issueCount}, </>}
                      담긴 크기 {home.sprint.sizeCommitted}, 완료 {home.sprint.sizeDone}
                    </div>
                  </div>
                  <a
                    href="#/board"
                    className="flex-none rounded-md border border-border px-2.5 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
                  >
                    보드로
                  </a>
                </div>
                {/*
                  **스프린트는 코딩에서 흘러나온다** — 사람이 카드를 옮기지 않아도 지금 무엇이 진행 중이고
                  방금 무엇이 움직였는지가 여기 보인다. 코딩 세션이 저절로 반영한 것은 «AI» 로 표시한다.
                */}
                <SprintFlow sprint={home.sprint} />
                </>
              ) : (
                <p className="m-0 rounded-lg border border-border bg-card px-3 py-4 text-body-sm text-ink-secondary">
                  진행 중인 스프린트가 없습니다.
                  {/* 스프린트는 백로그에서 시작한다 — 시작할 수 있는 사람에게만 길을 건넨다(§5) */}
                  {canStartSprint && <> <a href="#/backlog" className="text-accent-strong underline">스프린트 시작</a></>}
                </p>
              ))}
            </Section>
          </aside>
        </div>
      </div>
    </div>
  )
}

/**
 * 섹션 하나 — 제목·건수·오류·빈 상태를 함께 진다.
 * 섹션끼리 독립이므로 오류·빈 상태가 이 안에서 끝난다.
 */
/** 이번 스프린트의 흐름 — 지금 진행 중인 일과 최근 움직임. 둘 다 비면 아무것도 그리지 않는다. */
function SprintFlow({ sprint }: { sprint: SprintSummary }) {
  const working = sprint.working ?? []
  const recent = sprint.recent ?? []
  if (working.length === 0 && recent.length === 0) return null
  return (
    // 이 섹션은 홈의 좁은 칸에 선다 — 두 상자를 옆으로 놓으면 제목이 몇 글자로 눌린다. 세로로 쌓는다.
    <div className="mt-2 flex flex-col gap-2">
      <div className="rounded-lg border border-border bg-card p-3">
        <p className="m-0 text-label text-ink-secondary">진행 중인 작업</p>
        {working.length === 0
          ? <p className="m-0 mt-1 text-body-sm text-ink-secondary">진행 중인 이슈가 없습니다.</p>
          : (
            <ul className="m-0 mt-1 list-none p-0">
              {working.map((w) => (
                <li key={w.key} className="flex items-center gap-2 border-b border-border py-1.5 text-body-sm last:border-b-0">
                  <a href={`#/issue?key=${w.key}`} className="flex-none font-mono text-mono-sm text-ink-secondary no-underline hover:underline">{w.key}</a>
                  <span className="min-w-0 flex-1 truncate text-foreground" title={w.title}>{w.title}</span>
                  {w.coding && (
                    <span className="flex flex-none items-center gap-1 rounded-sm bg-accent-surface px-1.5 py-0.5 text-label text-foreground">
                      <span className="size-1.5 animate-pulse rounded-full bg-accent" aria-hidden="true" />
                      코딩 중
                    </span>
                  )}
                  {w.assignee && <span className="flex-none text-label text-ink-secondary">{w.assignee}</span>}
                </li>
              ))}
            </ul>
          )}
      </div>
      <div className="rounded-lg border border-border bg-card p-3">
        <p className="m-0 text-label text-ink-secondary">최근 움직임</p>
        {recent.length === 0
          ? <p className="m-0 mt-1 text-body-sm text-ink-secondary">아직 움직임이 없습니다.</p>
          : (
            <ul className="m-0 mt-1 list-none p-0">
              {recent.map((r, i) => (
                <li key={i} className="flex items-center gap-2 border-b border-border py-1.5 text-body-sm last:border-b-0">
                  <a href={`#/issue?key=${r.key}`} className="flex-none font-mono text-mono-sm text-ink-secondary no-underline hover:underline">{r.key}</a>
                  <span className="min-w-0 flex-1 truncate text-foreground" title={r.title}>{r.text}</span>
                  {r.byAi && <span className="flex-none rounded-sm bg-ai-surface px-1.5 py-0.5 text-label text-ai">AI</span>}
                  <span className="flex-none font-mono text-mono-sm text-ink-secondary">
                    {new Date(r.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </li>
              ))}
            </ul>
          )}
      </div>
    </div>
  )
}

function Section({
  title, count, error, onRetry, loading, empty, emptyLink, children,
}: {
  title: string
  count?: number
  error?: { message: string }
  onRetry: () => void
  loading: boolean
  empty?: string
  emptyLink?: { href: string; label: string }
  children?: React.ReactNode
}) {
  const headingId = useId()
  return (
    // 제목으로 이름을 단다 — 화면 낭독기가 «나를 기다리는 것» 영역으로 읽고 그리로 건너뛴다(§8 섹션).
    <section className="flex flex-col gap-2" aria-labelledby={headingId}>
      <div className="flex items-center gap-2">
        <h2 id={headingId} className="m-0 text-body-sm font-semibold text-ink-secondary">{title}</h2>
        {count !== undefined && (
          <span className="rounded-sm bg-inset px-1.5 font-mono text-mono-sm text-ink-secondary">{count}</span>
        )}
      </div>

      {loading ? (
        <div className="h-16 animate-w-pulse rounded-lg border border-border bg-card" aria-hidden="true" />
      ) : error ? (
        <p className="m-0 flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-body-sm text-ink-secondary">
          <Icon paths={icons.warning} size={14} className="flex-none text-warning" />
          불러오지 못했습니다.
          <button onClick={onRetry} className="text-accent-strong underline">다시 시도</button>
        </p>
      ) : empty ? (
        <p className="m-0 rounded-lg border border-border bg-card px-3 py-4 text-body-sm text-ink-secondary">
          {empty}
          {emptyLink && (
            <> <a href={emptyLink.href} className="text-accent-strong underline">{emptyLink.label}</a></>
          )}
        </p>
      ) : (
        children
      )}
    </section>
  )
}
