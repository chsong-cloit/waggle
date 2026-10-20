/**
 * 문서 세션 — **쓰이는 중인 답**을 DB 에 적는 규칙(`session_turn.draft`).
 *
 * 이 파일은 Nest·Prisma 를 모른다 — 시험(`test/doc-draft.unit.ts`)이 그대로 부른다.
 * 적는 일 자체(조건 걸린 UPDATE)는 부르는 쪽(`DocSessionService`)이 `write` 로 넘긴다.
 *
 * 왜 DB 인가: 턴은 worker 에서 돌고 화면은 api 를 묻는다. 두 프로세스는 메모리를 나누지 않는다.
 *
 * 지키는 것
 * ─────────
 *  · **과하게 적지 않는다.** 조각마다 적으면 답 하나에 수백 번 UPDATE 가 나간다. 처음 글자는
 *    바로 적고(사람이 «쓰는 중» 을 곧바로 보게), 그 뒤로는 `DRAFT_EVERY_MS` 마다 한 번이다.
 *    마지막 몇 조각은 적지 않아도 된다 — 곧 최종 답(산출물)이 그 자리를 채운다.
 *  · **펼치기 요청은 답이 아니다.** 모델이 첫 줄에 `펼치기: A1` 을 쓰면 서버는 원문을 실어 한 번
 *    더 부른다(`attachment/digest.ts`·`llm/doc-context.ts` 와 같은 판정 — 첫 줄만 본다). 그 글을
 *    흘려 적으면 사람은 화면에서 「펼치기: A1」을 답으로 읽는다. 첫 줄이 그렇게 생겼거나 아직 그렇게
 *    될 수 있으면 적지 않고 기다린다.
 *  · **멈춘 턴에는 적지 않는다.** `write` 가 `false`(턴이 더는 도는 중이 아니다)를 돌려주면 그 뒤로는
 *    적지 않고 `onStopped` 를 한 번 부른다 — 부르는 쪽은 모델 호출을 끊는다.
 */

/** 적는 간격. 해석기(`readStream`)가 350ms 마다 건네므로 실제로는 0.5~0.7초에 한 번이다. */
export const DRAFT_EVERY_MS = 500

/** 펼치기 요청의 첫 줄 — `parseExpandRequest`·`parseDocExpand` 와 같은 무늬. */
const EXPAND_HEAD = /^(?:펼치기|펼쳐|expand)\s*[:：]/i
const EXPAND_WORDS = ['펼치기', '펼쳐', 'expand']

/**
 * 지금까지 쓰인 글 중 **보여 줄 것** — 보여 줄 것이 없거나 아직 기다려야 하면 `null`.
 *
 * 펼치기 요청인지는 첫 줄로 정한다. 첫 줄이 아직 다 오지 않았으면(`펼`, `펼치기 `, `expa`) 그 줄이
 * 펼치기 요청이 **될 수 있는 동안** 기다린다 — 「펼」 한 글자로 시작하는 답은 그만큼 늦게 보인다.
 */
export function draftToShow(text: string): string | null {
  if (!text.trim()) return null
  const lines = text.split('\n')
  const at = lines.findIndex((l) => l.trim())
  const head = lines[at].trim()
  if (EXPAND_HEAD.test(head)) return null
  // 첫 줄이 아직 끝나지 않았다(뒤에 줄바꿈이 없다) — 펼치기 요청으로 자랄 수 있는가.
  const open = at === lines.length - 1
  if (open && couldBecomeExpand(head)) return null
  return text
}

/** `펼` · `펼치기` · `펼치기 ` · `EXPA` — 이어서 `:` 가 오면 펼치기 요청이 되는 머리. */
function couldBecomeExpand(head: string): boolean {
  const low = head.toLowerCase()
  return EXPAND_WORDS.some((w) => w.startsWith(low) || (low.startsWith(w) && low.slice(w.length).trim() === ''))
}

/**
 * 한 턴의 쓰이는 중인 답을 적는 자 — 모델 호출 한 번에 하나가 아니라 **턴에 하나**다
 * (펼치기 뒤 두 번째 호출도 같은 자리에 이어 적는다 — 첫 호출은 펼치기 요청이라 적힌 것이 없다).
 */
export class DraftWriter {
  private lastAt = 0
  private shown: string | null = null
  private stopped = false
  /** 적는다 — 턴이 아직 도는 중이라 적었으면 `true`, 아니면 `false`. */
  private readonly write: (text: string) => Promise<boolean>
  private readonly everyMs: number
  private readonly now: () => number
  private readonly onStopped: (() => void) | undefined

  // 매개변수 속성(`private readonly write` 를 인자에)으로 쓰지 않는다 — 단위 시험은 노드의 타입 지우기로
  // 돌고, 그 방식은 매개변수 속성을 받지 않는다(`safety/audit.ts` 와 같은 이유).
  constructor(
    write: (text: string) => Promise<boolean>,
    opts: { everyMs?: number; now?: () => number; onStopped?: () => void } = {},
  ) {
    this.write = write
    this.everyMs = opts.everyMs ?? DRAFT_EVERY_MS
    this.now = opts.now ?? Date.now
    this.onStopped = opts.onStopped
  }

  /** 지금까지 쓰인 본문 전체를 건넨다. 적을 때만 DB 에 닿는다. */
  async push(text: string): Promise<void> {
    if (this.stopped) return
    const show = draftToShow(text)
    if (show === null || show === this.shown) return
    const now = this.now()
    if (this.shown !== null && now - this.lastAt < this.everyMs) return
    this.lastAt = now
    this.shown = show
    if (await this.write(show)) return
    this.stopped = true
    this.onStopped?.()
  }

  /** 지금까지 한 번이라도 적었나 — 끝낼 때 비울 것이 있는지 본다. */
  get wrote(): boolean {
    return this.shown !== null
  }
}
