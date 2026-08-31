import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { SectionHeading } from '@/components/primitives'
import { desktop } from '@waggle/contracts/desktop'
import { API_BASE } from '@/lib/api'

/**
 * `my-settings` — 내 설정.
 *
 * 지금 여기 있는 것은 **내 AI 키** 하나다. 모델을 내주는 쪽이 API 키로 사용량을
 * 재기 때문에, 키는 자격증명이기 전에 «누가 썼는지»를 가리키는 이름표다.
 *
 * 기본값(`{로그인아이디}-waggle`)은 **가리지 않는다.** 비밀이 아니고(로그인 아이디에서
 * 만든다), 가려 두면 사람이 자기 사용량이 어느 이름으로 잡히는지 확인할 수 없다.
 * 직접 넣은 키만 가린다 — 그건 제공 측이 발급한 진짜 비밀일 수 있다.
 */

interface LlmKeyView {
  source: 'default' | 'custom'
  /** 직접 넣은 키는 서버가 원문을 돌려주지 않는다. */
  value: string | null
  masked: string
}

export function MySettings() {
  const me = getMe()
  const [key, setKey] = useState<LlmKeyView | null>(null)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [pw, setPw] = useState({ current: '', next: '', again: '' })
  const [pwBusy, setPwBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setKey(await api.get<LlmKeyView>('/api/me/llm-key'))
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).text })
    }
  }, [])

  useEffect(() => { void load() }, [load])

  /**
   * 바꾸면 **모든 세션이 끊긴다** — 지금 이 창도 포함이다. 그래서 성공하면
   * 로그인 화면으로 돌려보낸다. 「바뀌었습니다」만 띄우고 그대로 두면,
   * 다음 클릭에서 영문 모를 401 을 만난다.
   */
  const changePassword = async () => {
    if (pw.next !== pw.again) {
      setNote({ tone: 'bad', text: '새 비밀번호 두 칸이 서로 다릅니다.' })
      return
    }
    setPwBusy(true)
    try {
      await api.post('/api/me/password', { current: pw.current, next: pw.next })
      sessionStorage.removeItem('waggle-token')
      window.location.hash = ''
      window.location.reload()
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).text })
    } finally {
      setPwBusy(false)
    }
  }

  const save = async (raw: string | null) => {
    setBusy(true)
    try {
      const next = await api.patch<LlmKeyView>('/api/me/llm-key', { key: raw })
      setKey(next)
      setEditing(false)
      setDraft('')
      setNote({
        tone: 'ok',
        text: next.source === 'default' ? '기본 키로 되돌렸습니다.' : '내 AI 키를 저장했습니다.',
      })
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).text })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 text-heading text-foreground">내 설정</h1>
        <span className="text-body-sm text-ink-secondary">나에게만 적용되는 설정입니다.</span>
      </header>

      {note && (
        <p className={cn(
          'm-0 flex-none border-b border-line px-4 py-2 text-body-sm',
          note.tone === 'ok' ? 'bg-inset text-foreground' : 'bg-danger-surface text-danger',
        )}>
          {note.text}
        </p>
      )}

      <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4">
        <section className="max-w-2xl">
          <SectionHeading>내 AI 키</SectionHeading>
          <p className="m-0 mt-2 text-body-sm text-ink-secondary">
            AI 기능은 <strong className="font-semibold text-foreground">이 키로</strong> 모델을 부릅니다.
            모델을 내주는 쪽이 키로 사용량을 재기 때문에, 사람마다 키가 다릅니다.
          </p>

          {key === null ? (
            <p className="m-0 mt-3 text-body-sm text-ink-secondary">불러오는 중…</p>
          ) : (
            <div className="mt-3 rounded-md border border-line bg-panel p-3">
              <div className="flex items-center gap-2">
                <span className={cn(
                  'rounded-sm px-1.5 py-0.5 text-label',
                  key.source === 'default' ? 'bg-inset text-ink-secondary' : 'bg-accent text-accent-fg',
                )}>
                  {key.source === 'default' ? '기본값' : '직접 등록'}
                </span>
                <code className="font-mono text-mono-sm text-foreground">{key.masked}</code>
              </div>

              {key.source === 'default' && (
                <p className="m-0 mt-2 text-body-sm text-ink-secondary">
                  로그인 아이디 <code className="font-mono text-mono-sm">{me?.user.loginId}</code> 뒤에
                  {' '}<code className="font-mono text-mono-sm">-waggle</code>을 붙인 값입니다.
                  제공 측에서 따로 발급받은 키가 있으면 바꿔 주세요.
                </p>
              )}

              {editing ? (
                <div className="mt-3">
                  <label className="block text-label text-ink-secondary" htmlFor="llm-key">새 키</label>
                  <input
                    id="llm-key"
                    autoFocus
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && draft.trim()) void save(draft)
                      if (e.key === 'Escape') { setEditing(false); setDraft('') }
                    }}
                    placeholder="제공 측에서 받은 키"
                    className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1.5 font-mono text-mono-sm text-foreground"
                  />
                  <p className="m-0 mt-1 text-label text-ink-secondary">공백 없는 1~200자.</p>
                  <div className="mt-2 flex gap-2">
                    <button
                      disabled={busy || !draft.trim()}
                      onClick={() => void save(draft)}
                      className="rounded-md bg-accent px-2 py-1 text-label text-accent-fg disabled:opacity-50"
                    >
                      저장
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => { setEditing(false); setDraft('') }}
                      className="rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset"
                    >
                      취소
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-3 flex gap-2">
                  <button
                    onClick={() => setEditing(true)}
                    className="rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset"
                  >
                    {key.source === 'default' ? '키 등록' : '키 바꾸기'}
                  </button>
                  {key.source === 'custom' && (
                    <button
                      disabled={busy}
                      onClick={() => void save(null)}
                      className="rounded-md border border-line px-2 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
                    >
                      기본값으로 되돌리기
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        <section className="mt-8 max-w-2xl">
          <SectionHeading>비밀번호</SectionHeading>
          <p className="m-0 mt-2 text-body-sm text-ink-secondary">
            바꾸면 <strong className="font-semibold text-foreground">다른 자리의 로그인이 전부 끊깁니다</strong> —
            지금 이 창도 포함입니다. 바꾼 뒤 새 비밀번호로 다시 들어오세요.
          </p>

          <div className="mt-3 flex max-w-sm flex-col gap-2">
            <input
              type="password"
              autoComplete="current-password"
              value={pw.current}
              onChange={(e) => setPw({ ...pw, current: e.target.value })}
              placeholder="지금 비밀번호"
              className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground"
            />
            <input
              type="password"
              autoComplete="new-password"
              value={pw.next}
              onChange={(e) => setPw({ ...pw, next: e.target.value })}
              placeholder="새 비밀번호 (8자 이상)"
              className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground"
            />
            <input
              type="password"
              autoComplete="new-password"
              value={pw.again}
              onChange={(e) => setPw({ ...pw, again: e.target.value })}
              placeholder="새 비밀번호 다시"
              className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground"
            />
            <div>
              <button
                onClick={() => void changePassword()}
                disabled={pwBusy || !pw.current || pw.next.length < 8 || !pw.again}
                className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-50"
              >
                {pwBusy ? '바꾸는 중' : '비밀번호 바꾸기'}
              </button>
            </div>
          </div>
        </section>

        <BuildInfo />
      </div>
    </div>
  )
}

/**
 * 버전 — **앱과 서버 두 개를 나란히.**
 *
 * 자동 업데이트 채널이 없어 앱 버전은 사람마다 갈린다. 그래서 「서버만 올렸는데
 * 구버전 앱이 붙어 나는 오류」가 생기는데, 화면이 두 버전을 말하지 않으면
 * 지원하는 쪽이 그 상황을 재현할 수 없다 — 「저는 되는데요」로 끝난다.
 *
 * 서버 주소도 같이 적는다. 앱은 주소를 묻지 않으므로(A-18) 사람은 자기가 어느
 * 서버에 붙어 있는지 확인할 방법이 없었다.
 */
function BuildInfo() {
  const [server, setServer] = useState<{ build: string; uptimeSeconds: number } | null>(null)
  const [reachable, setReachable] = useState(true)

  useEffect(() => {
    api
      .get<{ build: string; uptimeSeconds: number }>('/api/health')
      .then(setServer)
      .catch(() => setReachable(false))
  }, [])

  const app = desktop()
  const rows: Array<[string, string]> = [
    ['앱', app ? `${app.version} · ${app.platform}` : '웹 브라우저'],
    ['서버', reachable ? (server?.build ?? '확인 중') : '연결 안 됨'],
    ['서버 주소', API_BASE || '이 페이지와 같은 곳'],
  ]

  return (
    <section className="mt-6">
      <SectionHeading>버전</SectionHeading>
      <dl className="m-0 mt-2 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="m-0 text-label text-ink-secondary">{k}</dt>
            <dd className="m-0 break-all font-mono text-mono-sm text-foreground">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="m-0 mt-2 text-label text-ink-secondary">
        문제를 알릴 때 이 세 줄을 함께 적어 주세요 — 앱과 서버의 버전이 다르면 증상이 달라집니다.
      </p>
    </section>
  )
}
