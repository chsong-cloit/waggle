import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { Icon, icons } from '@/components/icon'
import { useStream, useStreamStatus } from '@/lib/use-stream'

/**
 * 상단 알림 — R-7 접점 「셸 상단 · 대기 배지」.
 *
 * **왜 상단인가**
 * 팀 문서 승인은 팀장 한 사람이 눌러야 전원의 AI 가 그 문서를 읽는다. 승인 요청이
 * 온 것을 팀장이 모르면 문서가 며칠 멈추고, 작성자는 결국 메신저로 「승인 부탁드립니다」를
 * 보낸다 — 이 제품이 없애려던 바로 그 왕복이다. 그래서 **어느 화면에 있든 보이는 자리**에 둔다.
 *
 * **왜 배지가 0이면 사라지지 않나**
 * 벨 자체는 늘 있다. 0일 때 숨기면 「알림 기능이 없는 앱」으로 읽히고, 사람은 있는 줄도
 * 모른 채 화면을 새로 고치러 다닌다. 숫자만 없어진다.
 */

interface InboxItem {
  id: string
  kind: string
  title: string
  deepLink: string
  notice: string | null
  refKind: string
  refId: string
  createdAt: string
}

const KIND_LABEL: Record<string, string> = {
  promotion: '승인 요청',
  change: '결과',
  question: '질문',
  run_done: '실행 끝',
  mention: '멘션',
}

/** 대기가 길어지면 그 자체가 신호다 — 승인이 멈춰 있다는 뜻이라 눈에 띄어야 한다. */
function waitedText(iso: string): { text: string; stale: boolean } {
  const ms = Date.now() - new Date(iso).getTime()
  const hour = Math.floor(ms / 3_600_000)
  if (hour < 1) return { text: `${Math.max(1, Math.floor(ms / 60_000))}분째`, stale: false }
  if (hour < 24) return { text: `${hour}시간째`, stale: hour >= 8 }
  return { text: `${Math.floor(hour / 24)}일째`, stale: true }
}

export function NotificationBell() {
  const [items, setItems] = useState<InboxItem[]>([])
  const [open, setOpen] = useState(false)
  const [offline, setOffline] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    try {
      setItems(await api.get<InboxItem[]>('/api/inbox'))
      setOffline(false)
    } catch (e) {
      // **목록을 비우지 않는다.** 서버가 잠깐 죽었다고 화면을 비우면
      // 「기다리는 것이 없다」로 읽힌다 — 그건 사실이 아니다.
      setOffline(e instanceof ApiError && e.isOffline)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  // 승인이 오가면 바로 반영된다. 사람이 새로 고치러 가지 않게.
  useStream(['promotion', 'change', 'inbox', 'mention'], () => { void load() })
  const status = useStreamStatus()

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open])

  const count = items.length

  return (
    <div ref={boxRef} className="no-drag relative">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label={count > 0 ? `나를 기다리는 것 ${count}건` : '나를 기다리는 것 없음'}
        aria-expanded={open}
        className="relative flex size-7 items-center justify-center rounded-md text-ink-secondary hover:bg-inset hover:text-foreground"
      >
        <Icon paths={icons.inbox} className="size-4" />
        {count > 0 && (
          <span
            className="absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[0.625rem] font-semibold text-accent-fg"
            aria-hidden="true"
          >
            {count > 9 ? '9+' : count}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 w-[24rem] max-w-[80vw] overflow-hidden rounded-md border border-border bg-panel shadow-lg">
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <span className="text-label uppercase tracking-[0.06em] text-ink-secondary">나를 기다리는 것</span>
            {/* 실시간이 아닐 때 조용히 낡지 않는다 — 지금 무엇을 보고 있는지 말한다. */}
            {status !== 'open' && (
              <span className="text-label text-ink-secondary">
                {offline || status === 'retrying' ? '연결 끊김 — 다시 붙는 중' : '연결 중'}
              </span>
            )}
          </div>

          {count === 0 ? (
            <p className="m-0 px-3 py-4 text-body-sm text-ink-secondary">
              {offline
                ? '서버에 연결할 수 없어 확인하지 못했습니다.'
                : '기다리는 것이 없습니다.'}
            </p>
          ) : (
            <ul className="m-0 max-h-[60vh] list-none overflow-y-auto p-1">
              {items.map((it) => {
                const waited = waitedText(it.createdAt)
                return (
                  <li key={it.id}>
                    <button
                      onClick={() => {
                        setOpen(false)
                        // 딥링크는 서버가 만든 것을 그대로 쓴다 — 화면이 다시 해석하면 두 곳이 갈라진다.
                        window.location.hash = it.deepLink.replace(/^#/, '')
                      }}
                      className="flex w-full flex-col gap-0.5 rounded-sm px-2 py-2 text-left hover:bg-inset"
                    >
                      <span className="flex items-center gap-2">
                        <span className="flex-none rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">
                          {KIND_LABEL[it.kind] ?? it.kind}
                        </span>
                        <span
                          className={cn(
                            'flex-none text-label',
                            waited.stale ? 'text-accent' : 'text-ink-secondary',
                          )}
                        >
                          {waited.text}
                        </span>
                      </span>
                      <span className="text-body-sm text-foreground">{it.title}</span>
                      {it.notice && <span className="text-label text-ink-secondary">{it.notice}</span>}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}

          <div className="border-t border-border px-3 py-2">
            <button
              onClick={() => { setOpen(false); window.location.hash = '/today' }}
              className="text-label text-ink-secondary hover:text-foreground"
            >
              홈에서 전부 보기
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
