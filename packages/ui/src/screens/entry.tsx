import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useAuth, login as doLogin, acceptInvite } from '@/lib/auth'
import { ApiError } from '@/lib/api'
import { Icon, icons } from '@/components/icon'

/**
 * `entry` — 관문 (T-18 · R-1 · R-9).
 *
 * 컨트롤 4개: 아이디 · 비밀번호 · 표시/숨김 · 로그인. **서버 주소를 묻지 않는다**(R-8 폐기,
 * 앱이 배포 시점에 자기 서버를 안다 — A-18).
 *
 * 오류를 원인별로 나눈다. 사용자가 할 수 있는 일이 다르기 때문이다 —
 * 서버 무응답은 «기다리는 것», 자격 증명 오류는 «다시 치는 것»이다.
 * 한 문장으로 뭉치면 둘 다 못 한다(R-1 수용 기준).
 *
 * 상태 영역은 **비어 있어도 자리를 차지한다.** 오류가 떠도 카드가 밀리지 않게.
 * 세션 확인 중에는 이 화면 자체가 렌더되지 않는다 — 로그인 화면 깜빡임 방지는 App 이 맡는다.
 */

type Tone = 'danger' | 'warning' | 'info'

interface Notice {
  tone: Tone
  /** 굵게 나가는 앞머리 — 무엇이 일어났나 */
  head: string
  /** 본문 — 무엇을 하면 되나 */
  body: string
}

/**
 * 오류 코드 → 사용자 문구. 계약(`@waggle/contracts`)의 코드만 받는다.
 * 모르는 코드는 서버가 준 문장을 그대로 쓴다 — 지어내지 않는다.
 */
function noticeOf(err: ApiError): Notice {
  switch (err.code) {
    case 'unreachable':
      return {
        tone: 'warning',
        head: '연결 실패',
        body: '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요. 계속되면 관리자에게 문의하세요.',
      }
    case 'invalid_credentials':
      return { tone: 'danger', head: '인증 오류', body: '아이디 또는 비밀번호가 올바르지 않습니다.' }
    case 'account_disabled':
      return { tone: 'danger', head: '사용 불가', body: '이 계정은 사용할 수 없습니다. 관리자에게 문의하세요.' }
    case 'session_expired':
      // 오류가 아니라 정보다 — 잘못한 것이 없다
      return { tone: 'info', head: '세션 만료', body: '세션이 만료되어 다시 로그인해야 합니다.' }
    default:
      return { tone: 'danger', head: '로그인 실패', body: err.message }
  }
}

const TONE: Record<Tone, { bar: string; fg: string; surface: string }> = {
  danger: { bar: 'border-l-danger', fg: 'text-danger', surface: 'bg-danger-surface' },
  warning: { bar: 'border-l-warning', fg: 'text-warning', surface: 'bg-warning-surface' },
  info: { bar: 'border-l-running', fg: 'text-running', surface: 'bg-running-surface' },
}

/**
 * 초대 토큰은 주소에서 온다 — `#/entry?invite=…`.
 *
 * 관리자가 만든 링크를 그대로 열면 이 화면이 **비밀번호를 정하는 모드**로 뜬다.
 * 아이디를 묻지 않는다: 토큰이 이미 누구인지 알고 있고, 물어보면 틀리게 칠 수 있다.
 */
function inviteFromHash(): string | null {
  const q = window.location.hash.split('?')[1]
  if (!q) return null
  const token = new URLSearchParams(q).get('invite')
  return token && token.trim() ? token : null
}

export function Entry() {
  const auth = useAuth()
  const [invite] = useState<string | null>(() => inviteFromHash())
  const [loginId, setLoginId] = useState('')
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const pwRef = useRef<HTMLInputElement>(null)

  // 부팅 중 세션 확인이 실패했으면 그 사유를 그대로 띄운다 (만료·서버 정지)
  useEffect(() => {
    if (auth.error) setNotice(noticeOf(auth.error))
  }, [auth.error])

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (submitting || !loginId || !password) return
    setSubmitting(true)
    setNotice(null)
    try {
      await doLogin(loginId, password)
    } catch (e) {
      const err = e as ApiError
      const n = noticeOf(err)
      setNotice(n)
      // 자격 증명 오류에서만 비밀번호를 비우고 포커스를 옮긴다 —
      // 아이디는 남긴다(다시 칠 필요가 없다). 서버 무응답이면 둘 다 유지한다.
      if (err.code === 'invalid_credentials') {
        setPassword('')
        pwRef.current?.focus()
      }
    } finally {
      setSubmitting(false)
    }
  }

  const tone = notice ? TONE[notice.tone] : null

  // 초대 링크로 들어왔으면 로그인 폼 대신 **비밀번호를 정하는 화면**을 보여 준다.
  if (invite) return <AcceptInvite token={invite} />

  return (
    <div className="drag-region flex h-full items-center justify-center bg-canvas">
      <div className="flex w-95 flex-col items-center">
        <div className="w-full overflow-hidden rounded-lg border border-border bg-card">
          {/*
            상태 영역 — 비어 있어도 자리를 지킨다. 오류가 떠도 카드가 흔들리지 않게.
            높이는 **가장 긴 문구**(연결 실패, 3문장)가 들어가는 크기로 잡는다. 짧은 문구에
            맞추면 긴 오류에서 카드가 밀린다 — 실측 64px 기준 16px 밀렸다.
          */}
          <div
            aria-live="assertive"
            className="flex min-h-20 items-center justify-center border-b border-line bg-panel px-4 py-3"
          >
            {/* 오류가 없을 때는 브랜드가 이 자리를 지킨다 — 빈 띠를 남기지 않는다.
                오류가 뜨면 브랜드 자리를 배너가 받는다. 높이는 그대로라 카드가 흔들리지 않는다. */}
            {!notice && (
              <div className="flex items-center gap-2">
                <Icon paths={icons.code} size={24} className="text-accent" />
                <span className="text-heading text-foreground">Waggle</span>
              </div>
            )}
            {notice && tone && (
              <div className={`flex flex-1 items-start gap-2 rounded-sm border-l-2 ${tone.bar} ${tone.surface} px-3 py-2`}>
                <Icon
                  paths={notice.tone === 'danger' ? icons.blocked : notice.tone === 'warning' ? icons.warning : icons.info}
                  size={15}
                  className={`mt-0.5 flex-none ${tone.fg}`}
                />
                <div>
                  <p className={`m-0 text-body-sm ${tone.fg}`}>
                    <b>{notice.head}</b> — {notice.body}
                  </p>
                </div>
              </div>
            )}
          </div>

          <form onSubmit={onSubmit} className="no-drag flex flex-col gap-4 p-4">
            <h1 className="m-0 text-heading-sm text-foreground">로그인</h1>

            <div>
              <label htmlFor="wg-id" className="mb-1 block text-label text-ink-secondary">아이디</label>
              <input
                id="wg-id"
                autoFocus
                type="text"
                autoComplete="username"
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                disabled={submitting}
                className="w-full rounded-md border border-border bg-inset px-3 py-2 text-body text-foreground focus:border-accent focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="wg-pw" className="mb-1 block text-label text-ink-secondary">비밀번호</label>
              <div className="flex items-center gap-2 rounded-md border border-border bg-inset pr-1 focus-within:border-accent">
                <input
                  id="wg-pw"
                  ref={pwRef}
                  type={shown ? 'text' : 'password'}
                  autoComplete="current-password"
                  aria-invalid={notice?.head === '인증 오류' || undefined}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={submitting}
                  className="min-w-0 flex-1 border-none bg-transparent px-3 py-2 text-body text-foreground outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShown((v) => !v)}
                  aria-pressed={shown}
                  className="flex-none rounded-sm px-2 py-1 text-label text-ink-secondary hover:bg-panel hover:text-foreground"
                >
                  {shown ? '숨김' : '표시'}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || !loginId || !password}
              className="flex items-center justify-center gap-2 rounded-md bg-accent px-3 py-2 text-body font-medium text-accent-fg transition-colors hover:bg-accent-hover disabled:opacity-50"
            >
              {submitting && (
                <span className="animate-w-spin size-3 flex-none rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
              )}
              {submitting ? '로그인하는 중' : '로그인'}
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}

/**
 * 초대를 받아 **본인이** 비밀번호를 정한다.
 *
 * 아이디를 묻지 않는다 — 토큰이 이미 누구인지 알고 있고, 물어보면 틀리게 칠 수 있다.
 * 두 번 치게 하는 것은 남긴다: 여기서 오타가 나면 다음 화면이 「비밀번호가 틀렸습니다」다.
 *
 * 실패 사유를 「없는 초대」와 「만료된 초대」로 나누지 않는다 — 나눠 알려 주면
 * 토큰을 넣어 보며 유효한 것을 찾을 수 있다. 서버도 같은 규칙으로 답한다.
 */
function AcceptInvite({ token }: { token: string }) {
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const mismatch = again.length > 0 && password !== again
  const tooShort = password.length > 0 && password.length < 8
  const ready = password.length >= 8 && password === again && !busy

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!ready) return
    setBusy(true)
    setError(null)
    try {
      await acceptInvite(token, password)
      // 로그인까지 끝났다. 주소에 토큰을 남기지 않는다 — 이력·리퍼러에 남는다.
      window.location.hash = ''
    } catch (e) {
      setError((e as ApiError).text)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="drag-region flex h-full items-center justify-center bg-canvas">
      <form onSubmit={submit} className="no-drag flex w-95 flex-col gap-3 rounded-lg border border-border bg-card p-6">
        <div className="flex items-center gap-2">
          <Icon paths={icons.code} size={24} className="text-accent" />
          <span className="text-heading text-foreground">Waggle</span>
        </div>
        <p className="m-0 text-body-sm text-ink-secondary">
          비밀번호를 정하면 바로 시작합니다. <strong className="font-semibold text-foreground">관리자는 이 값을 모릅니다.</strong>
        </p>

        {error && (
          <p className="m-0 rounded-sm border-l-2 border-l-danger bg-danger-surface px-3 py-2 text-body-sm text-danger">
            {error}
          </p>
        )}

        <label className="text-label text-ink-secondary" htmlFor="invite-pw">새 비밀번호</label>
        <input
          id="invite-pw"
          type="password"
          autoFocus
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="rounded-md border border-line bg-canvas px-3 py-2 text-body-sm text-foreground"
        />
        {tooShort && <p className="m-0 text-label text-ink-secondary">8자 이상이어야 합니다.</p>}

        <label className="text-label text-ink-secondary" htmlFor="invite-pw2">다시 한 번</label>
        <input
          id="invite-pw2"
          type="password"
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
          className="rounded-md border border-line bg-canvas px-3 py-2 text-body-sm text-foreground"
        />
        {mismatch && <p className="m-0 text-label text-danger">두 칸이 서로 다릅니다.</p>}

        <button
          type="submit"
          disabled={!ready}
          className="mt-1 rounded-md bg-accent px-3 py-2 text-body-sm font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-50"
        >
          {busy ? '정하는 중…' : '비밀번호 정하고 시작'}
        </button>
      </form>
    </div>
  )
}
