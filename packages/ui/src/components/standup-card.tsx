import { useCallback, useEffect, useId, useState } from 'react'
import type { StandupLineView, StandupTag, StandupView } from '@waggle/contracts'
import { api, errorText } from '@/lib/api'
import { cn } from '@/lib/cn'
import { browserTimeZone } from '@/lib/local-date'
import { Icon, icons } from '@/components/icon'
import { CopyButton } from '@/components/primitives'

/**
 * 홈의 «스탠드업» — 어제 한 일 · 오늘 할 일 · 막힌 것의 초안(R-147).
 *
 * 스탠드업 직전에 «어제 뭐 했더라» 를 떠올리려고 보드와 PR 목록을 뒤지지 않게 한다. 서버가 **기록에서** 뽑는다 —
 * 옮긴 이슈 · 코딩한 이슈 · 머지된 PR · 기한을 넘긴 것. 모델이 요약한 것이 아니다.
 *
 * 왜 막혔는지 · 오늘 실제로 무엇을 할지는 기록에 없다. 그래서 «글로 고치기» 를 누르면 같은 내용이 글로 펴지고,
 * 사람이 고쳐서 복사하거나(팀장이 스탠드업을 받는 채팅방을 걸어 뒀으면) 그 방에 보낸다.
 * 이 초안은 **나만 본다** — 세션에서 한 일이 섞여 있다.
 */

const TAG_LABEL: Record<StandupTag, string> = { done: '끝냄', progress: '진행', created: '만듦', merged: '머지' }

/** 보는 사람의 시간대를 함께 보낸다 — «어제» 를 그 사람의 하루로 자른다(홈과 같은 방식). */
const tzQuery = (): string => {
  const tz = browserTimeZone()
  return tz ? `?tz=${encodeURIComponent(tz)}` : ''
}

export function StandupCard() {
  const headingId = useId()
  const [data, setData] = useState<StandupView | null>(null)
  const [failed, setFailed] = useState(false)
  /** 글로 고치는 중인가 — 닫혀 있으면 세 묶음만 보인다. */
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const [channelId, setChannelId] = useState('')
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [sending, setSending] = useState(false)

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const d = await api.get<StandupView>(`/api/me/standup${tzQuery()}`)
      setData(d)
      setText(d.text)
      setChannelId((cur) => (d.channels.some((c) => c.id === cur) ? cur : d.channels[0]?.id ?? ''))
    } catch {
      setFailed(true)
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const send = async () => {
    setSending(true); setNote(null)
    try {
      const r = await api.post<{ channel: string }>(`/api/me/standup/post${tzQuery()}`, { channelId, text })
      setNote({ tone: 'ok', text: `«${r.channel}» 에 보냈습니다.` })
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
    } finally {
      setSending(false)
    }
  }

  return (
    <section className="flex flex-col gap-2" aria-labelledby={headingId}>
      <div className="flex items-center gap-2">
        <h2 id={headingId} className="m-0 text-body-sm font-semibold tracking-[0.06em] text-ink-secondary">스탠드업</h2>
        {data && <span className="font-mono text-mono-sm text-ink-secondary">{data.date}</span>}
      </div>

      {failed && (
        <p className="m-0 flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-body-sm text-ink-secondary">
          <Icon paths={icons.warning} size={14} className="flex-none text-warning" />
          불러오지 못했습니다.
          <button onClick={() => void load()} className="text-accent-strong underline">다시 시도</button>
        </p>
      )}
      {!data && !failed && <div className="h-16 animate-w-pulse rounded-lg border border-border bg-card" aria-hidden="true" />}

      {data && (
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-3">
          <p className="m-0 text-label text-ink-secondary">기록에서 뽑은 초안입니다. 나만 봅니다 — 고쳐서 쓰세요.</p>
          <Group title={`${data.sinceLabel} 한 일`} lines={data.did} />
          <Group title="오늘 할 일" lines={data.today} />
          <Group title="막힌 것" lines={data.blocked} />

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setEditing((v) => !v)} aria-expanded={editing}
              className="rounded-md border border-border px-2.5 py-1 text-label text-foreground hover:bg-inset"
            >
              {editing ? '글 닫기' : '글로 고치기'}
            </button>
            {!editing && <CopyButton text={text} />}
          </div>

          {editing && (
            <div className="flex flex-col gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-label text-ink-secondary">보낼 글</span>
                <textarea
                  value={text} onChange={(e) => setText(e.target.value)} rows={10} maxLength={3000}
                  className="resize-y rounded-md border border-line bg-canvas px-2.5 py-1.5 font-mono text-mono-sm text-foreground focus:border-accent focus:outline-none"
                />
              </label>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <CopyButton text={text} />
                {/* 스탠드업을 받는 채팅방이 없으면 보내는 단추도 없다 — 누를 수 없는 것을 세워 두지 않는다 */}
                {data.channels.length > 1 && (
                  <>
                    <label htmlFor="standup-channel" className="text-label text-ink-secondary">보낼 채팅방</label>
                    <select
                      id="standup-channel" value={channelId} onChange={(e) => setChannelId(e.target.value)}
                      className="rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground"
                    >
                      {data.channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </>
                )}
                {data.channels.length > 0 && (
                  <button
                    onClick={() => void send()} disabled={sending || !text.trim() || !channelId}
                    className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
                  >
                    {sending
                      ? '보내는 중'
                      : data.channels.length === 1 ? `«${data.channels[0]!.name}» 에 보내기` : '채팅방에 보내기'}
                  </button>
                )}
              </div>
            </div>
          )}

          {note && (
            <p
              role={note.tone === 'ok' ? 'status' : 'alert'}
              className={cn('m-0 flex items-center gap-2 text-body-sm', note.tone === 'ok' ? 'text-foreground' : 'text-danger')}
            >
              {note.tone === 'bad' && <Icon paths={icons.warning} size={14} className="flex-none" />}
              {note.text}
            </p>
          )}
        </div>
      )}
    </section>
  )
}

function Group({ title, lines }: { title: string; lines: StandupLineView[] }) {
  return (
    <div>
      <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">{title}</p>
      {lines.length === 0
        ? <p className="m-0 mt-1 text-body-sm text-ink-secondary">없음</p>
        : (
          <ul className="m-0 mt-1 list-none p-0" aria-label={title}>
            {lines.map((l, i) => (
              <li key={`${l.issueKey}-${l.tag ?? ''}-${i}`} className="flex flex-wrap items-baseline gap-x-2 border-b border-border py-1.5 text-body-sm last:border-b-0">
                {l.tag && <span className="flex-none rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">{TAG_LABEL[l.tag]}</span>}
                <a href={`#/issue?key=${l.issueKey}`} className="min-w-0 text-foreground no-underline hover:underline">
                  <span className="font-mono text-mono-sm text-ink-secondary">{l.issueKey}</span>{' '}
                  {l.title}
                </a>
                {l.note && <span className="text-label text-ink-secondary">{l.note}</span>}
              </li>
            ))}
          </ul>
        )}
    </div>
  )
}
