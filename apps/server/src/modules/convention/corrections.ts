/**
 * **되풀이한 정정** — 여러 세션에서 사람이 AI 에게 한 같은 말을 찾는다(DB·모델 없음).
 *
 * 코딩 세션에서 사람은 AI 를 고친다: 「default export 쓰지 마」「any 말고 unknown 으로」. 같은 말을 세션마다 다시 한다면
 * 그건 그 사람의 취향이 아니라 **팀이 적어 두지 않은 규칙**이다. 여기서 그 되풀이를 찾아 «컨벤션 후보» 로 올린다(R-144).
 *
 * 판정은 둘이다:
 *  1. **정정인가** — 금지·교정·규범의 표지가 있는 말만 본다(「~지 마」「말고」「항상」). 없으면 그냥 요청이다:
 *     「테스트 돌려 줘」 를 세션마다 한다고 규칙이 되지는 않는다.
 *  2. **같은 말인가** — 내용 낱말이 둘 이상 겹치고, 짧은 쪽의 절반 넘게 겹친다(`search/rank.ts` 의 «비슷한 이슈» 와 같은 자).
 *
 * 모델에게 «일반화» 를 시키지 않는다 — 후보의 문장은 **사람이 한 말 그대로**이고, 팀에 내놓기 전에 주인이 다듬는다.
 * 뜻이 같고 낱말이 다른 정정(「default export 금지」 ↔ 「이름 붙여 내보내」)은 못 묶는다.
 *
 * ⚠ 런타임 import 가 없다 — 단위 시험(`corrections.unit.ts`)이 이 파일을 바로 읽는다.
 */

export interface Utterance {
  sessionId: string
  text: string
  /** ISO 시각 */
  at: string
}

export interface Repeat {
  /** 묶음을 알아보는 낱말 — 다음 관찰 때 «이미 올린 후보인가» 를 이걸로 견준다 */
  terms: string[]
  /** 묶인 말 — 오래된 것부터 */
  items: Utterance[]
  /** 서로 다른 세션 수 */
  sessions: number
  /** 후보의 첫 문장 — 가장 최근에 한 말 한 줄 */
  rule: string
}

/** 후보 한 건에 남기는 근거 수 — 넘으면 최근 것만. */
export const MAX_EVIDENCE = 8
const RULE_CHARS = 200

/**
 * 정정의 표지. **넓게 잡지 않는다** — 「다시」「또」 는 「다시 돌려 줘」 처럼 그냥 요청에도 붙는다.
 * 영어는 낱말 경계로(「always」 가 「hallways」 에 맞지 않게).
 */
const MARKERS: readonly RegExp[] = [
  // 금지 — 쓰지 마 · 하지 말고 · 넣지 마세요 · 두지 말 것
  /지\s*(마|말)/,
  /(하면|쓰면|넣으면|두면|바꾸면)\s*안\s*(돼|되|됩)/,
  /금지/,
  // 교정 — 그게 아니라 · X 말고 Y · 대신
  /(^|\s)아니[,.\s]/,
  /말고/,
  /(이|가|게)\s*아니라/,
  /대신/,
  /틀렸|잘못/,
  /왜\s*(또|자꾸)|자꾸/,
  // 규범 — 항상 · 절대 · 반드시 · 앞으로는 · 우리 팀은
  /항상|절대|반드시|무조건|매번/,
  /앞으로/,
  /우리\s*(는|팀)/,
  /\b(don'?t|do not|never|always|instead|must not|must)\b/i,
]

/** 이 말이 AI 를 고치는 말인가. */
export function isCorrection(text: string): boolean {
  const flat = text.replace(/\s+/g, ' ').trim()
  // 너무 짧으면 무엇을 고치는지 알 수 없고(「아니」), 너무 길면 정정이 아니라 새 요청이다
  if (flat.length < 6 || flat.length > 400) return false
  return MARKERS.some((m) => m.test(flat))
}

/** 낱말 끝의 흔한 조사 — 긴 것부터 뗀다. */
const PARTICLES = [
  '으로는', '에서는', '에게는', '이라고', '으로', '에서', '에게', '부터', '까지', '처럼', '보다', '이나', '라고',
  '은', '는', '이', '가', '을', '를', '에', '의', '도', '만', '로', '와', '과', '나',
]

/** 내용이 아닌 낱말 — 정정의 표지와 흔한 끝맺음. 이것들이 겹친다고 같은 말이 아니다. */
const STOP = new Set([
  '아니', '아니라', '말고', '대신', '항상', '절대', '반드시', '무조건', '매번', '앞으로', '우리', '우리는', '우리팀', '팀은',
  '하지', '쓰지', '넣지', '두지', '만들지', '바꾸지', '붙이지', '달지', '마', '마세요', '마라', '말', '말아', '말것', '안',
  '돼', '됩니다', '된다', '해', '해줘', '해주세요', '줘', '주세요', '하세요', '합니다', '한다', '써', '써줘', '쓰세요', '씁니다',
  '쓴다', '쓰고', '하고', '그게', '그건', '이건', '이거', '그거', '그렇게', '이렇게', '자꾸', '왜', '또', '다시', '좀', '제발',
  '것', '거', '수', '때', '틀렸어', '틀렸습니다', '잘못', '금지',
  'the', 'a', 'an', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'is', 'are', 'it', 'this', 'that', 'use', 'using',
  'dont', "don't", 'do', 'not', 'never', 'always', 'instead', 'must', 'please', 'no',
])

function stripParticle(word: string): string {
  for (const p of PARTICLES) {
    if (word.endsWith(p) && word.length - p.length >= 2) return word.slice(0, -p.length)
  }
  return word
}

/** 말의 내용 낱말 — 소문자로, 조사를 떼고, 표지와 한 글자짜리는 버린다. */
export function termsOf(text: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of text.toLowerCase().split(/[^\p{L}\p{N}_']+/u)) {
    if (!raw || STOP.has(raw)) continue
    const w = stripParticle(raw)
    if (w.length < 2 || STOP.has(w) || seen.has(w)) continue
    seen.add(w)
    out.push(w)
  }
  return out
}

/**
 * 두 말이 같은 것을 고치나 — 내용 낱말이 **둘 이상** 겹치고 짧은 쪽의 절반 넘게 겹친다.
 * 낱말 하나로는 묶지 않는다: 「테스트」 한 낱말로는 테스트에 관한 말이 전부 같아진다.
 */
export function sameTopic(a: readonly string[], b: readonly string[]): boolean {
  if (a.length === 0 || b.length === 0) return false
  const right = new Set(b)
  let shared = 0
  for (const w of new Set(a)) if (right.has(w)) shared += 1
  return shared >= 2 && shared / Math.min(new Set(a).size, right.size) >= 0.5
}

const oneLine = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > RULE_CHARS ? `${flat.slice(0, RULE_CHARS - 1)}…` : flat
}

/**
 * 되풀이한 정정의 묶음 — **서로 다른 세션 `minSessions` 개 이상**에서 한 것만.
 *
 * 한 세션에서 같은 말을 세 번 한 것은 되풀이가 아니다(그 세션의 AI 가 말을 안 들은 것이다).
 * 묶는 기준은 묶음의 첫 말이다 — 뒤에 온 말로 기준을 넓히면 사슬처럼 이어져 다른 얘기까지 한 묶음이 된다.
 */
export function repeats(utterances: readonly Utterance[], minSessions = 2): Repeat[] {
  const sorted = [...utterances].filter((u) => isCorrection(u.text)).sort((x, y) => x.at.localeCompare(y.at))
  const groups: Array<{ terms: string[]; items: Utterance[] }> = []
  for (const u of sorted) {
    const terms = termsOf(u.text)
    if (terms.length < 2) continue
    const hit = groups.find((g) => sameTopic(g.terms, terms))
    if (hit) hit.items.push(u)
    else groups.push({ terms, items: [u] })
  }
  return groups
    .map((g) => ({
      terms: g.terms,
      items: g.items.slice(-MAX_EVIDENCE),
      sessions: new Set(g.items.map((i) => i.sessionId)).size,
      rule: oneLine(g.items[g.items.length - 1]!.text),
    }))
    .filter((g) => g.sessions >= minSessions)
}
