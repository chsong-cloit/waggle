/**
 * 감사 기록 — **기록 실패 = 행위 실패**(A-7) · append-only.
 *
 * 지키는 것:
 *  · 적기 전에 계약으로 파싱한다 — 모르는 행위명·맞지 않는 대상·모르는 칸은 적히지 않고 던진다.
 *  · 트랜잭션을 받으면 그 안에 적는다 — 기록이 실패하면 같은 트랜잭션의 행위 쓰기도 남지 않는다.
 *  · 트랜잭션 없이는 행위 **전**에 적는다 — 적지 못하면 행위를 부르지 않는다(`before`).
 *  · 사람 행위의 «누가» 는 비웠을 때만 요청의 로그인 사용자로 채운다 — 직접 준 값(`null` 포함)이 이긴다.
 *    AI·자동화는 대신 채우지 않는다.
 *  · 서버 코드 어디에도 감사 기록을 고치거나 지우는 쓰기가 없고, 적는 자리는 `AuditLog` 하나다.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AUDIT_ACTION_TARGET, AuditAction, type AuditEventInput } from '@waggle/contracts'
import { AuditFailedError, AuditLog, auditRow, requestActor, withRequestActor, type AuditDb } from '../src/modules/safety/audit.ts'

/** 적힌 줄을 모으는 가짜 DB. `fail` 을 주면 적는 순간 그 오류로 실패한다. */
function fakeDb(fail?: Error): AuditDb & { rows: Array<Record<string, unknown>> } {
  const rows: Array<Record<string, unknown>> = []
  return {
    rows,
    auditEvent: {
      async create(args: { data: Record<string, unknown> }) {
        if (fail) throw fail
        rows.push(args.data)
        return args.data
      },
    },
  }
}

const approved: AuditEventInput = {
  action: 'doc.approved', actorKind: 'human', actorId: 'u-lead', targetKind: 'doc', targetId: 'd-1',
  detail: { snapshotId: 's-1' },
}

/* ── 계약 ─────────────────────────────────────────────── */

test('행위명 목록은 대상 표 하나에서 나온다 — 둘이 갈라지지 않는다', () => {
  assert.deepEqual([...AuditAction.options].sort(), Object.keys(AUDIT_ACTION_TARGET).sort())
  // 이미 쓰던 이름이 그대로 살아 있다 — 문서 이력(`doc.rejected`)과 바깥 도구 기록이 이 이름을 읽는다.
  for (const name of ['doc.rejected', 'doc.created', 'doc.updated', 'doc.review_requested', 'coding.safety_override']) {
    assert.ok(AuditAction.options.includes(name as never), `${name} 이 목록에 없다`)
  }
})

test('한 줄 — 없는 칸은 싣지 않는다(Prisma 는 Json 칸의 null 을 받지 않는다)', () => {
  const row = auditRow({ action: 'skill.deleted', actorKind: 'human', actorId: 'u-1', targetKind: 'skill', targetId: 'sk-1' }, null)
  assert.match(row.id, /^[0-9A-HJKMNP-TV-Z]{26}$/)
  assert.equal(row.action, 'skill.deleted')
  assert.equal(row.targetKind, 'skill')
  for (const k of ['detail', 'runId', 'stepId', 'skillVersionId']) assert.equal(k in row, false, `${k} 가 실렸다`)
})

test('모르는 행위명 · 맞지 않는 대상 · 모르는 칸 · 빈 대상 id 는 적히지 않는다', () => {
  assert.throws(() => auditRow({ ...approved, action: 'doc.approve' as never }, null))
  assert.throws(() => auditRow({ ...approved, targetKind: 'skill' }, null), /doc\.approved 의 대상은 doc/)
  assert.throws(() => auditRow({ ...approved, extra: 1 } as never, null))
  assert.throws(() => auditRow({ ...approved, targetId: '' }, null))
  assert.throws(() => auditRow({ ...approved, actorKind: 'robot' as never }, null))
})

/* ── 누가 ─────────────────────────────────────────────── */

test('사람 행위의 행위자 — 비웠을 때만 요청의 사람, 직접 준 값(null 포함)이 이긴다', () => {
  const { actorId: _drop, ...noActor } = approved
  assert.equal(auditRow(noActor, 'u-request').actorId, 'u-request')
  assert.equal(auditRow({ ...approved, actorId: 'u-explicit' }, 'u-request').actorId, 'u-explicit')
  assert.equal(auditRow({ ...approved, actorId: null }, 'u-request').actorId, null, '«모른다» 를 요청의 사람으로 덮지 않는다')
  assert.equal(auditRow(noActor, null).actorId, null, '요청 밖에서는 지어내지 않는다')
})

test('AI·자동화의 행위자는 요청의 사람으로 채우지 않는다', () => {
  const ai: AuditEventInput = { action: 'doc.created', actorKind: 'ai', targetKind: 'doc', targetId: 'd-2' }
  assert.equal(auditRow(ai, 'u-request').actorId, null)
  assert.equal(auditRow({ ...ai, actorKind: 'automation' }, 'u-request').actorId, null)
})

test('요청의 사람은 await 를 건너도 이어지고, 요청 밖에서는 비어 있다', async () => {
  assert.equal(requestActor(), null)
  await withRequestActor('u-1', async () => {
    await new Promise((r) => setTimeout(r, 1))
    assert.equal(requestActor(), 'u-1')
    const { actorId: _drop, ...noActor } = approved
    assert.equal(auditRow(noActor).actorId, 'u-1', '기본값이 지금 요청의 사람이다')
  })
  assert.equal(requestActor(), null)
})

/* ── 기록 실패 = 행위 실패 ─────────────────────────────── */

test('트랜잭션을 주면 그 안에 적는다 — 바깥 클라이언트에는 적지 않는다', async () => {
  const root = fakeDb()
  const tx = fakeDb()
  const id = await new AuditLog(root).record(approved, tx)
  assert.equal(root.rows.length, 0)
  assert.equal(tx.rows.length, 1)
  assert.equal(tx.rows[0]!.id, id)
})

test('DB 가 실패하면 던진다 — 기본은 audit_failed, 서버는 자기 예외로 바꾼다', async () => {
  const cause = new Error('permission denied for table audit_event')
  await assert.rejects(new AuditLog(fakeDb(cause)).record(approved), (e: unknown) => {
    assert.ok(e instanceof AuditFailedError)
    assert.equal(e.code, 'audit_failed')
    assert.equal(e.cause, cause, '원인은 잃지 않는다(서버는 로그에 남긴다)')
    return true
  })
  const mine = new Error('기록 실패(서버 예외)')
  await assert.rejects(new AuditLog(fakeDb(cause), () => mine).record(approved), (e: unknown) => e === mine)
})

test('계약을 어긴 기록은 DB 에 닿지도 않고 실패한다', async () => {
  const db = fakeDb()
  await assert.rejects(new AuditLog(db).record({ ...approved, targetKind: 'rule' }), AuditFailedError)
  assert.equal(db.rows.length, 0)
})

test('같은 트랜잭션 — 기록이 실패하면 행위 쓰기도 커밋되지 않는다', async () => {
  // Prisma 의 대화형 트랜잭션처럼: 콜백이 끝까지 가야 쓴 것이 남는다.
  async function transaction<T>(run: (tx: AuditDb & { doc: { update(): void } }) => Promise<T>, failAudit: boolean) {
    const pending: string[] = []
    const tx = {
      doc: { update: () => { pending.push('doc.update') } },
      auditEvent: { create: async () => { if (failAudit) throw new Error('disk full'); pending.push('audit') } },
    }
    const committed: string[] = []
    try {
      await run(tx)
      committed.push(...pending)
    } catch (e) {
      return { committed, error: e }
    }
    return { committed, error: null }
  }
  const audit = new AuditLog(fakeDb())
  const act = async (tx: AuditDb & { doc: { update(): void } }) => { tx.doc.update(); await audit.record(approved, tx) }

  const ok = await transaction(act, false)
  assert.deepEqual(ok.committed, ['doc.update', 'audit'])

  const failed = await transaction(act, true)
  assert.ok(failed.error instanceof AuditFailedError)
  assert.deepEqual(failed.committed, [], '승인본만 생기고 기록이 없는 순간이 없어야 한다')
})

test('행위 전 기록 — 적지 못하면 행위를 부르지 않는다', async () => {
  let ran = 0
  const act = async () => { ran++; return '결과' }
  await assert.rejects(new AuditLog(fakeDb(new Error('down'))).before({ ...approved }, act), AuditFailedError)
  assert.equal(ran, 0, '기록 없이 격리 실행·브로커 쓰기가 나가면 안 된다')

  const db = fakeDb()
  const order: string[] = []
  const out = await new AuditLog({
    auditEvent: { create: async (a: { data: unknown }) => { order.push('audit'); return db.auditEvent.create(a as never) } },
  }).before(approved, async () => { order.push('act'); return '결과' })
  assert.equal(out, '결과')
  assert.deepEqual(order, ['audit', 'act'])
})

/* ── append-only ──────────────────────────────────────── */

const SRC = fileURLToPath(new URL('../src', import.meta.url))

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    return e.isDirectory() ? sources(p) : e.name.endsWith('.ts') ? [p] : []
  })
}

test('서버 코드에 감사 기록을 고치거나 지우는 쓰기가 없다', () => {
  const bad: string[] = []
  for (const file of sources(SRC)) {
    const text = readFileSync(file, 'utf8')
    if (/auditEvent\s*\.\s*(update|updateMany|upsert|delete|deleteMany)\b/.test(text)) bad.push(relative(SRC, file))
    if (/(UPDATE|DELETE\s+FROM|TRUNCATE)\s+"?audit_event"?/i.test(text)) bad.push(`${relative(SRC, file)} (SQL)`)
  }
  assert.deepEqual(bad, [])
})

/**
 * **적는 자리는 하나다.** 서비스가 `prisma.auditEvent.create` 를 직접 부르면 계약 파싱·실패 처리를
 * 건너뛴다. 예외는 없다 — 코딩 세션의 `coding.safety_override` 두 자리도 `AuditService` 로 옮겼다.
 */
test('감사 기록을 직접 적는 자리가 기록부 밖에 없다', () => {
  const direct: string[] = []
  for (const file of sources(SRC)) {
    const rel = relative(SRC, file)
    if (rel === join('modules', 'safety', 'audit.ts')) continue
    if (/auditEvent\s*\.\s*(create|createMany)\b/.test(readFileSync(file, 'utf8'))) direct.push(rel)
  }
  assert.deepEqual(direct, [])
})

/**
 * 이번에 더한 이름이 **실제로 쓰인다** — 계약 머리말의 「쓰는 자리가 없는 이름은 넣지 않는다」를 지킨다.
 * 기록 화면의 거르개에서 골라도 늘 빈 목록인 선택지는 「기록이 없다」는 거짓말이 된다.
 */
test('목록의 행위명은 서버 코드 어딘가에서 적힌다', () => {
  const text = sources(SRC).map((f) => readFileSync(f, 'utf8')).join('\n')
  const unused = AuditAction.options.filter((name) => !text.includes(`'${name}'`))
  assert.deepEqual(unused, [])
})

test('코딩 세션·자동화·폴더 승인 — 행위마다 대상이 정해져 있다', () => {
  assert.equal(AUDIT_ACTION_TARGET['coding.dod_applied'], 'issue')
  assert.equal(AUDIT_ACTION_TARGET['coding.issue_transition_applied'], 'issue')
  assert.equal(AUDIT_ACTION_TARGET['rule.applied'], 'issue')
  assert.equal(AUDIT_ACTION_TARGET['grant.revoked'], 'grant')
  assert.equal(AUDIT_ACTION_TARGET['coding.worktree_discarded'], 'session')
  // 자동화의 행위자는 사람으로 채우지 않는다 — worker 에는 요청의 사람도 없다.
  const row = auditRow({
    action: 'rule.applied', actorKind: 'automation', actorId: null, targetKind: 'issue', targetId: 'i-1',
    detail: { ruleId: 'r-1', field: 'priority', before: 'normal', after: 'high' },
  }, 'u-request')
  assert.equal(row.actorId, null)
  assert.throws(() => auditRow({ action: 'rule.applied', actorKind: 'automation', targetKind: 'rule', targetId: 'r-1' }, null))
})
