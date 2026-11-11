/**
 * **코드에 묻기** — 사람의 물음에서 찾을 낱말을 뽑고, 찾은 파일에서 실을 자리를 고른다(DB·호스트·모델 없음).
 *
 * 문서 세션에서 «코드 저장소도 읽기» 를 켜면, 물음과 맞는 코드가 근거 목록에 실린다(R-140). 모델을 한 번 더
 * 부르지 않는다 — 낱말은 여기서 규칙으로 뽑는다. 그래서 싸고, 무엇으로 찾았는지를 그대로 말할 수 있다.
 *
 * ⚠ 런타임 import 가 없다 — 단위 시험(`repo-code-query.unit.ts`)이 이 파일을 바로 읽는다.
 */

/** 찾을 낱말 수 상한 — 낱말마다 호스트 검색 한 번이다(GitHub 의 코드 검색은 호출 한도가 좁다). */
export const MAX_TERMS = 3

/** 코드에 흔해서 찾아도 가려지지 않는 낱말. */
const NOISE = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'what', 'where', 'when', 'how', 'why', 'does', 'into',
  'function', 'class', 'const', 'return', 'import', 'export', 'true', 'false', 'null', 'undefined', 'string', 'number',
  'code', 'file', 'test', 'data', 'value', 'error', 'http', 'https', 'api', 'get', 'set', 'new',
])

/** 물음에 늘 섞여 있지만 코드에는 없는 한글 낱말. */
const KOREAN_NOISE = new Set([
  '어떻게', '어디', '어디서', '어느', '무엇', '무슨', '언제', '누가', '어떤', '이거', '그거', '저거', '이것', '그것', '여기', '거기',
  '코드', '파일', '함수', '부분', '경우', '관련', '그리고', '하지만', '그래서', '혹시', '지금', '현재', '설명', '알려', '확인',
])

/**
 * 물음에서 **코드에 있을 법한 낱말**을 뽑는다.
 *
 * 코드는 대개 영문으로 적힌다 — 그래서 영문 식별자(`refundAmount` · `transition_service` · `doc-stale`)와
 * 경로를 먼저 잡는다. 식별자 모양(대소문자 섞임 · `_` · `-` · `.`)이 뚜렷한 것이 앞선다: 사람이 그 낱말을 적었다는 것은
 * 그 이름을 안다는 뜻이다. 한글 낱말은 그 뒤다 — 주석·문구로만 코드에 있다.
 */
export function codeTerms(prompt: string, max = MAX_TERMS): string[] {
  const scored = new Map<string, number>()
  const add = (word: string, score: number) => {
    const key = word.toLowerCase()
    if (NOISE.has(key)) return
    const prev = [...scored.keys()].find((k) => k.toLowerCase() === key)
    if (prev) scored.set(prev, Math.max(scored.get(prev)!, score))
    else scored.set(word, score)
  }
  // 지시자(`[[…]]`)와 주소는 물음이 아니다
  const text = prompt.replace(/\[\[[^\]]*\]\]/g, ' ').replace(/https?:\/\/\S+/g, ' ')

  for (const m of text.matchAll(/[A-Za-z_][A-Za-z0-9_]*(?:[./-][A-Za-z0-9_]+)*/g)) {
    const word = m[0]
    // 경로·파일 이름은 마지막 마디의 이름으로 찾는다(`modules/repo/host.ts` → `host`) — 검색은 낱말을 본다
    const leaf = word.includes('/') ? (word.split('/').pop() ?? '').replace(/\.[A-Za-z0-9]+$/, '') : word.replace(/\.(ts|tsx|js|jsx|mjs|py|go|java|kt|rb|rs|sql|json|ya?ml|md)$/i, '')
    if (leaf.length < 3) continue
    const shaped = /[a-z][A-Z]|_|-|\./.test(word) || word.includes('/')
    add(leaf, shaped ? 3 : /^[A-Z]/.test(leaf) ? 2 : 1)
  }
  for (const m of text.matchAll(/[가-힣]{2,}/g)) {
    // 묻는 말·끝맺는 말은 찾을 낱말이 아니다(«어떻게» · «동작해요») — 이름이 될 만한 것만 남긴다
    if (KOREAN_NOISE.has(m[0]) || /(요|다|까|죠|니다|세요|는지|나요)$/.test(m[0])) continue
    // 조사가 붙은 채로는 맞지 않는다 — 끝의 흔한 조사를 뗀다
    const word = m[0].replace(/(에서|으로|까지|부터|은|는|이|가|을|를|의|에|로|와|과|도|만)$/, '')
    if (word.length >= 2 && !KOREAN_NOISE.has(word)) add(word, 0.5)
  }
  const order = [...scored.keys()]
  return [...scored.entries()]
    // 같은 무게면 — 식별자는 긴 것이(더 가려 준다), 한글 낱말은 먼저 나온 것이(문장의 주제가 앞에 온다) 앞선다
    .sort((a, b) => b[1] - a[1] || (a[1] < 1 ? order.indexOf(a[0]) - order.indexOf(b[0]) : b[0].length - a[0].length))
    .slice(0, max)
    .map(([word]) => word)
}

export interface Excerpt {
  /** 실리는 글 — 줄 번호 없이 원문 그대로 */
  body: string
  /** 1 부터 센다 */
  startLine: number
  endLine: number
  /** 파일의 일부만 실렸다 */
  partial: boolean
}

/**
 * 파일에서 **낱말이 맞은 자리 둘레**를 고른다. 파일이 작으면 통째로.
 *
 * 맞은 줄이 여럿이면 가장 촘촘히 모인 곳을 고른다 — 한 번 스치는 줄보다 그 낱말이 몰려 있는 곳(정의·구현)이 답에 가깝다.
 * 어디에도 안 맞으면 파일의 머리를 싣는다(검색은 맞았다고 했다 — 대소문자·낱말 경계가 다를 뿐이다).
 */
export function excerptAround(text: string, terms: readonly string[], maxChars = 3_000): Excerpt {
  const lines = text.split('\n')
  if (text.length <= maxChars) return { body: text, startLine: 1, endLine: lines.length, partial: false }

  const needles = terms.map((t) => t.toLowerCase()).filter(Boolean)
  const hits = lines.flatMap((line, i) => (needles.some((n) => line.toLowerCase().includes(n)) ? [i] : []))
  // 가운데로 삼을 줄 — 둘레 20줄 안에 맞은 줄이 가장 많은 곳
  let center = 0
  let best = -1
  for (const h of hits) {
    const near = hits.filter((x) => Math.abs(x - h) <= 20).length
    if (near > best) { best = near; center = h }
  }

  // 가운데에서 위아래로 번갈아 넓힌다 — 예산을 넘기 직전까지
  let start = center
  let end = center
  let used = lines[center]?.length ?? 0
  for (;;) {
    const up = start > 0 ? lines[start - 1]!.length + 1 : Infinity
    const down = end < lines.length - 1 ? lines[end + 1]!.length + 1 : Infinity
    if (up === Infinity && down === Infinity) break
    // 맞은 자리의 **아래**가 더 중요하다(정의 다음에 몸통이 온다) — 아래를 두 번, 위를 한 번
    const goDown = down !== Infinity && (up === Infinity || (end - center) <= 2 * (center - start))
    const cost = goDown ? down : up
    if (used + cost > maxChars) break
    if (goDown) end += 1
    else start -= 1
    used += cost
  }
  return { body: lines.slice(start, end + 1).join('\n'), startLine: start + 1, endLine: end + 1, partial: true }
}

/** 여러 낱말의 검색 결과를 파일마다 하나로 — **더 많은 낱말에 맞은 파일**이 앞선다. 생성물·잠금 파일은 뺀다. */
export function rankHits<T extends { path: string }>(perTerm: readonly (readonly T[])[], max: number): T[] {
  const seen = new Map<string, { hit: T; score: number; first: number }>()
  let order = 0
  for (const hits of perTerm) {
    const inThisTerm = new Set<string>()
    for (const hit of hits) {
      if (skipPath(hit.path) || inThisTerm.has(hit.path)) continue
      inThisTerm.add(hit.path)
      const prev = seen.get(hit.path)
      if (prev) prev.score += 1
      else seen.set(hit.path, { hit, score: 1, first: order++ })
    }
  }
  return [...seen.values()].sort((a, b) => b.score - a.score || a.first - b.first).slice(0, max).map((x) => x.hit)
}

/** 읽어도 답에 도움이 안 되는 파일 — 잠금 파일 · 줄인 묶음 · 생성물 · 벤더. */
export function skipPath(path: string): boolean {
  return /(^|\/)(node_modules|dist|build|vendor|\.next|coverage)\//.test(path)
    || /(\.lock|-lock\.json|-lock\.yaml|\.min\.(js|css)|\.map|\.snap)$/.test(path)
}
