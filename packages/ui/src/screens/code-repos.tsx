import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  REPO_DEFAULT_BASE_URL, RepoName,
  type RepoConnectionCreated, type RepoConnectionView, type RepoMove, type RepoProbeResult, type RepoProvider,
} from '@waggle/contracts'
import { api, API_BASE, errorText } from '@/lib/api'
import { cn } from '@/lib/cn'
import { localHm, localYmd } from '@/lib/local-date'
import { Icon, icons } from '@/components/icon'
import { CopyButton } from '@/components/primitives'

/**
 * 프로젝트 설정 «코드 저장소» 탭 — 이 프로젝트의 코드가 있는 저장소를 연결한다(F-16 · R-134 · R-136 · R-137).
 *
 * 연결하면 브랜치·커밋·PR 이 **이슈 키로** 이슈에 붙고, PR 이 열리고 머지되면 이슈가 따라 움직인다.
 * Waggle 은 저장소를 읽기만 한다(A-17) — 그래서 받는 것도 읽기 토큰이다. 쓰는 일은 「AI에게 맡기기」 하나뿐이고(T-20),
 * 그 토큰은 연결 줄 아래에서 따로 받는다(`WriteToken`).
 *
 * 비밀은 둘이고 다루는 법이 다르다:
 *  · **읽기 토큰** — 넣을 수만 있고 다시 못 읽는다. 목록에는 없다. 바꾸려면 새로 넣는다.
 *  · **웹훅 비밀 값** — 서버가 만들고, 사람이 호스트의 웹훅 설정에 붙여 넣어야 해서 **한 번** 보여 준다.
 *    닫으면 다시 못 본다 — 잃어버렸으면 «비밀 값 새로 받기».
 *
 * 웹훅을 걸지 않아도 된다. 걸면 사건이 바로 오고, 안 걸면 주기적으로 끌어온다 — 서버가 사내망에 있어
 * 호스트가 닿지 못하는 팀은 뒤의 길만 쓴다.
 */

const inputCls = 'w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground'
const btnCls = 'rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60'
const primaryCls = 'rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60'

const PROVIDER_LABEL: Record<RepoProvider, string> = { github: 'GitHub', gitlab: 'GitLab' }
/** 호스트가 부르는 이름 그대로 — GitHub 은 PR, GitLab 은 MR. */
const CHANGE_WORD: Record<RepoProvider, string> = { github: 'PR', gitlab: 'MR' }
const BASE_HINT: Record<RepoProvider, string> = {
  github: 'GitHub Enterprise Server 는 https://호스트/api/v3 을 적습니다.',
  gitlab: '사내 GitLab 은 https://호스트 를 적습니다.',
}
const HOOK_HINT: Record<RepoProvider, string> = {
  github: '저장소 Settings › Webhooks 에서 Content type 을 application/json 으로 두고, Pull requests, Pushes, Check runs 사건을 고르세요.',
  gitlab: '프로젝트 Settings › Webhooks 에서 Secret token 에 비밀 값을 넣고, Push events, Merge request events, Pipeline events 를 고르세요.',
}

interface StatusRow { id: string; name: string; category: string }
type Note = { tone: 'ok' | 'bad'; text: string }

/** 맞추는 중일 때 목록을 다시 읽는 간격 — 끌어오는 것은 worker 라 끝난 것을 화면이 물어봐야 안다. */
const POLL_MS = 2_000

export function CodeRepos({ projectId, locked }: { projectId: string; locked: boolean }) {
  const base = `/api/projects/${projectId}/repos`
  const [rows, setRows] = useState<RepoConnectionView[] | null>(null)
  const [statuses, setStatuses] = useState<StatusRow[]>([])
  const [note, setNote] = useState<Note | null>(null)
  const [adding, setAdding] = useState(false)
  /** 방금 받은 웹훅 비밀 값 — 닫으면 다시 못 본다. */
  const [hook, setHook] = useState<RepoConnectionCreated | null>(null)
  /** 이 서버에 서버 작업 공간이 켜져 있는가 — 꺼져 있으면 쓰기 토큰 칸 대신 안내만 보인다. 못 읽었으면 그 자리를 그리지 않는다. */
  const [delegation, setDelegation] = useState<boolean | null>(null)

  const load = useCallback(async () => {
    try {
      setRows(await api.get<RepoConnectionView[]>(base))
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
    }
  }, [base])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    void api.get<{ enabled: boolean }>('/api/delegation').then((d) => setDelegation(d.enabled)).catch(() => setDelegation(null))
  }, [])
  useEffect(() => {
    // 고르기의 선택지 — 못 읽어도 «자동 · 옮기지 않음» 은 고를 수 있다
    void api.get<StatusRow[]>(`/api/projects/${projectId}/statuses`).then(setStatuses).catch(() => setStatuses([]))
  }, [projectId])

  // 맞추는 중인 연결이 있으면 끝날 때까지 다시 읽는다
  const syncing = rows?.some((r) => r.syncState === 'syncing') ?? false
  useEffect(() => {
    if (!syncing) return
    const t = window.setInterval(() => void load(), POLL_MS)
    return () => window.clearInterval(t)
  }, [syncing, load])

  /** 해 보고 결과를 위 한 줄에 적는다. 됐는지를 돌려준다 — 부른 쪽이 «닫을지» 를 정한다. */
  const act = async (fn: () => Promise<unknown>, ok: string | ((value: unknown) => Note)): Promise<boolean> => {
    try {
      const value = await fn()
      setNote(typeof ok === 'string' ? { tone: 'ok', text: ok } : ok(value))
      await load()
      return true
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
      return false
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {note && (
        <p
          role={note.tone === 'ok' ? 'status' : 'alert'}
          className={cn(
            'm-0 flex items-center gap-2 rounded-lg border px-3 py-2 text-body-sm',
            note.tone === 'ok' ? 'border-line bg-inset text-foreground' : 'border-border bg-danger-surface text-danger',
          )}
        >
          {note.tone === 'bad' && <Icon paths={icons.warning} size={14} className="flex-none" />}
          {note.text}
        </p>
      )}

      <div className="flex items-center justify-end">
        <button onClick={() => setAdding(true)} disabled={locked} className={btnCls}>저장소 연결</button>
      </div>

      {adding && (
        <ConnectForm
          onCancel={() => setAdding(false)}
          onSave={async (body) => {
            // 거절되면 적던 칸을 닫지 않는다 — 사유가 «토큰을 확인하세요» 인데 고칠 칸이 사라지면 처음부터 다시 친다
            const done = await act(
              async () => setHook(await api.post<RepoConnectionCreated>(base, body)),
              `'${body.repo}'를 연결했습니다.`,
            )
            if (done) setAdding(false)
          }}
        />
      )}

      {hook && <HookGuide conn={hook} onClose={() => setHook(null)} />}

      {rows === null && <p className="m-0 text-body-sm text-ink-secondary">불러오는 중입니다.</p>}
      {rows?.length === 0 && <p className="m-0 text-body-sm text-ink-secondary">연결된 저장소가 없습니다.</p>}

      {rows && rows.length > 0 && (
        <ul className="m-0 list-none">
          {rows.map((r) => (
            <RepoRow
              key={r.id} repo={r} statuses={statuses} locked={locked} delegation={delegation}
              act={act}
              onHook={setHook}
              onGone={() => { if (hook?.id === r.id) setHook(null) }}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

function RepoRow({ repo: r, statuses, locked, delegation, act, onHook, onGone }: {
  repo: RepoConnectionView
  statuses: StatusRow[]
  locked: boolean
  delegation: boolean | null
  act: (fn: () => Promise<unknown>, ok: string | ((value: unknown) => Note)) => Promise<boolean>
  onHook: (conn: RepoConnectionCreated) => void
  onGone: () => void
}) {
  const [mode, setMode] = useState<'idle' | 'token' | 'remove'>('idle')
  const [token, setToken] = useState('')
  const word = CHANGE_WORD[r.provider]

  return (
    <li className="border-b border-line py-2.5 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">{PROVIDER_LABEL[r.provider]}</span>
        <span className="min-w-0 truncate font-mono text-mono-sm text-foreground">{r.repo}</span>
        {r.defaultBranch && <span className="text-label text-ink-secondary">기본 브랜치 <span className="font-mono">{r.defaultBranch}</span></span>}
        <span className="ml-auto" />
        <button
          onClick={() => void act(
            () => api.post<RepoProbeResult>(`/api/repos/${r.id}/probe`, {}),
            (v) => {
              const p = v as RepoProbeResult
              return p.ok
                ? { tone: 'ok', text: `연결을 확인했습니다. ${p.repo}${p.defaultBranch ? `, 기본 브랜치 ${p.defaultBranch}` : ''}` }
                : { tone: 'bad', text: p.error }
            },
          )}
          disabled={locked}
          className={btnCls}
        >
          연결 확인
        </button>
        <button
          onClick={() => void act(() => api.post(`/api/repos/${r.id}/sync`, {}), '맞추기를 시작했습니다.')}
          disabled={locked || r.syncState === 'syncing'}
          className={btnCls}
        >
          지금 맞추기
        </button>
        <button onClick={() => { setToken(''); setMode(mode === 'token' ? 'idle' : 'token') }} disabled={locked} className={btnCls}>토큰 바꾸기</button>
        <button
          onClick={() => void act(
            async () => onHook(await api.post<RepoConnectionCreated>(`/api/repos/${r.id}/hook-secret`, {})),
            '비밀 값을 새로 만들었습니다.',
          )}
          disabled={locked}
          className={btnCls}
        >
          비밀 값 새로 받기
        </button>
        <button onClick={() => setMode(mode === 'remove' ? 'idle' : 'remove')} disabled={locked} className={btnCls}>연결 해제</button>
      </div>

      <p className="m-0 mt-1 flex flex-wrap gap-x-3 text-label text-ink-secondary">
        <span>
          {r.syncState === 'syncing'
            ? '맞추는 중입니다.'
            : r.syncedAt ? `마지막으로 맞춘 때 ${stamp(r.syncedAt)}` : '아직 맞추지 않았습니다.'}
        </span>
        {r.hookSeenAt && <span>웹훅 받음 {stamp(r.hookSeenAt)}</span>}
      </p>
      {/* 못 맞춘 사유 — 호스트가 답한 그대로. 붙어 있던 것은 그대로 있다 */}
      {r.lastError && (
        <p className="m-0 mt-1 flex items-center gap-1.5 text-body-sm text-danger">
          <Icon paths={icons.warning} size={14} className="flex-none" />
          {r.lastError}
        </p>
      )}

      {mode === 'token' && (
        <div className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-line bg-panel p-3">
          <label className="block min-w-0 flex-1">
            <span className="text-label text-ink-secondary">읽기 토큰</span>
            <input
              type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)}
              className={cn(inputCls, 'mt-1 font-mono text-mono-sm')}
            />
          </label>
          <button onClick={() => setMode('idle')} className={btnCls}>취소</button>
          <button
            onClick={async () => {
              if (await act(() => api.patch(`/api/repos/${r.id}`, { token: token.trim() }), '토큰을 바꿨습니다.')) setMode('idle')
            }}
            disabled={!token.trim()}
            className={primaryCls}
          >
            바꾸기
          </button>
        </div>
      )}

      {mode === 'remove' && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-danger-surface p-3">
          <p className="m-0 min-w-0 flex-1 text-body-sm text-danger">연결을 해제하면 이슈에 붙어 있던 브랜치, 커밋, PR 도 사라집니다.</p>
          <button onClick={() => setMode('idle')} className={btnCls}>취소</button>
          <button
            onClick={async () => {
              if (await act(() => api.delete(`/api/repos/${r.id}`), `'${r.repo}' 연결을 해제했습니다.`)) onGone()
            }}
            className="rounded-md bg-danger px-3 py-1 text-label font-medium text-danger-fg hover:opacity-90"
          >
            해제
          </button>
        </div>
      )}

      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <MoveSelect
          label={`${word} 이 열리면`} auto="자동: '진행 중' 범주로" value={r.onOpen} statuses={statuses} disabled={locked}
          onChange={(onOpen) => void act(() => api.patch(`/api/repos/${r.id}`, { onOpen }), '저장했습니다.')}
        />
        <MoveSelect
          label="머지되면" auto="자동: '완료' 범주로" value={r.onMerge} statuses={statuses} disabled={locked}
          onChange={(onMerge) => void act(() => api.patch(`/api/repos/${r.id}`, { onMerge }), '저장했습니다.')}
        />
      </div>

      {delegation !== null && <WriteToken repo={r} enabled={delegation} locked={locked} act={act} />}
    </li>
  )
}

/**
 * 쓰기 토큰 — 「AI에게 맡기기」 를 여는 열쇠(R-148 · T-20).
 *
 * 읽기 토큰과 **다른 칸**이다. 넣은 저장소의 이슈만 AI에게 맡길 수 있고, AI 는 `waggle/` 가지에 올리고 PR 을 여는 데만 쓴다.
 * 넣은 값은 다시 내려오지 않는다 — 들어 있는지만 안다(`canWrite`). 서버에 작업 공간이 꺼져 있으면 칸 대신 안내만 보인다.
 */
function WriteToken({ repo: r, enabled, locked, act }: {
  repo: RepoConnectionView
  enabled: boolean
  locked: boolean
  act: (fn: () => Promise<unknown>, ok: string | ((value: unknown) => Note)) => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  const [token, setToken] = useState('')
  const hint = useId()

  return (
    <section aria-label={`${r.repo} AI에게 맡기기`} className="mt-2 rounded-lg border border-line bg-panel p-3">
      <h4 className="m-0 text-body-sm font-semibold text-foreground">AI에게 맡기기</h4>
      {!enabled
        ? (
          <p className="m-0 mt-1 text-body-sm text-ink-secondary">
            이 서버에는 서버 작업 공간이 꺼져 있습니다. 서버 설정에서 켜야 이슈를 AI에게 맡길 수 있습니다.
          </p>
        )
        : (
          <>
            <p className="m-0 mt-1 text-body-sm text-ink-secondary">
              쓰기 토큰을 넣으면 이 저장소의 이슈를 AI에게 맡길 수 있습니다. AI는 waggle/ 로 시작하는 브랜치에 커밋을 올리고 PR 을 엽니다.
              기본 브랜치에 쓰거나 머지하지 않습니다.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <p className="m-0 min-w-0 flex-1 text-body-sm text-foreground">
                {r.canWrite ? '쓰기 토큰이 들어 있습니다.' : '쓰기 토큰이 없습니다.'}
              </p>
              {!open && (
                <button onClick={() => { setToken(''); setOpen(true) }} disabled={locked} className={btnCls}>
                  {r.canWrite ? '바꾸기' : '넣기'}
                </button>
              )}
              {!open && r.canWrite && (
                <button
                  onClick={() => void act(() => api.patch(`/api/repos/${r.id}`, { writeToken: null }), '쓰기 토큰을 삭제했습니다.')}
                  disabled={locked}
                  className={btnCls}
                >
                  삭제
                </button>
              )}
            </div>
            {open && (
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <label className="block min-w-0 flex-1">
                  <span className="text-label text-ink-secondary">쓰기 토큰</span>
                  <input
                    type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)}
                    aria-describedby={hint}
                    className={cn(inputCls, 'mt-1 font-mono text-mono-sm')}
                  />
                </label>
                <button onClick={() => setOpen(false)} className={btnCls}>취소</button>
                <button
                  onClick={async () => {
                    // 거절되면 칸을 닫지 않는다 — 사유를 보고 다른 토큰을 넣을 수 있게
                    if (await act(() => api.patch(`/api/repos/${r.id}`, { writeToken: token.trim() }), '쓰기 토큰을 넣었습니다.')) setOpen(false)
                  }}
                  disabled={!token.trim()}
                  className={primaryCls}
                >
                  넣기
                </button>
                <p id={hint} className="m-0 w-full text-label text-ink-secondary">
                  브랜치를 올리고 PR 을 열 권한만 있는 토큰을 따로 만들어 넣으세요. 읽기 토큰과 다른 칸입니다.
                </p>
              </div>
            )}
          </>
        )}
    </section>
  )
}

/**
 * PR 사건이 이슈를 어디로 옮기나. 선택지의 상태는 **프로젝트가 정한 집합**에서 온다(A-13) — 여기 적힌 이름이 없다.
 * 고르면 바로 저장한다(설정 탭의 다른 고르기와 같은 방식).
 */
function MoveSelect({ label, auto, value, statuses, disabled, onChange }: {
  label: string
  auto: string
  value: RepoMove
  statuses: StatusRow[]
  disabled: boolean
  onChange: (next: RepoMove) => void
}) {
  const labelId = useId()
  const current = value.kind === 'status' ? `status:${value.statusId}` : value.kind
  // 고른 상태가 그사이 지워졌으면 선택지에 없다 — 빈 고르기로 두지 않고 그 사실을 한 줄로 남긴다
  const missing = value.kind === 'status' && statuses.length > 0 && !statuses.some((s) => s.id === value.statusId)
  return (
    <div>
      {/* 이름표가 고르기를 감싸면 고른 값까지 이름에 읽힌다 — 이름표 글만 가리킨다 */}
      <span id={labelId} className="text-label text-ink-secondary">{label}</span>
      <select
        aria-labelledby={labelId}
        value={missing ? 'auto' : current}
        disabled={disabled}
        onChange={(e) => {
          const v = e.target.value
          onChange(v === 'auto' || v === 'off' ? { kind: v } : { kind: 'status', statusId: v.slice('status:'.length) })
        }}
        className={cn(inputCls, 'mt-1')}
      >
        <option value="auto">{auto}</option>
        <option value="off">옮기지 않음</option>
        {statuses.map((s) => <option key={s.id} value={`status:${s.id}`}>{s.name}</option>)}
      </select>
    </div>
  )
}

/** 웹훅 안내 — 주소와 비밀 값. **비밀 값은 지금만 보인다.** */
function HookGuide({ conn, onClose }: { conn: RepoConnectionCreated; onClose: () => void }) {
  const url = `${API_BASE || window.location.origin}${conn.hookPath}`
  return (
    <section aria-label="웹훅" className="rounded-lg border border-line bg-panel p-3">
      <p className="m-0 text-body-sm text-foreground">웹훅을 걸면 바로 반영됩니다. 걸지 않아도 주기적으로 끌어옵니다.</p>
      <p className="m-0 mt-1 text-label text-ink-secondary">{HOOK_HINT[conn.provider]}</p>
      <dl className="m-0 mt-2 grid gap-1.5">
        {([['주소', url], ['비밀 값', conn.hookSecret]] as const).map(([name, value]) => (
          <div key={name} className="flex flex-wrap items-center gap-2">
            <dt className="w-14 flex-none text-label text-ink-secondary">{name}</dt>
            <dd className="m-0 min-w-0 flex-1 truncate rounded-md border border-line bg-canvas px-2 py-1 font-mono text-mono-sm text-foreground">{value}</dd>
            <CopyButton text={value} />
          </div>
        ))}
      </dl>
      <div className="mt-2 flex items-center gap-2">
        <p className="m-0 min-w-0 flex-1 text-label text-ink-secondary">비밀 값은 지금만 보입니다.</p>
        <button onClick={onClose} className={btnCls}>닫기</button>
      </div>
    </section>
  )
}

function ConnectForm({ onCancel, onSave }: {
  onCancel: () => void
  onSave: (body: { provider: RepoProvider; baseUrl: string; repo: string; token: string }) => Promise<void>
}) {
  const [provider, setProvider] = useState<RepoProvider>('github')
  const [baseUrl, setBaseUrl] = useState(REPO_DEFAULT_BASE_URL.github)
  const [repo, setRepo] = useState('')
  const [token, setToken] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const providerLabel = useId()
  const baseHint = useId()
  const tokenHint = useId()
  const first = useRef<HTMLSelectElement>(null)
  useEffect(() => { first.current?.focus() }, [])

  const pick = (next: RepoProvider) => {
    // 주소를 손대지 않았으면 호스트를 따라간다 — 사내 주소를 적어 둔 사람의 값은 덮지 않는다
    if (baseUrl.trim() === REPO_DEFAULT_BASE_URL[provider]) setBaseUrl(REPO_DEFAULT_BASE_URL[next])
    setProvider(next)
  }

  const submit = async () => {
    setErr(null)
    // 모양이 틀린 이름은 보내기 전에 말한다 — 서버의 거절은 칸 이름이 앞에 붙어 온다
    const name = RepoName.safeParse(repo)
    if (!name.success) { setErr(name.error.issues[0]?.message ?? `저장소는 '조직/저장소' 모양으로 적습니다.`); return }
    setSending(true)
    try {
      await onSave({ provider, baseUrl: baseUrl.trim(), repo: name.data, token: token.trim() })
    } finally {
      setSending(false)
    }
  }

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); void submit() }}
      className="rounded-lg border border-line bg-panel p-3"
    >
      {err && <p role="alert" className="m-0 mb-2 text-body-sm text-danger">{err}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <span id={providerLabel} className="text-label text-ink-secondary">호스트</span>
          <select
            ref={first}
            aria-labelledby={providerLabel}
            value={provider}
            onChange={(e) => pick(e.target.value as RepoProvider)}
            className={cn(inputCls, 'mt-1')}
          >
            <option value="github">{PROVIDER_LABEL.github}</option>
            <option value="gitlab">{PROVIDER_LABEL.gitlab}</option>
          </select>
        </div>
        {/* 도움말은 이름표 **밖에** 둔다 — 안에 넣으면 칸 이름이 «주소 GitHub Enterprise Server 는 …» 으로 읽힌다 */}
        <div>
          <label className="block">
            <span className="text-label text-ink-secondary">주소</span>
            <input
              value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} aria-describedby={baseHint}
              className={cn(inputCls, 'mt-1 font-mono text-mono-sm')}
            />
          </label>
          <p id={baseHint} className="m-0 mt-1 text-label text-ink-secondary">{BASE_HINT[provider]}</p>
        </div>
        <label className="block">
          <span className="text-label text-ink-secondary">저장소</span>
          <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="조직/저장소" className={cn(inputCls, 'mt-1 font-mono text-mono-sm')} />
        </label>
        <div>
          <label className="block">
            <span className="text-label text-ink-secondary">읽기 토큰</span>
            <input
              type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} aria-describedby={tokenHint}
              className={cn(inputCls, 'mt-1 font-mono text-mono-sm')}
            />
          </label>
          <p id={tokenHint} className="m-0 mt-1 text-label text-ink-secondary">저장소를 읽을 수 있는 토큰이면 됩니다. 저장한 뒤에는 다시 보이지 않습니다.</p>
        </div>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={btnCls}>취소</button>
        <button type="submit" disabled={sending || !baseUrl.trim() || !repo.trim() || !token.trim()} className={primaryCls}>연결</button>
      </div>
    </form>
  )
}

/** 맞춘 때 — 보는 사람의 시간대로 `YYYY-MM-DD HH:MM`. */
function stamp(iso: string): string {
  const d = new Date(iso)
  return `${localYmd(d)} ${localHm(d)}`
}
