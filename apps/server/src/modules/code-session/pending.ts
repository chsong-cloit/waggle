/**
 * **사람이 눌러야 하는 카드인가** — 세션 목록의 «승인 대기 {n}» 이 세는 판정(`CodeSessionService.list`).
 *
 * 이 파일은 Nest·Prisma 를 모른다 — 시험(`test/pending-cards.unit.ts`)이 그대로 부른다.
 *
 * 판정은 화면(`code-session.tsx` 의 카드)이 **버튼을 그리는 조건**과 같다. 둘이 갈라지면 목록은
 * 「승인 대기 2」라는데 세션을 열면 누를 것이 없거나, 그 반대가 된다.
 *
 * | 카드 | 산출물 `kind` | 기다리는 동안 | 끝난 표시 |
 * |------|---------------|---------------|-----------|
 * | 편집 제안 | `edit` | 「반영」·「건너뛰기」 | `accepted` · `payload.declined` |
 * | 명령 | `command` | 「실행」·「건너뛰기」 | `accepted` · `payload.declined` |
 * | MCP 호출 | `mcp_call` | 「실행」·「건너뛰기」 | `accepted` · `payload.declined` (실패하면 다시 누를 수 있다 — 대기) |
 * | 프로세스 시작 | `process` | 「시작」·「건너뛰기」 | `accepted` · `payload.declined` |
 * | 계획 | `plan` | 「이대로 진행」·「다시 계획」 | `accepted` · `payload.rejected` |
 * | 완료 조건 대조 | `dod_check` | 「체크 n개 켜기」 — 켤 «만족» 이 있을 때만 | `accepted` |
 * | 코멘트 제안 | `issue_comment` | 「이슈에 남기기」 — 본문이 있을 때만 | `accepted` |
 * | 전이 제안 | `issue_transition` | 「«상태» 로 옮기기」 | `accepted` |
 *
 * 자동 승인·규칙으로 지나간 것은 처음부터 `accepted` 로 선다(`AgentService.maybeApply` · 명령 `pass`) —
 * 세지 않는다. **닫힌 세션의 카드는 세지 않는다** — 누르면 「닫힌 세션입니다」로 막힌다(`proposalOf`).
 * 그 판정은 목록 쪽(세션을 고를 때)에 있다.
 */

/** 사람이 누르는 카드가 되는 산출물 종류. */
export const CARD_KINDS = [
  'edit', 'command', 'mcp_call', 'process', 'plan', 'dod_check', 'issue_comment', 'issue_transition',
] as const

/**
 * **사람의 컴퓨터에서 나가는** 카드 — 편집·명령·MCP 호출·프로세스. 이것들이 다 처리되면 AI 가 그 결과를
 * 들고 이어 간다(`CodeSessionService.continueAfter`). 팀이 보는 것(코멘트·전이·완료 조건)은 기다리지 않는다 —
 * 그건 일의 흐름이 아니라 공유 상태에 남기는 제안이다.
 */
export const LOCAL_CARD_KINDS = ['edit', 'command', 'mcp_call', 'process'] as const

/**
 * 판정에 **내용(`payload`)을 보지 않는** 종류 — 목록은 이것들의 내용을 읽지 않는다.
 *
 * 편집 제안은 파일 전문(앞·뒤)을 싣는다. 세션 목록 한 번에 그것을 다 끌어오면 목록이 무거워진다.
 * 편집·프로세스에는 «건너뛰기» 가 있다 — 목록은 그 표시(`payload.declined`)만 DB 에서 따로 가려 뺀다
 * (`CodeSessionService.pendingCounts`). 내용을 통째로 읽는 자리에서는 `awaitsHuman` 이 그대로 가린다.
 */
export const STATE_ONLY_KINDS: ReadonlySet<string> = new Set(['edit', 'process', 'issue_transition'])

/** 카드 한 장 — 목록이 DB 에서 읽은 그대로. `STATE_ONLY_KINDS` 면 `payload` 는 비어 있어도 된다. */
export interface CardRow {
  kind: string
  accepted: boolean
  payload: unknown
}

/** 이 카드가 아직 사람의 손을 기다리는가. */
export function awaitsHuman(card: CardRow): boolean {
  if (!(CARD_KINDS as readonly string[]).includes(card.kind)) return false
  if (card.accepted) return false
  const p = (card.payload && typeof card.payload === 'object' ? card.payload : {}) as Record<string, unknown>
  // 「건너뛰기」·「다시 계획」 — 카드가 이미 «돌리지 않았습니다» 라고 말한 것
  if (p.declined === true || p.rejected === true) return false
  if (card.kind === 'dod_check') {
    const items = Array.isArray(p.items) ? (p.items as Array<{ verdict?: unknown }>) : []
    return items.some((i) => i?.verdict === 'met')
  }
  if (card.kind === 'issue_comment') return String(p.body ?? '').trim().length > 0
  return true
}
