import { useCallback, useEffect, useState } from 'react'
import {
  ERROR_LEVELS, MAX_ERROR_SOURCES,
  type ErrorLevel, type ErrorProvider, type ErrorSourceCreated, type ErrorSourceView,
} from '@waggle/contracts'
import { api, API_BASE, errorText } from '@/lib/api'
import { cn } from '@/lib/cn'
import { localHm, localYmd } from '@/lib/local-date'
import { Icon, icons } from '@/components/icon'
import { CopyButton } from '@/components/primitives'

/**
 * 프로젝트 설정 «오류 추적» 탭 — 오류 추적 도구가 알린 오류가 버그 이슈가 된다(R-146).
 *
 * 받기만 한다. Waggle 은 도구를 부르지 않는다 — 도구가 아래 웹훅 주소를 부른다. 그래서 여기서 다루는 것은 읽기 토큰이 아니라
 * **웹훅의 서명을 보는 비밀 값**이다. 누가 만드느냐가 도구마다 다르다:
 *  · Sentry — 비밀 값을 Sentry 가 만든다(내부 통합의 Client Secret). 사람이 그 값을 여기 넣는다. 다시 보여 주지 않는다.
 *  · 직접 보내기 — Waggle 이 만들어 **한 번** 보여 준다. 잃어버렸으면 «비밀 값 새로 받기».
 *
 * 같은 오류는 이슈 하나다(도구가 정한 묶음으로 본다). 쏟아지면 한 시간에 스무 건에서 멈춘다.
 */

const inputCls = 'w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground'
const btnCls = 'rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60'
const primaryCls = 'rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60'

const PROVIDER_LABEL: Record<ErrorProvider, string> = { sentry: 'Sentry', generic: '직접 보내기' }
const LEVEL_LABEL: Record<ErrorLevel, string> = { warning: '경고부터', error: '오류부터', fatal: '치명만' }
const HOOK_HINT: Record<ErrorProvider, string> = {
  sentry: 'Sentry 내부 통합의 Webhook URL 에 이 주소를 넣고, Issue · Error 사건을 고르세요.',
  generic: '본문은 { fingerprint, title, level, message, culprit, environment, url } 이고, 머리 x-waggle-signature 에 sha256= 뒤로 본문의 HMAC-SHA256(16진수)을 붙여 보냅니다.',
}
/** Sentry 의 비밀 값은 Sentry 가 만든다 — 어디서 받는지를 칸 아래에 말한다. */
const SENTRY_SECRET_HINT = 'Sentry 의 Settings › Custom Integrations 에서 내부 통합(Internal Integration)을 만들면 나오는 값입니다. 저장한 뒤에는 다시 볼 수 없습니다.'

type Note = { tone: 'ok' | 'bad'; text: string }

export function ErrorSources({ projectId, locked }: { projectId: string; locked: boolean }) {
  const base = `/api/projects/${projectId}/error-sources`
  const [rows, setRows] = useState<ErrorSourceView[] | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [adding, setAdding] = useState(false)
  /** 방금 받은 웹훅 비밀 값 — 닫으면 다시 못 본다. */
  const [hook, setHook] = useState<ErrorSourceCreated | null>(null)

  const load = useCallback(async () => {
    try {
      setRows(await api.get<ErrorSourceView[]>(base))
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
    }
  }, [base])
  useEffect(() => { void load() }, [load])

  const act = async (fn: () => Promise<unknown>, ok: string): Promise<boolean> => {
    try {
      await fn()
      setNote({ tone: 'ok', text: ok })
      await load()
      return true
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
      return false
    }
  }

  const full = (rows?.length ?? 0) >= MAX_ERROR_SOURCES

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
        <button onClick={() => setAdding(true)} disabled={locked || full} className={btnCls}>도구 연결</button>
      </div>
      {full && <p className="m-0 text-label text-ink-secondary">오류 추적 도구는 {MAX_ERROR_SOURCES}개까지 연결합니다.</p>}

      {adding && (
        <ConnectForm
          onCancel={() => setAdding(false)}
          onSave={async (body) => {
            if (await act(async () => setHook(await api.post<ErrorSourceCreated>(base, body)), `«${body.name}» 을 연결했습니다. 아래 주소를 도구의 웹훅 설정에 넣으세요.`)) setAdding(false)
          }}
        />
      )}

      {hook && <HookGuide conn={hook} onClose={() => setHook(null)} />}

      {rows === null && !note && <p className="m-0 text-body-sm text-ink-secondary">불러오는 중입니다.</p>}
      {rows?.length === 0 && <p className="m-0 text-body-sm text-ink-secondary">연결된 오류 추적 도구가 없습니다.</p>}
      {rows && rows.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="연결된 오류 추적 도구">
          {rows.map((r) => (
            <SourceRow
              key={r.id} source={r} locked={locked} act={act}
              onHook={setHook}
              onGone={() => { if (hook?.id === r.id) setHook(null) }}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

function SourceRow({ source: s, locked, act, onHook, onGone }: {
  source: ErrorSourceView
  locked: boolean
  act: (fn: () => Promise<unknown>, ok: string) => Promise<boolean>
  onHook: (c: ErrorSourceCreated) => void
  onGone: () => void
}) {
  const [mode, setMode] = useState<'idle' | 'secret' | 'remove'>('idle')
  const [secret, setSecret] = useState('')
  const url = `${API_BASE || window.location.origin}${s.hookPath}`
  const levelId = `error-level-${s.id}`

  return (
    <li className="rounded-lg border border-line bg-card px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="m-0 min-w-0 flex-1">
          <span className="text-body-sm font-semibold text-foreground">{s.name}</span>{' '}
          <span className="text-label text-ink-secondary">{PROVIDER_LABEL[s.provider]}</span>
          {!s.enabled && <span className="ml-2 rounded-sm border border-line-mid bg-inset px-1.5 py-0.5 text-caption text-ink-secondary">멈춤</span>}
        </p>
        {s.provider === 'sentry'
          // Sentry 의 비밀 값은 Sentry 가 만든다 — 새 값을 받는 것이 아니라 넣는다
          ? <button onClick={() => setMode(mode === 'secret' ? 'idle' : 'secret')} disabled={locked} className={btnCls}>비밀 값 바꾸기</button>
          : (
            <button
              onClick={() => void act(async () => onHook(await api.post<ErrorSourceCreated>(`/api/error-sources/${s.id}/hook-secret`, {})), '비밀 값을 새로 받았습니다. 도구의 웹훅 설정을 새 값으로 바꾸세요.')}
              disabled={locked}
              className={btnCls}
            >
              비밀 값 새로 받기
            </button>
          )}
        <button
          onClick={() => void act(() => api.patch(`/api/error-sources/${s.id}`, { enabled: !s.enabled }), s.enabled ? '받기를 멈췄습니다.' : '다시 받습니다.')}
          disabled={locked}
          className={btnCls}
        >
          {s.enabled ? '멈춤' : '다시 받기'}
        </button>
        <button onClick={() => setMode(mode === 'remove' ? 'idle' : 'remove')} disabled={locked} className={btnCls}>연결 해제</button>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="w-16 flex-none text-label text-ink-secondary">웹훅 주소</span>
        <span className="min-w-0 flex-1 truncate rounded-md border border-line bg-canvas px-2 py-1 font-mono text-mono-sm text-foreground">{url}</span>
        <CopyButton text={url} />
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label htmlFor={levelId} className="w-16 flex-none text-label text-ink-secondary">받을 수준</label>
        <select
          id={levelId} value={s.minLevel} disabled={locked}
          onChange={(e) => void act(() => api.patch(`/api/error-sources/${s.id}`, { minLevel: e.target.value }), '저장했습니다.')}
          className={cn(inputCls, 'w-auto')}
        >
          {ERROR_LEVELS.map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
        </select>
      </div>

      <p className="m-0 mt-2 flex flex-wrap gap-x-3 text-label text-ink-secondary">
        <span>{s.lastEventAt ? `마지막으로 받은 때 ${stamp(s.lastEventAt)}` : '아직 받은 것이 없습니다.'}</span>
        <span>이슈가 된 오류 {s.groups.toLocaleString('ko-KR')}건</span>
      </p>
      {s.lastError && (
        <p className="m-0 mt-1 flex items-center gap-1.5 text-body-sm text-danger">
          <Icon paths={icons.warning} size={14} className="flex-none" />
          {s.lastError}
        </p>
      )}

      {mode === 'secret' && (
        <div className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-line bg-panel p-3">
          <label className="block min-w-0 flex-1">
            <span className="text-label text-ink-secondary">새 Client Secret</span>
            <input
              type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)}
              className={cn(inputCls, 'mt-1 font-mono text-mono-sm')}
            />
          </label>
          <button onClick={() => setMode('idle')} className={btnCls}>취소</button>
          <button
            onClick={async () => {
              if (await act(() => api.post(`/api/error-sources/${s.id}/hook-secret`, { secret: secret.trim() }), '비밀 값을 바꿨습니다.')) { setSecret(''); setMode('idle') }
            }}
            disabled={secret.trim().length < 8}
            className={primaryCls}
          >
            바꾸기
          </button>
        </div>
      )}

      {mode === 'remove' && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-danger-surface p-3">
          <p className="m-0 min-w-0 flex-1 text-body-sm text-danger">연결을 해제하면 이 도구의 오류를 더는 받지 않습니다. 이미 만든 이슈는 그대로 남습니다.</p>
          <button onClick={() => setMode('idle')} className={btnCls}>취소</button>
          <button
            onClick={async () => { if (await act(() => api.delete(`/api/error-sources/${s.id}`), `«${s.name}» 연결을 해제했습니다.`)) onGone() }}
            className="rounded-md bg-danger px-3 py-1 text-label font-medium text-danger-fg hover:opacity-90"
          >
            해제
          </button>
        </div>
      )}
    </li>
  )
}

/**
 * 웹훅 안내 — 주소, 그리고 Waggle 이 만든 비밀 값(직접 보내기). **비밀 값은 지금만 보인다.**
 * Sentry 는 비밀 값을 사람이 넣었으므로 주소만 보인다.
 */
function HookGuide({ conn, onClose }: { conn: ErrorSourceCreated; onClose: () => void }) {
  const url = `${API_BASE || window.location.origin}${conn.hookPath}`
  const rows: Array<readonly [string, string]> = [['주소', url], ...(conn.hookSecret ? [['비밀 값', conn.hookSecret] as const] : [])]
  return (
    <section aria-label="웹훅" className="rounded-lg border border-line bg-panel p-3">
      <p className="m-0 text-body-sm text-foreground">«{conn.name}» 의 웹훅 설정에 아래를 넣으세요. 오류가 나면 이 주소로 알려 옵니다.</p>
      <p className="m-0 mt-1 text-label text-ink-secondary">{HOOK_HINT[conn.provider]}</p>
      <dl className="m-0 mt-2 grid gap-1.5">
        {rows.map(([name, value]) => (
          <div key={name} className="flex flex-wrap items-center gap-2">
            <dt className="w-14 flex-none text-label text-ink-secondary">{name}</dt>
            <dd className="m-0 min-w-0 flex-1 truncate rounded-md border border-line bg-canvas px-2 py-1 font-mono text-mono-sm text-foreground">{value}</dd>
            <CopyButton text={value} />
          </div>
        ))}
      </dl>
      <div className="mt-2 flex items-center gap-2">
        <p className="m-0 min-w-0 flex-1 text-label text-ink-secondary">{conn.hookSecret ? '비밀 값은 지금만 보입니다.' : ''}</p>
        <button onClick={onClose} className={btnCls}>닫기</button>
      </div>
    </section>
  )
}

function ConnectForm({ onCancel, onSave }: {
  onCancel: () => void
  onSave: (body: { provider: ErrorProvider; name: string; minLevel: ErrorLevel; secret?: string }) => Promise<void>
}) {
  const [provider, setProvider] = useState<ErrorProvider>('sentry')
  const [name, setName] = useState('')
  const [secret, setSecret] = useState('')
  const [minLevel, setMinLevel] = useState<ErrorLevel>('error')
  const [busy, setBusy] = useState(false)

  return (
    <form
      className="flex flex-col gap-2 rounded-lg border border-line bg-panel p-3"
      aria-label="도구 연결"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        await onSave({ provider, name: name.trim(), minLevel, ...(provider === 'sentry' ? { secret: secret.trim() } : {}) })
        setBusy(false)
      }}
    >
      <div className="grid gap-2 sm:grid-cols-3">
        {/* 고르기를 이름표 안에 넣지 않는다 — 넣으면 낭독 이름에 고른 값이 붙는다 */}
        <div>
          <label htmlFor="error-provider" className="text-label text-ink-secondary">도구</label>
          <select id="error-provider" value={provider} onChange={(e) => setProvider(e.target.value as ErrorProvider)} className={cn(inputCls, 'mt-1')}>
            {(Object.keys(PROVIDER_LABEL) as ErrorProvider[]).map((p) => <option key={p} value={p}>{PROVIDER_LABEL[p]}</option>)}
          </select>
        </div>
        <label className="block">
          <span className="text-label text-ink-secondary">이름</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="예: 운영 Sentry" className={cn(inputCls, 'mt-1')} />
        </label>
        <div>
          <label htmlFor="error-min-level" className="text-label text-ink-secondary">받을 수준</label>
          <select id="error-min-level" value={minLevel} onChange={(e) => setMinLevel(e.target.value as ErrorLevel)} className={cn(inputCls, 'mt-1')}>
            {ERROR_LEVELS.map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
          </select>
        </div>
      </div>
      {provider === 'sentry'
        ? (
          <div>
            <label className="block">
              <span className="text-label text-ink-secondary">Client Secret</span>
              <input
                type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)}
                aria-describedby="error-secret-hint" className={cn(inputCls, 'mt-1 font-mono text-mono-sm')}
              />
            </label>
            <p id="error-secret-hint" className="m-0 mt-1 text-label text-ink-secondary">{SENTRY_SECRET_HINT}</p>
          </div>
        )
        : <p className="m-0 text-label text-ink-secondary">연결하면 웹훅 주소와 비밀 값이 나옵니다. 그 둘로 오류를 보냅니다.</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={btnCls}>취소</button>
        <button type="submit" disabled={busy || !name.trim() || (provider === 'sentry' && secret.trim().length < 8)} className={primaryCls}>연결</button>
      </div>
    </form>
  )
}

function stamp(iso: string): string {
  const d = new Date(iso)
  return `${localYmd(d)} ${localHm(d)}`
}
