import { useCallback, useEffect, useState } from 'react'
import type { McpProbeResult, McpServerView, McpTransport } from '@waggle/contracts'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { Icon, icons } from '@/components/icon'

/**
 * 바깥 도구(MCP) 등록 — **프로젝트 설정과 내 설정이 같은 부품을 쓴다.**
 *
 * 자리만 다르고 하는 일은 같다. 다른 것은 셋뿐이다:
 *  ① `stdio`(내 컴퓨터에서 도는 명령)는 **내 설정에만** 있다 — 팀 공용으로 두면
 *     남이 적은 명령이 내 컴퓨터에서 도는 일이 된다.
 *  ② 팀 공용은 팀장·관리자만 등록한다(서버가 막는다).
 *  ③ 배포 설정에서 온 것(`managed`)은 **보이되 고쳐지지 않는다**(A-18).
 *
 * 비밀(헤더·환경값)은 넣을 수만 있고 다시 못 읽는다. 그래서 목록에는 **이름만** 보인다 —
 * 「비어 있음」과 「설정돼 있지만 안 보여 줌」은 다른 상태이고, 사람은 그 둘을 구별해야 한다.
 */

const inputCls = 'w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground'
const btnCls = 'rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60'

export function McpServers({ scope, projectId, locked = false }: { scope: 'project' | 'user'; projectId?: string; locked?: boolean }) {
  const base = scope === 'project' ? `/api/projects/${projectId}/mcp-servers` : '/api/me/mcp-servers'
  const [rows, setRows] = useState<McpServerView[] | null>(null)
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [adding, setAdding] = useState(false)
  const [probe, setProbe] = useState<{ id: string; result: McpProbeResult } | null>(null)

  const load = useCallback(async () => {
    try {
      setRows(await api.get<McpServerView[]>(base))
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).text })
    }
  }, [base])

  useEffect(() => { void load() }, [load])

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn()
      setNote({ tone: 'ok', text: ok })
      await load()
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).text })
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {note && (
        <p className={cn(
          'm-0 flex items-center gap-2 rounded-lg border px-3 py-2 text-body-sm',
          note.tone === 'ok' ? 'border-line bg-inset text-foreground' : 'border-border bg-danger-surface text-danger',
        )}>
          {note.tone === 'bad' && <Icon paths={icons.warning} size={14} className="flex-none" />}
          {note.text}
        </p>
      )}

      <div className="flex items-start gap-2">
        <p className="m-0 flex-1 text-body-sm text-ink-secondary">
          {scope === 'project'
            ? '팀 전체의 코딩 세션이 이 도구들을 씁니다. 읽기 전용이라고 밝히지 않은 도구는 세션에서 사람이 «실행»을 눌러야 나갑니다.'
            : '내 세션에서만 쓰는 도구입니다. 내 컴퓨터에서 도는 명령(stdio)은 데스크탑 앱이 붙어 있을 때만 열립니다.'}
        </p>
        <button onClick={() => setAdding(true)} disabled={locked} className={btnCls}>도구 추가</button>
      </div>

      {adding && (
        <ServerForm
          scope={scope}
          onCancel={() => setAdding(false)}
          onSave={async (body) => {
            await act(() => api.post(base, body), `«${body.name}» 을 등록했습니다.`)
            setAdding(false)
          }}
        />
      )}

      {rows === null && <p className="m-0 text-body-sm text-ink-secondary">불러오는 중입니다.</p>}
      {rows?.length === 0 && (
        <p className="m-0 text-body-sm text-ink-secondary">
          등록된 도구가 없습니다. MCP 서버를 붙이면 코딩 세션의 AI 가 그 도구를 함께 씁니다.
        </p>
      )}

      {rows && rows.length > 0 && (
        <ul className="m-0 list-none">
          {rows.map((s) => (
            <li key={s.id} className="border-b border-line py-2 last:border-b-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-mono-sm text-foreground">{s.name}</span>
                <span className="rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">{s.transport}</span>
                {!s.enabled && <span className="rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">꺼짐</span>}
                {s.autoApprove && <span className="rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">승인 없이</span>}
                {s.managed && <span className="rounded-sm border border-line px-1.5 py-0.5 text-label text-ink-secondary">서버 설정</span>}
                <span className="flex-1" />
                {/* 배포 설정에서 온 것은 고칠 컨트롤을 **그리지 않는다** — 비활성이 아니라 부재(A-13.1) */}
                {!s.managed && (
                  <>
                    <button
                      onClick={() => void act(async () => setProbe({ id: s.id, result: await api.post<McpProbeResult>(`/api/mcp-servers/${s.id}/probe`, {}) }), '붙나 확인했습니다.')}
                      disabled={locked}
                      className={btnCls}
                    >
                      붙나 보기
                    </button>
                    <button
                      onClick={() => void act(() => api.patch(`/api/mcp-servers/${s.id}`, { enabled: !s.enabled }), s.enabled ? `«${s.name}» 을 껐습니다.` : `«${s.name}» 을 켰습니다.`)}
                      disabled={locked}
                      className={btnCls}
                    >
                      {s.enabled ? '끄기' : '켜기'}
                    </button>
                    <button
                      onClick={() => void act(() => api.delete(`/api/mcp-servers/${s.id}`), `«${s.name}» 등록을 지웠습니다.`)}
                      disabled={locked}
                      className={btnCls}
                    >
                      지우기
                    </button>
                  </>
                )}
              </div>

              <p className="m-0 mt-0.5 truncate font-mono text-mono-sm text-ink-secondary">
                {s.transport === 'http' ? s.url : [s.command, ...s.args].join(' ')}
              </p>
              {(s.headerKeys.length > 0 || s.envKeys.length > 0) && (
                <p className="m-0 text-label text-ink-secondary">
                  {s.headerKeys.length > 0 && <>헤더 {s.headerKeys.join(' · ')} </>}
                  {s.envKeys.length > 0 && <>환경값 {s.envKeys.join(' · ')} </>}
                  <span>— 값은 저장돼 있고 다시 보여 주지 않습니다.</span>
                </p>
              )}

              {probe?.id === s.id && <Probe result={probe.result} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** 붙나 본 결과 — 도구 목록이 나오면 붙은 것이다. */
function Probe({ result }: { result: McpProbeResult }) {
  if (!result.ok) {
    return (
      <p className="m-0 mt-1.5 rounded-md border border-danger bg-danger-surface px-2 py-1.5 text-body-sm text-danger">
        붙지 못했습니다 — {result.error}
      </p>
    )
  }
  return (
    <div className="mt-1.5 rounded-md border border-line bg-inset px-2 py-1.5">
      <p className="m-0 text-body-sm text-foreground">도구 {result.tools.length}개</p>
      <ul className="m-0 mt-1 list-none">
        {result.tools.slice(0, 20).map((t) => (
          <li key={t.name} className="truncate py-0.5 text-label text-ink-secondary">
            <span className="font-mono text-foreground">{t.name}</span>
            {t.gated ? <span className="ml-1.5">승인 필요</span> : <span className="ml-1.5">바로 호출</span>}
            {t.description && <span className="ml-1.5">{t.description}</span>}
          </li>
        ))}
      </ul>
      {result.tools.length > 20 && <p className="m-0 text-label text-ink-secondary">…그리고 {result.tools.length - 20}개 더</p>}
    </div>
  )
}

interface Draft {
  name: string
  transport: McpTransport
  url: string
  command: string
  args: string
  secrets: string
  enabled: boolean
  autoApprove: boolean
}

function ServerForm({ scope, onCancel, onSave }: {
  scope: 'project' | 'user'
  onCancel: () => void
  onSave: (body: Record<string, unknown>) => Promise<void>
}) {
  const [d, setD] = useState<Draft>({
    name: '', transport: 'http', url: '', command: '', args: '', secrets: '', enabled: true, autoApprove: false,
  })
  const [err, setErr] = useState<string | null>(null)
  const set = (patch: Partial<Draft>) => setD((p) => ({ ...p, ...patch }))

  const submit = async () => {
    setErr(null)
    const secrets = parseSecrets(d.secrets)
    if ('error' in secrets) { setErr(secrets.error); return }
    await onSave({
      name: d.name.trim(),
      transport: d.transport,
      ...(d.transport === 'http' ? { url: d.url.trim() } : { command: d.command.trim(), args: splitArgs(d.args) }),
      ...(Object.keys(secrets.values).length > 0 ? (d.transport === 'http' ? { headers: secrets.values } : { env: secrets.values }) : {}),
      enabled: d.enabled,
      autoApprove: d.autoApprove,
    })
  }

  return (
    <div className="rounded-lg border border-line bg-panel p-3">
      {err && <p className="m-0 mb-2 text-body-sm text-danger">{err}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block">
          <span className="text-label text-ink-secondary">이름</span>
          <input value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="wiki" className={cn(inputCls, 'mt-1')} />
          <span className="mt-0.5 block text-label text-ink-secondary">도구 이름이 됩니다 — <span className="font-mono">mcp_{d.name || '이름'}_…</span></span>
        </label>
        <label className="block">
          <span className="text-label text-ink-secondary">방식</span>
          <select
            value={d.transport}
            onChange={(e) => set({ transport: e.target.value as McpTransport })}
            className={cn(inputCls, 'mt-1')}
          >
            <option value="http">http — 서버가 부릅니다</option>
            {/* 팀 공용에 stdio 를 두면 남이 적은 명령이 팀원 컴퓨터에서 돈다 — 고를 자리를 그리지 않는다 */}
            {scope === 'user' && <option value="stdio">stdio — 내 컴퓨터에서 명령을 띄웁니다</option>}
          </select>
        </label>
      </div>

      {d.transport === 'http'
        ? (
          <label className="mt-2 block">
            <span className="text-label text-ink-secondary">주소</span>
            <input value={d.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://mcp.사내/wiki" className={cn(inputCls, 'mt-1')} />
          </label>
        )
        : (
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="text-label text-ink-secondary">명령</span>
              <input value={d.command} onChange={(e) => set({ command: e.target.value })} placeholder="npx" className={cn(inputCls, 'mt-1')} />
            </label>
            <label className="block">
              <span className="text-label text-ink-secondary">인자</span>
              <input value={d.args} onChange={(e) => set({ args: e.target.value })} placeholder="-y @modelcontextprotocol/server-filesystem ." className={cn(inputCls, 'mt-1')} />
            </label>
          </div>
        )}

      <label className="mt-2 block">
        <span className="text-label text-ink-secondary">{d.transport === 'http' ? '헤더' : '환경값'} — 한 줄에 하나, <span className="font-mono">이름=값</span></span>
        <textarea
          value={d.secrets}
          onChange={(e) => set({ secrets: e.target.value })}
          rows={3}
          placeholder={d.transport === 'http' ? 'authorization=Bearer xxx' : 'GITHUB_TOKEN=ghp_…'}
          className={cn(inputCls, 'mt-1 font-mono text-mono-sm')}
        />
        <span className="mt-0.5 block text-label text-ink-secondary">저장하면 다시 보여 주지 않습니다. 바꿀 때만 다시 적으세요.</span>
      </label>

      <label className="mt-2 flex items-center gap-1.5 text-body-sm text-foreground">
        <input type="checkbox" checked={d.autoApprove} onChange={(e) => set({ autoApprove: e.target.checked })} />
        이 서버의 도구는 승인 없이 부른다
      </label>
      <p className="m-0 mt-0.5 text-label text-ink-secondary">
        조회만 하는 서버일 때만 켜세요. 기본은 «묻는다» 입니다 — 도구가 읽기 전용이라고 스스로 밝히지 않으면
        부작용이 있다고 봅니다.
      </p>

      <div className="mt-3 flex justify-end gap-2">
        <button onClick={onCancel} className={btnCls}>취소</button>
        <button
          onClick={() => void submit()}
          disabled={!d.name.trim() || (d.transport === 'http' ? !d.url.trim() : !d.command.trim())}
          className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
        >
          등록
        </button>
      </div>
    </div>
  )
}

/** `이름=값` 줄들. 빈 줄은 건너뛴다. */
function parseSecrets(text: string): { values: Record<string, string> } | { error: string } {
  const values: Record<string, string> = {}
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const at = line.indexOf('=')
    if (at <= 0) return { error: `«${line}» 은 «이름=값» 모양이 아닙니다.` }
    values[line.slice(0, at).trim()] = line.slice(at + 1).trim()
  }
  return { values }
}

/** 따옴표로 묶은 인자를 한 덩어리로 본다 — 경로에 공백이 있는 경우가 흔하다. */
function splitArgs(text: string): string[] {
  return (text.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((a) => a.replace(/^["']|["']$/g, ''))
}
