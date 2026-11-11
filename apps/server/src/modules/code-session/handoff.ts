/**
 * **세션 인계** — 코딩 세션에서 있었던 일을 이슈에 남길 글로 짓는다(DB·모델 없음).
 *
 * 세션은 개인 소유다(A-10) — 남은 그 세션을 볼 수 없다. 그래서 휴가를 가거나 담당이 바뀌면 «어디까지 했나» 가 그 사람과 함께 사라진다.
 * 인계는 **세션 주인이 눌러서** 그 요약을 이슈의 코멘트로 내놓는 길이다(R-143). 세션을 여는 것이 아니다 — 주인이 고른 글만 나간다.
 *
 * 글은 **기록에서만** 짓는다: 요청한 말 · 반영한 파일 · 돌린 명령 · 아직 누르지 않은 제안. 모델이 «요약» 하지 않는다 —
 * 지어낸 «결정» 이 다음 사람의 근거가 되면 안 된다. 왜 그렇게 했는지는 사람이 그 아래에 덧붙인다(화면이 고칠 칸을 준다).
 *
 * ⚠ 런타임 import 가 없다 — 단위 시험(`handoff.unit.ts`)이 이 파일을 바로 읽는다.
 */

export interface HandoffTurn {
  seq: number
  input: string
  /** `running` | `done` | `failed` | `cancelled` */
  state: string
}

/** 사람이 누르는 제안 한 건 — 서비스가 DB 에서 읽어 이 모양으로 준다. */
export interface HandoffCard {
  /** `edit` | `command` | `process` | `mcp_call` */
  kind: string
  /** 반영 · 실행했다 */
  accepted: boolean
  /** 건너뛰었다 */
  declined: boolean
  /** 아직 사람의 손을 기다린다 */
  waiting: boolean
  path?: string
  command?: string
  exitCode?: number | null
}

export interface HandoffInput {
  title: string
  turns: readonly HandoffTurn[]
  cards: readonly HandoffCard[]
  /** 세션에 적어 둔 «이어가기 메모» */
  resumeNote: string
  /** 격리 작업 가지 — 있으면 다음 사람이 거기서 이어 간다 */
  branch: string | null
}

/** 한 묶음에 적는 줄 수 — 넘으면 «외 N건». 코멘트가 화면을 다 먹지 않게. */
const MAX_LINES = 12
const TURN_STATE: Record<string, string> = { failed: ' (끝나지 못함)', cancelled: ' (멈춤)', running: ' (도는 중)' }

const oneLine = (text: string, limit = 160): string => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat
}

function capped(lines: string[]): string[] {
  return lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `- 외 ${lines.length - MAX_LINES}건`] : lines
}

/**
 * 인계 글. 비어 있는 묶음은 적지 않는다(«반영한 파일 0개» 를 늘어놓지 않는다).
 *
 * 차례는 다음 사람이 읽는 차례다 — 무엇을 하려 했나 → 무엇이 바뀌었나 → **무엇이 남았나**.
 */
export function handoffDraft(input: HandoffInput): string {
  const out: string[] = [`## 인계 — ${input.title}`]

  if (input.turns.length > 0) {
    out.push('', '**요청한 것**', ...capped(input.turns.map((t) => `${t.seq}. ${oneLine(t.input)}${TURN_STATE[t.state] ?? ''}`)))
  }

  // 같은 파일을 여러 번 고쳤으면 한 번만 — 다음 사람은 «어느 파일» 을 알고 싶다
  const applied = [...new Set(input.cards.filter((c) => c.kind === 'edit' && c.accepted && c.path).map((c) => c.path!))]
  if (applied.length > 0) out.push('', `**반영한 파일** ${applied.length}개`, ...capped(applied.map((p) => `- \`${p}\``)))

  const ran = input.cards.filter((c) => c.kind === 'command' && c.accepted && c.command)
  if (ran.length > 0) {
    out.push('', '**돌린 명령**', ...capped(ran.map((c) => (
      `- \`${oneLine(c.command!, 120)}\`${typeof c.exitCode === 'number' ? ` → 종료 코드 ${c.exitCode}` : ''}`
    ))))
  }

  const waiting = input.cards.filter((c) => c.waiting)
  const unfinished = input.turns.filter((t) => t.state === 'failed' || t.state === 'cancelled')
  if (waiting.length > 0 || unfinished.length > 0) {
    out.push('', '**남은 것**')
    out.push(...capped(waiting.map((c) => (
      c.kind === 'edit' ? `- 아직 반영하지 않은 변경 — \`${c.path ?? '?'}\``
        : c.kind === 'command' ? `- 아직 돌리지 않은 명령 — \`${oneLine(c.command ?? '?', 120)}\``
        : c.kind === 'process' ? `- 아직 띄우지 않은 프로세스 — \`${oneLine(c.command ?? '?', 120)}\``
        : '- 아직 처리하지 않은 제안'
    ))))
    if (unfinished.length > 0) out.push(`- 끝나지 못한 요청 ${unfinished.length}건 — 위 «요청한 것» 에 표시`)
  }

  const skipped = [...new Set(input.cards.filter((c) => c.kind === 'edit' && c.declined && c.path).map((c) => c.path!))]
  if (skipped.length > 0) out.push('', '**건너뛴 변경**', ...capped(skipped.map((p) => `- \`${p}\``)))

  if (input.resumeNote.trim()) out.push('', '**이어가기 메모**', input.resumeNote.trim())
  if (input.branch) out.push('', `작업 가지: \`${input.branch}\``)
  return out.join('\n')
}

/** 인계할 것이 있나 — 한 번도 요청하지 않은 세션은 남길 것이 없다. */
export function hasHandoff(input: Pick<HandoffInput, 'turns'>): boolean {
  return input.turns.length > 0
}
