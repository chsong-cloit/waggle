import { useCallback, useEffect, useId, useState } from 'react'
import { api, ApiError, errorText } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'

/**
 * `releases` — 릴리스(R-110~R-116). 시안 Rel1~3.
 *
 * **무엇을 언제 내보냈나.** 릴리스는 이슈의 묶음이고, 설명 초안의 문장마다
 * 어느 이슈에서 왔는지 근거가 붙는다 — 근거 없는 문장은 만들지 않는다.
 *
 * 담긴 이슈가 없으면 초안 생성이 **비활성**이다. 근거가 없으면 지어낼 수밖에 없다.
 *
 * **릴리스 관리는 권한 스킴의 `release_manage`** 다(기본 팀장·관리자 · A-13.1). 권한이 없으면
 * 만들기·담기·빼기·초안·«릴리스» 단추를 **그리지 않는다**(비활성이 아니라 부재). 서버도 403 으로 막는다.
 * 누구나 목록·담긴 이슈·설명을 읽을 수는 있다.
 */

/** `/me` 의 권한 투영(서버가 권한 스킴으로 계산) — 화면이 역할 이름으로 따로 판정하지 않는다. */
function canManageReleases(): boolean {
  return !!getMe()?.permissions?.some((p) => p === '*' || p === 'release_manage')
}

interface Release {
  id: string
  name: string
  state: string
  dueOn: string | null
  releasedAt: string | null
  notes: string
  version: number
}
interface IssueRow { id: string; key: string; title: string; statusId: string | null; dueOn: string | null }
interface StatusRow { id: string; name: string; category: string }

const STATE_LABEL: Record<string, string> = { planned: '계획', active: '진행', released: '릴리스됨' }

export function Releases() {
  const [releases, setReleases] = useState<Release[]>([])
  const [statuses, setStatuses] = useState<StatusRow[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const [creating, setCreating] = useState(false)

  const projectId = getMe()?.projectId ?? ''
  const canManage = canManageReleases()

  const load = useCallback(async () => {
    try {
      const list = await api.get<Release[]>(`/api/projects/${projectId}/releases`)
      setReleases(list)
      setOpenId((cur) => cur ?? list[0]?.id ?? null)
      setOffline(false); setFailed(null)
    } catch (e) {
      const err = e as ApiError
      setOffline(err.isOffline); setFailed(err.message)
    }
  }, [projectId])

  useEffect(() => { void load() }, [load])

  /** 지금 열린 릴리스. 목록에 없으면 `undefined` — 없는 것을 여는 자리를 없앤다. */
  const openRelease = openId ? releases.find((r) => r.id === openId) : undefined
  useEffect(() => {
    if (!projectId) return
    void api.get<StatusRow[]>(`/api/projects/${projectId}/statuses`).then(setStatuses).catch(() => undefined)
  }, [projectId])

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <nav aria-label="릴리스" className="flex w-56 flex-none flex-col border-r border-border bg-panel">
        <div className="flex flex-none items-center gap-2 border-b border-line px-3 py-2">
          <span className="text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">릴리스</span>
          <div className="flex-1" />
          {canManage && (
            <button onClick={() => setCreating(true)} disabled={offline} className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60">
              새 릴리스
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {releases.length === 0 && (
            <p className="m-0 px-1 py-2 text-body-sm text-ink-secondary">아직 릴리스가 없습니다.</p>
          )}
          {releases.map((r) => (
            <button
              key={r.id}
              onClick={() => setOpenId(r.id)}
              aria-current={openId === r.id ? 'page' : undefined}
              className={cn(
                'block w-full rounded-md px-2 py-1.5 text-left',
                openId === r.id ? 'bg-inset text-foreground' : 'text-ink-secondary hover:bg-inset hover:text-foreground',
              )}
            >
              <span className={cn('block text-body-sm', openId === r.id && 'font-semibold')}>{r.name}</span>
              <span className="block font-mono text-mono-sm text-ink-secondary">
                {STATE_LABEL[r.state] ?? r.state}
                {r.releasedAt ? ` · ${new Date(r.releasedAt).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })}` : r.dueOn ? ` · ${day(r.dueOn)} 예정` : ''}
              </span>
            </button>
          ))}
        </div>
      </nav>

      {/*
        고른 릴리스가 목록에 **아직/이미 없을 수 있다** — 방금 만든 것이 목록에 들어오기
        전이거나, 다른 사람이 지운 뒤다. 예전에는 `find(...)!` 로 단언하고 넘겼는데
        그러면 `release.notes` 에서 터지며 **화면이 통째로 하얘졌다.** 단언은 사실이
        아니었다. 없으면 없다고 말하고 목록은 계속 쓸 수 있게 둔다.
      */}
      {!openRelease
        ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2">
            <p className="m-0 text-body text-foreground">
              {openId ? '이 릴리스를 불러오지 못했습니다.' : failed && !offline ? failed : '릴리스를 고르거나 새로 만드세요.'}
            </p>
            <p className="m-0 text-body-sm text-ink-secondary">
              {openId ? '목록에서 다시 고르거나 새로 고쳐 보세요.' : '무엇을 언제 내보냈는지 여기 남습니다.'}
            </p>
          </div>
        )
        : <ReleaseDetail key={openRelease.id} release={openRelease} statuses={statuses} offline={offline} canManage={canManage} onChanged={() => void load()} />}

      {creating && (
        <NewRelease
          projectId={projectId}
          onCancel={() => setCreating(false)}
          // 목록에 들어온 **뒤에** 연다 — 순서가 반대면 한 프레임 동안 없는 것을 연다.
          onCreated={async (id) => { setCreating(false); await load(); setOpenId(id) }}
        />
      )}
    </div>
  )
}

/**
 * 날짜 한 칸 — «9/14».
 *
 * 서버는 날짜 칸도 ISO **일시**로 준다(`2026-09-14T00:00:00.000Z`). 예전에는
 * `slice(5)` 로 앞 5글자만 떼서 붙였는데, 그러면 화면에 «09/14T00:00:00.000Z 예정»
 * 이 그대로 찍혔다 — 날짜 칸은 날짜로 읽혀야 한다.
 */
function day(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })
}

function NewRelease({ projectId, onCancel, onCreated }: { projectId: string; onCancel: () => void; onCreated: (id: string) => void | Promise<void> }) {
  const [name, setName] = useState('')
  const [dueOn, setDueOn] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const nameId = useId()
  const dueId = useId()
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label="새 릴리스">
      <div className="w-full max-w-sm rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">새 릴리스</h2>
        {err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}
        <label htmlFor={nameId} className="mt-3 block text-label text-ink-secondary">이름</label>
        <input id={nameId} value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="v0.3" className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground" />
        <label htmlFor={dueId} className="mt-2 block text-label text-ink-secondary">예정일</label>
        <input id={dueId} type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground" />
        <div className="mt-3 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">취소</button>
          <button
            onClick={async () => {
              if (!name.trim()) { setErr('릴리스 이름을 입력하세요.'); return }
              try {
                const r = await api.post<{ id: string }>(`/api/projects/${projectId}/releases`, { name: name.trim(), dueOn: dueOn || undefined })
                await onCreated(r.id)
                // 서버가 적은 사정을 그대로 — `conflict` 의 카탈로그 문구(«다른 사람이 먼저 수정했습니다…»)는
                // 같은 이름 거절에는 거짓말이다. 사정은 detail(«같은 이름의 릴리스가 있습니다.»)에 온다.
              } catch (e) { setErr(errorText(e)) }
            }}
            disabled={!name.trim()}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            만들기
          </button>
        </div>
      </div>
    </div>
  )
}

function ReleaseDetail({
  release, statuses, offline, canManage, onChanged,
}: { release: Release; statuses: StatusRow[]; offline: boolean; canManage: boolean; onChanged: () => void }) {
  const [issues, setIssues] = useState<IssueRow[]>([])
  const [picking, setPicking] = useState(false)
  const [draft, setDraft] = useState<{ draft: string; issueCount: number } | null>(null)
  const [notes, setNotes] = useState(release.notes ?? '')
  const [err, setErr] = useState<string | null>(null)
  const headId = useId()

  /** 설명을 저장한다 — 칸을 벗어날 때와 «확정» 을 누를 때 같은 길을 지난다. */
  const saveNotes = async (next: string) => {
    if (next === (release.notes ?? '')) return
    try { await api.patch(`/api/releases/${release.id}`, { notes: next, version: release.version }); onChanged() }
    catch (e) { setErr(errorText(e)) }
  }

  const doneIds = new Set(statuses.filter((s) => s.category === 'done').map((s) => s.id))

  const load = useCallback(async () => {
    try {
      // 릴리스에 담긴 이슈 — 서버가 fixVersion 으로 잇는다.
      //
      // 전에는 여기서 `/api/issues/query` 로 이슈 200건을 받아 놓고 `.filter(() => false)`
      // 로 통째로 버렸다. 릴리스를 열 때마다 아무도 안 읽는 목록을 한 번씩 받아 온 셈이다.
      setIssues(await api.get<IssueRow[]>(`/api/releases/${release.id}/issues`))
    } catch (e) {
      setErr(errorText(e))
    }
  }, [release.id])

  useEffect(() => { void load() }, [load])
  useEffect(() => { setNotes(release.notes ?? ''); setDraft(null) }, [release.id, release.notes])

  const open = issues.filter((i) => !i.statusId || !doneIds.has(i.statusId))
  const released = release.state === 'released'
  /** 고칠 수 있나 — 권한이 있고 아직 내보내지 않았을 때. */
  const editable = canManage && !released

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* 머리에 이름을 단다(릴리스 이름) — 상태·예정일·단추가 어느 릴리스의 것인지 묶어 읽힌다 */}
      <header role="group" aria-labelledby={headId} className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
        <h1 id={headId} className="m-0 min-w-0 truncate text-heading text-foreground" title={release.name}>{release.name}</h1>
        <span className="flex-none rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">{STATE_LABEL[release.state] ?? release.state}</span>
        {release.dueOn && !released && (
          <span className="flex-none whitespace-nowrap font-mono text-mono-sm text-ink-secondary">예정 {day(release.dueOn)}</span>
        )}
        <div className="flex-1" />
        {editable && (
          <>
            <button onClick={() => setPicking(true)} disabled={offline} className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60">
              이슈 담기
            </button>
            <button
              onClick={async () => {
                try { setDraft(await api.post<{ draft: string; issueCount: number }>(`/api/releases/${release.id}/notes-draft`, {})) }
                catch (e) { setErr(errorText(e)) }
              }}
              disabled={offline || issues.length === 0}
              title={issues.length === 0 ? '담긴 이슈가 없어 초안을 만들 수 없습니다.' : undefined}
              className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
            >
              설명 초안
            </button>
            <button
              onClick={async () => {
                try { await api.post(`/api/releases/${release.id}/release`, { notes }); onChanged() }
                catch (e) { setErr(errorText(e)) }
              }}
              disabled={offline}
              className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
            >
              릴리스
            </button>
          </>
        )}
      </header>

      {err && <p className="m-0 flex-none border-b border-line bg-danger-surface px-4 py-2 text-body-sm text-danger">{err}</p>}

      <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4">
        {open.length > 0 && !released && (
          <p className="m-0 mb-3 flex items-center gap-2 rounded-md border border-line bg-warning-surface px-3 py-2 text-body-sm text-warning">
            <Icon paths={icons.warning} size={14} className="flex-none" />
            아직 끝나지 않은 이슈가 {open.length}건 담겨 있습니다.
          </p>
        )}

        {draft && (
          <section className="mb-4 rounded-lg border border-dashed border-ai-line bg-ai-surface p-3">
            <div className="flex items-center gap-2">
              <span className="text-body-sm font-semibold text-foreground">설명 초안</span>
              <span className="text-label text-ink-secondary">이슈 {draft.issueCount}건에서</span>
              <div className="flex-1" />
              {/*
                **누르는 즉시 저장한다**(SURFACES §3.12 «사람이 고쳐 확정»). 예전에는 설명 칸에 옮겨 적기만
                하고 저장은 칸의 `onBlur` 에서만 일어나서, 확정하고 다른 릴리스를 누르면 사라졌다.
              */}
              <button
                onClick={() => { const text = draft.draft; setNotes(text); setDraft(null); void saveNotes(text) }}
                className="rounded-md bg-accent px-2.5 py-0.5 text-label font-medium text-accent-fg hover:bg-accent-hover"
              >
                확정
              </button>
              <button onClick={() => setDraft(null)} className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:text-foreground">닫기</button>
            </div>
            <pre className="m-0 mt-2 whitespace-pre-wrap font-mono text-mono-sm text-foreground">{draft.draft || '담긴 완료 이슈가 없습니다.'}</pre>
          </section>
        )}

        <section>
          <div className="flex items-center gap-2">
            <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">담긴 이슈</h2>
            <span className="font-mono text-mono-sm text-ink-secondary">{issues.length}</span>
            <span className="h-px flex-1 bg-line" />
          </div>
          {issues.length === 0
            ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">아직 담긴 이슈가 없습니다.</p>
            : (
              <table className="mt-2 w-full border-collapse text-body-sm">
                <thead>
                  <tr className="border-b border-line text-left">
                    {['키', '제목', '상태', '작업'].map((h) => (
                      <th key={h} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {issues.map((i) => {
                    const st = statuses.find((s) => s.id === i.statusId)
                    return (
                      <tr key={i.id} className="border-b border-line">
                        <td className="px-2 py-1.5">
                          <a href={`#/issue?key=${i.key}`} className="font-mono text-mono-sm text-ink-secondary hover:text-foreground">{i.key}</a>
                        </td>
                        <td className="px-2 py-1.5 text-foreground">{i.title}</td>
                        <td className="px-2 py-1.5 text-ink-secondary">{st?.name ?? '—'}</td>
                        <td className="px-2 py-1.5">
                          {editable && (
                            <button
                              onClick={async () => {
                                try { await api.delete(`/api/releases/${release.id}/issues/${i.id}`); await load() }
                                catch (e) { setErr(errorText(e)) }
                              }}
                              className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset"
                            >
                              빼기
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
        </section>

        <section className="mt-5">
          <div className="flex items-center gap-2">
            <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">릴리스 설명</h2>
            <span className="h-px flex-1 bg-line" />
          </div>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => void saveNotes(notes)}
            rows={6}
            disabled={released || offline}
            // 권한이 없으면 읽기만 한다 — 고치는 칸이 아니라 설명을 보여 주는 자리다
            readOnly={!canManage}
            aria-label="릴리스 설명"
            className="mt-2 w-full rounded-md border border-line bg-canvas px-3 py-2 text-body-sm text-foreground disabled:opacity-60"
          />
        </section>
      </div>

      {picking && (
        <IssuePicker
          releaseId={release.id}
          already={new Set(issues.map((i) => i.id))}
          statuses={statuses}
          onCancel={() => setPicking(false)}
          onDone={() => { setPicking(false); void load() }}
        />
      )}
    </div>
  )
}

/** 완료된 것만 보이게 좁혀 고른다. 이미 이 릴리스에 담긴 것은 목록에서 뺀다. */
function IssuePicker({
  releaseId, already, statuses, onCancel, onDone,
}: {
  releaseId: string
  already: Set<string>
  statuses: StatusRow[]
  onCancel: () => void
  onDone: () => void
}) {
  const [rows, setRows] = useState<IssueRow[]>([])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [onlyDone, setOnlyDone] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const q = onlyDone
      ? { kind: 'group', join: 'and', nodes: [{ kind: 'cond', field: 'status.category', op: '=', values: ['완료'] }] }
      : undefined
    void api.post<{ items: IssueRow[] }>('/api/issues/query', { q, limit: 200 })
      .then((r) => setRows(r.items.filter((i) => !already.has(i.id))))
      .catch((e) => setErr(errorText(e)))
  }, [onlyDone, already])

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label="이슈 담기">
      <div className="flex max-h-[80vh] w-full max-w-2xl flex-col rounded-xl border border-line bg-panel p-4">
        <div className="flex items-center gap-2">
          <h2 className="m-0 text-body font-semibold text-foreground">이슈 담기</h2>
          <label className="flex items-center gap-1.5 text-label text-ink-secondary">
            <input type="checkbox" checked={onlyDone} onChange={(e) => setOnlyDone(e.target.checked)} />
            완료만
          </label>
          <div className="flex-1" />
          <span className="font-mono text-mono-sm text-ink-secondary">{rows.length}건 중 {picked.size}건</span>
        </div>
        {err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}

        <div className="mt-2 min-h-0 flex-1 overflow-auto">
          {rows.length === 0
            ? <p className="m-0 py-6 text-center text-body-sm text-ink-secondary">담을 수 있는 이슈가 없습니다.</p>
            : (
              <table className="w-full border-collapse text-body-sm">
                <thead>
                  <tr className="border-b border-line text-left">
                    <th className="w-8 px-2 py-1.5" />
                    {['키', '제목', '상태'].map((h) => (
                      <th key={h} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((i) => (
                    <tr key={i.id} className="border-b border-line">
                      <td className="px-2 py-1.5">
                        <input
                          type="checkbox"
                          checked={picked.has(i.id)}
                          onChange={() => setPicked((p) => {
                            const n = new Set(p)
                            if (n.has(i.id)) n.delete(i.id)
                            else n.add(i.id)
                            return n
                          })}
                          aria-label={`${i.key} 고르기`}
                        />
                      </td>
                      <td className="px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">{i.key}</td>
                      <td className="px-2 py-1.5 text-foreground">{i.title}</td>
                      <td className="px-2 py-1.5 text-ink-secondary">{statuses.find((s) => s.id === i.statusId)?.name ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </div>

        <div className="mt-3 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">취소</button>
          <button
            onClick={async () => {
              setBusy(true)
              try {
                for (const id of picked) await api.post(`/api/releases/${releaseId}/issues/${id}`, {})
                onDone()
              } catch (e) { setErr(errorText(e)) } finally { setBusy(false) }
            }}
            disabled={picked.size === 0 || busy}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            {busy ? '담는 중' : `선택한 ${picked.size}건 담기`}
          </button>
        </div>
      </div>
    </div>
  )
}
