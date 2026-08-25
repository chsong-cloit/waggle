/**
 * 훅 — **팀이 자기 코드를 도구 앞뒤에 끼워 넣는 길.**
 *
 * 권한 규칙(`permissions.ts`)은 「무엇을 막을까」를 무늬로 적는다. 그걸로 안 되는
 * 게 있다 — 「스테이징에 배포할 때만 막아라」, 「고친 파일마다 포매터를 돌려라」,
 * 「이 명령은 티켓 번호가 붙어야 한다」. 무늬로는 적을 수 없는 판단이다.
 *
 * 훅은 그 자리에 **실제로 도는 코드**를 놓는다.
 *
 * ## 두 자리, 서로 다른 권한
 *
 * `PreToolUse` — 도구가 돌기 **전**. 막을 수 있고, 인자를 바꿀 수 있다.
 * `PostToolUse` — 도구가 돈 **뒤**. 막을 수 없다. 이미 일어난 일이다.
 *
 * 이 구분이 중요하다. 「뒤에서도 막을 수 있다」고 하면, 파일을 쓴 다음 「막았다」고
 * 말하는 훅이 생긴다. 일어난 일을 안 일어났다고 말하는 것이다.
 *
 * ## 실패한 훅은 통과다
 *
 * 훅이 죽거나 시간을 넘기면 **막지 않는다.** 훅 스크립트에 오타 하나로 팀 전체가
 * 아무것도 못 하게 되면, 사람들은 훅을 안 쓰게 된다. 대신 그 사실은 남긴다 —
 * 조용히 넘기면 훅이 안 도는 줄도 모른 채 「막히고 있다」고 믿는다.
 *
 * 다만 **막겠다고 분명히 말한 훅만 막는다.** 애매하면 통과다.
 */

export interface HookSpec {
  /** `PreToolUse` · `PostToolUse` */
  event: 'PreToolUse' | 'PostToolUse'
  /** 어느 도구에 걸까 — 이름 또는 `|` 로 나눈 여러 개. 없으면 전부. */
  matcher?: string
  /** 실행할 명령. 도구 정보는 stdin 에 JSON 으로 들어간다. */
  command: string
  /** 초. 넘으면 통과로 본다. */
  timeoutSec?: number
}

export interface HookInput {
  event: string
  tool: string
  args: Record<string, unknown>
  sessionId: string
  /** `PostToolUse` 에만 있다 — 도구가 무엇을 돌려줬는지. */
  result?: unknown
}

export interface HookOutcome {
  /** 막혔는가 — `PreToolUse` 에서만 뜻이 있다. */
  blocked: boolean
  /** 사람과 모델에게 보여 줄 사유. */
  reason: string | null
  /** 훅이 바꾼 인자 — `PreToolUse` 에서만. */
  updatedArgs: Record<string, unknown> | null
  /** 모델에게 덧붙일 말. 막지 않아도 알려 줄 게 있을 때. */
  message: string | null
  /** 훅 자체가 실패했는가 — 실패는 통과지만 드러나야 한다. */
  failed: { command: string; error: string }[]
}

export const NO_HOOKS: HookOutcome = { blocked: false, reason: null, updatedArgs: null, message: null, failed: [] }

/** 이 훅이 이 도구에 걸리는가. */
export function matches(spec: HookSpec, tool: string): boolean {
  if (!spec.matcher || spec.matcher === '*') return true
  return spec.matcher.split('|').map((s) => s.trim()).filter(Boolean).includes(tool)
}

/**
 * 훅이 돌려준 것을 읽는다.
 *
 * 종료 코드 2 는 «막아라», 그 밖은 통과. stdout 이 JSON 이면 더 자세한 지시로 읽는다.
 * **JSON 이 아니어도 오류가 아니다** — 로그만 찍는 훅이 흔하다.
 */
export function readHookOutput(
  exitCode: number,
  stdout: string,
  event: 'PreToolUse' | 'PostToolUse',
): { blocked: boolean; reason: string | null; updatedArgs: Record<string, unknown> | null; message: string | null } {
  let parsed: Record<string, unknown> | null = null
  const text = stdout.trim()
  if (text.startsWith('{')) {
    try { parsed = JSON.parse(text) as Record<string, unknown> } catch { parsed = null }
  }

  const decision = String(parsed?.decision ?? '')
  const reason = typeof parsed?.reason === 'string' ? parsed.reason : null
  const message = typeof parsed?.message === 'string' ? parsed.message : null
  const updated = parsed?.updatedArgs && typeof parsed.updatedArgs === 'object'
    ? (parsed.updatedArgs as Record<string, unknown>)
    : null

  // **뒤에서는 못 막는다.** 이미 일어난 일을 안 일어났다고 말할 수 없다.
  if (event === 'PostToolUse') {
    return { blocked: false, reason: null, updatedArgs: null, message: message ?? reason ?? (text && !parsed ? text.slice(0, 500) : null) }
  }

  const blocked = exitCode === 2 || decision === 'deny' || decision === 'block'
  return {
    blocked,
    reason: blocked ? (reason ?? '훅이 막았습니다.') : null,
    updatedArgs: blocked ? null : updated,
    message: message ?? (text && !parsed ? text.slice(0, 500) : null),
  }
}

/**
 * 파일에서 훅 목록을 읽는다 — 깨져도 세션이 멎지 않게.
 *
 * ```json
 * { "PreToolUse": [{ "matcher": "propose_command", "command": "./.waggle/check-ticket.sh" }] }
 * ```
 */
export function parseHooks(text: string): { hooks: HookSpec[]; error: string | null } {
  try {
    const raw = JSON.parse(text) as Record<string, unknown>
    const out: HookSpec[] = []
    let dropped = 0
    for (const event of ['PreToolUse', 'PostToolUse'] as const) {
      const list = Array.isArray(raw[event]) ? (raw[event] as unknown[]) : []
      for (const item of list) {
        const h = item as Record<string, unknown>
        if (!h || typeof h.command !== 'string' || !h.command.trim()) { dropped++; continue }
        out.push({
          event,
          matcher: typeof h.matcher === 'string' ? h.matcher : undefined,
          command: h.command.trim(),
          timeoutSec: typeof h.timeoutSec === 'number' && h.timeoutSec > 0 ? Math.min(h.timeoutSec, 60) : 10,
        })
      }
    }
    return { hooks: out, error: dropped > 0 ? `훅 ${dropped}개가 «command» 가 없어 무시됐습니다.` : null }
  } catch (e) {
    return { hooks: [], error: `훅 파일을 읽지 못했습니다 — ${e instanceof Error ? e.message : '형식 오류'}` }
  }
}
