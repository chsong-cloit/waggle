/**
 * 근거 — «AI 가 무엇을 읽고 이 문장을 썼나».
 *
 * 핵심은 하나다: **근거는 생성이 끝난 뒤에 추측하지 않는다.** 응답 텍스트에 문서 제목이
 * 섞였는지 보는 식의 사후 매칭은 거짓 양성(제목만 우연히 스친 문서가 근거로 붙는다)과
 * 거짓 음성(내용을 그대로 인용했는데 제목을 안 써서 근거가 0개다)을 동시에 낸다.
 * 화면에서는 둘 다 똑같이 «권위 있는 근거 칩»으로 보이므로 사용자가 구분할 수 없다.
 *
 * 그래서 절마다 번호를 미리 붙여 주고 그 번호로만 말하게 한다. 모델이 형식을 어기거나
 * 없는 번호를 지어내면 근거 없음으로 떨어뜨린다 — 인용은 프롬프트의 부탁이 아니라
 * **응답 구조**로 강제한다.
 */

import type { PrismaService } from '../../prisma.service.js'

/** 프롬프트에 싣는 절 본문 길이. 늘릴수록 컨텍스트가 커지고 인용 정확도가 떨어진다. */
const SECTION_BUDGET = 1200

/** 근거 칩에 남기는 인용문 길이 — 절 전체가 아니라 사람이 눈으로 확인할 만큼만. */
const QUOTE_LEN = 400

/** AI 가 읽을 수 있는 최소 단위 — 승인 스냅샷의 절 하나. */
export interface Section {
  docId: string
  docTitle: string
  snapshotId: string
  anchor: string
  heading: string
  body: string
  /** 없으면 `doc_section`. 사용자가 적어 준 지시는 `user_input`. */
  kind?: string
}

/** 사용자가 그 자리에서 적어 준 지시 — **이것도 근거다.** */
export const USER_INPUT_KIND = 'user_input'

/**
 * 사용자가 적은 자연어를 «절» 하나로 만든다.
 *
 * 팀 문서가 0건인 에픽은 근거가 없어 무엇을 물어도 «근거 없음»으로 떨어졌다.
 * 그런데 **사용자가 「무엇을 하려는지」 적어 주면 그 문장이 곧 근거다** — 모델이
 * 지어낸 말이 아니라 사람이 방금 쓴 말이므로, 근거 없는 산출물을 금지하는
 * A-12 를 어기지 않는다. 오히려 빈 에픽에 팀 문서만으로 답을 짜내던 쪽이
 * 동어반복(「에픽의 목표를 정의한다」)을 낳았다.
 *
 * 절 목록의 **맨 앞**에 놓아 [1]번을 받게 한다 — 모델이 가장 자주 인용하는 번호다.
 */
export function userInstructionSection(epicId: string, text: string): Section {
  return {
    kind: USER_INPUT_KIND,
    docId: epicId,
    docTitle: '내가 적은 내용',
    snapshotId: epicId,
    anchor: 'user',
    heading: '요청',
    body: text.trim(),
  }
}

/**
 * `doc_section` 근거의 refId 표기 — «스냅샷 + 절 앵커».
 *
 * 스냅샷만으로는 문서를 가리킬 뿐 문단을 가리키지 못한다. 근거 칩이 문서 이름이 아니라
 * 인용된 문단으로 착지하려면 둘 다 필요하다(R-16).
 */
export function docSectionRef(snapshotId: string, anchor: string): string {
  return `${snapshotId}#${anchor}`
}

/** 표기 해석. 앵커가 없는 옛 근거(스냅샷 id 단독)도 읽을 수 있게 둔다. */
export function parseDocSectionRef(refId: string): { snapshotId: string; anchor: string | null } {
  const i = refId.indexOf('#')
  if (i <= 0) return { snapshotId: refId, anchor: null }
  return { snapshotId: refId.slice(0, i), anchor: refId.slice(i + 1) }
}

/** 절 목록 → 번호 붙은 프롬프트 블록. 1-based — 모델이 0-based 를 자주 틀린다. */
export function renderSections(sections: Section[]): string {
  return sections
    .map((s, i) => `[${i + 1}] ${s.docTitle} §${s.heading}\n${s.body.slice(0, SECTION_BUDGET).trim()}`)
    .join('\n\n')
}

/**
 * 인용 규칙 — 절을 싣는 모든 프롬프트가 같은 문장을 쓴다.
 *
 * «팀 문서 절»이라고 못 박지 않는다 — 근거 목록에는 사용자가 적어 준 요청도 들어간다.
 */
export const CITE_RULE =
  '아래 «근거 목록»에 있는 내용만 쓰세요. 목록에 없는 내용은 지어내지 마세요.\n' +
  '근거로 삼은 번호를 cites 에 적고, 쓸 근거가 없으면 cites 를 빈 배열로 두세요.'

/**
 * ``` 울타리·앞뒤 잡담을 걷어내고 첫 JSON 값을 꺼낸다.
 *
 * 객체를 먼저 시도하고 실패하면 배열로 — 배열만 뱉는 모델과 `{"issues":[...]}` 로
 * 감싸는 모델이 둘 다 있다.
 */
export function extractJson(raw: string): unknown {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/)
  const body = fenced ? fenced[1] : raw

  // **먼저 나오는 괄호가 바깥이다.** 객체를 항상 먼저 시도하면 `[{...},{...}]` 에서
  // 첫 원소만 파싱에 성공해 «후보 1건»으로 조용히 줄어든다.
  const objAt = body.indexOf('{')
  const arrAt = body.indexOf('[')
  const arrayFirst = arrAt >= 0 && (objAt < 0 || arrAt < objAt)
  const brackets: ReadonlyArray<readonly [string, string]> = arrayFirst
    ? [['[', ']'], ['{', '}']]
    : [['{', '}'], ['[', ']']]

  for (const [open, close] of brackets) {
    const start = body.indexOf(open)
    const end = body.lastIndexOf(close)
    if (start < 0 || end <= start) continue
    try {
      return JSON.parse(body.slice(start, end + 1))
    } catch {
      // 다음 괄호 종류로 — 바깥 괄호를 잘못 집은 경우다
    }
  }
  return null
}

/**
 * 모델이 말한 번호 → 실제 절.
 *
 * 준 번호 밖은 버린다. 모델이 [7] 을 지어내도 없는 근거가 붙지 않는다.
 */
export function resolveCites(raw: unknown, sections: Section[]): Section[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<number>()
  const out: Section[] = []
  for (const v of raw) {
    const n = typeof v === 'number' ? v : Number.parseInt(String(v), 10)
    if (!Number.isInteger(n) || n < 1 || n > sections.length || seen.has(n)) continue
    seen.add(n)
    out.push(sections[n - 1])
  }
  return out
}

/** 절 → Provenance 입력. quote 는 문서명이 아니라 **인용된 문단**이다. */
export function toGrounds(cites: Section[]): Array<{ kind: string; refId: string; quote: string }> {
  return cites.map((s) =>
    s.kind === USER_INPUT_KIND
      // 사용자 입력은 되짚을 문서가 없다 — 적힌 자리(에픽)를 가리키고 원문을 그대로 싣는다
      ? { kind: USER_INPUT_KIND, refId: s.docId, quote: s.body.slice(0, QUOTE_LEN).trim() }
      : {
          kind: 'doc_section',
          refId: docSectionRef(s.snapshotId, s.anchor),
          quote: s.body.slice(0, QUOTE_LEN).trim() || s.heading,
        },
  )
}

/** 여러 후보가 같은 절을 인용할 때 근거 행이 중복되지 않게 접는다. */
export function dedupeSections(cites: Section[]): Section[] {
  const seen = new Set<string>()
  return cites.filter((s) => {
    const key = docSectionRef(s.snapshotId, s.anchor)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** 화면에 실리는 근거 한 건 — 저장된 Provenance + 되짚은 원문. */
export interface ResolvedGround {
  id: string
  kind: string
  refId: string
  quote: string
  /** 가리키던 대상이 사라졌다. 칩을 지우지 않고 «사라짐»으로 표시하기 위한 것. */
  gone?: boolean
  docId?: string
  docTitle?: string
  snapshotId?: string
  anchor?: string | null
  heading?: string | null
  body?: string | null
  issueId?: string
  issueKey?: string
  issueTitle?: string
}

/**
 * 근거 → 인용 원문.
 *
 * **해석기는 여기 하나뿐이다.** 예전에는 화면마다 refId 를 다르게 읽었다 — 한쪽은
 * 스냅샷 id 로, 다른 쪽은 절 앵커로. 저장하는 쪽이 하나면 읽는 쪽도 하나여야 한다.
 */
export async function resolveGround(
  prisma: PrismaService,
  g: { id: string; kind: string; refId: string; quote: string },
): Promise<ResolvedGround> {
  if (g.kind === 'doc_section') {
    const { snapshotId, anchor } = parseDocSectionRef(g.refId)
    const snapshot = await prisma.docSnapshot.findUnique({
      where: { id: snapshotId },
      include: { doc: { select: { id: true, title: true } } },
    })
    if (!snapshot) return { ...g, gone: true }

    // 앵커가 없는 옛 근거는 문단을 특정할 수 없다 — 스냅샷 머리를 보여 준다.
    const section = anchor
      ? await prisma.docSection.findFirst({ where: { snapshotId, anchor } })
      : null

    return {
      ...g,
      docId: snapshot.doc.id,
      docTitle: snapshot.doc.title,
      snapshotId: snapshot.id,
      anchor,
      heading: section?.heading ?? null,
      body: section?.body ?? snapshot.body.slice(0, SECTION_BUDGET),
    }
  }

  if (g.kind === 'issue') {
    const issue = await prisma.issue.findUnique({
      where: { id: g.refId },
      select: { id: true, key: true, title: true },
    })
    if (!issue) return { ...g, gone: true }
    return { ...g, issueId: issue.id, issueKey: issue.key, issueTitle: issue.title }
  }

  return { ...g }
}
