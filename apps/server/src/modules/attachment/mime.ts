/**
 * 첨부 형식 짐작 — **한 곳에만** 둔다.
 *
 * 예전에는 이슈 첨부(`work/attachment.service.ts`)와 문서 첨부(`knowledge/doc.service.ts`)가
 * 표를 하나씩 들고 있었다. 문서 쪽에만 xlsx·docx·md 가 있어서, 같은 엑셀 파일이 문서에 붙으면
 * 글을 뽑아 읽고 이슈에 붙으면 「읽을 수 없는 형식」이 됐다 — 그 차이는 화면에서 설명되지 않는다.
 * 읽는 규칙이 첨부 모듈 한 곳(`digest.ts`)이듯, 형식을 정하는 규칙도 여기 한 곳이다.
 *
 * DB 도 Nest 도 모른다 — 단위 시험이 그대로 부른다.
 */

/** 확장자 → 형식. 없는 것은 `application/octet-stream` — 모르는 것을 아는 척하지 않는다. */
const BY_EXT: Readonly<Record<string, string>> = Object.freeze({
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8', log: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8', json: 'application/json',
  csv: 'text/csv; charset=utf-8', tsv: 'text/tab-separated-values; charset=utf-8',
  yaml: 'application/yaml', yml: 'application/yaml', xml: 'application/xml',
  // 오피스 형식 — 격리 실행기의 파이썬이 글을 뽑는 대상이다(`extract.ts`).
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
})

/**
 * 확장자로 짐작한다 — 브라우저가 파일을 열 수 있게 하는 최소한의 성의.
 *
 * 전부 `application/octet-stream` 으로 두면 요약을 만드는 쪽이 **글인지 그림인지 알 수 없어**
 * 전부 「읽을 수 없는 형식」이 된다. mime 을 흘려 두면 그 대가를 한참 뒤에 다른 자리에서 치른다.
 */
export function guessMime(filename: string): string {
  const at = filename.lastIndexOf('.')
  const ext = at < 0 ? '' : filename.slice(at + 1).toLowerCase()
  return BY_EXT[ext] ?? 'application/octet-stream'
}
