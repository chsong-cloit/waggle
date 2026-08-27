/**
 * 되뱉기 판정 — «AI 가 낸 문장이 사실은 내가 방금 적어 준 문장인가».
 *
 * 팀 문서가 0건인 에픽에서 근거 목록은 «내가 적은 내용» 한 줄뿐이다. 거기에
 * 「목록에 없는 내용은 지어내지 마세요」(`CITE_RULE`)까지 겹치면, 규칙을 **가장
 * 충실히 지키는 답이 곧 그 한 줄의 되풀이**가 된다. 실제로 목표·범위·완료 조건
 * 세 칸에 같은 문장이 어미만 바뀐 채 앉았고, 근거 칩까지 정상으로 보여서 사용자는
 * 그것이 실패인 줄도 몰랐다.
 *
 * 그래서 프롬프트로 부탁하지 않고 **받은 뒤에 떨어뜨린다** — 인용을 응답 구조로
 * 강제하는 `grounding` 과 같은 자리다. 남겨 두는 쪽보다 버리는 쪽이 낫다:
 * 되뱉은 초안은 «넣기»를 누르는 순간 **자기 문장을 자기 에픽에 옮겨 적은 것**이
 * 되고, 그 뒤로는 AI 가 쓴 것과 구분되지 않는다.
 */

/** 조사·문장부호·띄어쓰기 차이로 다른 문장처럼 보이지 않게 한다. */
function normalize(s: string): string {
  return s.normalize('NFC').toLowerCase().replace(/[^0-9a-z가-힣ㄱ-ㆎ]/g, '')
}

/** 글자 2-gram — 어미만 바꾼 문장을 잡으려면 단어가 아니라 글자여야 한다. */
function bigrams(s: string): Set<string> {
  const out = new Set<string>()
  for (let i = 0; i + 1 < s.length; i++) out.add(s.slice(i, i + 2))
  return out
}

/**
 * 자카드 임계 — 실제 문장으로 재고 정했다.
 *
 * 신고된 되뱉기(「…개선하고 …고도화합니다」 → 「…개선되고 …고도화되어야 한다」)는
 * 0.50 이다. 반대로 진짜로 다른 두 칸 — 「검색이 0.5초로 줄어든다」와 「색인을 바꾼다,
 * 범위 밖은 결과 화면」 — 은 0.03, 지시문과 그 지시문에서 제대로 뽑아낸 목표는 0.16 이다.
 * 0.45 는 그 사이에서 양쪽 모두에 3배 가까운 여유를 남기는 자리다.
 */
const SIMILAR = 0.45

/** 한쪽이 다른 쪽에 통째로 들어갔다고 볼 길이 비율. 긴 글에 박힌 짧은 조각은 안 센다. */
const CONTAIN = 0.6

/** 이보다 짧으면 판정하지 않는다 — 짧은 문장은 우연히도 닮는다. */
const MIN_LEN = 12

/** 두 문장이 «사실상 같은 문장»인가. */
export function tooSimilar(a: string, b: string): boolean {
  const x = normalize(a)
  const y = normalize(b)
  if (x.length < MIN_LEN || y.length < MIN_LEN) return false

  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  if (long.includes(short) && short.length / long.length >= CONTAIN) return true

  const A = bigrams(x)
  const B = bigrams(y)
  let hit = 0
  for (const g of A) if (B.has(g)) hit++
  const union = A.size + B.size - hit
  return union > 0 && hit / union >= SIMILAR
}

/**
 * 지시문 되뱉기 — 통째로도 보고 **줄 단위로도** 본다.
 *
 * 입력칸이 «무엇이 문제인가 / 무엇을 바꾸려는가 / 무엇이 되면 끝인가» 셋으로
 * 나뉜 뒤로, 되뱉기는 블록 전체가 아니라 **그중 한 줄을 그대로 옮기는** 모양으로
 * 나온다. 블록만 비교하면 세 줄 중 한 줄을 베낀 초안이 통과한다.
 */
export function echoesInstruction(text: string, instruction: string): boolean {
  const said = instruction.trim()
  if (!said) return false
  if (tooSimilar(text, said)) return true
  return segmentsOf(said).some((seg) => tooSimilar(text, seg))
}

/**
 * 지시문을 비교 단위로 쪼갠다 — 줄, 그리고 **「라벨: 」을 뗀 뒤의 알맹이**.
 *
 * 입력칸이 셋으로 나뉜 뒤 지시문은 「지금 무엇이 문제인가: …」 꼴로 온다. 라벨을
 * 달고 재면 그 글자들이 유사도를 희석시켜, 알맹이를 통째로 베낀 초안이 임계 아래로
 * 내려가 통과했다 — 실제로 신고된 세 칸 중 완료 조건 하나가 그렇게 빠져나갔다.
 */
function segmentsOf(said: string): string[] {
  const out: string[] = []
  for (const raw of said.split('\n')) {
    const line = raw.trim()
    if (line === '') continue
    out.push(line)
    const colon = line.indexOf(':')
    if (colon > 0) {
      const body = line.slice(colon + 1).trim()
      if (body !== '') out.push(body)
    }
  }
  return out
}
