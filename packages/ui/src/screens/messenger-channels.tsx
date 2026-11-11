import { useCallback, useEffect, useState } from 'react'
import {
  MAX_MESSENGER_CHANNELS, MESSENGER_EVENTS,
  type MessengerChannelView, type MessengerEvent, type MessengerProvider, type MessengerTestResult,
} from '@waggle/contracts'
import { api, errorText } from '@/lib/api'
import { cn } from '@/lib/cn'
import { localHm, localYmd } from '@/lib/local-date'
import { Icon, icons } from '@/components/icon'
import { SectionHeading } from '@/components/primitives'

/**
 * 프로젝트 설정 «알림» 탭의 «채팅방으로 보내기» — 팀이 쓰는 채팅방(Slack · Teams)에 소식을 올린다(R-145).
 *
 * 위의 표는 «누구의 홈에 가는가» 이고, 여기는 «어느 채팅방에 올라가는가» 다. 한 방향이다 — Waggle 은 채팅방을 읽지 않는다.
 * 나가는 것은 이슈의 키 · 제목 · 상태뿐이다. 채팅방은 Waggle 의 권한 밖이라 거기 올라간 글은 누가 볼지 정하지 못한다.
 *
 * **웹훅 주소는 그 자체가 비밀이다** — 아는 사람은 누구나 그 방에 글을 올린다. 넣을 수만 있고 다시 못 읽는다.
 * 줄에는 어느 호스트인지와 끝 네 글자만 보인다. 바꾸려면 새로 넣는다.
 */

const inputCls = 'w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground'
const btnCls = 'rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60'
const primaryCls = 'rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60'

const PROVIDER_LABEL: Record<MessengerProvider, string> = { slack: 'Slack', teams: 'Teams' }
const URL_HINT: Record<MessengerProvider, string> = {
  slack: 'Slack 앱의 Incoming Webhooks 에서 받은 주소입니다 — https://hooks.slack.com/services/ 로 시작합니다.',
  teams: 'Teams 채널의 «워크플로» 에서 «웹후크 요청을 받으면 채널에 게시» 를 만들고 받은 주소입니다.',
}
const EVENT_LABEL: Record<MessengerEvent, string> = {
  'issue.created': '이슈가 생겼을 때',
  'issue.transitioned': '이슈 상태가 바뀔 때',
  'issue.done': '이슈가 완료됐을 때',
  standup: '팀원이 스탠드업을 보낼 때',
}

type Note = { tone: 'ok' | 'bad'; text: string }

export function MessengerChannels({ projectId, locked }: { projectId: string; locked: boolean }) {
  const base = `/api/projects/${projectId}/messenger-channels`
  const [rows, setRows] = useState<MessengerChannelView[] | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [adding, setAdding] = useState(false)

  const load = useCallback(async () => {
    try {
      setRows(await api.get<MessengerChannelView[]>(base))
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
    }
  }, [base])
  useEffect(() => { void load() }, [load])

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

  const full = (rows?.length ?? 0) >= MAX_MESSENGER_CHANNELS

  return (
    <section className="mt-8 flex flex-col gap-3" aria-label="채팅방으로 보내기">
      <SectionHeading>채팅방으로 보내기</SectionHeading>
      <p className="m-0 text-body-sm text-ink-secondary">
        Slack · Teams 채팅방의 수신 웹훅 주소를 걸면, 고른 일이 생길 때 그 방에 한 줄이 올라갑니다. 이슈의 키 · 제목 · 상태만 나갑니다.
      </p>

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
        <button onClick={() => setAdding(true)} disabled={locked || full} className={btnCls}>채팅방 연결</button>
      </div>
      {full && <p className="m-0 text-label text-ink-secondary">채팅방은 {MAX_MESSENGER_CHANNELS}개까지 연결합니다.</p>}

      {adding && (
        <ConnectForm
          onCancel={() => setAdding(false)}
          onSave={async (body) => {
            // 거절되면 적던 칸을 닫지 않는다 — 주소만 고쳐 다시 낼 수 있게
            if (await act(() => api.post(base, body), `«${body.name}» 을 연결했습니다. «시험 메시지 보내기» 로 확인하세요.`)) setAdding(false)
          }}
        />
      )}

      {rows === null && !note && <p className="m-0 text-body-sm text-ink-secondary">불러오는 중입니다.</p>}
      {rows?.length === 0 && <p className="m-0 text-body-sm text-ink-secondary">연결된 채팅방이 없습니다.</p>}
      {rows && rows.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="연결된 채팅방">
          {rows.map((r) => <ChannelRow key={r.id} channel={r} locked={locked} act={act} />)}
        </ul>
      )}
    </section>
  )
}

function ChannelRow({ channel: c, locked, act }: {
  channel: MessengerChannelView
  locked: boolean
  act: (fn: () => Promise<unknown>, ok: string | ((value: unknown) => Note)) => Promise<boolean>
}) {
  const [mode, setMode] = useState<'idle' | 'url' | 'remove'>('idle')
  const [url, setUrl] = useState('')
  const [testing, setTesting] = useState(false)
  // 체크는 누르는 순간 바뀐다 — 저장을 기다렸다 바뀌면 «안 눌린 줄» 알고 한 번 더 누른다. 거절되면 되돌린다
  const [events, setEvents] = useState<MessengerEvent[]>(c.events)
  useEffect(() => { setEvents(c.events) }, [c.events])
  const patch = (body: Record<string, unknown>, ok: string) => act(() => api.patch(`/api/messenger-channels/${c.id}`, body), ok)
  const toggle = async (ev: MessengerEvent, on: boolean) => {
    const next = on ? [...events, ev] : events.filter((x) => x !== ev)
    setEvents(next)
    if (!(await patch({ events: next }, '저장했습니다.'))) setEvents(c.events)
  }

  return (
    <li className="rounded-lg border border-line bg-card px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="m-0 min-w-0 flex-1">
          <span className="text-body-sm font-semibold text-foreground">{c.name}</span>{' '}
          <span className="text-label text-ink-secondary">{PROVIDER_LABEL[c.provider]}</span>{' '}
          <span className="font-mono text-mono-sm text-ink-secondary">{c.urlHint}</span>
          {!c.enabled && <span className="ml-2 rounded-sm border border-line-mid bg-inset px-1.5 py-0.5 text-caption text-ink-secondary">멈춤</span>}
        </p>
        <button
          onClick={async () => {
            setTesting(true)
            await act(
              () => api.post<MessengerTestResult>(`/api/messenger-channels/${c.id}/test`, {}),
              (v) => {
                const r = v as MessengerTestResult
                return r.ok
                  ? { tone: 'ok', text: '시험 메시지를 보냈습니다 — 채팅방을 확인하세요.' }
                  : { tone: 'bad', text: r.message ?? '시험 메시지를 보내지 못했습니다.' }
              },
            )
            setTesting(false)
          }}
          disabled={locked || testing}
          className={btnCls}
        >
          {testing ? '보내는 중' : '시험 메시지 보내기'}
        </button>
        <button onClick={() => setMode(mode === 'url' ? 'idle' : 'url')} disabled={locked} className={btnCls}>주소 바꾸기</button>
        <button
          onClick={() => void patch({ enabled: !c.enabled }, c.enabled ? '보내기를 멈췄습니다.' : '다시 보냅니다.')}
          disabled={locked}
          className={btnCls}
        >
          {c.enabled ? '멈춤' : '다시 보내기'}
        </button>
        <button onClick={() => setMode(mode === 'remove' ? 'idle' : 'remove')} disabled={locked} className={btnCls}>연결 해제</button>
      </div>

      <p className="m-0 mt-1 text-label text-ink-secondary">
        {c.lastOkAt ? `마지막으로 보낸 때 ${stamp(c.lastOkAt)}` : '아직 보낸 적이 없습니다.'}
      </p>
      {/* 못 보낸 사유 — 채팅방이 답한 그대로. 다음에 보내지면 지워진다 */}
      {c.lastError && (
        <p className="m-0 mt-1 flex items-center gap-1.5 text-body-sm text-danger">
          <Icon paths={icons.warning} size={14} className="flex-none" />
          {c.lastError}
        </p>
      )}

      <fieldset className="m-0 mt-2 border-0 p-0">
        <legend className="p-0 text-label text-ink-secondary">보낼 일</legend>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          {MESSENGER_EVENTS.map((ev) => (
            <label key={ev} className="flex items-center gap-1.5 text-body-sm text-foreground">
              <input
                type="checkbox" checked={events.includes(ev)} disabled={locked}
                onChange={(e) => void toggle(ev, e.target.checked)}
              />
              {EVENT_LABEL[ev]}
            </label>
          ))}
        </div>
      </fieldset>

      {mode === 'url' && (
        <div className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-line bg-panel p-3">
          <label className="block min-w-0 flex-1">
            <span className="text-label text-ink-secondary">새 웹훅 주소</span>
            <input
              type="password" autoComplete="off" value={url} onChange={(e) => setUrl(e.target.value)}
              className={cn(inputCls, 'mt-1 font-mono text-mono-sm')}
            />
          </label>
          <button onClick={() => setMode('idle')} className={btnCls}>취소</button>
          <button
            onClick={async () => { if (await patch({ url: url.trim() }, '주소를 바꿨습니다.')) { setUrl(''); setMode('idle') } }}
            disabled={!url.trim()}
            className={primaryCls}
          >
            바꾸기
          </button>
        </div>
      )}

      {mode === 'remove' && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-danger-surface p-3">
          <p className="m-0 min-w-0 flex-1 text-body-sm text-danger">연결을 해제하면 이 채팅방에 더는 올라가지 않습니다. 이미 올라간 글은 그대로 남습니다.</p>
          <button onClick={() => setMode('idle')} className={btnCls}>취소</button>
          <button
            onClick={() => void act(() => api.delete(`/api/messenger-channels/${c.id}`), `«${c.name}» 연결을 해제했습니다.`)}
            className="rounded-md bg-danger px-3 py-1 text-label font-medium text-danger-fg hover:opacity-90"
          >
            해제
          </button>
        </div>
      )}
    </li>
  )
}

function ConnectForm({ onCancel, onSave }: {
  onCancel: () => void
  onSave: (body: { provider: MessengerProvider; name: string; url: string; events: MessengerEvent[] }) => Promise<void>
}) {
  const [provider, setProvider] = useState<MessengerProvider>('slack')
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [events, setEvents] = useState<MessengerEvent[]>(['issue.created', 'issue.done'])
  const [busy, setBusy] = useState(false)

  return (
    <form
      className="flex flex-col gap-2 rounded-lg border border-line bg-panel p-3"
      aria-label="채팅방 연결"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        await onSave({ provider, name: name.trim(), url: url.trim(), events })
        setBusy(false)
      }}
    >
      <div className="grid gap-2 sm:grid-cols-2">
        {/* 고르기를 이름표 안에 넣지 않는다 — 넣으면 낭독 이름에 고른 값이 붙어 «메신저 Slack» 으로 읽힌다 */}
        <div>
          <label htmlFor="messenger-provider" className="text-label text-ink-secondary">메신저</label>
          <select
            id="messenger-provider" value={provider} onChange={(e) => setProvider(e.target.value as MessengerProvider)}
            className={cn(inputCls, 'mt-1')}
          >
            {(Object.keys(PROVIDER_LABEL) as MessengerProvider[]).map((p) => <option key={p} value={p}>{PROVIDER_LABEL[p]}</option>)}
          </select>
        </div>
        <label className="block">
          <span className="text-label text-ink-secondary">채팅방 이름</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="예: #dev-waggle" className={cn(inputCls, 'mt-1')} />
        </label>
      </div>
      <div>
        <label className="block">
          <span className="text-label text-ink-secondary">수신 웹훅 주소</span>
          <input
            type="password" autoComplete="off" value={url} onChange={(e) => setUrl(e.target.value)}
            aria-describedby="messenger-url-hint" className={cn(inputCls, 'mt-1 font-mono text-mono-sm')}
          />
        </label>
        <p id="messenger-url-hint" className="m-0 mt-1 text-label text-ink-secondary">
          {URL_HINT[provider]} 저장한 뒤에는 다시 볼 수 없습니다.
        </p>
      </div>
      <fieldset className="m-0 border-0 p-0">
        <legend className="p-0 text-label text-ink-secondary">보낼 일</legend>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          {MESSENGER_EVENTS.map((ev) => (
            <label key={ev} className="flex items-center gap-1.5 text-body-sm text-foreground">
              <input
                type="checkbox" checked={events.includes(ev)}
                onChange={(e) => setEvents((cur) => (e.target.checked ? [...cur, ev] : cur.filter((x) => x !== ev)))}
              />
              {EVENT_LABEL[ev]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={btnCls}>취소</button>
        <button type="submit" disabled={busy || !name.trim() || !url.trim()} className={primaryCls}>연결</button>
      </div>
    </form>
  )
}

function stamp(iso: string): string {
  const d = new Date(iso)
  return `${localYmd(d)} ${localHm(d)}`
}
