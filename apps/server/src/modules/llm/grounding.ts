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
  /**
   * 렌더할 때 절 길이 상한(`SECTION_BUDGET`)을 두지 않는다 — **펼친 절**.
   *
   * 모델이 「본문을 봐야 한다」고 해서 펼친 절을 다시 1,200자로 자르면, 펼치기 예산
   * (`DOC_EXPAND_CHARS`)은 16,000자라고 적혀 있는데 실제로는 절마다 앞머리만 간다.
   * 예산은 펼치는 쪽(`expandDocs`)이 이미 쟀다.
   */
  whole?: boolean
}

/** 사용자가 그 자리에서 적어 준 지시 — **이것도 근거다.** */
export const USER_INPUT_KIND = 'user_input'

/**
 * 그림 근거 — 모델이 **실제로 본 이미지**.
 *
 * 이 제품의 불변식은 「근거 없는 AI 산출물은 없다」이고, 그림도 예외가 아니다.
 * 그림을 보고 답했으면 그 그림이 근거 목록에 있어야 한다 — 없으면 나중에
 * 「무엇을 보고 이렇게 판단했나」를 되짚을 때 글만 남고 그림은 사라진다.
 */
export const IMAGE_KIND = 'image'

/**
 * 첨부 그림 한 장을 근거 절로 만든다.
 *
 * 본문에 그림 자체는 못 넣으므로 **이름과 형식만** 적는다. 모델은 이 번호를 인용하고,
 * 사람은 되짚기에서 그 첨부를 열어 같은 그림을 본다.
 */
export function imageSection(
  attachmentId: string,
  filename: string,
  mimeType: string,
  sha256: string | null,
): Section {
  return {
    kind: IMAGE_KIND,
    docId: imageGroundRef(attachmentId, sha256),
    docTitle: `그림 · ${filename}`,
    snapshotId: attachmentId,
    anchor: 'image',
    heading: '첨부 이미지',
    body: `${filename} (${mimeType}) — 이 대화에 함께 실린 그림입니다. 그림에서 실제로 보이는 것만 쓰세요.`,
  }
}

/**
 * `image` 근거의 refId 표기 — «첨부 id + 내용 해시».
 *
 * 첨부 id 만 적으면 **첨부를 지우는 순간 근거가 죽는다.** 그런데 근거는 「그때 이 그림을
 * 봤다」는 기록이므로, 원본을 지웠다고 해서 사라지면 안 된다(A-12).
 *
 * 첨부 파일은 T6 이후 **내용 해시가 이름인 파일**로 저장된다. 해시를 함께 적어 두면
 * 첨부 행이 없어져도 파일에서 같은 그림을 다시 꺼낼 수 있다 — 문서 근거가 편집 중
 * 본문 대신 **승인 스냅샷**을 가리키는 것과 같은 이유다.
 *
 * 둘 다 적는 이유: 첨부가 살아 있으면 「원본 첨부 열기」로 이슈까지 갈 수 있어야 하고,
 * 죽었으면 그림만이라도 나와야 한다.
 */
export function imageGroundRef(attachmentId: string, sha256: string | null): string {
  return sha256 ? `${attachmentId}#${sha256}` : attachmentId
}

/** 표기 해석. 해시가 없는 옛 근거(첨부 id 단독)도 읽을 수 있게 둔다. */
export function parseImageGroundRef(refId: string): { attachmentId: string; sha256: string | null } {
  const i = refId.indexOf('#')
  if (i <= 0) return { attachmentId: refId, sha256: null }
  return { attachmentId: refId.slice(0, i), sha256: refId.slice(i + 1) }
}

/**
 * 첨부 **요약** 근거 — 「원문이 아니라 요약을 읽고 썼다」.
 *
 * `image` 와 무엇이 다른가: `image` 는 모델이 **그 그림을 실제로 봤다**는 기록이고,
 * 이쪽은 **요약만 봤다**는 기록이다. 둘을 한 종류로 묶으면 되짚기에서 「그림을 보고
 * 판단했다」와 「요약을 읽고 판단했다」가 같은 칩이 되고, 그 둘은 믿을 만한 정도가 다르다.
 *
 * 표기는 `image` 와 같은 `첨부id#해시` 다 — 첨부를 지워도 되짚을 수 있어야 하는 이유가
 * 같고, 읽는 쪽(`parseImageGroundRef`)도 하나여야 한다.
 */
export const ATTACHMENT_KIND = 'attachment'

/**
 * 첨부 한 건을 «요약 절» 로 만든다.
 *
 * 본문에 원문은 없다 — **그것이 요점이다.** 이름·형식·크기와 요약만 적고, 원문이
 * 실려 있지 않다는 사실을 절 안에 적어 둔다. 모델이 「파일을 봤다」고 믿고 숫자를
 * 지어내는 것을 막는 문장이다.
 */
export function attachmentSection(a: {
  id: string
  filename: string
  mimeType: string
  bytes: number
  sha256: string | null
  summary: string | null
  summaryState: string | null
  /** 이 턴에 **원문까지 실었는가**. 실었으면 절이 그렇게 말해야 한다 — 아니면 절이 거짓말을 한다. */
  expanded?: boolean
  /**
   * 모델이 이 첨부를 **지목할 때 쓰는 이름**(`A1`). 펼치기를 받는 자리에서만 붙인다.
   *
   * 근거 번호(`[1]`)를 그대로 쓰지 않는 이유: 근거 목록에는 문서 절·이슈·요청이 섞여
   * 있고 번호는 그 사이에서 밀린다. 「[7]을 펼쳐 줘」를 받으면 우리가 펼치는 것과
   * 모델이 가리킨 것이 어긋나는데, 그 어긋남은 아무 데도 티가 나지 않는다.
   */
  label?: string
}): Section {
  const size = a.bytes >= 1024 ? `${Math.round(a.bytes / 1024)}KB` : `${a.bytes}B`
  const head = `${a.label ? `[${a.label}] ` : ''}${a.filename} (${a.mimeType} · ${size})`
  const body =
    a.summaryState === 'ready' && a.summary
      ? `${head}\n요약(원문이 아니라 요약입니다):\n${a.summary}`
      : `${head}\n${summaryMiss(a.summaryState, a.summary)}`
  return {
    kind: ATTACHMENT_KIND,
    docId: imageGroundRef(a.id, a.sha256),
    docTitle: `첨부 · ${a.filename}`,
    snapshotId: a.id,
    anchor: 'attachment',
    heading: '첨부 요약',
    body: `${body}\n${a.expanded ? '이 턴에는 원문도 함께 실렸습니다.' : '원문은 이 자리에 실려 있지 않습니다.'}`,
  }
}

/**
 * 요약이 없을 때 **그 사실을 적는다.**
 *
 * 빈 자리로 두면 모델은 「내용이 없는 파일」로 읽는다. 아직 못 읽었는지, 읽을 수 없는
 * 형식인지, 읽다 실패했는지는 답의 신뢰도를 다르게 만드는 정보다.
 */
function summaryMiss(state: string | null, reason: string | null): string {
  if (state === 'pending') return '아직 읽는 중이라 요약이 없습니다 — 내용은 모른다고 보고 답하세요.'
  // 「못 읽는 형식」과 「열었지만 글자가 없음」을 한 문장으로 뭉치지 않는다 — 사유를 그대로 싣는다.
  if (state === 'unsupported') return `${reason || '내용을 읽을 수 없는 형식입니다.'} 이름만 알 수 있습니다.`
  if (state === 'failed') return `읽다가 실패했습니다${reason ? ` (${reason})` : ''} — 내용은 모른다고 보고 답하세요.`
  return '요약이 없습니다 — 내용은 모른다고 보고 답하세요.'
}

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
 * 팀 문서 **요약** 근거 — 「본문이 아니라 목록 한 줄(요약)을 읽고 썼다」.
 *
 * 맥락 선별(`doc-context.ts`)은 요청과 안 맞는 문서를 본문 대신 한 줄 요약으로 싣는다.
 * 모델이 그 줄을 인용하면 근거는 «문서 절» 이 아니라 «문서 요약» 이어야 한다 — 둘은 믿을
 * 만한 정도가 다르고(첨부의 `image` 와 `attachment` 를 가르는 것과 같은 이유), 되짚기에서
 * 「본문의 어느 문단」 으로 착지시키면 거짓말이 된다.
 *
 * refId 는 **승인본 id** 다 — 문서를 고쳐도 그때 읽은 요약으로 되짚는다(A-8).
 */
export const DOC_SUMMARY_KIND = 'doc_summary'

/** 목록 한 줄을 근거 절로. `label`(`D3`)을 절 제목에 박아 두면 목록이 곧 근거다. */
export function docSummarySection(d: { docId: string; title: string; snapshotId: string; line: string; label: string }): Section {
  return {
    kind: DOC_SUMMARY_KIND,
    docId: d.docId,
    docTitle: d.title,
    snapshotId: d.snapshotId,
    anchor: 'summary',
    heading: `${d.label} 요약`,
    body: d.line,
  }
}

/** 이슈 한 건을 근거 절로 쓸 때의 종류. 되짚을 곳은 문서가 아니라 그 이슈다. */
export const ISSUE_KIND = 'issue'

/**
 * 이슈(또는 에픽) 한 건을 «절» 하나로 만든다.
 *
 * 하위 이슈를 쪼갤 때 가장 확실한 근거는 **그 이슈 본문**이다 — 설명과 완료 조건에
 * 적힌 말이 곧 나눌 대상이다. 문서만 근거로 치면, 문서가 없는 팀에서는 이슈를
 * 아무리 잘 써 놔도 «근거 없음»으로 떨어진다.
 *
 * 본문이 빈 이슈는 여기 넣지 않는다 — 제목뿐인 절은 근거가 아니라 제목의 되풀이다.
 */
export function issueSection(issueId: string, title: string, body: string): Section {
  return {
    kind: ISSUE_KIND,
    docId: issueId,
    docTitle: title,
    snapshotId: issueId,
    anchor: 'issue',
    heading: '내용',
    body: body.trim(),
  }
}

/**
 * 저장소의 코드 한 자리를 근거 절로 쓸 때의 종류 — «코드에 묻기» (R-140).
 * 코딩 세션의 `symbol`(사람 컴퓨터의 작업 폴더에서 찾은 것)과 다르다: 이쪽은 **호스트의 기본 브랜치**에서 읽었다.
 */
export const REPO_CODE_KIND = 'repo_code'

/**
 * 저장소에서 읽은 코드 한 자리를 «절» 하나로 만든다.
 *
 * 되짚을 곳은 호스트의 그 파일이다 — `url` 이 곧 가리키는 곳이고(`snapshotId` 자리에 둔다: 파일마다 달라야
 * `dedupeSections` 가 서로 다른 파일을 하나로 접지 않는다), 그때 읽은 글은 인용문으로 남는다.
 * 코드는 바뀐다 — 나중에 그 주소를 열면 다른 글일 수 있다. 그래서 인용문이 «그때 본 것» 이다.
 */
export function repoCodeSection(c: { repo: string; path: string; url: string; startLine: number; endLine: number; body: string }): Section {
  return {
    kind: REPO_CODE_KIND,
    docId: c.url,
    docTitle: `${c.repo} · ${c.path}`,
    snapshotId: c.url,
    anchor: `L${c.startLine}-L${c.endLine}`,
    heading: `${c.startLine}–${c.endLine}줄`,
    body: c.body,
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

/** 이 절 본문이 프롬프트에서 잘리는가 — 자르는 쪽(`clipSection`)과 세는 쪽이 같은 판정을 쓴다. */
export function sectionClipped(body: string, limit = SECTION_BUDGET): boolean {
  return body.trim().length > limit
}

/**
 * 절 본문을 프롬프트에 실을 길이로 — **잘랐으면 잘랐다고 적는다.**
 *
 * 예전에는 조용히 1,200자에서 끊었다. 모델은 절 끝까지 봤다고 믿고 「이 절에는 그런 내용이
 * 없다」고 답했고, 기록에는 「고정 — 절 전부」로 남았다. 둘 다 사실이 아니었다.
 */
export function clipSection(body: string, limit = SECTION_BUDGET): string {
  const text = body.trim()
  if (text.length <= limit) return text
  return `${text.slice(0, limit).trimEnd()}\n…(이 절은 앞 ${limit.toLocaleString('en-US')}자만 실었습니다 — 전체 ${text.length.toLocaleString('en-US')}자)`
}

/** 절 목록 → 번호 붙은 프롬프트 블록. 1-based — 모델이 0-based 를 자주 틀린다. */
export function renderSections(sections: Section[]): string {
  return sections
    .map((s, i) => `[${i + 1}] ${s.docTitle} §${s.heading}\n${s.whole ? s.body.trim() : clipSection(s.body)}`)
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
 * 근거 규칙 — **자유 글로 답을 받는 자리**(문서 세션)의 것. `CITE_RULE` 의 첫 문장과 같다.
 *
 * `cites` 문장을 뺀 이유: 그 자리의 답에는 `cites` 칸이 없다(형식을 못박지 않는다 — 근거는 실은 절 전부다).
 * 규칙을 글자 그대로 따르는 모델은 칸이 없으니 **본문에** `cites: [3]` 을 적었다 — 사람이 읽는 답 끝에 그 줄이 남는다.
 */
export const GROUND_RULE = CITE_RULE.split('\n')[0]!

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
  return cites.map((s) => {
    // 사용자 입력은 되짚을 문서가 없다 — 적힌 자리(에픽·이슈)를 가리키고 원문을 그대로 싣는다
    if (s.kind === USER_INPUT_KIND) {
      return { kind: USER_INPUT_KIND, refId: s.docId, quote: s.body.slice(0, QUOTE_LEN).trim() }
    }
    // 이슈 절의 되짚을 곳은 그 이슈다. `resolveGround` 의 `issue` 갈래가 키·제목을 찾아 준다.
    if (s.kind === ISSUE_KIND) {
      return { kind: ISSUE_KIND, refId: s.docId, quote: s.body.slice(0, QUOTE_LEN).trim() || s.docTitle }
    }
    // 그림의 되짚을 곳은 그 첨부다 — 되짚기 화면이 같은 그림을 다시 연다.
    if (s.kind === IMAGE_KIND) {
      return { kind: IMAGE_KIND, refId: s.docId, quote: s.docTitle }
    }
    // 문서 요약 — 되짚을 곳은 그 승인본이다(문단이 아니라 문서 단위).
    if (s.kind === DOC_SUMMARY_KIND) {
      return { kind: DOC_SUMMARY_KIND, refId: s.snapshotId, quote: s.body.slice(0, QUOTE_LEN).trim() || s.docTitle }
    }
    // 요약 절의 되짚을 곳도 그 첨부다. 다만 인용문은 «읽은 요약» 이어야 한다 —
    // 제목만 남기면 되짚기에서 「무엇을 읽고 썼나」가 파일 이름으로 줄어든다.
    if (s.kind === ATTACHMENT_KIND) {
      return { kind: ATTACHMENT_KIND, refId: s.docId, quote: s.body.slice(0, QUOTE_LEN).trim() || s.docTitle }
    }
    // 저장소 코드 — 되짚을 곳은 호스트의 그 파일(주소)이고, 인용문이 그때 읽은 글이다.
    if (s.kind === REPO_CODE_KIND) {
      return { kind: REPO_CODE_KIND, refId: `${s.docId}#${s.anchor}`, quote: s.body.slice(0, QUOTE_LEN).trim() || s.docTitle }
    }
    return {
      kind: 'doc_section',
      refId: docSectionRef(s.snapshotId, s.anchor),
      quote: s.body.slice(0, QUOTE_LEN).trim() || s.heading,
    }
  })
}

/**
 * 근거 칩에 적을 **사람 말**.
 *
 * 저장된 근거 행이 들고 있는 것은 `스냅샷#앵커` 같은 기계 주소다. 그대로 화면에 내면
 * 칩에 ULID 가 찍히고, 「어느 팀 문서 어느 문단에서 왔나」(R-16)를 알려면 되짚기까지
 * 가야 한다 — 근거를 그 자리에서 확인하라고 만든 칩이 확인을 미루는 셈이다.
 * 절을 아직 손에 들고 있는 자리에서 이름을 같이 실어 보낸다.
 */
export function groundLabel(s: Section): string {
  if (s.kind === USER_INPUT_KIND) return '내가 적은 내용'
  if (s.kind === ISSUE_KIND || s.kind === IMAGE_KIND || s.kind === ATTACHMENT_KIND) return s.docTitle
  if (s.kind === DOC_SUMMARY_KIND) return `${s.docTitle} · 요약`
  if (s.kind === REPO_CODE_KIND) return `${s.docTitle}:${s.anchor.replace(/^L(\d+)-L\d+$/, '$1')}`
  return s.heading ? `${s.docTitle} § ${s.heading}` : s.docTitle
}

/**
 * 저장된 근거 행에 이름을 붙여 화면으로 내보낸다.
 *
 * 짝은 `toGrounds` 가 만드는 그 키로 맞춘다 — 순서에 기대면 근거가 접힌(중복 제거된)
 * 자리에서 이름이 한 칸씩 밀린다.
 */
export function withLabels<T extends { kind: string; refId: string }>(
  saved: readonly T[],
  cites: readonly Section[],
): Array<T & { label: string }> {
  const keyOf = (g: { kind: string; refId: string }) => `${g.kind}:${g.refId}`
  const byKey = new Map(cites.map((sec) => [keyOf(toGrounds([sec])[0]!), sec]))
  return saved.map((g) => {
    const sec = byKey.get(keyOf(g))
    return { ...g, label: sec ? groundLabel(sec) : g.refId }
  })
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

/**
 * 팀에 내놓은 상태 — 누구나 열어 본다(`DocService.mine` 이 막지 않는 상태).
 * 승인 절차가 있던 때에는 «검토 중» 도 여기 들었다. 이제 문서는 개인 문서 아니면 팀 문서다.
 */
export const SHARED_DOC_STATES = ['team'] as const

/**
 * **보는 사람에게 보이는 문서** — 팀에 내놓은 것 + 내가 쓴 것.
 *
 * 예전에는 이 선이 세 벌이었다: 목록(`state ≠ personal` 또는 내 것) · 상세(`mine`) · 검색
 * (`team·review` 또는 내 개인 문서). 지금 상태 셋에서는 결과가 같지만, 상태가 하나 늘면
 * 세 자리가 서로 다른 답을 낸다 — 목록에는 나오는데 열면 「사라졌습니다」인 문서가 생긴다.
 * 목록·상세·검색·바깥 도구가 전부 이 둘(조건식 · 판정)을 쓴다. 둘은 같은 선이다.
 */
export function visibleDocWhere(userId: string): { OR: Array<Record<string, unknown>> } {
  return { OR: [{ state: { in: [...SHARED_DOC_STATES] } }, { authorId: userId }] }
}

/** `visibleDocWhere` 의 판정 — 행 하나를 이미 들고 있을 때. */
export function canSeeDoc(doc: { state: string; authorId: string }, userId?: string): boolean {
  return (SHARED_DOC_STATES as readonly string[]).includes(doc.state) || (!!userId && doc.authorId === userId)
}

/**
 * **팀에 나온 문서** — 팀 문서이고, AI 가 읽을 게시본(스냅샷)이 서 있는 것.
 *
 * 팀 문서는 올리거나 저장할 때마다 게시본이 선다(`DocService.publish`) — 그래서 팀 문서면 게시본이 있다.
 * 그래도 조건에 게시본을 함께 건다: AI 맥락·검색·근거가 읽는 것은 문서 행이 아니라 스냅샷이고,
 * 스냅샷 없는 행이 범위에 들면 「실렸다는데 본문이 없는」 문서가 된다(A-8 — 적재는 스냅샷만 본다).
 *
 * 조건은 이 한 곳에만 둔다 — 쓰는 쪽은 전부 이걸 가져다 쓴다. `state: 'team'` 을 따로 적지 말 것.
 */
export const PUBLISHED_DOC_WHERE = {
  state: { in: [...SHARED_DOC_STATES] },
  currentSnapshotId: { not: null },
}

/**
 * AI 가 읽는 **문서의 범위** — 이 에픽의 승인본 + 전체 공통(에픽 없는) 승인본. A-9 그대로다.
 *
 * 예전에는 «승인된 팀 문서 **전부**»였다 — 다른 에픽의 문서까지 실렸다. 그래서 다른 팀이
 * 문서 하나를 승인하는 순간 **모든 에픽**의 프롬프트가 함께 커졌고, 창을 넘으면 같이 멈췄다.
 * 에픽 없는 자리(에픽에 안 묶인 이슈 등)에서는 전체 공통만 본다.
 *
 * 따로 뽑아 둔 이유: 문서의 «첨부 요약»을 싣는 쪽(`AttachmentDigestService`)도 같은
 * 범위를 봐야 한다. 조건을 두 벌로 두면 「문서는 실리는데 그 문서의 첨부는 안 실리는」
 * 에픽이 생기고, 그 차이는 화면에서 설명되지 않는다.
 */
export function docScopeWhere(epicId: string | null): Record<string, unknown> {
  return epicId
    ? { ...PUBLISHED_DOC_WHERE, OR: [{ epicId }, { epicId: null }] }
    : { ...PUBLISHED_DOC_WHERE, epicId: null }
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
  /** 그림 근거 — 되짚기에서 같은 그림을 다시 열 수 있게. */
  attachmentId?: string
  attachmentName?: string
  attachmentMime?: string
  /** 그림 근거의 내용 해시. 첨부가 지워져도 이것으로 파일을 꺼낸다. */
  imageSha?: string
  /**
   * 원본 첨부는 지워졌고 **보관된 그림만** 남았다.
   *
   * 화면이 이것을 알아야 「원본 첨부 열기」를 내밀지 않는다 — 눌러도 갈 곳이 없다.
   */
  attachmentGone?: boolean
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

  if (g.kind === DOC_SUMMARY_KIND) {
    const snapshot = await prisma.docSnapshot.findUnique({
      where: { id: g.refId },
      select: { id: true, summary: true, body: true, doc: { select: { id: true, title: true } } },
    })
    if (!snapshot) return { ...g, gone: true }
    return {
      ...g,
      docId: snapshot.doc.id,
      docTitle: snapshot.doc.title,
      snapshotId: snapshot.id,
      anchor: null,
      heading: '요약',
      // 그때 모델이 읽은 것은 인용문(목록 한 줄)이다. 요약이 없던 판이면 본문 머리를 보여 준다.
      body: snapshot.summary ?? snapshot.body.slice(0, SECTION_BUDGET),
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

  // 그림 근거와 요약 근거는 **같은 표기**(`첨부id#해시`)를 쓴다 — 해석기도 하나다.
  if (g.kind === IMAGE_KIND || g.kind === ATTACHMENT_KIND) {
    const { attachmentId, sha256 } = parseImageGroundRef(g.refId)
    const attachment = await prisma.attachment.findUnique({
      where: { id: attachmentId },
      // 이슈 «키»까지 함께 준다 — 화면은 `#/issue?key=…` 로만 이슈를 연다.
      // id 만 주면 「원본이 붙은 이슈 열기」가 빈 이슈 화면으로 떨어졌다.
      select: { id: true, filename: true, mimeType: true, issueId: true, sha256: true, issue: { select: { key: true } } },
    })

    if (attachment) {
      return {
        ...g,
        attachmentId: attachment.id,
        attachmentName: attachment.filename,
        attachmentMime: attachment.mimeType,
        imageSha: attachment.sha256 ?? sha256 ?? undefined,
        issueId: attachment.issueId ?? undefined,
        issueKey: attachment.issue?.key ?? undefined,
      }
    }

    // 첨부가 지워졌어도 근거 칩을 지우지 않는다 — 「그때 이 그림을 봤다」는 사실은 남는다.
    // 해시가 있으면 파일이 남아 있으므로 그림 자체를 계속 보여 줄 수 있다. 해시가 없는
    // 옛 근거만 «사라짐»이다.
    if (!sha256) return { ...g, gone: true }
    return {
      ...g,
      attachmentGone: true,
      imageSha: sha256,
      // 이름은 근거를 만들 때 quote 에 넣어 뒀다 — 첨부 행이 없어도 「무엇이었는지」는 남는다.
      attachmentName: g.quote.replace(/^그림 · /, '') || '이름 없는 그림',
    }
  }

  return { ...g }
}
