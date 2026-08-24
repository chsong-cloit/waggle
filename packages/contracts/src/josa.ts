/**
 * 조사 선택 — 앞 글자의 받침에 따라 «이/가» · «은/는» · «을/를» · «이라는/라는» 이 갈린다.
 *
 * **문구를 만드는 곳에서 조사를 손으로 고르지 않는다.** 이름이 값으로 들어오는 문장
 * (「«온보딩»이라는 에픽이 없습니다」)에서 조사가 틀리면 읽는 사람은 그 문장을
 * 기계가 뱉은 것으로 읽는다. 사람에게 말하는 화면이라면 이건 사소하지 않다.
 */

/** 받침이 있는가. 한글이 아니면(숫자·영문) 소리로 판정한다. */
export function hasFinalConsonant(word: string): boolean {
  const ch = word.trim().slice(-1)
  if (!ch) return false

  const code = ch.charCodeAt(0)
  // 한글 음절 — 종성 인덱스가 0이 아니면 받침이 있다
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0

  // 숫자 — 읽는 소리의 받침을 따른다 (0 영, 1 일, 3 삼, 6 육, 7 칠, 8 팔이 받침 있음)
  if (ch >= '0' && ch <= '9') return '0136780'.includes(ch)

  // 영문 — 받침처럼 읽히는 자음으로 끝나는 글자
  const lower = ch.toLowerCase()
  if (lower >= 'a' && lower <= 'z') return 'lmnrbcdgkpqt'.includes(lower)

  return false
}

/** 받침이 ㄹ 인가 — 「으로/로」만 이 예외를 탄다(«할 일로», «으로»가 아니다). */
function endsWithRieul(word: string): boolean {
  const ch = word.trim().slice(-1)
  const code = ch.charCodeAt(0)
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 === 8
  return ch.toLowerCase() === 'l'
}

/** 「이/가」 · 「은/는」 · 「을/를」 · 「과/와」 · 「으로/로」 · 「이라는/라는」 */
export function josa(word: string, pair: '이/가' | '은/는' | '을/를' | '과/와' | '으로/로' | '이라는/라는'): string {
  const [withFinal, withoutFinal] = pair.split('/')
  if (pair === '으로/로' && endsWithRieul(word)) return withoutFinal
  return hasFinalConsonant(word) ? withFinal : withoutFinal
}

/** 낱말 + 조사를 붙여 돌려준다 — `withJosa('온보딩', '이/가')` → `온보딩이` */
export function withJosa(word: string, pair: Parameters<typeof josa>[1]): string {
  return word + josa(word, pair)
}
