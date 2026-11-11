import type { AuditAction, AuditEventInput } from '@waggle/contracts'

/**
 * 팀 문서의 감사 기록 한 줄 — **무엇을 싣고 무엇을 싣지 않나.**
 *
 * 감사 기록은 팀장 이상이 읽는다(`GET /api/audit`). 그런데 개인 문서는 주인만 보는 글이다
 * (`canSeeDoc`) — 목록·검색·상세가 남에게 제목조차 안 보여 주는데, 기록 화면이 그 제목을
 * 그대로 늘어놓으면 «무엇을 쓰고 있나» 가 거기서 샌다. 그래서:
 *
 *  · **승인본이 없는 문서**(개인 문서 — 처음 올린 검토 중 문서도)의 기록에는 제목을 싣지 않는다. 문서 id 만.
 *  · **승인본이 있는 문서**(팀 문서)는 제목을 남긴다 — 문서가 지워져도 「무엇을 지웠나」 를 제목으로 답한다.
 *
 * 판정은 이 파일의 `docEvent` 하나가 한다 — 문서 기록은 전부 `DocService` 가 이걸로 만든다
 * (바깥 도구의 기록도 `DocAudit` 로 넘어와 같은 길을 탄다). 부르는 쪽이 제목을 넣어 보내도
 * 개인 문서면 여기서 빠진다. 한 번 적힌 기록은 고칠 수 없으므로(A-7) 적기 전에 거른다.
 *
 * Nest 도 DB 도 없다 — 단위 시험(`test/audit.unit.ts`)이 그대로 부른다.
 */

/**
 * 쓰기와 **같은 트랜잭션**에 남길 감사 기록 — 바깥 도구(MCP)가 문서를 쓸 때 넘긴다.
 *
 * 쓰기 뒤에 따로 적으면 「기록 실패 = 행위 실패」(A-7)가 거꾸로 된다: 문서는 이미 생겼는데
 * 도구는 실패를 돌려주고, 바깥 AI 는 다시 불러 **같은 문서를 하나 더** 만든다.
 */
export interface DocAudit {
  /** `system` — 사람도 AI 도 아닌 것이 적는다(코드 저장소의 변경이 세운 «낡았을 수 있음»). 그때 `actorId` 는 `null` 이다. */
  actorKind: 'human' | 'ai' | 'system'
  actorId: string | null
  action: AuditAction
  detail: Record<string, unknown>
}

/**
 * 기록을 적는 순간의 문서 — **쓰기가 반영된 뒤**의 모습으로 준다.
 *
 * 승인이면 새 승인본 id 를, 제목을 바꾼 쓰기면 바뀐 제목을 준다. 지우기면 지우기 직전의 행이다.
 */
export interface DocAsWritten {
  id: string
  title: string
  currentSnapshotId: string | null
}

/** 승인본이 있나 — 팀 문서의 기준은 상태 이름이 아니라 이것이다(`PUBLISHED_DOC_WHERE` 와 같은 축). */
export function hasApproved(doc: { currentSnapshotId: string | null }): boolean {
  return !!doc.currentSnapshotId
}

/**
 * 감사 기록 한 줄 — 문서가 대상이다. 적는 것은 `AuditService` 다(계약으로 파싱한 뒤).
 *
 * `detail.title` 은 **허락할 때만 남는다**: 승인본이 있는 문서면 지금 제목으로 맞춰 남기고,
 * 없으면 뺀다. 부르는 쪽이 제목을 안 넣은 행위(반려 등)에는 새로 넣지 않는다 — 지금까지 남기던
 * 것만 남긴다.
 */
export function docEvent(doc: DocAsWritten, a: DocAudit): AuditEventInput {
  const { title: _asked, ...rest } = a.detail
  const detail = 'title' in a.detail && hasApproved(doc) ? { title: doc.title, ...rest } : rest
  return { actorKind: a.actorKind, actorId: a.actorId, action: a.action, targetKind: 'doc', targetId: doc.id, detail }
}
