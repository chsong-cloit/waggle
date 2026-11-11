import { createHash } from 'node:crypto'
import type { AuditEventInput } from '@waggle/contracts'

/**
 * 코딩 세션 감사 기록의 `detail` — **사람이 누른 길과 AI 가 스스로 간 길이 같은 모양을 쓴다.**
 *
 * 같은 행위(파일 쓰기·명령·MCP 호출)를 두 길이 다른 칸으로 적으면, 「이 파일에 무엇이 쓰였나」·「이 명령이
 * 몇 번 돌았나」를 해시로 맞춰 볼 수 없다. 그래서 칸을 만드는 자리를 여기 하나로 둔다 —
 * 사람 길은 `code-session.service.ts`, AI 길은 `agent.service.ts` 가 부른다.
 *
 * **비밀은 싣지 않는다.** 감사 기록은 팀장 이상이 읽고, 세션은 개인 소유다(A-10).
 *  · 파일 — 경로 · sha256 · 길이. 본문은 산출물(카드)에 있다.
 *  · 명령 — 프로그램 이름 · 인자 수 · sha256 · 길이. 명령 줄에는 토큰이 인자로 들어 있을 수 있다.
 *  · MCP — 서버 · 도구 · 인자 **이름**. 값에는 비밀이 들어 있을 수 있고, 등록의 헤더·환경값도 없다.
 *
 * 이 파일은 Nest·Prisma 를 모른다 — 시험(`test/audit.unit.ts`)이 그대로 부른다.
 */

type Detail = NonNullable<AuditEventInput['detail']>

/** 기록에 싣는 해시 — 같은 본문·명령이었는지는 이것으로 가린다. 원문은 카드(산출물)에 있다. */
export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/**
 * 명령을 감사 기록에 싣는 모양 — **원문·인자 값은 싣지 않는다.**
 *
 * 명령 줄에는 토큰·비밀번호가 인자로 들어 있을 수 있고(`curl -H "Authorization: …"`), 감사 기록은
 * 팀장 이상이 읽는다. 세션은 개인 소유다(A-10). 그래서 프로그램 이름·인자 수·해시·길이만 — 무엇을
 * 돌렸는지는 프로그램 이름으로, 같은 명령이었는지는 해시로 가린다.
 */
export function auditCommand(command: string, args?: string[]): Detail {
  const parts = command.trim().split(/\s+/).filter(Boolean)
  return {
    program: parts[0] ?? '',
    argCount: args?.length ?? Math.max(0, parts.length - 1),
    commandSha256: sha256(command),
    commandChars: command.length,
  }
}

/** 파일 쓰기 — `excludedLines` 는 사람이 카드에서 뺀 줄 수(AI 길은 늘 0). */
export function editDetail(sessionId: string, path: string, content: string, excludedLines = 0): Detail {
  return { sessionId, path, contentSha256: sha256(content), contentChars: content.length, excludedLines }
}

/** 명령 — `command` 는 카드에 적히는 한 줄(`[명령, ...인자].join(' ')`), `args` 는 낱말로 가른 인자. */
export function commandDetail(sessionId: string, command: string, args?: string[]): Detail {
  return { sessionId, ...auditCommand(command, args) }
}

/** MCP 호출 — 인자는 이름만. */
export function mcpDetail(sessionId: string, serverId: string, server: string, tool: string, args?: Record<string, unknown>): Detail {
  return { sessionId, serverId, server, tool, argNames: Object.keys(args ?? {}) }
}

/* ── AI 가 사람 클릭 없이 한 행위 ─────────────────────────
 *
 * 행위자는 `ai`, `actorId` 는 **세션 주인**이다 — 턴은 worker 에서 돌아 요청의 사람이 없고(`requestActor`
 * 는 비어 있다), AI 는 대신 채우지도 않는다(`auditRow`). 그래서 여기서 직접 준다.
 *
 * `via` — 무엇이 사람 대신 통과시켰나. 닫힌 목록이다(`AUTO_VIA`).
 */

/** 사람 대신 통과시킨 것. `rule` 은 `allow_rule` 일 때 걸린 규칙 원문(저장소의 `.waggle/permissions.json`). */
export const AUTO_VIA = {
  /** 세션 설정 «자동 승인» — 파일 쓰기에만 걸린다. */
  auto_approve: 'auto_approve',
  /** 프로젝트 권한 규칙의 `allow`. */
  allow_rule: 'allow_rule',
  /** 확인 명령 목록(`verifyCheck` — 타입 검사·테스트·린트·빌드·읽기 전용 git). */
  verify: 'verify',
  /** MCP 등록의 «자동 승인». */
  mcp_auto_approve: 'mcp_auto_approve',
  /** 세션의 «권한 무시» 모드 — 사람이 묻지 말고 전부 하라고 했다. 파일·명령·MCP·프로세스 전부에 걸린다. */
  bypass: 'bypass',
} as const
export type AutoVia = keyof typeof AUTO_VIA

/** AI 길이 공통으로 싣는 것 — 누구의 세션 · 어느 실행 · 어느 단계. */
export interface AutoActor {
  /** 세션 주인 — 이 AI 를 부린 사람. */
  ownerId: string
  sessionId: string
  runId: string
  /** 그 행위를 보여 주는 실행 단계(있으면). */
  stepId?: string
}

function base(a: AutoActor) {
  return { actorKind: 'ai', actorId: a.ownerId, runId: a.runId, ...(a.stepId ? { stepId: a.stepId } : {}) } as const
}

function via(v: AutoVia, rule?: string | null): Detail {
  return { via: AUTO_VIA[v], ...(v === 'allow_rule' && rule ? { rule } : {}) }
}

/** 자동 승인·allow 규칙으로 파일에 바로 썼다 — 대상은 그 편집 카드(산출물, `accepted: true`). */
export function autoEditApplied(
  a: AutoActor & { artifactId: string; path: string; content: string; via: 'auto_approve' | 'allow_rule' | 'bypass'; rule?: string | null },
): AuditEventInput {
  return {
    ...base(a), action: 'coding.edit_applied', targetKind: 'artifact', targetId: a.artifactId,
    detail: { ...via(a.via, a.rule), ...editDetail(a.sessionId, a.path, a.content) },
  }
}

/**
 * allow 규칙·확인 명령 목록으로 명령을 바로 돌렸다 — 대상은 그 명령 카드(`allow_rule`) 또는
 * 결과를 담을 검사 산출물(`verify` — 돌리기 전에 id 를 정해 둔다. 돌리지 못하면 행은 생기지 않고
 * 기록은 «돌리려 했다» 로 남는다. 프로세스 띄우기와 같은 규칙).
 */
export function autoCommandRan(
  a: AutoActor & { artifactId: string; command: string; args: string[]; via: 'allow_rule' | 'verify' | 'bypass'; rule?: string | null },
): AuditEventInput {
  return {
    ...base(a), action: 'coding.command_approved', targetKind: 'artifact', targetId: a.artifactId,
    detail: { ...via(a.via, a.rule), ...commandDetail(a.sessionId, a.command, a.args) },
  }
}

/**
 * 격리 트리(작업 사본)를 만들었다 — `enter_worktree`. **승인 카드가 없는 도구**라 세션을 가리키고, 사람 대신
 * 통과시킨 것이 없으므로 `via` 도 없다. 그래도 사람 컴퓨터의 저장소를 바꾸는 명령이다 — `git worktree add -B` 는
 * 같은 이름 브랜치를 그 자리에서 **리셋한다.** 칸은 사람이 옮기기·버리기를 누른 기록과 같다(브랜치 · 저장소 기준 경로).
 */
export function autoWorktreeCreated(a: AutoActor & { branch: string; path: string }): AuditEventInput {
  return {
    ...base(a), action: 'coding.worktree_created', targetKind: 'session', targetId: a.sessionId,
    detail: { branch: a.branch, path: a.path },
  }
}

/** 등록의 «자동 승인»으로 MCP 도구를 바로 불렀다 — 카드가 없어 세션을 가리킨다. */
export function autoMcpCalled(
  a: AutoActor & { serverId: string; server: string; tool: string; args?: Record<string, unknown>; via?: 'mcp_auto_approve' | 'bypass' },
): AuditEventInput {
  return {
    ...base(a), action: 'coding.mcp_call_auto_approved', targetKind: 'session', targetId: a.sessionId,
    detail: { ...via(a.via ?? 'mcp_auto_approve'), ...mcpDetail(a.sessionId, a.serverId, a.server, a.tool, a.args) },
  }
}
