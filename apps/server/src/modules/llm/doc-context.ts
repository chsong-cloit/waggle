/**
 * 팀 문서 **맥락 선별** — 범위 안의 문서를 전부 싣지 않고, 요청에 맞는 것만 고른다.
 *
 * 무엇을 고치는 것인가
 * ────────────────────
 * 예전에는 범위 안의 승인본을 **절까지 전부** 실었다. 문서가 늘면 프롬프트가 문서 수에
 * 비례해 커졌고, 모델 창을 넘는 순간 그 범위를 쓰는 AI 가 **한꺼번에** 멈췄다(400).
 * 넘기 전에도 근거 번호가 수백 개가 되어 인용이 흐려졌다.
 *
 * 이제 문서마다 세 가지 중 하나다.
 *  ① **고정** — 사람이 「이건 꼭 봐」라고 고른 문서. 절을 전부 싣는다.
 *  ② **관련** — 요청 글에 문서의 핵심어·제목·절 제목이 들어 있는 문서. **맞는 절만** 싣는다.
 *  ③ **목록** — 나머지. `[D3] 제목 — 요약 · 핵심어` 한 줄만 싣는다. 모델이 원문이 필요하다고
 *     말하면(`펼치기: D3`) 그때 싣는다.
 * 예산을 넘는 것은 목록에서도 빠지고, **뺐다는 사실과 개수가 기록에 남는다**(A-9 —
 * 조용히 자르지 않는다).
 *
 * 왜 «문서 핵심어가 요청 안에 있나» 방향인가
 * ─────────────────────────────────────────
 * 한국어는 조사가 붙는다 — 「배포를」「배포는」. 요청을 낱말로 쪼개 문서에서 찾으면 형태소
 * 분석기가 있어야 한다. 반대로 **문서 쪽 핵심어(「배포」)가 요청 글 안에 들어 있는지** 보면
 * 조사가 붙어도 맞는다. 띄어쓰기 차이(「배포 절차」/「배포절차」)는 양쪽에서 공백을 지우고 본다.
 * 그리고 「'배포' 가 맞아서 실렸다」고 **이유를 말할 수 있다** — 임베딩 점수로는 못 한다.
 *
 * 이 파일은 DB 도 모델도 모른다 — 고르는 판정만 한다. 단위 시험이 그대로 부른다.
 */

/** 프롬프트에 싣는 절 본문 길이 — `grounding.ts` 의 `SECTION_BUDGET` 과 같은 값이다. */
export const SECTION_CHARS = 1200
/** 명령 줄이 든 절(절차)에 싣는 길이 — 차례의 앞부분만 실리면 모델은 나머지를 지어내거나 다른 문서에서 찾는다. */
export const PROCEDURE_CHARS = 3000

/**
 * 이 절에 실을 본문 길이. **코드 울타리가 든 절은 절차다** — 길게 싣는다.
 * 절차의 여섯 단계 가운데 첫 단계만 실렸을 때 모델은 둘째 단계부터를 다른 문서의 다른 절차로 메웠다(2026-11-20).
 */
export function sectionCap(body: string): number {
  return /^\s{0,3}(```|~~~)/m.test(body) ? PROCEDURE_CHARS : SECTION_CHARS
}

/** 한글은 글자당 토큰이 영어보다 크다. 코딩 세션의 맥락 어림(`contextBudget`)과 같은 값. */
const TOKENS_PER_CHAR = 1.4

/** 관련 문서는 최대 몇 건까지 절을 싣나. 나머지 관련 문서는 목록 맨 앞에 선다. */
export const MAX_MATCHED_DOCS = 6

/** 관련 문서 하나에서 싣는 절 수 상한. 맞는 절이 더 있어도 여기서 멈춘다 — 한 문서가 예산을 다 먹지 않게. */
export const MAX_SECTIONS_PER_DOC = 3

/** 목록 한 줄에 싣는 요약 길이. */
const CATALOG_SUMMARY_CHARS = 160

/** 목록 한 줄에 싣는 핵심어 수. */
const CATALOG_KEYWORDS = 6

/** 절을 싣는 데 쓰는 몫 — 나머지는 목록 줄 자리다. 목록이 없으면 절이 전부 쓴다. */
const SECTION_SHARE = 0.7

/**
 * 요약 줄을 실을 자리가 없어도 **제목만은** 싣는 문서 수.
 *
 * 전에는 예산을 넘는 문서를 목록에서도 뺐다. 창이 작은 모델(32k)에서는 스물네 건 가운데 스무 건이 그렇게 빠졌고,
 * 모델은 그 문서가 **있는 줄도 몰라** `read_doc` 을 부르지 않았다(2026-11-20 — 화면 구조가 적힌 문서를 두고
 * 저장소를 45분 뒤졌다). 제목 한 줄은 싸다(스무 자 남짓). 있다는 것은 알아야 읽으러 간다.
 */
export const MAX_TITLE_ONLY = 60

/** 고정 문서에서 못 실은 절의 제목을 몇 개까지 알려 주나 — 모델이 `read_doc` 의 section 으로 골라 읽는다. */
export const OUTLINE_HEADINGS = 40

export function estimateTokens(chars: number): number {
  return Math.ceil(chars * TOKENS_PER_CHAR)
}

/* ── 낱말 다루기 ─────────────────────────────────────────────── */

/** 비교용 — 소문자로, 공백·문장부호를 지운다. 「배포 절차」와 「배포절차」가 같아진다. */
export function normalize(s: string): string {
  return s.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

/**
 * 끝에 붙은 조사를 뗀다 — 「배포를」→「배포」.
 *
 * 형태소 분석이 아니다. 흔한 조사만 떼고, 떼고 나서 두 글자가 안 남으면 떼지 않는다
 * (「이」「가」로 끝나는 명사를 망가뜨리지 않게).
 */
const PARTICLES = [
  '에서는', '으로는', '에게서', '까지는', '부터는',
  '에서', '으로', '에게', '한테', '까지', '부터', '처럼', '보다', '마다', '이나', '라도', '이랑',
  '을', '를', '이', '가', '은', '는', '에', '로', '와', '과', '의', '도', '만', '랑',
]
export function stripParticle(word: string): string {
  for (const p of PARTICLES) {
    if (word.endsWith(p) && word.length - p.length >= 2) return word.slice(0, -p.length)
  }
  return word
}

/** 글을 낱말로 — 조사를 떼고, 두 글자 미만은 버리고, 겹친 것은 하나로. */
export function wordsOf(text: string, limit = 40): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of text.split(/[\s\p{P}\p{S}]+/u)) {
    const w = stripParticle(raw.trim())
    const key = normalize(w)
    if (key.length < 2 || seen.has(key)) continue
    seen.add(key)
    out.push(w)
    if (out.length >= limit) break
  }
  return out
}

/** 저장된 핵심어(쉼표로 이은 것)를 목록으로. 너무 긴 것은 핵심어가 아니라 문장이라 버린다. */
export function parseKeywords(stored: string | null | undefined): string[] {
  if (!stored) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of stored.split(/[,\n·、]/)) {
    const k = raw.trim().replace(/^["'#\-*\s]+|["'\s]+$/g, '')
    const key = normalize(k)
    // 괄호·인용 부호·문장 부호가 들었거나 네 낱말이 넘으면 핵심어가 아니라 **문장 조각**이다
    // (모델이 본문을 그대로 흘린 흔적). 그런 것이 핵심어에 앉으면 아무 요청에나 맞아 버린다.
    if (key.length < 2 || k.length > 24 || /[[\]{}<>«»".?!。]/.test(k) || k.split(/\s+/).length > 3 || seen.has(key)) continue
    seen.add(key)
    out.push(k)
  }
  return out
}

/** 핵심어 목록 → 저장 형식. */
export function joinKeywords(words: string[]): string {
  return parseKeywords(words.join(',')).slice(0, 20).join(', ')
}

/**
 * **모델 없이** 뽑는 핵심어 — 제목과 절 제목의 낱말.
 *
 * 모델이 꺼져 있거나 실패해도 고르기가 굴러가야 한다(끄는 대신 낮춘다, NFR-4).
 * 제목과 절 제목은 쓴 사람이 「이 문서는 이것에 대한 것」이라고 직접 적은 말이다.
 */
export function plainKeywords(title: string, headings: string[]): string[] {
  const generic = new Set(['서론', '개요', '목차', '참고', '기타', '정리', '내용'])
  return wordsOf([title, ...headings].join(' '), 30).filter((w) => !generic.has(w))
}

/** 첫 문단 — 모델 없이 적는 요약. 제목줄과 빈 줄은 건너뛴다. */
export function plainSummary(body: string, limit = 300): string {
  const para = body
    .split(/\n\s*\n/)
    .map((p) => p.split('\n').filter((l) => !/^#{1,6}\s/.test(l)).join(' ').trim())
    .find((p) => p.length > 0)
  if (!para) return ''
  return para.length > limit ? `${para.slice(0, limit)}…` : para
}

/* ── 고르기 ──────────────────────────────────────────────────── */

/** 고를 후보 — 범위 안의 승인본 하나. */
export interface DocCandidate {
  docId: string
  title: string
  epicId: string | null
  snapshotId: string
  summary: string | null
  keywords: string[]
  /** 최근에 고친 것이 앞선다(동점일 때). */
  updatedAt: number
  sections: Array<{ anchor: string; heading: string; body: string; summary?: string | null }>
  /**
   * 이 문서가 가리키는 코드가 저장소에서 바뀌었다(문서 낡음 감지 — `knowledge/doc-stale.service.ts`).
   * 고르기에는 쓰지 않는다 — 낡았을 수 있어도 그 주제의 유일한 문서일 수 있다. **실을 때 그렇다고 말한다.**
   */
  stale?: boolean
}

/** 낡았을 수 있는 문서 옆에 붙는 말 — 모델에게도, 근거 칩을 읽는 사람에게도 같은 말이다. */
export const STALE_MARK = '낡았을 수 있음 — 가리키는 코드가 바뀜'

/** 요청 쪽 — 한 번 다듬어 두고 문서마다 쓴다. */
export interface DocQuery {
  /** 공백·문장부호를 지운 요청 전문. 문서 낱말이 이 안에 들어 있는지 본다. */
  norm: string
  /** 요청 낱말(조사 뗀 것). 문서 쪽 글에 이 낱말이 있는지 본다. */
  words: string[]
}

export function makeQuery(text: string): DocQuery {
  return { norm: normalize(text), words: wordsOf(text) }
}

/**
 * 문서 하나의 점수 — **왜 맞았는지도 같이 낸다.**
 *
 *  · 문서 핵심어가 요청 안에 있다 → 3
 *  · 제목 낱말이 요청 안에 있다   → 2
 *  · 절 제목 낱말이 요청 안에 있다 → 1 (문서당 3까지)
 *  · 요청 낱말이 요약·핵심어에 있다 → 1 (문서당 3까지)
 * 맞은 말은 `matched` 에 담는다 — 기록과 화면이 「이 말 때문에 실렸다」를 보여 준다.
 */
export function scoreDoc(doc: DocCandidate, q: DocQuery): { score: number; matched: string[] } {
  if (!q.norm) return { score: 0, matched: [] }
  let score = 0
  const matched: string[] = []
  const hit = (word: string, weight: number) => {
    const key = normalize(word)
    if (key.length < 2 || !q.norm.includes(key)) return false
    score += weight
    if (!matched.includes(word)) matched.push(word)
    return true
  }

  for (const k of doc.keywords) hit(k, 3)
  for (const w of wordsOf(doc.title, 12)) hit(w, 2)

  let headingHits = 0
  for (const s of doc.sections) {
    if (headingHits >= 3) break
    for (const w of wordsOf(s.heading, 6)) {
      if (headingHits >= 3) break
      if (hit(w, 1)) headingHits += 1
    }
  }

  // 반대 방향 — 요청에 쓴 말이 문서의 요약·핵심어에 있나. 핵심어를 못 뽑은 옛 문서를 위한 길이다.
  const docSide = normalize([doc.summary ?? '', doc.keywords.join(' ')].join(' '))
  let reverse = 0
  for (const w of q.words) {
    if (reverse >= 3) break
    const key = normalize(w)
    if (key.length < 2 || !docSide.includes(key)) continue
    score += 1
    reverse += 1
    if (!matched.includes(w)) matched.push(w)
  }

  return { score, matched }
}

/** 절 하나가 요청과 얼마나 맞나 — 절 제목에 있으면 2, 본문·한 줄 요약에 있으면 1. */
export function scoreSection(section: DocCandidate['sections'][number], q: DocQuery, extra: string[] = []): number {
  const heading = normalize(section.heading)
  const body = normalize(`${section.summary ?? ''} ${section.body}`)
  let score = 0
  for (const w of [...q.words, ...extra]) {
    const key = normalize(w)
    if (key.length < 2) continue
    if (heading.includes(key)) score += 2
    else if (body.includes(key)) score += 1
  }
  return score
}

/** 싣기로 한 문서 하나 — 어느 절을, 왜. */
export interface PlannedDoc {
  docId: string
  /** `pinned` 사람이 고정 · `match` 요청과 맞음. */
  reason: 'pinned' | 'match'
  anchors: string[]
  matched: string[]
  /** 예산 때문에 절을 다 못 실었다. */
  cut: boolean
  /** 고정 문서에서 **싣지 못한 절의 제목** — 문서 안 차례대로. 다 실었으면 빈다. */
  rest?: string[]
  /**
   * 실은 절 가운데 **앞부분만 실린 것**의 수 — 절이 `SECTION_CHARS` 보다 길면 렌더할 때 잘린다.
   *
   * 예산(`cut`)과 따로 센다. 고정 문서는 「절 전부」라고 기록되는데 긴 절은 앞 1,200자만
   * 갔다 — 기록이 그 사실을 말하지 않으면 사람은 AI 가 절 끝까지 읽은 줄 안다.
   */
  trimmed: number
}

/** 절이 프롬프트에서 잘리는가 — `grounding.ts` 의 `sectionClipped` 와 같은 판정(같은 상한)이다. */
function clipped(body: string): boolean {
  return body.trim().length > sectionCap(body)
}

export interface DocPlan {
  load: PlannedDoc[]
  /** 한 줄 목록으로만 싣는 문서 — 이 순서가 곧 `D1·D2…` 다. 뒤쪽의 `brief` 는 제목만 실린다. */
  catalog: string[]
  /** 목록 가운데 **제목만** 실리는 문서(요약 줄을 실을 자리가 없었다). `catalog` 의 뒤쪽에 있다. */
  brief: string[]
  /** 제목조차 못 실은 문서 — `MAX_TITLE_ONLY` 를 넘을 때만 생긴다. */
  omitted: string[]
  usedTokens: number
  budgetTokens: number
}

/**
 * 무엇을 어떻게 실을지 정한다.
 *
 * 순서: 고정 → 관련(점수 순, 같으면 이 에픽 것 → 최근 것) → 목록 → 제목만.
 * 절은 예산의 70% 안에서 싣고, 남은 자리를 목록 줄이 쓴다. 목록 줄이 넘치면 그 뒤의 문서는
 * **제목만** 싣는다(`MAX_TITLE_ONLY` 건까지 — 그 너머만 «뺌» 이다).
 *
 * 고정 문서가 예산에 다 못 들어가면 **요청과 맞는 절부터** 싣는다(전에는 문서의 첫 절부터 실어서, 긴 문서는
 * 머리말만 실렸다). 고정 문서가 여럿이면 자리를 나눠 쓴다 — 첫 문서가 다 먹지 않게.
 */
export function planDocContext(input: {
  docs: DocCandidate[]
  query: string
  epicId: string | null
  pinned: ReadonlySet<string>
  budgetTokens: number
  withCatalog: boolean
}): DocPlan {
  const q = makeQuery(input.query)
  const scored = input.docs.map((d) => ({ doc: d, ...scoreDoc(d, q) }))
  const rank = (a: (typeof scored)[number], b: (typeof scored)[number]) =>
    b.score - a.score
    || Number(b.doc.epicId === input.epicId && input.epicId !== null) - Number(a.doc.epicId === input.epicId && input.epicId !== null)
    || b.doc.updatedAt - a.doc.updatedAt
  const pinned = scored.filter((s) => input.pinned.has(s.doc.docId)).sort((a, b) => a.doc.title.localeCompare(b.doc.title))
  const others = scored.filter((s) => !input.pinned.has(s.doc.docId)).sort(rank)

  const sectionBudget = input.withCatalog ? Math.floor(input.budgetTokens * SECTION_SHARE) : input.budgetTokens
  let used = 0
  const load: PlannedDoc[] = []
  const costOf = (doc: DocCandidate, anchor: string) => {
    const s = doc.sections.find((x) => x.anchor === anchor)
    return s ? estimateTokens(Math.min(s.body.length, sectionCap(s.body)) + doc.title.length + s.heading.length + 12) : 0
  }

  // ① 고정 — 다 들어가면 절을 순서대로 전부. 모자라면 **요청과 맞는 절부터** 들어가는 만큼 싣고 «잘림» 표시.
  // 한 절도 못 실은 고정 문서는 목록 맨 앞에 선다 — 고정했는데 아무 데도 없으면 안 된다.
  const pinnedLeft: typeof pinned = []
  pinned.forEach((p, at) => {
    const sections = p.doc.sections.filter((x) => x.body.trim())
    const whole = sections.reduce((sum, x) => sum + costOf(p.doc, x.anchor), 0)
    // 남은 고정 문서와 자리를 나눈다. 이 문서가 덜 쓰면 남는 자리는 다음 문서로 넘어간다.
    const room = Math.floor((sectionBudget - used) / (pinned.length - at))
    const fits = whole <= room
    const order = fits
      ? sections
      : sections
          .map((x, i) => ({ x, i, score: scoreSection(x, q, p.matched) }))
          .sort((a, b) => b.score - a.score || a.i - b.i)
          .map((r) => r.x)
    const anchors: string[] = []
    let spent = 0
    for (const x of order) {
      const c = costOf(p.doc, x.anchor)
      if (spent + c > room) continue
      spent += c
      anchors.push(x.anchor)
    }
    used += spent
    if (anchors.length === 0) { pinnedLeft.push(p); return }
    // 사람이 읽는 순서(문서 안 차례)로 되돌린다
    anchors.sort((a, b) => sections.findIndex((x) => x.anchor === a) - sections.findIndex((x) => x.anchor === b))
    const rest = sections.filter((x) => !anchors.includes(x.anchor)).map((x) => x.heading)
    load.push({
      docId: p.doc.docId, reason: 'pinned', anchors, matched: p.matched,
      cut: rest.length > 0, trimmed: trimmedOf(p.doc, anchors),
      ...(rest.length > 0 ? { rest } : {}),
    })
  })

  // ② 관련 — 맞는 절만. 맞는 절이 없으면(핵심어로만 맞았으면) 첫 절.
  const loadedIds = new Set(load.map((l) => l.docId))
  let matchedDocs = 0
  for (const s of others) {
    if (s.score <= 0 || matchedDocs >= MAX_MATCHED_DOCS) break
    const sections = s.doc.sections.filter((x) => x.body.trim())
    if (sections.length === 0) continue
    const ranked = sections
      .map((x, i) => ({ x, i, score: scoreSection(x, q, s.matched) }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score || a.i - b.i)
      .slice(0, MAX_SECTIONS_PER_DOC)
    const picks = ranked.length > 0 ? ranked.map((r) => r.x) : [sections[0]!]
    const anchors: string[] = []
    let cut = false
    for (const x of picks) {
      const c = costOf(s.doc, x.anchor)
      if (used + c > sectionBudget) { cut = true; break }
      used += c
      anchors.push(x.anchor)
    }
    if (anchors.length === 0) break // 첫 절도 못 들어가면 뒤의 문서도 못 들어간다
    // 사람이 읽는 순서(문서 안 차례)로 되돌린다
    anchors.sort((a, b) => sections.findIndex((x) => x.anchor === a) - sections.findIndex((x) => x.anchor === b))
    load.push({ docId: s.doc.docId, reason: 'match', anchors, matched: s.matched, cut, trimmed: trimmedOf(s.doc, anchors) })
    loadedIds.add(s.doc.docId)
    matchedDocs += 1
  }

  // ③ 목록 — 남은 자리에 한 줄씩. 관련인데 절을 못 실은 문서가 맨 앞에 선다(이미 점수 순).
  const catalog: string[] = []
  const omitted: string[] = []
  /** 요약 줄을 실을 자리가 없던 문서 — 아래에서 제목만 싣는다. */
  const late: string[] = []
  const rest = [...pinnedLeft, ...others.filter((s) => !loadedIds.has(s.doc.docId))]
  for (const s of rest) {
    if (!input.withCatalog) { omitted.push(s.doc.docId); continue }
    const c = estimateTokens(catalogLine(`D${catalog.length + 1}`, s.doc).length)
    if (used + c > input.budgetTokens) { late.push(s.doc.docId); continue }
    used += c
    catalog.push(s.doc.docId)
  }
  // 제목만 — 예산을 넘겨서라도 싣는다(한 줄이 스무 자 남짓이다). 있는 줄을 알아야 읽으러 간다.
  const brief: string[] = []
  for (const id of late) {
    if (brief.length >= MAX_TITLE_ONLY) { omitted.push(id); continue }
    const doc = input.docs.find((d) => d.docId === id)
    used += estimateTokens((doc?.title.length ?? 0) + 8)
    catalog.push(id)
    brief.push(id)
  }

  return { load, catalog, brief, omitted, usedTokens: used, budgetTokens: input.budgetTokens }
}

/** 코딩 세션이 본문까지 싣는 개인 문서 수 — 나머지는 제목만. */
export const MAX_NOTES_LOADED = 2

/**
 * 개인 문서 가운데 **이번 요청과 맞는 것**을 고른다 → 본문을 실을 것의 자리 번호(점수 순).
 *
 * 전에는 최근 열 장을 1,200자씩 무조건 실었다. 32k 창에서 그것만 8천 토큰이었고 대부분 이번 일과 상관없는 글이었다
 * (2026-11-20 — 화면 수정 요청에 영사기 실측 메모와 매뉴얼 가이드가 매 턴 실렸다). 그 자리가 도구 결과의 자리다.
 *
 * 제목에 요청 낱말이 있으면 2, 본문에 있으면 1(`scoreSection` 과 같은 셈). 흔한 낱말 하나가 본문에 스친 것으로는
 * 싣지 않는다 — 3점은 넘어야 한다(제목 한 번 + 본문 한 번, 또는 본문 세 번).
 */
export function pickNotes(notes: ReadonlyArray<{ title: string; body: string }>, query: string, max = MAX_NOTES_LOADED): number[] {
  const q = makeQuery(query)
  return notes
    .map((n, i) => ({ i, score: scoreSection({ anchor: '', heading: n.title, body: n.body }, q) }))
    .filter((r) => r.score >= 3)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, max)
    .map((r) => r.i)
}

/** 실은 절 가운데 앞부분만 실린 것의 수. */
function trimmedOf(doc: DocCandidate, anchors: readonly string[]): number {
  return anchors.filter((a) => clipped(doc.sections.find((x) => x.anchor === a)?.body ?? '')).length
}

/** 목록 한 줄의 내용 — `요약 (핵심어: …)`. 요약이 없으면 절 제목으로 대신한다. */
export function catalogAbout(doc: Pick<DocCandidate, 'summary' | 'keywords' | 'sections' | 'stale'>): string {
  const summary = (doc.summary ?? '').replace(/\s+/g, ' ').trim()
  const about = summary
    ? summary.length > CATALOG_SUMMARY_CHARS ? `${summary.slice(0, CATALOG_SUMMARY_CHARS)}…` : summary
    : `절: ${doc.sections.map((s) => s.heading).slice(0, 5).join(' · ')}`
  const kw = doc.keywords.slice(0, CATALOG_KEYWORDS)
  return `${doc.stale ? `(${STALE_MARK}) ` : ''}${about}${kw.length > 0 ? ` (핵심어: ${kw.join(', ')})` : ''}`
}

/** 목록 한 줄 — `[D3] 제목 — 요약 (핵심어: …)`. 프롬프트에 실리는 모양 그대로라 예산도 이걸로 잰다. */
export function catalogLine(label: string, doc: Pick<DocCandidate, 'title' | 'summary' | 'keywords' | 'sections' | 'stale'>): string {
  return `[${label}] ${doc.title} — ${catalogAbout(doc)}`
}

/* ── 펼치기 ──────────────────────────────────────────────────── */

/** 몇 번째 목록 문서의 이름 — `D1` 부터. 첨부(`A1`)·근거 번호(`[1]`)와 헷갈리지 않게. */
export function docLabel(index: number): string {
  return `D${index + 1}`
}

/**
 * 문서 펼치기 규칙. 첨부 펼치기(`A1`)와 **같은 줄**에 함께 적을 수 있다 — 첫 줄 하나만 본다.
 */
export function docExpandRule(max: number): string {
  return [
    '근거 목록의 «문서 목록»(D1 · D2 …)은 **한 줄 요약만** 실려 있고 본문은 실려 있지 않습니다.',
    '실린 절과 요약만으로 답할 수 있으면 위 지시대로 답하세요.',
    `목록에 있는 문서의 본문을 봐야만 답할 수 있으면 **답을 쓰지 말고** 첫 줄에 \`펼치기: D1, D2\` 만 적으세요 (${max}건까지).`,
    '첨부(A1 …)도 함께 펼치려면 같은 줄에 적으세요 — `펼치기: D1, A2`. 펼치기는 한 번뿐입니다.',
  ].join('\n')
}

/**
 * 펼치기 요청 줄 — **첫 줄이거나 마지막 줄**이고, 그 줄이 통째로 요청일 때만.
 *
 * 규칙은 «답을 쓰지 말고 첫 줄에» 인데 로컬 모델은 「요약에는 값이 없어 원문을 봐야 합니다」 라고 설명한 뒤
 * 마지막 줄에 `펼치기: A2` 를 적었다 — 첫 줄만 보면 그 요청을 놓치고, 사람은 «원문을 확인해야 합니다» 를 답으로 받는다.
 * 본문 한가운데의 줄은 여전히 보지 않는다(다 쓴 답을 버리게 된다).
 */
function expandLine(reply: string): RegExpMatchArray | null {
  const lines = reply.split('\n').map((l) => l.trim()).filter(Boolean)
  for (const line of [lines[0], lines[lines.length - 1]]) {
    // 마지막 줄은 굵게(`**펼치기: A2**`) 싸여 오기도 한다
    const m = line?.replace(/^[*_`\s]+|[*_`\s]+$/g, '').match(/^(?:펼치기|펼쳐|expand)\s*[:：]\s*(.+)$/i)
    if (m) return m
  }
  return null
}

/**
 * 모델의 답이 «이 문서를 펼쳐 달라» 인가. **첫 줄만 본다**(첨부 펼치기와 같은 규칙).
 * 돌려주는 것은 0-based 자리 번호다.
 */
export function parseDocExpand(reply: string, count: number, max: number): number[] {
  // 상한이 0 이면 펼치지 않는다 — 넣고 나서 상한을 보면 `DOC_EXPAND_MAX=0` 에서도 한 건이 펼쳐진다.
  if (max <= 0) return []
  const m = expandLine(reply)
  if (!m) return []
  const out: number[] = []
  for (const token of m[1].matchAll(/[Dd]\s*(\d+)/g)) {
    const n = Number.parseInt(token[1], 10)
    if (!Number.isInteger(n) || n < 1 || n > count) continue // 지어낸 번호는 버린다
    if (out.includes(n - 1)) continue
    out.push(n - 1)
    if (out.length >= max) break
  }
  return out
}

/* ── 기록 ────────────────────────────────────────────────────── */

/** 실행 기록과 화면에 남기는 한 덩어리 — 「무엇을 실었고, 무엇을 목록으로만 두고, 무엇을 뺐나」. */
export interface DocContextReport {
  /** 범위 안 승인본 수. */
  scope: number
  /**
   * `cut` — **일부만 실렸다**: 예산 때문에 절을 다 못 실었거나, 실은 절이 앞부분만 갔다(`trimmed`).
   * 화면은 이것을 「일부」로 적는다. `trimmed` 는 앞부분만 간 절의 수다.
   */
  loaded: Array<{ docId: string; title: string; reason: 'pinned' | 'match' | 'expand'; sections: string[]; matched: string[]; cut: boolean; trimmed?: number }>
  /** 목록으로만 실린 문서 수 — 제목만 실린 것(`brief`)도 여기 든다. */
  listed: number
  /** 그 가운데 제목만 실린 문서 수. */
  brief?: number
  omitted: number
  usedTokens: number
  budgetTokens: number
}

/** 기록 한 줄 — 실행 단계의 이름이 된다. */
export function reportLabel(r: DocContextReport): string {
  if (r.scope === 0) return '팀 문서 — 범위 안에 팀 문서가 없습니다'
  const parts = [`실린 ${r.loaded.length}건`]
  if (r.listed > 0) parts.push(`목록만 ${r.listed}건${r.brief ? `(제목만 ${r.brief}건)` : ''}`)
  if (r.omitted > 0) parts.push(`뺀 ${r.omitted}건`)
  return `팀 문서 ${r.scope}건 중 ${parts.join(' · ')}`
}

/* ── 승인할 때 적는 색인 ─────────────────────────────────────── */

/** 요약을 만들 때 모델에게 보여 주는 본문 길이. 넘으면 앞부분만 보여 주고 그렇다고 말한다. */
export const DIGEST_HEAD_CHARS = 12_000

/**
 * 승인본 색인을 시키는 말.
 *
 * **모양을 평평하게 둔다** — 핵심어는 쉼표로 이은 글, 절 한 줄은 `s0: …` 줄. 배열·중첩
 * 객체를 시키면 작은 모델이 괄호를 틀리고, 틀리면 색인이 통째로 «모델 없이» 로 떨어진다.
 */
export function docDigestPrompt(title: string, sections: Array<{ anchor: string; heading: string; body: string }>): string {
  let used = 0
  let truncated = false
  const parts: string[] = []
  for (const s of sections) {
    if (!s.body.trim()) continue
    const room = DIGEST_HEAD_CHARS - used
    if (room <= 0) { truncated = true; break }
    const body = s.body.length > room ? `${s.body.slice(0, room)}…` : s.body
    if (s.body.length > room) truncated = true
    used += body.length
    parts.push(`[${s.anchor}] ${s.heading}\n${body.trim()}`)
  }
  return [
    `팀 문서 «${title}» ${truncated ? '의 앞부분' : ''}입니다. 절마다 [앵커]를 달았습니다.`,
    '',
    parts.join('\n\n'),
    '',
    '이 문서를 나중에 **찾고 고르기 위한 색인**을 만드세요. 문서에 없는 말을 보태지 마세요.',
    '- summary: 이 문서가 무엇을 정하거나 설명하는지 3~5문장.',
    '- keywords: 사람이 이 문서를 찾을 때 칠 만한 말 5~15개를 쉼표로. 조사 없이, 문서에 실제로 나온 말 위주로.',
    '- sections: 절마다 무엇을 다루는지 한 줄씩. 줄마다 `앵커: 한 줄` 모양으로, 앵커는 위의 [앵커] 그대로.',
    truncated ? '- 앞부분만 보였으므로 뒷부분을 짐작해 적지 마세요.' : '',
    'JSON 만 출력하세요.',
    '형식: {"summary":"...","keywords":"말1, 말2","sections":"s0: 한 줄\\ns1: 한 줄"}',
  ].filter((l) => l !== '').join('\n')
}

/** 모델 답(파싱한 JSON) → 색인. 모양이 틀린 칸은 버린다 — 지어낸 앵커도 버린다. */
export function readDigest(parsed: unknown, anchors: readonly string[]): {
  summary: string
  keywords: string[]
  lines: Map<string, string>
} {
  const o = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, unknown>
  const summary = typeof o.summary === 'string' ? o.summary.trim().slice(0, 800) : ''
  const kwRaw = Array.isArray(o.keywords) ? o.keywords.map(String).join(',') : typeof o.keywords === 'string' ? o.keywords : ''
  const lines = new Map<string, string>()
  const secRaw = Array.isArray(o.sections)
    ? o.sections.map((x) => (x && typeof x === 'object' ? `${(x as any).anchor}: ${(x as any).line}` : String(x))).join('\n')
    : typeof o.sections === 'string' ? o.sections : ''
  for (const line of secRaw.split('\n')) {
    const m = line.trim().match(/^\[?(s\d+)\]?\s*[:：\-—]\s*(.+)$/)
    if (!m || !anchors.includes(m[1]!)) continue
    lines.set(m[1]!, m[2]!.trim().slice(0, 200))
  }
  return { summary, keywords: parseKeywords(kwRaw), lines }
}
