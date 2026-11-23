/**
 * 부분 편집 — **바꿀 자리만 말한다.**
 *
 * 전에는 고친 파일 «전체»를 모델이 다시 써야 했다. 800줄짜리 파일에서 한 줄을
 * 고치려고 800줄을 뱉는다는 뜻이다. 토큰이 그만큼 나가고, 더 나쁜 건 모델이
 * 중간을 «생략하고 대충» 넘어가기 시작한다는 것이다 — 길어질수록 심해진다.
 *
 * 그래서 **찾을 것과 바꿀 것**만 받는다. 옮겨 적을 분량이 줄면 옮겨 적다 틀릴
 * 일도 줄어든다.
 *
 * ## 왜 «반드시 한 곳»이어야 하는가
 *
 * 찾는 문자열이 파일에 두 번 나오면 **거절한다.** 첫 번째를 고르는 게 편하지만,
 * 모델이 노린 게 두 번째였다면 엉뚱한 자리가 조용히 바뀐다. 조용히 틀리는 것보다
 * 시끄럽게 실패하는 게 낫다 — 실패는 모델이 맥락을 더 붙여 다시 시도할 수 있다.
 *
 * ## 들여쓰기는 봐 준다
 *
 * 모델이 다른 건 다 맞췄는데 앞 공백만 틀리는 일이 잦다. 정확히 못 찾으면
 * **줄별로 앞뒤 공백을 떼고** 한 번 더 찾아본다. 그때도 한 곳이어야 한다.
 * 이건 관대함이 아니라 정확도 문제다 — 공백 때문에 실패하면 모델은 파일을
 * 다시 읽고 다시 시도하는데, 그 왕복이 통째로 낭비다.
 */

export interface PatchEdit {
  /** 파일에서 찾을 원문. 파일 안에서 **딱 한 번** 나와야 한다. */
  search: string
  /** 그 자리에 넣을 것. 빈 문자열이면 삭제다. */
  replace: string
}

export interface PatchFailure {
  index: number
  search: string
  reason: 'not_found' | 'ambiguous' | 'empty_search'
  /** 모델에게 그대로 돌려줄 말 — 무엇을 고쳐 다시 보내야 하는지까지 적는다. */
  message: string
  /** 여러 곳에서 걸렸으면 몇 줄인지 — 맥락을 얼마나 더 붙여야 할지 가늠이 된다. */
  matchLines?: number[]
  /** 못 찾았을 때 — 파일에서 **가장 비슷한 실제 줄**(`줄 번호: 내용`). 모델이 지어낸 원문을 바로잡을 근거다. */
  nearest?: string[]
}

/**
 * 못 찾은 원문의 첫 줄과 **가장 비슷한 파일의 줄**을 찾는다 — 줄 번호와 함께 `max` 개까지.
 *
 * 「못 찾았습니다. 다시 읽으세요」 만 돌려주면 작은 모델은 다시 읽고도 같은 원문을 낸다. 파일 일곱 개를 한 번에 읽은 뒤
 * 한국어 파일을 고치면서 스페인어 줄을 원문으로 보냈고, 그다음에는 `errorScreen.home=홈으로 이동` 처럼 없는 줄을 지어냈다
 * (2026-11-20 — 실제 줄은 `errorScreen.home=홈으로`). 실제 줄을 보여 주면 그대로 옮기면 된다.
 *
 * 비슷함은 앞에서부터 같은 글자 수와 겹치는 낱말 수로 잰다. 충분히 비슷한 줄이 없으면 빈 목록이다(엉뚱한 줄을 권하지 않는다).
 */
export function nearestLines(source: string, search: string, max = 3): string[] {
  const query = search.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? ''
  if (query.length < 4) return []
  const words = (text: string) => new Set(text.toLowerCase().split(/[^0-9a-z가-힣_]+/).filter((w) => w.length >= 2))
  const queryWords = words(query)
  const scored: Array<{ line: number; text: string; score: number }> = []
  const lines = source.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]!.trim()
    if (!text) continue
    let prefix = 0
    while (prefix < text.length && prefix < query.length && text[prefix] === query[prefix]) prefix++
    let shared = 0
    if (queryWords.size > 0) for (const w of words(text)) if (queryWords.has(w)) shared++
    if (prefix < 6 && shared < 2) continue
    scored.push({ line: i + 1, text, score: prefix * 2 + shared * 3 })
  }
  scored.sort((a, b) => b.score - a.score || a.line - b.line)
  return scored.slice(0, max).map((x) => `${x.line}: ${x.text.slice(0, 240)}`)
}

/**
 * 원문(`search`)을 비운 편집에서 **모델이 뜻한 자리**를 찾는다 — 바꿀 내용의 첫 줄이 파일에 딱 한 번 있는 줄이면 그 줄이다.
 *
 * 작은 모델은 편집을 `{ replace: "원래 줄\n새 줄들" }` 로만 보내는 일이 잦다(2026-11-20 — 한 과제에서 일곱 번, 다른 과제에서 또).
 * 「원문이 비었습니다」 로 돌려보내면 같은 것을 다시 보내거나 같은 파일을 되풀이해 읽다 턴이 끊겼다. 바꿀 내용이 파일의 한 줄로
 * 시작하면 뜻은 분명하다: 그 줄을 이 내용으로 바꿔라(= 그 줄 뒤에 덧붙여라). 첫 줄이 없거나 여러 번 나오면 짐작하지 않는다.
 * 돌려주는 것은 파일에 있는 그대로의 줄(들여쓰기째)이다.
 */
export function inferSearch(source: string, replace: string): string | null {
  const wanted = replace.split('\n')
  const first = wanted.find((l) => l.trim().length > 0)
  // 바꿀 내용이 그 한 줄뿐이면 바뀌는 것이 없다 — 짐작할 뜻이 없다
  if (!first || first.trim().length < 6 || wanted.filter((l) => l.trim()).length < 2) return null
  const hits = source.split('\n').filter((l) => l.trim() === first.trim())
  return hits.length === 1 ? hits[0]! : null
}

export interface PatchResult {
  ok: boolean
  /** 성공했을 때의 파일 전체 내용. 실패하면 원문 그대로다. */
  content: string
  /** 실제로 바뀐 자리 수. */
  applied: number
  failures: PatchFailure[]
  /** 원문을 비운 편집 가운데 바꿀 내용의 첫 줄로 자리를 정한 것(`inferSearch`) — 그 줄들. 모델과 사람에게 그렇게 했다고 말한다. */
  inferred?: string[]
}

/** 어느 줄에서 시작하는지 — 사람에게 보여 줄 때 쓴다. */
function lineOf(source: string, offset: number): number {
  let line = 1
  for (let i = 0; i < offset; i++) if (source[i] === '\n') line++
  return line
}

/** 문자열이 나오는 모든 자리. */
function findAll(haystack: string, needle: string): number[] {
  const out: number[] = []
  let from = 0
  for (;;) {
    const at = haystack.indexOf(needle, from)
    if (at < 0) return out
    out.push(at)
    from = at + 1
  }
}

/** 줄별로 앞뒤 공백을 뗀 모양 — 들여쓰기만 어긋났을 때 견주기 위한 것. */
function bare(text: string): string {
  return text.split('\n').map((l) => l.trim()).join('\n')
}

/**
 * 들여쓰기를 무시하고 찾는다.
 *
 * 원문을 줄 단위로 훑으며 «공백 뗀 모양»이 일치하는 구간을 찾는다. 찾은 구간의
 * 실제 문자 범위를 돌려주므로, 바꿔 넣을 때는 원문의 들여쓰기가 있던 자리에
 * 그대로 들어간다.
 */
function findLoose(source: string, search: string): Array<{ start: number; end: number }> {
  const needle = bare(search)
  const needleLines = search.split('\n').length
  const lines = source.split('\n')
  // 각 줄이 원문에서 시작하는 문자 위치
  const starts: number[] = []
  let acc = 0
  for (const l of lines) {
    starts.push(acc)
    acc += l.length + 1
  }

  const out: Array<{ start: number; end: number }> = []
  for (let i = 0; i + needleLines <= lines.length; i++) {
    const slice = lines.slice(i, i + needleLines)
    if (bare(slice.join('\n')) !== needle) continue
    out.push({ start: starts[i], end: starts[i] + slice.join('\n').length })
  }
  return out
}

/**
 * 편집들을 차례로 적용한다 — **하나라도 실패하면 아무것도 바꾸지 않는다.**
 *
 * 절반만 적용된 파일은 원본보다 나쁘다. 무엇이 들어갔는지 사람도 모델도 모르고,
 * 되돌리려면 어디까지 갔는지부터 알아내야 한다. 전부 아니면 전무로 간다.
 */
export function applyEdits(source: string, edits: PatchEdit[]): PatchResult {
  const failures: PatchFailure[] = []
  let content = source
  let applied = 0

  const inferred: string[] = []
  for (const [index, edit] of edits.entries()) {
    let search = edit.search ?? ''
    if (!search) {
      const anchor = inferSearch(content, edit.replace ?? '')
      if (anchor !== null) { search = anchor; inferred.push(anchor.trim().slice(0, 160)) }
    }
    if (!search) {
      failures.push({
        index, search, reason: 'empty_search',
        message: '찾을 원문이 비어 있습니다. 바꾸려는 자리의 실제 코드를 적어 주세요.',
      })
      continue
    }

    const exact = findAll(content, search)
    if (exact.length === 1) {
      content = content.slice(0, exact[0]) + edit.replace + content.slice(exact[0] + search.length)
      applied++
      continue
    }
    if (exact.length > 1) {
      failures.push({
        index, search, reason: 'ambiguous',
        matchLines: exact.map((o) => lineOf(content, o)),
        message:
          `이 원문이 파일에 ${exact.length}곳(${exact.map((o) => `${lineOf(content, o)}줄`).join(', ')}) 있습니다. ` +
          '어느 곳인지 가릴 수 있도록 앞뒤 줄을 더 붙여 다시 보내 주세요.',
      })
      continue
    }

    // 정확히 없으면 들여쓰기만 어긋난 경우인지 본다
    const loose = findLoose(content, search)
    if (loose.length === 1) {
      const { start, end } = loose[0]
      content = content.slice(0, start) + edit.replace + content.slice(end)
      applied++
      continue
    }
    if (loose.length > 1) {
      failures.push({
        index, search, reason: 'ambiguous',
        matchLines: loose.map((m) => lineOf(content, m.start)),
        message:
          `들여쓰기를 무시하면 ${loose.length}곳이 걸립니다. 앞뒤 줄을 더 붙여 한 곳만 가리키게 해 주세요.`,
      })
      continue
    }

    const nearest = nearestLines(content, search)
    failures.push({
      index, search, reason: 'not_found',
      ...(nearest.length > 0 ? { nearest } : {}),
      message: nearest.length > 0
        ? '이 원문은 이 파일에 없습니다. 파일에서 가장 비슷한 줄은 `nearest` 에 있습니다(줄 번호: 내용). ' +
          '그 줄을 **보이는 그대로** search 에 넣어 다시 보내세요. 다른 파일에서 읽은 내용을 넣지 않았는지도 확인하세요. ' +
          '둘레를 더 봐야 하면 `read_file` 의 from 에 그 줄 번호를 줍니다.'
        : '이 원문을 파일에서 찾지 못했고 비슷한 줄도 없습니다. 다른 파일의 내용이 아닌지 확인하고, ' +
          '`search_code` 로 고칠 자리의 줄 번호를 찾아 `read_file` 의 from 으로 그 둘레만 읽은 뒤 보이는 그대로 옮겨 주세요.',
    })
  }

  if (failures.length > 0) return { ok: false, content: source, applied: 0, failures }
  return { ok: true, content, applied, failures: [], ...(inferred.length > 0 ? { inferred } : {}) }
}

/* ═══ 줄 단위 비교 ══════════════════════════════════════════
 * 사람이 «반영»을 누를지 말지 정하는 화면이 이 결과를 그대로 그린다.
 * 그래서 정확도가 곧 신뢰다 — 한 줄 고쳤는데 파일 절반이 빨갛게 보이면
 * 사람은 그 화면을 안 믿게 되고, 안 믿는 화면은 안 보게 된다.
 */

export interface DiffLine {
  kind: 'add' | 'del' | 'same'
  text: string
  /**
   * **그 줄이 실제로 있는 파일에서의 줄 번호.**
   *
   * `add`·`same` 은 «고친 뒤» 기준, `del` 은 «고치기 전» 기준이다. 통일 diff 가
   * 쓰는 방식이고, 화면이 왼쪽 여백에 찍는 숫자가 사람이 편집기에서 볼 숫자와
   * 맞아야 하기 때문이다. 지워진 줄은 고친 뒤 파일에 자리가 없으므로 전 기준이다.
   */
  no?: number
}

/** 이보다 긴 파일은 가운데를 통째로 «바뀜»으로 묶는다 — 표에 다 담기지도 않는다. */
const LCS_LINE_CAP = 3_000

/**
 * 두 파일을 줄 단위로 견준다.
 *
 * **인덱스로 견주지 않는다.** 앞에서 한 줄만 지워도 뒤가 통째로 밀려서, 인덱스
 * 비교는 그 뒤 전부를 «바뀜»이라고 말한다. 실제로는 한 줄만 바뀌었는데.
 *
 * 최장 공통 부분수열(LCS)로 «그대로인 줄»을 먼저 붙잡아 두고 나머지만 추가·삭제로
 * 가른다. 앞뒤로 똑같은 부분은 미리 잘라내므로, 흔한 «가운데 몇 줄 수정»은
 * 표를 거의 만들지 않는다.
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split('\n')
  const b = after.split('\n')

  // 앞뒤로 같은 부분은 견줄 필요가 없다 — 대개 이것만으로 문제가 작아진다
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++

  const midA = a.slice(head, a.length - tail)
  const midB = b.slice(head, b.length - tail)

  const out: DiffLine[] = []
  // 앞머리는 두 파일에서 줄 번호가 같다
  for (let i = 0; i < head; i++) out.push({ kind: 'same', text: a[i], no: i + 1 })

  if (midA.length * midB.length > LCS_LINE_CAP * LCS_LINE_CAP) {
    // 너무 크면 정확한 정렬을 포기한다. 거짓으로 «같다»고 하느니 «다 바뀌었다»고 한다.
    midA.forEach((t, i) => out.push({ kind: 'del', text: t, no: head + i + 1 }))
    midB.forEach((t, i) => out.push({ kind: 'add', text: t, no: head + i + 1 }))
  } else {
    // LCS 길이표 — lcs[i][j] = midA[i..] 와 midB[j..] 의 최장 공통 길이
    const lcs: number[][] = Array.from({ length: midA.length + 1 }, () => new Array(midB.length + 1).fill(0))
    for (let i = midA.length - 1; i >= 0; i--) {
      for (let j = midB.length - 1; j >= 0; j--) {
        lcs[i][j] = midA[i] === midB[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
      }
    }
    let i = 0
    let j = 0
    while (i < midA.length && j < midB.length) {
      if (midA[i] === midB[j]) {
        out.push({ kind: 'same', text: midA[i], no: head + j + 1 })
        i++; j++
      } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
        out.push({ kind: 'del', text: midA[i], no: head + i + 1 })
        i++
      } else {
        out.push({ kind: 'add', text: midB[j], no: head + j + 1 })
        j++
      }
    }
    while (i < midA.length) { out.push({ kind: 'del', text: midA[i], no: head + i + 1 }); i++ }
    while (j < midB.length) { out.push({ kind: 'add', text: midB[j], no: head + j + 1 }); j++ }
  }

  // 꼬리는 «고친 뒤» 기준으로 번호를 매긴다 — 앞에서 줄이 늘거나 줄었으면 어긋난다
  for (let k = 0; k < tail; k++) {
    out.push({ kind: 'same', text: a[a.length - tail + k], no: b.length - tail + k + 1 })
  }
  return out
}

/**
 * 파일을 통째로 다시 쓰는 변경이 **원래 있던 줄을 얼마나 지우는가** — 지워지는 줄 수와 원래의 줄 수(빈 줄은 세지 않는다).
 *
 * 작은 모델은 테스트를 «추가» 하라는 말에 테스트 파일을 통째로 다시 써서 원래 있던 시험 여섯 개를 지웠다(2026-11-20).
 * 전체 쓰기(`propose_edit`)는 본 것만 다시 적으므로, 안 적은 줄은 전부 삭제가 된다. 부르는 쪽이 이 수로 돌려보낼지 정한다.
 */
export function rewriteLoss(before: string, after: string): { removed: number; total: number } {
  const kept = new Map<string, number>()
  for (const l of after.split('\n')) {
    const t = l.trim()
    if (t) kept.set(t, (kept.get(t) ?? 0) + 1)
  }
  let removed = 0
  let total = 0
  for (const l of before.split('\n')) {
    const t = l.trim()
    if (!t) continue
    total++
    const left = kept.get(t) ?? 0
    if (left > 0) kept.set(t, left - 1)
    else removed++
  }
  return { removed, total }
}

/** 전체 쓰기가 «너무 많이 지우는가» — 원래 열두 줄이 넘는 파일에서 여덟 줄 넘게, 그리고 3분의 1 넘게 지울 때. */
export function destructiveRewrite(before: string, after: string): { removed: number; total: number } | null {
  const loss = rewriteLoss(before, after)
  return loss.total >= 12 && loss.removed > 8 && loss.removed > loss.total / 3 ? loss : null
}
