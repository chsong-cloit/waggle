import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, errorText } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe, refreshMe } from '@/lib/auth'
import { SectionHeading } from '@/components/primitives'
import { McpServers } from '@/screens/mcp-servers'
import { AccessTokens } from '@/screens/access-tokens'
import { ConventionCandidates } from '@/components/convention-candidates'
import { useTheme } from '@/lib/theme'
import { THEME_OPTIONS } from '@/components/theme-switch'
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

export function MySettings({ section }: { section?: string } = {}) {
  const me = getMe()
  // 주소의 `?section=conventions` — «나를 기다리는 것» 의 줄이 그 절로 데려온다
  const conventionsRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (section === 'conventions') conventionsRef.current?.scrollIntoView({ block: 'start' })
  }, [section])
  const [key, setKey] = useState<LlmKeyView | null>(null)
  /** 키를 못 받았다 — «불러오는 중»에 머물지 않고 그렇다고 말한다. 다시 받을 길을 함께 둔다. */
  const [keyFailed, setKeyFailed] = useState(false)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [pw, setPw] = useState({ current: '', next: '', again: '' })
  const [pwBusy, setPwBusy] = useState(false)

  const load = useCallback(async () => {
    setKeyFailed(false)
    try {
      setKey(await api.get<LlmKeyView>('/api/me/llm-key'))
      // 다시 시도해서 받았으면 위의 실패 줄도 걷는다 — 지난 실패가 남아 있으면 지금도 안 되는 줄 안다.
      setNote((n) => (n?.tone === 'bad' ? null : n))
    } catch (e) {
      // 실패한 것을 «기다리는 중»으로 말하지 않는다 — 예전에는 `key === null` 그대로라
      // «불러오는 중입니다.» 가 영영 남았다.
      setKeyFailed(true)
      setNote({ tone: 'bad', text: errorText(e) })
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
            AI 사용량이 이 키로 집계됩니다.
          </p>

          {key === null && keyFailed ? (
            <p className="m-0 mt-3 flex items-center gap-2 text-body-sm text-ink-secondary">
              불러오지 못했습니다.
              <button onClick={() => void load()} className="text-accent-strong underline">다시 시도</button>
            </p>
          ) : key === null ? (
            <p className="m-0 mt-3 text-body-sm text-ink-secondary">불러오는 중입니다.</p>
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
                  따로 발급받은 키가 있으면 바꾸세요.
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
                    placeholder="발급받은 키"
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
            바꾸면 <strong className="font-semibold text-foreground">이 창을 포함해 모든 기기에서 로그아웃됩니다.</strong>
          </p>

          {/*
            칸마다 이름표를 붙인다 — 자리 표시 글만 있으면 화면 낭독기가 «비밀번호 입력란» 셋을
            구별하지 못하고, 한 글자라도 치면 무엇을 적던 칸인지 눈으로도 사라진다.
            이름은 예전 자리 표시 글 그대로다(프로필 절의 «이름»·«메일 주소» 와 같은 모양).
          */}
          <div className="mt-3 flex max-w-sm flex-col gap-2">
            <label className="text-label text-ink-secondary" htmlFor="pw-current">지금 비밀번호</label>
            <input
              id="pw-current"
              type="password"
              autoComplete="current-password"
              value={pw.current}
              onChange={(e) => setPw({ ...pw, current: e.target.value })}
              className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground"
            />
            <label className="mt-1 text-label text-ink-secondary" htmlFor="pw-next">새 비밀번호 (8자 이상)</label>
            <input
              id="pw-next"
              type="password"
              autoComplete="new-password"
              value={pw.next}
              onChange={(e) => setPw({ ...pw, next: e.target.value })}
              className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground"
            />
            <label className="mt-1 text-label text-ink-secondary" htmlFor="pw-again">새 비밀번호 다시</label>
            <input
              id="pw-again"
              type="password"
              autoComplete="new-password"
              value={pw.again}
              onChange={(e) => setPw({ ...pw, again: e.target.value })}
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

        {/*
          팀 공용은 프로젝트 설정에 있다. 내 컴퓨터에서 도는 명령(stdio)을 둘 수 있는
          자리는 여기뿐이다.

          이 절만 `mt-8 max-w-2xl` 없이 테두리 있는 카드로 서 있었다 — 위 절과
          딱 붙고 혼자 창 끝까지 늘어나서, 설정 화면에서 여기만 다른 화면처럼 보였다.
        */}
        <section className="mt-8 max-w-2xl">
          <SectionHeading>내 MCP 서버</SectionHeading>
          <p className="m-0 mt-2 text-body-sm text-ink-secondary">
            팀 공용은 프로젝트 설정에서 등록합니다.
          </p>
          <div className="mt-3">
            <McpServers scope="user" />
          </div>
        </section>

        {/*
          반대 방향이다 — 위는 Waggle 의 AI 가 바깥 도구를 부르는 자리, 여기는 바깥 도구가
          Waggle 팀 문서를 부르는 자리. 둘 다 MCP 라서 나란히 둔다.
        */}
        <section className="mt-8 max-w-2xl">
          <SectionHeading>외부 도구 연결</SectionHeading>
          <p className="m-0 mt-2 text-body-sm text-ink-secondary">
            Claude Code · Cursor 같은 도구에서 MCP 로 팀 문서를 읽고 씁니다. «읽고 쓰기» 토큰으로 붙이면 거기서 코딩하는 동안 이슈와 스프린트가 저절로 맞춰집니다.
          </p>
          <div className="mt-3">
            <AccessTokens />
          </div>
        </section>

        {/*
          여러 코딩 세션에서 되풀이한 말 — 팀이 적어 두지 않은 규칙일 수 있다(R-144). 나만 본다.
          제안해야 팀장에게 가고, 받아들인 뒤부터 모든 세션의 AI 가 따른다.
        */}
        <section ref={conventionsRef} className="mt-8 max-w-2xl">
          <SectionHeading>컨벤션 후보</SectionHeading>
          <p className="m-0 mt-2 text-body-sm text-ink-secondary">
            여러 코딩 세션에서 되풀이한 말입니다. 팀 컨벤션으로 제안하면 팀장이 받아들인 뒤부터 모든 세션의 AI 가 따릅니다. 제안하기 전에는 나만 봅니다.
          </p>
          <div className="mt-3">
            <ConventionCandidates />
          </div>
        </section>

        <Profile onSaved={(t) => setNote({ tone: 'ok', text: t })} onFailed={(t) => setNote({ tone: 'bad', text: t })} />
        <Preferences onSaved={(t) => setNote({ tone: 'ok', text: t })} onFailed={(t) => setNote({ tone: 'bad', text: t })} />
        <Notifications />
        <BuildInfo />
      </div>
    </div>
  )
}

/**
 * 이름과 메일 주소.
 *
 * **이름은 화면 어디서나 사람을 가리키는 유일한 표시다** — 담당·보고자·감사 기록이
 * 전부 이름으로 뜬다. 그런데 지금까지 본인이 고칠 길이 없어서, 시드가 넣은 이름이
 * 틀리면 관리자에게 부탁해야 했다. 서버에는 `PATCH /api/me/profile` 이 이미 있었다.
 *
 * 저장하면 **부팅 응답을 다시 받는다.** 이름은 레일·헤더에도 뜨므로, 이 화면만
 * 바뀌고 나머지가 옛 이름을 들고 있으면 사람이 저장이 됐는지 알 수 없다.
 */
function Profile({ onSaved, onFailed }: { onSaved: (t: string) => void; onFailed: (t: string) => void }) {
  const me = getMe()
  const [name, setName] = useState(me?.user.name ?? '')
  const [email, setEmail] = useState(me?.user.email ?? '')
  const [busy, setBusy] = useState(false)

  const dirty = name.trim() !== (me?.user.name ?? '') || email.trim() !== (me?.user.email ?? '')

  const save = async () => {
    setBusy(true)
    try {
      await api.patch('/api/me/profile', { name: name.trim(), email: email.trim() })
      await refreshMe()
      onSaved('프로필을 저장했습니다.')
    } catch (e) {
      onFailed((e as ApiError).text)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="mt-8 max-w-2xl">
      <SectionHeading>프로필</SectionHeading>
      <p className="m-0 mt-2 text-body-sm text-ink-secondary">
        로그인 아이디는 바꿀 수 없습니다.
      </p>

      <div className="mt-3 flex max-w-sm flex-col gap-2">
        <label className="text-label text-ink-secondary" htmlFor="me-name">이름</label>
        <input
          id="me-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground"
        />

        <label className="mt-1 text-label text-ink-secondary" htmlFor="me-email">메일 주소</label>
        <input
          id="me-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="비워 두면 삭제합니다"
          className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground"
        />

        <dl className="m-0 mt-1 grid grid-cols-[5rem_1fr] gap-x-3">
          <dt className="m-0 text-label text-ink-secondary">로그인 아이디</dt>
          <dd className="m-0 font-mono text-mono-sm text-ink-secondary">{me?.user.loginId}</dd>
        </dl>

        <div>
          <button
            onClick={() => void save()}
            disabled={busy || !dirty || name.trim().length === 0}
            className="mt-1 rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-50"
          >
            {busy ? '저장 중' : '프로필 저장'}
          </button>
        </div>
      </div>
    </section>
  )
}

/**
 * 테마와 「보고 있는 중」 표시.
 *
 * 테마는 **저장하는 즉시 적용한다** — 「저장했습니다」만 뜨고 화면이 그대로면 사람은
 * 저장이 안 된 줄 안다.
 */
function Preferences({ onSaved, onFailed }: { onSaved: (t: string) => void; onFailed: (t: string) => void }) {
  const me = getMe()
  // 테마는 **모듈 스토어**에서 읽는다. 상단 바에도 같은 스위치가 있어서, 여기서
  // 따로 state 를 들면 한쪽을 눌렀을 때 다른 쪽이 옛 값에 머문다.
  // 서버 저장도 `setTheme` 안에서 한다 — 두 스위치가 같은 길을 지난다.
  const [theme, setTheme] = useTheme()
  const [optOut, setOptOut] = useState(me?.preferences.presenceOptOut ?? false)
  const [busy, setBusy] = useState(false)

  const savePresence = async (next: boolean) => {
    setBusy(true)
    try {
      await api.patch('/api/me/preferences', { presenceOptOut: next })
      await refreshMe()
      onSaved('설정을 저장했습니다.')
    } catch (e) {
      // 실패했으면 화면을 서버 값으로 되돌린다 — 안 되돌리면 「켠 대로 보이는데
      // 저장은 안 된」 상태가 남는다.
      setOptOut(me?.preferences.presenceOptOut ?? false)
      onFailed((e as ApiError).text)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="mt-8 max-w-2xl">
      <SectionHeading>테마와 표시</SectionHeading>

      <div className="mt-3 flex flex-col gap-3">
        <div>
          <span className="text-label text-ink-secondary">테마</span>
          {/* 칸 이름은 상단 스위치와 **같은 목록**에서 온다(`THEME_OPTIONS`) — 같은 값을 두 이름으로 부르지 않는다 */}
          <div className="mt-1 flex gap-1" role="group" aria-label="테마">
            {THEME_OPTIONS.map(({ id: v, label }) => (
              <button
                key={v}
                disabled={busy}
                aria-pressed={theme === v}
                onClick={() => setTheme(v)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-label disabled:opacity-50',
                  theme === v ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <label className="flex max-w-md items-start gap-2">
          <input
            type="checkbox"
            checked={optOut}
            disabled={busy}
            onChange={(e) => { setOptOut(e.target.checked); void savePresence(e.target.checked) }}
            className="mt-0.5"
          />
          <span>
            <span className="text-body-sm text-foreground">내가 보고 있는 이슈를 팀에 알리지 않기</span>
            <span className="mt-0.5 block text-label text-ink-secondary">
              남이 보고 있는 것은 그대로 뜹니다.
            </span>
          </span>
        </label>
      </div>
    </section>
  )
}

/**
 * 무엇이 나에게 알림으로 오는가.
 *
 * **읽기 전용이다.** 어떤 사건이 누구에게 가는지는 팀의 알림 스킴이 정하고, 개인이
 * 끄고 켜는 것이 아니다. 그래도 보여 주는 이유는 「왜 나는 이 알림을 못 받았나」를
 * 사람이 혼자 확인할 수 있어야 하기 때문이다 — 지금은 물어볼 곳이 없다.
 */
function Notifications() {
  const [subs, setSubs] = useState<Array<{ event: string; enabled: boolean; blockedByScheme: boolean }> | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    void api.get<{ subscriptions?: Array<{ event: string; enabled: boolean; blockedByScheme: boolean }> }>('/api/me/notifications')
      // 이 칸이 없으면 `subs` 가 `undefined` 가 되는데, 아래 분기는 `null` 만 「아직 안 옴」
      // 으로 본다 — 그대로 `.map` 을 타고 렌더 도중 터져서 **내 설정 화면이 통째로**
      // 오류 화면이 됐다(경계가 잡아 주지만 키·비밀번호·MCP 까지 함께 사라진다).
      // 서버가 안 주면 빈 목록으로 본다.
      .then((r) => setSubs(r?.subscriptions ?? []))
      .catch(() => setFailed(true))
  }, [])

  if (failed) return null

  return (
    <section className="mt-8 max-w-2xl">
      <SectionHeading>알림</SectionHeading>
      <p className="m-0 mt-2 text-body-sm text-ink-secondary">
        팀의 알림 규칙이 정합니다. 확인만 됩니다.
      </p>

      {subs === null
        ? <p className="m-0 mt-3 text-body-sm text-ink-secondary">불러오는 중입니다.</p>
        : (
          <ul className="m-0 mt-3 list-none rounded-md border border-line bg-panel">
            {subs.map((s) => (
              <li key={s.event} className="flex items-center gap-2 border-b border-line px-3 py-1.5 text-body-sm last:border-b-0">
                <span className="flex-1 text-foreground">{NOTIFY_LABEL[s.event] ?? s.event}</span>
                {s.blockedByScheme
                  ? <span className="flex-none rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">팀 규칙에서 꺼짐</span>
                  : <span className="flex-none rounded-sm bg-success-surface px-1.5 py-0.5 text-label text-success">받음</span>}
              </li>
            ))}
          </ul>
        )}
    </section>
  )
}

/** 사건 이름을 사람 말로. `issue.assigned` 가 그대로 뜨면 읽는 사람이 코드를 봐야 한다. */
const NOTIFY_LABEL: Record<string, string> = {
  'issue.assigned': '나에게 이슈가 배정될 때',
  'issue.transitioned': '내 이슈의 상태가 바뀔 때',
  'issue.commented': '내 이슈에 코멘트가 달릴 때',
  'doc.promoted': '문서가 팀 문서로 승격될 때',
  'approval.created': '내 승인이 필요할 때',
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
    <section className="mt-8 max-w-2xl">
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
        문제를 알릴 때 함께 적으세요.
      </p>
    </section>
  )
}
