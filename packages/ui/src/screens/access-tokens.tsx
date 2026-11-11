import { useCallback, useEffect, useState } from 'react'
import type { AccessTokenCreated, AccessTokenScope, AccessTokenView } from '@waggle/contracts'
import { api, API_BASE, type ApiError } from '@/lib/api'
import { CopyButton } from '@/components/primitives'

/**
 * 외부 도구 연결 — Claude Code · Cursor 가 **MCP 로** 팀 문서를 읽고 쓰고, 코딩하는 동안 이슈·스프린트를 맞추게 하는 개인 토큰.
 *
 * 사람은 이미 쓰는 도구 안에서 팀 문서를 부르고 싶어 한다 — 그 도구들은 MCP 서버를
 * `주소 + Authorization 머리` 로 붙인다. 그래서 여기서 하는 일은 셋이다:
 * 토큰을 만든다 · **붙이는 줄을 그대로 복사하게** 준다 · 안 쓰는 토큰을 끊는다.
 *
 * 원문 토큰은 만든 직후 **한 번만** 보인다(서버에는 해시만 있다). 그래서 붙이는 줄에도
 * 원문을 박아 넣어 준다 — 토큰 따로, 명령 따로 복사하게 하면 자리 표시를 바꿔 끼우다 틀린다.
 */

const SCOPE_LABEL: Record<AccessTokenScope, string> = { read: '읽기만', write: '읽고 쓰기' }

/** 바깥 도구가 붙을 주소. 웹이면 이 창의 주소, 데스크탑 앱이면 배포가 채운 서버 주소다. */
function endpoint(): string {
  return `${API_BASE || window.location.origin}/api/mcp`
}

function day(at: string | null): string {
  return at ? new Date(at).toLocaleDateString('ko-KR', { year: '2-digit', month: 'numeric', day: 'numeric' }) : '—'
}

export function AccessTokens() {
  const [rows, setRows] = useState<AccessTokenView[] | null>(null)
  const [name, setName] = useState('')
  const [scope, setScope] = useState<AccessTokenScope>('read')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [made, setMade] = useState<AccessTokenCreated | null>(null)
  const [revoking, setRevoking] = useState<string | null>(null)

  const load = useCallback(async () => {
    try { setRows(await api.get<AccessTokenView[]>('/api/me/access-tokens')) }
    catch (e) { setErr((e as ApiError).text) }
  }, [])
  useEffect(() => { void load() }, [load])

  const create = async () => {
    setBusy(true); setErr(null)
    try {
      setMade(await api.post<AccessTokenCreated>('/api/me/access-tokens', { name: name.trim(), scope }))
      setName('')
      await load()
    } catch (e) {
      setErr((e as ApiError).text)
    } finally {
      setBusy(false)
    }
  }

  const revoke = async (id: string) => {
    setErr(null)
    try {
      await api.delete(`/api/me/access-tokens/${id}`)
      setRevoking(null)
      if (made?.id === id) setMade(null)
      await load()
    } catch (e) {
      setErr((e as ApiError).text)
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && name.trim() && !busy) void create() }}
          maxLength={60}
          placeholder="어디에 쓰는지 (예: 회사 노트북 Claude Code)"
          aria-label="토큰 이름"
          className="min-w-0 flex-1 rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground"
        />
        <select
          value={scope}
          onChange={(e) => setScope(e.target.value as AccessTokenScope)}
          aria-label="권한"
          className="rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground"
        >
          <option value="read">{SCOPE_LABEL.read}</option>
          <option value="write">{SCOPE_LABEL.write}</option>
        </select>
        <button
          onClick={() => void create()}
          disabled={busy || !name.trim()}
          className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-50"
        >
          {busy ? '만드는 중' : '토큰 만들기'}
        </button>
      </div>

      {err && <p className="m-0 mt-2 text-body-sm text-danger">{err}</p>}

      {made && <Connect token={made} onClose={() => setMade(null)} />}

      {rows === null
        ? <p className="m-0 mt-3 text-body-sm text-ink-secondary">불러오는 중입니다.</p>
        : rows.length === 0
          ? <p className="m-0 mt-3 text-body-sm text-ink-secondary">만든 토큰이 없습니다.</p>
          : (
            <ul className="m-0 mt-3 list-none rounded-md border border-line">
              {rows.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-2 text-body-sm last:border-b-0">
                  <span className="min-w-0 flex-1 truncate text-foreground">{t.name}</span>
                  <span className="flex-none rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">{SCOPE_LABEL[t.scope]}</span>
                  <code className="flex-none font-mono text-mono-sm text-ink-secondary">{t.prefix}…</code>
                  <span className="flex-none text-label text-ink-secondary">만든 날 {day(t.createdAt)}</span>
                  <span className="flex-none text-label text-ink-secondary">마지막 사용 {day(t.lastUsedAt)}</span>
                  {revoking === t.id
                    ? (
                      <span className="flex flex-none items-center gap-1">
                        <button onClick={() => void revoke(t.id)} className="rounded-md bg-danger px-2 py-0.5 text-label font-medium text-danger-fg">끊기</button>
                        <button onClick={() => setRevoking(null)} className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset">취소</button>
                      </span>
                    )
                    : (
                      <button onClick={() => setRevoking(t.id)} className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground">
                        끊기
                      </button>
                    )}
                </li>
              ))}
            </ul>
          )}
    </div>
  )
}

/** 방금 만든 토큰 — 원문과 붙이는 줄. 닫으면 다시 볼 수 없다. */
function Connect({ token, onClose }: { token: AccessTokenCreated; onClose: () => void }) {
  const url = endpoint()
  // **전역(`--scope user`)으로 붙인다.** 빼면 Claude Code 기본값(local)이라 명령을 친 폴더의 프로젝트에서만
  // 보인다 — 팀 문서는 어느 저장소에서 일하든 부르는 것이라, 다른 폴더에서 열면 「연결이 안 됐다」로 읽힌다.
  const cli = `claude mcp add --scope user --transport http waggle ${url} --header "Authorization: Bearer ${token.token}"`
  const json = JSON.stringify(
    { mcpServers: { waggle: { type: 'http', url, headers: { Authorization: `Bearer ${token.token}` } } } },
    null,
    2,
  )

  return (
    <div className="mt-3 rounded-md border border-line-strong bg-panel p-3">
      <p className="m-0 text-body-sm font-semibold text-foreground">«{token.name}» 토큰 · {SCOPE_LABEL[token.scope]}</p>
      <p className="m-0 mt-1 text-body-sm text-warning">이 토큰은 지금만 보입니다. 복사해 두세요.</p>
      <div className="mt-2 flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-md border border-line bg-canvas px-2 py-1 font-mono text-mono-sm text-foreground">{token.token}</code>
        <CopyButton text={token.token} />
      </div>

      <div className="mt-3 flex items-center gap-2">
        <span className="text-label text-ink-secondary">Claude Code</span>
        <CopyButton text={cli} />
      </div>
      <pre className="m-0 mt-1 overflow-x-auto rounded-md border border-line bg-code-surface p-2 font-mono text-mono-sm text-foreground">{cli}</pre>

      <div className="mt-3 flex items-center gap-2">
        <span className="text-label text-ink-secondary">설정 파일 (.mcp.json · Cursor)</span>
        <CopyButton text={json} />
      </div>
      <pre className="m-0 mt-1 overflow-x-auto rounded-md border border-line bg-code-surface p-2 font-mono text-mono-sm text-foreground">{json}</pre>

      <button onClick={onClose} className="mt-3 rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset">
        닫기
      </button>
    </div>
  )
}
