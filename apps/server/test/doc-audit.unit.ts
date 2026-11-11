/**
 * 팀 문서의 감사 기록 — **개인 문서의 제목은 기록에 남지 않는다.**
 *
 * 감사 기록은 팀장 이상이 읽는다(`GET /api/audit`). 개인 문서(승인본이 없는 문서)는 주인만 보는
 * 글이라, 목록·검색·상세가 남에게 제목조차 안 보여 준다. 기록 화면이 그 제목을 늘어놓으면 거기서 샌다.
 *
 * 지키는 것:
 *  · 승인본이 없는 문서의 기록에는 제목이 없다 — 화면·바깥 도구(MCP) 어느 길로 왔든, 부르는 쪽이 넣어 보내도.
 *  · 승인본이 있는 문서는 제목을 남긴다(지금처럼) — 바뀐 제목이면 바뀐 제목으로.
 *  · 원래 제목을 안 남기던 행위(반려)에는 새로 넣지 않는다.
 *  · 만든 줄은 계약을 지난다 — 「검토 요청 취소」(`doc.review_withdrawn`)까지.
 *  · 문서 기록은 전부 이 규칙(`docEvent`)을 지나서 적힌다 — 우회하는 자리가 없다.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AUDIT_ACTION_TARGET, type AuditAction } from '@waggle/contracts'
import { docEvent, hasApproved, type DocAudit } from '../src/modules/knowledge/doc-audit.ts'
import { auditRow } from '../src/modules/safety/audit.ts'

const personal = { id: 'd-personal', title: '연봉 협상 메모 — 비공개', currentSnapshotId: null }
const team = { id: 'd-team', title: '배포 절차', currentSnapshotId: 'snap-1' }

/** 문서 행위명 전부 — 계약의 표에서 뽑는다(새 행위가 생겨도 이 시험이 같이 본다). */
const DOC_ACTIONS = (Object.keys(AUDIT_ACTION_TARGET) as AuditAction[]).filter((a) => AUDIT_ACTION_TARGET[a] === 'doc')

/** 화면 쪽 사람 행위 — 지금 `DocService` 가 적는 모양 그대로. */
const human = (action: AuditAction, title: string): DocAudit => ({
  actorKind: 'human', actorId: 'u-author', action, detail: { title, version: 3 },
})

/** 바깥 도구(MCP) 행위 — `docs-mcp.service.ts` 의 `auditOf` 와 같은 모양. */
const viaMcp = (action: AuditAction, title: string): DocAudit => ({
  actorKind: 'ai', actorId: 'u-author',
  action, detail: { via: 'mcp', tokenId: 't-1', tokenName: '내 노트북', title },
})

test('문서 행위명 — 「검토 요청 취소」 가 계약에 있다', () => {
  assert.ok(DOC_ACTIONS.includes('doc.review_withdrawn' as AuditAction), 'doc.review_withdrawn 이 계약에 없다')
  assert.ok(DOC_ACTIONS.length >= 8)
})

test('승인본이 없는 문서 — 어느 행위든 기록에 제목이 없다(문서 id 만)', () => {
  for (const action of DOC_ACTIONS) {
    for (const audit of [human(action, personal.title), viaMcp(action, personal.title)]) {
      const e = docEvent(personal, audit)
      assert.equal(e.targetKind, 'doc')
      assert.equal(e.targetId, 'd-personal', '무엇에 했나는 id 로 남는다')
      assert.equal('title' in (e.detail ?? {}), false, `${action} (${audit.actorKind}) 에 제목이 실렸다`)
      const row = JSON.stringify(auditRow(e, null))
      assert.equal(row.includes(personal.title), false, `${action} — 적힐 줄 어디에도 제목이 없어야 한다: ${row}`)
      // 제목 말고는 그대로 — 무엇이 어떻게 했는지는 남는다
      if (audit.actorKind === 'ai') assert.equal(e.detail?.via, 'mcp')
      else assert.equal(e.detail?.version, 3)
    }
  }
})

test('승인본이 있는 문서 — 제목을 남긴다(지금처럼), 바뀐 제목이면 바뀐 제목으로', () => {
  for (const action of DOC_ACTIONS) {
    const e = docEvent(team, human(action, team.title))
    assert.equal(e.detail?.title, '배포 절차', `${action} 에 팀 문서 제목이 빠졌다`)
    assert.doesNotThrow(() => auditRow(e, null), `${action} 이 계약을 지나지 못한다`)
  }
  // 바깥 도구가 팀 문서 제목을 바꿨다 — 쓰기가 반영된 뒤의 제목이 남는다
  const renamed = docEvent({ ...team, title: '배포 절차 v2' }, viaMcp('doc.updated', '배포 절차 v2'))
  assert.equal(renamed.detail?.title, '배포 절차 v2')
})

test('처음 올린 문서를 승인하는 순간 — 그 트랜잭션에서 승인본이 생기므로 제목을 남긴다', () => {
  const before = docEvent(personal, human('doc.review_requested', personal.title))
  assert.equal('title' in (before.detail ?? {}), false, '검토 요청 때는 아직 승인본이 없다')
  const approved = docEvent({ ...personal, currentSnapshotId: 'snap-new' }, {
    actorKind: 'human', actorId: 'u-lead', action: 'doc.approved',
    detail: { title: personal.title, snapshotId: 'snap-new', previousSnapshotId: null, version: 0 },
  })
  assert.equal(approved.detail?.title, personal.title)
})

test('팀에 올릴 때는 제목을 남기고(게시본이 그 트랜잭션에서 선다), 개인 문서로 돌릴 때는 돌리기 «전» 문서로 적는다', () => {
  const up = docEvent({ ...personal, currentSnapshotId: 'snap-new' }, {
    actorKind: 'human', actorId: 'u-author', action: 'doc.published', detail: { title: personal.title, version: 1, snapshotId: 'snap-new' },
  })
  assert.equal(up.detail?.title, personal.title)
  assert.equal(auditRow(up, null).action, 'doc.published')
  // 내린 뒤의 문서(게시본 없음)로 적으면 제목이 빠진다 — 팀이 보던 문서가 무엇이었는지 기록에서 사라진다
  const down = docEvent(team, { actorKind: 'human', actorId: 'u-author', action: 'doc.unpublished', detail: { title: team.title, version: 5 } })
  assert.equal(down.detail?.title, team.title)
  const wrong = docEvent({ ...team, currentSnapshotId: null }, { actorKind: 'human', actorId: 'u-author', action: 'doc.unpublished', detail: { title: team.title, version: 5 } })
  assert.equal('title' in (wrong.detail ?? {}), false)
})

test('제목을 안 남기던 행위에는 새로 넣지 않는다 — 반려는 사유만', () => {
  const e = docEvent(team, { actorKind: 'human', actorId: 'u-lead', action: 'doc.rejected', detail: { reason: '근거가 없습니다' } })
  assert.deepEqual(e.detail, { reason: '근거가 없습니다' })
})

test('검토 요청 취소 — 개인 문서는 id 와 돌아간 상태만, 팀 문서는 제목까지', () => {
  const withdraw = (doc: typeof personal | typeof team, to: string) => docEvent(doc, {
    actorKind: 'human', actorId: 'u-author', action: 'doc.review_withdrawn', detail: { title: doc.title, to, version: 2 },
  })
  const p = withdraw(personal, 'personal')
  assert.deepEqual(p.detail, { to: 'personal', version: 2 })
  assert.equal(auditRow(p, null).action, 'doc.review_withdrawn')
  const t = withdraw(team, 'team')
  assert.deepEqual(t.detail, { title: '배포 절차', to: 'team', version: 2 })
})

test('승인본이 있나 — 상태 이름이 아니라 승인본 id 로 본다', () => {
  assert.equal(hasApproved({ currentSnapshotId: null }), false)
  assert.equal(hasApproved({ currentSnapshotId: 's' }), true)
})

/* ── 우회하는 자리가 없다 ─────────────────────────────────── */

const SRC = fileURLToPath(new URL('../src', import.meta.url))
const read = (...p: string[]) => readFileSync(join(SRC, ...p), 'utf8')

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    return e.isDirectory() ? sources(p) : e.name.endsWith('.ts') ? [p] : []
  })
}

test('팀 문서 서비스의 기록은 전부 `docEvent` 를 지난다', () => {
  const lines = read('modules', 'knowledge', 'doc.service.ts').split('\n')
  const records = lines.map((l, i) => [i + 1, l] as const).filter(([, l]) => /this\.audit\.(record|before)\(/.test(l))
  // 올리기 · 고치기(팀에 올림/내림 · 바깥 도구 · 팀 문서 저장) · 파일 바꾸기 · 지우기
  assert.ok(records.length >= 6, `기록하는 자리가 너무 적다: ${records.length}`)
  const bypass = records.filter(([, l]) => !l.includes('docEvent('))
  assert.deepEqual(bypass, [], '`docEvent` 없이 문서 기록을 적는 자리가 있다')
})

test('바깥 도구는 문서 기록을 직접 적지 않는다 — `DocService` 에 넘겨 같은 규칙을 탄다', () => {
  const text = read('modules', 'mcp-host', 'docs-mcp.service.ts')
  // 주석에는 `AuditService` 라는 이름이 나온다 — 가져오기와 부르기만 본다
  assert.equal(/import[^\n]*AuditService|\baudit\.(record|before)\(/.test(text), false)
})

test('문서를 대상으로 하는 기록 한 줄은 `doc-audit.ts` 에서만 만들어진다', () => {
  const makers: string[] = []
  for (const file of sources(SRC)) {
    const rel = relative(SRC, file)
    if (rel === join('modules', 'knowledge', 'doc-audit.ts')) continue
    // 읽는 조건(`where: { targetKind: 'doc' … }`)은 빼고, 적을 줄을 만드는 자리만 센다
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (/targetKind:\s*'doc'/.test(line) && !/where:/.test(line)) makers.push(`${rel}: ${line.trim()}`)
    }
  }
  assert.deepEqual(makers, [])
})
