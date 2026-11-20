/**
 * 첨부 요약의 **순수한 부분** — 모델도 DB 도 없이 결정되는 것들.
 *
 * 왜 갈라 두나
 * ────────────
 * 「이 파일을 읽을 수 있는가 · 앞부분이 어떻게 생겼나 · 모델이 펼쳐 달라고 했는가」는
 * 전부 **글자만 보면 답이 나오는 물음**이다. 서비스 안에 섞어 두면 이 판정들을
 * 시험하려고 DB 와 LLM 을 띄워야 하고, 그러면 아무도 시험하지 않게 된다.
 *
 * 여기 있는 함수는 스택 없이 도는 단위 시험이 그대로 부른다(`test/attachment-digest.unit.ts`).
 */

/** 확장자 → 스크립트가 고를 갈래. 이 표에 없으면 뽑지 않는다(닫힌 목록). */
const BY_EXT: Readonly<Record<string, ExtractKind>> = Object.freeze({
  pdf: 'pdf',
  xlsx: 'xlsx',
  xlsm: 'xlsx',
  docx: 'docx',
  pptx: 'pptx',
})

/** 형식 → 같은 갈래. 이름에 확장자가 없는 첨부(클립보드 등)를 위한 두 번째 길. */
const BY_MIME: Readonly<Record<string, ExtractKind>> = Object.freeze({
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
})

export type ExtractKind = 'pdf' | 'xlsx' | 'docx' | 'pptx'

/**
 * 옛 형식(`.doc` · `.xls` · `.hwp`)은 **일부러 없다.**
 *
 * 순수 파이썬 라이브러리로는 못 읽거나, 읽더라도 결과가 들쭉날쭉하다. 「읽었는데 반만
 * 읽은 글」을 요약하면 **틀린 요약이 확신을 갖고** 맥락에 실린다 — 못 읽었다고 말하는
 * 편이 낫다. 넣으려면 실행기 이미지에 의존성을 더하고 여기 한 줄을 더하면 된다.
 */
export function extractKindOf(filename: string, mimeType: string): ExtractKind | null {
  const ext = filename.toLowerCase().split('.').pop() ?? ''
  const byExt = BY_EXT[ext]
  if (byExt) return byExt
  return BY_MIME[(mimeType || '').split(';')[0].trim().toLowerCase()] ?? null
}

/**
 * 한 번에 맥락에 싣는 첨부 **건수** 상한.
 *
 * 요약 한 줄은 싸지만 공짜는 아니다. 첨부가 마흔 개 붙은 이슈에서 목록이 근거 번호를
 * 마흔 개 먹으면, 정작 팀 문서 절이 뒤로 밀린다. 최신 것부터 이만큼만 본다.
 */
export const DIGEST_LIST_LIMIT = 8

/**
 * 첨부를 어떻게 읽을 것인가.
 *
 * `extract` 는 **파이썬으로 열어야 글이 나오는 것**(pdf · xlsx · docx · pptx)이고,
 * `opaque` 는 그러고도 글이 아닌 것(zip · 실행 파일 …)이다. 둘을 갈라 두는 이유는
 * 사람에게 하는 말이 다르기 때문이다 — 「읽지 못합니다」와 「열었지만 글자가 없습니다」는
 * 다음에 할 일이 다르다.
 */
export type DigestKind = 'image' | 'text' | 'extract' | 'opaque'

/**
 * 글로 읽을 수 있는 형식.
 *
 * 이름이 아니라 **내용**으로도 한 번 더 거른다(`decodeText`) — `text/plain` 이라고
 * 적혀 있지만 실제로는 zip 인 파일이 있고, 그걸 그대로 요약에 실으면 깨진 글자가
 * 맥락에 들어간다.
 */
const TEXT_MIME = /^text\/|^application\/(json|xml|x-ndjson|x-yaml|yaml|csv|sql|javascript|typescript)|\+(json|xml)$/i
const TEXT_EXT = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'log', 'json', 'ndjson', 'yaml', 'yml',
  'xml', 'html', 'htm', 'sql', 'ini', 'toml', 'conf', 'py', 'js', 'ts', 'tsx', 'jsx', 'css', 'sh',
])

function extOf(filename: string): string {
  const i = filename.lastIndexOf('.')
  return i < 0 ? '' : filename.slice(i + 1).toLowerCase()
}

/**
 * 이 첨부를 어떻게 읽을 것인가.
 *
 * pdf·xlsx·zip 은 `opaque` 다. **그림처럼 다루지 않는다** — 모델에 보내면 대개 조용히
 * 무시되고, 「보냈는데 못 봤다」가 제일 나쁜 결과다(`vision.ts` 와 같은 이유).
 */
export function digestKind(mimeType: string, filename: string): DigestKind {
  const mime = (mimeType || '').split(';')[0].trim().toLowerCase()

  /**
   * **그림 형식이면 그림으로 본다** — 모델이 그리지 못하는 형식이어도.
   *
   * svg 가 그렇다. 속은 xml 이라 글로 읽히지만, 그렇게 읽으면 「이 그림에 무엇이
   * 보이나」에 태그 이름으로 답하게 된다. 그릴 수 있는지는 내용을 읽는 자리가
   * 판정하고(`isRenderableImage`), 못 그리면 **왜 못 읽었는지**를 남긴다 —
   * 「글로 우회해서 그럴듯한 요약」보다 「못 읽었다」가 낫다.
   */
  if (mime.startsWith('image/')) return 'image'
  if (TEXT_MIME.test(mime) || TEXT_EXT.has(extOf(filename))) return 'text'
  // 글은 아닌데 **열면 글이 나오는** 것 — 여는 일은 격리 실행기의 파이썬이 한다.
  if (extractKindOf(filename, mimeType)) return 'extract'
  return 'opaque'
}

/**
 * 바이트를 글자로 — **글이 아니면 null.**
 *
 * 예전 문서 세션은 올린 파일을 무조건 `toString('utf8')` 해서 앞 2000자를 맥락에 실었다.
 * png 를 올리면 깨진 글자 2000자가 프롬프트에 들어갔고, 모델은 그것을 「내용」으로 읽었다.
 * 여기서 한 번 막는다: NUL 이 섞였거나 복원 불가 문자가 많으면 글이 아니다.
 */
export function decodeText(data: Buffer): string | null {
  const head = data.subarray(0, 4096)
  if (head.includes(0)) return null
  const text = data.toString('utf8')
  const broken = (text.match(/�/g) ?? []).length
  if (broken > Math.max(4, text.length * 0.01)) return null
  return text
}

/**
 * **모델 없이 아는 사실**을 먼저 적는다 — 줄 수·칸 이름.
 *
 * 요약을 모델에게만 맡기면 「12개월치 매출입니다」 같은 문장이 나온다. 앞부분만 봤으면서
 * 전체를 말한 것이다. 숫자로 확정되는 것은 여기서 세어 적고, 모델에게는 «무엇을 담았나»
 * 만 묻는다. 그러면 요약을 읽는 쪽이 둘을 구분할 수 있다.
 */
export function fileShape(filename: string, text: string, bytes: number): string {
  const lines = text.split(/\r?\n/)
  const nonEmpty = lines.filter((l) => l.trim()).length
  // 「읽은 줄」이 아니라 **전체 줄**이다. 모델에게는 앞부분만 보여 주더라도 줄 수는
  // 파일 전체를 센 값이고, 둘을 뭉뚱그리면 요약을 읽는 쪽이 범위를 착각한다.
  const parts = [`${bytes.toLocaleString('en-US')}바이트 · 전체 ${nonEmpty}줄`]

  const ext = extOf(filename)
  if (ext === 'csv' || ext === 'tsv') {
    const sep = ext === 'tsv' ? '\t' : ','
    const header = lines.find((l) => l.trim())
    if (header) {
      const cols = header.split(sep).map((c) => c.trim().replace(/^"|"$/g, '')).filter(Boolean)
      if (cols.length > 1) parts.push(`칸 ${cols.length}개: ${cols.slice(0, 20).join(' · ')}${cols.length > 20 ? ' …' : ''}`)
    }
  }
  return parts.join('\n')
}

/** 그림 요약을 시키는 말. 「보이는 것만」을 두 번 말한다 — 한 번은 잘 안 지켜진다. */
export const IMAGE_DIGEST_PROMPT = [
  '이 그림에 **실제로 보이는 것만** 적으세요. 없는 것을 지어내지 마세요.',
  '- 무엇을 담은 그림인가 (한 줄)',
  '- 읽을 수 있는 글자는 그대로 옮기기 (오류 메시지·라벨·제목)',
  '- 표나 그래프면 축·계열·단위',
  '나중에 이 글만 읽고 「이 그림을 다시 열어 볼 필요가 있는가」를 판단하게 됩니다.',
  '6줄 이내. 인사말·설명 없이 내용만.',
].join('\n')

/** 글 첨부 요약을 시키는 말. **집계를 금지**하는 것이 요점이다 — 앞부분만 봤으므로. */
export function textDigestPrompt(filename: string, shape: string, head: string, truncated: boolean): string {
  return [
    `파일 «${filename}» 의 ${truncated ? '앞부분입니다' : '전문입니다'}.`,
    `기계가 센 것: ${shape.replace(/\n/g, ' / ')}`,
    '',
    '```',
    head,
    '```',
    '',
    '이 파일이 **무엇을 담고 있는지** 적으세요.',
    '- 무슨 자료인가 (한 줄)',
    '- 칸(열)이 있으면 각 칸이 무엇인지',
    '- 값의 모양 (기간·단위·형식)',
    truncated
      ? '- **합계·평균·건수를 말하지 마세요.** 앞부분만 봤으므로 알 수 없습니다.'
      : '- 숫자를 새로 계산하지는 마세요.',
    '6줄 이내. 인사말·설명 없이 내용만.',
  ].join('\n')
}

/* ── 목록과 펼치기 ───────────────────────────────────────────── */

/** 몇 번째 첨부의 이름 — `A1` 부터. 숫자만 쓰면 근거 번호(`[1]`)와 헷갈린다. */
export function expandLabel(index: number): string {
  return `A${index + 1}`
}

/**
 * 펼치기 규칙 — 모델에게 **한 번만** 기회를 준다는 것을 분명히 적는다.
 *
 * 「필요하면 물어보세요」로 끝내면 모델은 대개 묻지 않고 요약만으로 답을 지어낸다.
 * 반대로 제한 없이 열어 두면 전부 펼쳐 달라고 한다. 그래서 «무엇을 쓸 수 있는지»와
 * «몇 건까지인지»를 같이 적는다.
 */
export function expandRule(max: number): string {
  return [
    '근거 목록의 «첨부 요약»(A1 · A2 …)은 **요약만 실려 있고 원문은 실려 있지 않습니다.**',
    '요약만으로 답할 수 있으면 위 지시대로 답하세요.',
    `원문을 봐야만 답할 수 있으면 **답을 쓰지 말고** 첫 줄에 \`펼치기: A1, A2\` 만 적으세요 (${max}건까지).`,
    '그러면 그 원문을 실어 같은 질문을 다시 드립니다. 펼치기는 한 번뿐입니다.',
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
 * 모델의 답이 «펼쳐 달라» 인가.
 *
 * **첫 줄만 본다.** 본문 한가운데의 「A1을 펼치면 …」 같은 문장을 요청으로 읽으면,
 * 다 쓴 답을 버리고 쓸데없이 한 번 더 부르게 된다. 요청은 답 대신 오는 것이지
 * 답 안에 섞여 오는 것이 아니다.
 *
 * 돌려주는 것은 **0-based 자리 번호**다 — 부르는 쪽이 목록과 바로 맞출 수 있게.
 */
export function parseExpandRequest(reply: string, count: number, max: number): number[] {
  // 상한이 0 이면 펼치지 않는다 — 넣고 나서 상한을 보면 `ATTACHMENT_EXPAND_MAX=0` 에서도 한 건이 펼쳐진다.
  if (max <= 0) return []
  const m = expandLine(reply)
  if (!m) return []

  const out: number[] = []
  for (const token of m[1].matchAll(/[Aa]\s*(\d+)/g)) {
    const n = Number.parseInt(token[1], 10)
    if (!Number.isInteger(n) || n < 1 || n > count) continue // 지어낸 번호는 버린다
    const idx = n - 1
    if (out.includes(idx)) continue
    out.push(idx)
    if (out.length >= max) break
  }
  return out
}

/**
 * 펼친 글을 프롬프트에 싣는다 — **상한을 넘으면 자르고, 잘랐다고 적는다.**
 *
 * 조용히 자르면 모델은 파일 끝까지 봤다고 믿고 「마지막 행은 …」 같은 말을 한다.
 */
export function renderExpanded(files: Array<{ label: string; filename: string; text: string }>, budget: number): string {
  if (files.length === 0) return ''
  const per = Math.max(500, Math.floor(budget / files.length))
  return files
    .map((f) => {
      const cut = f.text.length > per
      const body = cut ? f.text.slice(0, per) : f.text
      return `### [${f.label}] ${f.filename}${cut ? ` — 앞 ${per.toLocaleString('en-US')}자만 (전체 ${f.text.length.toLocaleString('en-US')}자)` : ' — 전문'}\n\`\`\`\n${body}\n\`\`\``
    })
    .join('\n\n')
}
