import { AsyncLocalStorage } from 'node:async_hooks'
import { ulid } from 'ulid'
import { AuditEventInput } from '@waggle/contracts'

/**
 * 감사 기록 — **기록 실패 = 행위 실패**(A-7)의 판정 부분.
 *
 * 이 파일은 Nest·Prisma 를 모른다 — 시험(`test/audit.unit.ts`)이 그대로 부른다.
 * Nest 쪽 껍데기는 `audit.service.ts`(주입) · `audit-context.interceptor.ts`(요청의 사람) 둘이다.
 *
 * 지키는 것
 * ─────────
 *  · **동기로, 실패하면 던진다.** 기록을 «나중에» 적거나 실패를 삼키면, 행위는 일어났는데
 *    기록은 없는 순간이 생긴다. 그 순간이 감사 기록이 답해야 하는 바로 그 순간이다.
 *  · **트랜잭션을 받으면 그 안에서** 적는다 — 기록이 실패하면 행위도 함께 되돌아간다.
 *    못 받으면 **행위 전에** 적는다(`before`) — 적지 못했으면 행위를 하지 않는다.
 *  · **적기 전에 계약으로 파싱한다**(`AuditEventInput`) — 행위명은 닫힌 목록이고 대상 종류도
 *    행위마다 정해져 있다. append-only 라 틀리게 적힌 줄은 고칠 수 없으므로 적기 전에 막는다.
 *  · **고치는 길·지우는 길을 만들지 않는다.** 이 파일에는 `create` 하나뿐이다. 앱 롤에는
 *    UPDATE·DELETE 권한도 없다 — 누가 그런 코드를 써도 DB 가 막는다.
 */

/**
 * 기록 한 줄을 적는 자리 — Prisma 클라이언트든 트랜잭션 클라이언트(`tx`)든 이 모양이면 된다.
 * 인자 모양은 Prisma 가 쥔다 — 여기서 다시 적으면 Prisma 의 Json 입력 타입과 엇갈린다.
 */
export interface AuditDb {
  auditEvent: { create(args: { data: any }): PromiseLike<unknown> }
}

/** `audit_event` 에 들어가는 한 줄. 없는 칸은 아예 싣지 않는다(Prisma 는 Json 칸의 `null` 을 받지 않는다). */
export interface AuditRow {
  id: string
  actorKind: string
  actorId: string | null
  action: string
  targetKind: string
  targetId: string
  runId?: string
  stepId?: string
  skillVersionId?: string
  detail?: Record<string, unknown>
}

/** 기록 실패 — 부르는 쪽은 이걸 받으면 행위를 하지 않았거나(행위 전) 되돌린 것이다(트랜잭션). */
export class AuditFailedError extends Error {
  readonly code = 'audit_failed'
  constructor(cause: unknown) {
    super('기록에 실패해 실행을 중단했습니다.', { cause })
    this.name = 'AuditFailedError'
  }
}

/* ── 지금 요청의 사람 ──────────────────────────────────────
 *
 * 사람이 누른 행위의 «누가» 는 그 요청의 로그인 사용자다. 컨트롤러가 역할만 넘기는 자리
 * (`createMember(role, …)` · `putPermissionScheme(id, role, …)` …)가 여럿이라, 거기서 행위자를
 * 잃지 않게 요청마다 한 번 담아 둔다(`AuditContextInterceptor`). **직접 준 값이 늘 이긴다** —
 * 이건 비웠을 때만 쓰는 값이다. 요청 밖(부팅·잡·워커)에서는 비어 있다: 사람 행위를 거기서
 * 적으려면 행위자를 직접 줘야 하고, 안 주면 지어내지 않고 `null` 로 남는다.
 */
const requestScope = new AsyncLocalStorage<{ userId: string | null }>()

/** `run` 안에서 적히는 사람 행위의 기본 행위자를 `userId` 로 둔다. */
export function withRequestActor<T>(userId: string | null, run: () => T): T {
  return requestScope.run({ userId }, run)
}

/** 지금 요청의 로그인 사용자 — 요청 밖이면 `null`. */
export function requestActor(): string | null {
  return requestScope.getStore()?.userId ?? null
}

/**
 * 입력 → 적을 한 줄. **계약으로 파싱한다** — 모르는 행위명·맞지 않는 대상·모르는 칸은 여기서 던진다.
 *
 * 행위자: 준 값(`null` 포함)이 그대로 간다. 비웠고 사람 행위면 지금 요청의 사람.
 * AI·자동화는 대신 채우지 않는다 — 요청을 보낸 사람이 곧 그 행위자는 아니다.
 */
export function auditRow(input: AuditEventInput, fallbackActorId: string | null = requestActor()): AuditRow {
  const e = AuditEventInput.parse(input)
  const actorId = e.actorId !== undefined ? e.actorId : e.actorKind === 'human' ? fallbackActorId : null
  return {
    id: ulid(),
    actorKind: e.actorKind,
    actorId,
    action: e.action,
    targetKind: e.targetKind,
    targetId: e.targetId,
    ...(e.runId ? { runId: e.runId } : {}),
    ...(e.stepId ? { stepId: e.stepId } : {}),
    ...(e.skillVersionId ? { skillVersionId: e.skillVersionId } : {}),
    ...(e.detail ? { detail: e.detail } : {}),
  }
}

/**
 * 감사 기록부. 적는 법은 둘이다.
 *
 * | 행위가 | 부르는 법 | 기록이 실패하면 |
 * |--------|-----------|-----------------|
 * | DB 쓰기 | `$transaction(async (tx) => { …쓰기…; await audit.record(e, tx) })` | 트랜잭션째 되돌아간다 |
 * | 바깥 일(격리 실행·브로커·MCP) | `await audit.before(e, () => 행위())` 또는 `record(e)` 뒤 행위 | 행위를 하지 않는다 |
 *
 * 트랜잭션 없이 `record(e)` 를 **행위 뒤에** 부르지 않는다 — 기록이 실패하면 행위는 이미 일어났는데
 * 요청은 실패로 끝나고, 부른 쪽(사람·바깥 AI)은 다시 눌러 같은 일을 한 번 더 한다.
 */
export class AuditLog {
  private readonly db: AuditDb
  private readonly fail: (cause: unknown) => Error

  /**
   * @param db 트랜잭션을 안 받았을 때 적는 곳(앱의 Prisma 클라이언트).
   * @param fail 실패를 무엇으로 던질지 — 서버는 `audit_failed` HTTP 예외로 바꾼다. 원인은 그쪽이 로그에 남긴다.
   */
  constructor(db: AuditDb, fail: (cause: unknown) => Error = (cause) => new AuditFailedError(cause)) {
    this.db = db
    this.fail = fail
  }

  /**
   * 한 줄 적는다 — **동기로, 실패하면 던진다.** 적은 줄의 id 를 돌려준다.
   *
   * `tx` 를 주면 그 트랜잭션 안에서 적는다(행위와 같이 되돌아간다). 안 주면 지금 바로 적는다 —
   * 그때는 행위 **전**에 부른다.
   */
  async record(event: AuditEventInput, tx?: AuditDb): Promise<string> {
    try {
      const row = auditRow(event)
      await (tx ?? this.db).auditEvent.create({ data: row })
      return row.id
    } catch (cause) {
      throw this.fail(cause)
    }
  }

  /**
   * **행위 전에 적고, 적었을 때만 행위를 한다** — 트랜잭션에 담을 수 없는 행위용
   * (격리 실행 · 브로커 파일 쓰기·명령 · MCP 도구 호출).
   *
   * 기록이 남는 것은 «하겠다고 했다» 다. 행위가 그 뒤에 실패해도 기록은 남는다 — 누가 무엇을
   * 하려 했는지가 남는 것이 맞고, 행위의 결과는 행위가 제자리(산출물·실행 단계)에 남긴다.
   */
  async before<T>(event: AuditEventInput, act: () => Promise<T>): Promise<T> {
    await this.record(event)
    return act()
  }
}
