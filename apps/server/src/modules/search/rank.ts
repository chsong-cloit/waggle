/**
 * **찾은 것을 줄 세운다** — 검색어의 낱말이 어디에 얼마나 맞았나(DB·모델 없음).
 *
 * 예전 검색은 검색어를 **통째로** 찾았다: 「로그인 오류」 는 그 두 낱말이 붙어 있는 제목만 찾았고,
 * 「오류가 나는 로그인」 은 못 찾았다. 이슈는 제목만 봤다. 줄은 최근 순이라, 딱 맞는 옛 이슈가 스무 줄 밖으로 밀렸다.
 * 이제 낱말로 나눠 찾고(조사는 부르는 쪽이 뗀다), **얼마나 맞았는지로** 줄 세운다.
 *
 * 임베딩이 아니다 — 뜻이 같고 낱말이 다른 것(「로그인」 ↔ 「인증」)은 못 찾는다. 그 자리는 `Ranker` 를 갈아 끼우면 된다:
 * 지금은 낱말 맞춤 하나뿐이다(2026-11-11 결정 — 모델 없이 먼저).
 *
 * ⚠ 런타임 import 가 없다 — 단위 시험(`search-rank.unit.ts`)이 이 파일을 바로 읽는다.
 */

export interface Query {
  /** 사람이 친 그대로(앞뒤 공백만 뗀 것) */
  phrase: string
  /** 낱말 — 조사를 떼고 겹친 것을 걷어 낸 것. 비어 있으면 통째로만 찾는다 */
  words: string[]
}

export interface Field {
  /** 어디인가 — 화면이 «설명 · …» 처럼 말한다 */
  name: string
  text: string
  /** 그 자리의 무게 — 제목이 본문보다 무겁다 */
  weight: number
}

export interface Scored {
  score: number
  /** 맞은 낱말 수(겹치지 않게) */
  hits: number
  /** 낱말이 전부 맞았나 — 통째로 맞았으면 낱말이 없어도 참이다 */
  all: boolean
  /** 가장 무겁게 맞은 자리와 그 앞뒤 글 */
  match: { field: string; text: string } | null
}

/** 맞은 자리 앞뒤로 조금 — 결과 줄에 한 줄로 앉을 만큼. */
export function around(text: string, needle: string, pad = 40): string | null {
  if (!needle) return null
  const at = text.toLowerCase().indexOf(needle.toLowerCase())
  if (at < 0) return null
  const from = Math.max(0, at - pad)
  const to = Math.min(text.length, at + needle.length + pad)
  return `${from > 0 ? '…' : ''}${text.slice(from, to).replace(/\s+/g, ' ').trim()}${to < text.length ? '…' : ''}`
}

/**
 * 한 줄의 점수.
 *
 * - 검색어가 **통째로** 든 자리가 가장 무겁다(무게 × 10) — 사람이 그 말을 그대로 기억하고 친 것이다.
 * - 낱말 하나가 맞을 때마다 그 자리의 무게 × 2. 같은 낱말이 여러 자리에 있으면 가장 무거운 자리 한 번만 센다.
 * - 돌려주는 `match` 는 «왜 이 줄이 나왔는지» 를 말하는 자리다(아래).
 */
export function score(fields: readonly Field[], q: Query): Scored {
  const phrase = q.phrase.toLowerCase()
  const words = q.words.map((w) => w.toLowerCase())
  const top = fields.reduce<Field | null>((m, f) => (!m || f.weight > m.weight ? f : m), null)
  let total = 0

  // 통째로 든 자리 — 가장 무거운 곳 하나를 기억한다
  let phraseAt: Field | null = null
  for (const f of fields) {
    if (phrase && f.text.toLowerCase().includes(phrase)) {
      total += f.weight * 10
      if (!phraseAt || f.weight > phraseAt.weight) phraseAt = f
    }
  }
  // 낱말마다 — 그 낱말이 든 자리 가운데 가장 무거운 곳
  const wordAt = words.map((w) => fields.filter((f) => f.text.toLowerCase().includes(w)).sort((a, b) => b.weight - a.weight)[0] ?? null)
  let hits = 0
  for (const where of wordAt) {
    if (!where) continue
    hits += 1
    total += where.weight * 2
  }

  /*
    보여 줄 자리 — **왜 이 줄이 나왔는지를 가장 잘 말하는 곳.** 통째로 맞았으면 그 자리다. 아니면: 낱말이 전부 가장 무거운
    자리(제목)에 있으면 그곳, 제목에 없는 낱말이 있으면 **그 낱말이 맞은 자리**다 — 제목은 화면에 이미 보이고,
    사람이 궁금한 것은 「제목에 없는 그 말이 어디 있나」 다.
  */
  let match: Scored['match'] = null
  if (phraseAt) {
    const text = around(phraseAt.text, q.phrase)
    if (text) match = { field: phraseAt.name, text }
  } else {
    const elsewhere = wordAt.findIndex((f) => f !== null && f !== top)
    const pick = elsewhere >= 0 ? elsewhere : wordAt.findIndex((f) => f !== null)
    if (pick >= 0) {
      const text = around(wordAt[pick]!.text, q.words[pick]!)
      if (text) match = { field: wordAt[pick]!.name, text }
    }
  }
  return { score: total, hits, all: phraseAt !== null || (words.length > 0 && hits === words.length), match }
}

/**
 * 줄 세우기 — **낱말이 전부 맞은 줄**이 하나라도 있으면 그것들만, 없으면 일부라도 맞은 줄을 낸다.
 *
 * 「전부 맞은 것 뒤에 일부 맞은 것」 을 섞어 내지 않는 이유: 두 낱말 검색에서 한 낱말만 맞은 줄이 수십 건이면,
 * 사람은 맞은 세 줄 아래로 상관없는 줄을 읽게 된다. 전부 맞은 것이 없을 때만 «일부만 맞았다» 고 말하며 낸다(`partial`).
 * 같은 점수면 최근에 바뀐 것이 앞선다.
 */
export function rank<T extends { updatedAt: Date }>(
  rows: readonly T[], fieldsOf: (row: T) => Field[], q: Query, take: number,
): { items: Array<T & { match: Scored['match'] }>; partial: boolean } {
  const scored = rows.map((row) => ({ row, s: score(fieldsOf(row), q) })).filter((x) => x.s.score > 0)
  const exact = scored.filter((x) => x.s.all)
  const pool = exact.length > 0 ? exact : scored
  pool.sort((a, b) => b.s.score - a.s.score || b.row.updatedAt.getTime() - a.row.updatedAt.getTime())
  return {
    items: pool.slice(0, take).map((x) => ({ ...x.row, match: x.s.match })),
    partial: exact.length === 0 && pool.length > 0,
  }
}

/**
 * 두 제목이 **같은 일**을 말하나 — 0(다르다) ~ 1(같다).
 *
 * 이슈를 쓰는 동안 「비슷한 이슈가 있습니다」 를 보이는 데 쓴다(R-142). 낱말이 겹치는 정도다:
 * 겹친 낱말 수 ÷ 둘 가운데 **짧은 쪽**의 낱말 수. 짧은 쪽으로 나누는 이유 — 「로그인 오류」 와
 * 「로그인 오류가 사파리에서만 난다」 는 같은 일일 가능성이 높다(한쪽이 다른 쪽을 품는다).
 * 낱말 하나만 겹친 것은 세지 않는다 — 「로그인」 한 낱말로는 모든 로그인 이슈가 비슷해진다.
 */
export function titleSimilarity(a: readonly string[], b: readonly string[]): number {
  const left = new Set(a.map((w) => w.toLowerCase()))
  const right = new Set(b.map((w) => w.toLowerCase()))
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const w of left) if (right.has(w)) shared += 1
  const smaller = Math.min(left.size, right.size)
  // 한 낱말짜리 제목끼리 그 낱말이 같으면 같은 것이다. 그 밖에는 둘 이상 겹쳐야 한다
  if (shared < 2 && !(smaller === 1 && shared === 1 && left.size === right.size)) return 0
  return shared / smaller
}
