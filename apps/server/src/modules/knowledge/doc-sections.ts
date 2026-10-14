/**
 * 승인본을 **절로 나눈다** — 헤딩(`#` `##` `###`) 기준. 절은 근거 칩이 착지하는 단위다.
 *
 * DB 도 Nest 도 모른다 — 단위 시험(`knowledge.unit.ts`)이 그대로 부른다.
 */

export interface DocSectionPart {
  anchor: string
  heading: string
  body: string
}

/** 헤딩 줄 — `#` 1~3개 뒤에 공백. 네 개부터는 본문으로 둔다(절이 너무 잘게 갈리지 않게). */
const HEADING = /^#{1,3}\s/

/** 코드 울타리 — ``` 또는 ~~~ 셋 이상. 닫는 울타리는 같은 글자로 같은 길이 이상이어야 한다(CommonMark). */
const FENCE = /^\s{0,3}(`{3,}|~{3,})/

/**
 * 본문 → 절.
 *
 * 두 가지를 지킨다.
 *  · **코드 울타리 안의 `#` 은 헤딩이 아니다.** 셸 주석(`# 배포 전에 …`)이나 파이썬 주석이
 *    든 코드 블록이 절 경계가 되면, 코드가 반으로 갈려 두 절에 흩어지고 그 주석이 절 제목이 된다.
 *  · **본문 없이 이어진 헤딩도 절로 남긴다.** 「# 배포」 바로 아래 「## 롤백」이 오면 예전에는
 *    「배포」가 통째로 사라졌다 — 제목은 쓴 사람이 직접 적은 핵심어라 검색·선별이 그것으로 찾는다.
 *
 * 첫 헤딩 앞의 글은 「서론」 절이다. 빈 줄뿐이면 절을 만들지 않는다.
 */
export function decomposeSections(body: string): DocSectionPart[] {
  const sections: DocSectionPart[] = []
  let heading = '서론'
  let explicit = false // 헤딩 줄에서 온 제목인가(「서론」은 지어 붙인 것)
  let lines: string[] = []
  let fence: { char: string; len: number } | null = null

  const flush = () => {
    if (!explicit && !lines.some((l) => l.trim())) return
    sections.push({ anchor: `s${sections.length}`, heading, body: lines.join('\n') })
  }

  for (const line of body.split('\n')) {
    const f = line.match(FENCE)
    if (f) {
      const mark = f[1]!
      if (!fence) fence = { char: mark[0]!, len: mark.length }
      else if (mark[0] === fence.char && mark.length >= fence.len) fence = null
      lines.push(line)
      continue
    }
    if (!fence && HEADING.test(line)) {
      flush()
      heading = line.replace(/^#{1,3}\s+/, '').trim()
      explicit = true
      lines = []
      continue
    }
    lines.push(line)
  }
  flush()
  return sections
}
