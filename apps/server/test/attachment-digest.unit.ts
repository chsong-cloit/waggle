/**
 * 첨부 요약 단위 시험 — 스택 없이 돈다.
 *
 * 여기서 지키는 것은 셋이다.
 *  ① **글이 아닌 것을 글로 싣지 않는다** — png 를 utf8 로 바꿔 프롬프트에 넣던 버그가 있었다.
 *  ② **모델이 지목하지 않은 파일을 펼치지 않는다** — 본문 한가운데의 말을 요청으로 읽으면
 *     다 쓴 답을 버리고 쓸데없이 한 번 더 부른다.
 *  ③ **자른 것은 잘랐다고 적는다** — 조용히 자르면 모델은 끝까지 봤다고 믿고 말한다.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  decodeText,
  digestKind,
  expandLabel,
  extractKindOf,
  fileShape,
  parseExpandRequest,
  renderExpanded,
} from '../src/modules/attachment/digest.ts'
import { EXTRACT_INPUT, extractScript, readExtractOutput } from '../src/modules/attachment/extract.ts'
import { attachmentSection, toGrounds, ATTACHMENT_KIND } from '../src/modules/llm/grounding.ts'

test('무엇으로 읽을지는 형식과 이름이 함께 정한다', () => {
  assert.equal(digestKind('image/png', 'shot.png'), 'image')
  assert.equal(digestKind('image/jpeg', 'board.jpg'), 'image')
  // svg 는 속이 xml 이지만 **그림으로 본다.** 글로 우회해 읽으면 「무엇이 보이나」에
  // 태그 이름으로 답하게 된다 — 그릴 수 있는지는 내용을 읽는 자리가 판정한다.
  assert.equal(digestKind('image/svg+xml', 'chart.svg'), 'image')
  // pdf·xlsx·docx·pptx 는 **열면 글이 나온다** — 여는 일은 격리 실행기의 파이썬이 한다.
  assert.equal(digestKind('application/pdf', 'spec.pdf'), 'extract')
  assert.equal(digestKind('application/octet-stream', '기획서.pptx'), 'extract')
  assert.equal(digestKind('text/csv; charset=utf-8', 'sales.csv'), 'text')
  // 올릴 때 mime 을 못 받아 octet-stream 이어도 이름으로 건진다
  assert.equal(digestKind('application/octet-stream', 'server.log'), 'text')
  assert.equal(digestKind('application/octet-stream', 'archive.zip'), 'opaque')
})

test('글을 뽑을 형식은 닫힌 목록이다 — 옛 형식은 «못 읽는다» 고 말한다', () => {
  assert.equal(extractKindOf('spec.pdf', 'application/octet-stream'), 'pdf')
  assert.equal(extractKindOf('보고.XLSX', ''), 'xlsx')
  assert.equal(extractKindOf('회의록.docx', ''), 'docx')
  // 이름에 확장자가 없어도 형식으로 건진다(클립보드로 붙인 파일)
  assert.equal(extractKindOf('붙여넣기', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'), 'pptx')
  // 반만 읽히는 형식은 **일부러 없다** — 반만 읽은 글을 요약하면 틀린 요약이 확신을 갖고 실린다
  assert.equal(extractKindOf('옛기획서.hwp', ''), null)
  assert.equal(extractKindOf('옛표.xls', 'application/vnd.ms-excel'), null)
  assert.equal(extractKindOf('archive.zip', 'application/zip'), null)
})

test('뽑는 프로그램에는 **남이 지은 이름이 들어가지 않는다**', () => {
  const script = extractScript('pdf', 6_000)
  // 파일 이름은 우리가 고정한 값 하나뿐이다 — 이름이 스크립트에 들어가면 따옴표 하나로 코드가 된다
  assert.ok(script.includes(`PATH = "${EXTRACT_INPUT}"`))
  assert.ok(script.includes('LIMIT = 6000'))
  assert.ok(script.includes('KIND = "pdf"'))
  // 너무 작은 상한은 올려 잡는다 — 0자를 뽑아 오면 «글자가 없다» 와 구별되지 않는다
  assert.ok(extractScript('xlsx', 1).includes('LIMIT = 500'))
})

test('뽑아 온 것은 첫 줄이 «모양», 나머지가 글이다', () => {
  const { shape, text } = readExtractOutput('PDF · 12쪽\n결제 취소 정책\n승인 후 24시간\n')
  assert.equal(shape, 'PDF · 12쪽')
  assert.equal(text, '결제 취소 정책\n승인 후 24시간')
  // 한 줄뿐이면 모양만 있고 글은 없다 — «글자가 없다» 로 떨어져야 한다
  assert.deepEqual(readExtractOutput('PDF · 1쪽'), { shape: 'PDF · 1쪽', text: '' })
})

test('글이 아니면 글로 읽지 않는다', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])
  assert.equal(decodeText(png), null, 'NUL 이 섞인 내용은 글이 아니다')
  assert.equal(decodeText(Buffer.from('월,매출\n1,100\n', 'utf8')), '월,매출\n1,100\n')
  assert.equal(decodeText(Buffer.from('한글도 그대로', 'utf8')), '한글도 그대로')
})

test('기계가 센 것 — 줄 수와 칸 이름은 모델에게 묻지 않는다', () => {
  const csv = '월,매출,반품\n1,100,3\n2,120,1\n'
  const shape = fileShape('sales.csv', csv, Buffer.byteLength(csv))
  assert.match(shape, /전체 3줄/)
  assert.match(shape, /칸 3개: 월 · 매출 · 반품/)
  // 칸이 없는 파일에 칸 줄을 지어내지 않는다
  assert.ok(!fileShape('note.txt', '한 줄\n두 줄\n', 12).includes('칸 '))
})

test('펼치기 요청은 마지막 줄에 와도 읽는다 — 설명을 먼저 쓰는 모델', () => {
  // qwen3.6 이 실제로 이렇게 답했다: 요약에 값이 없다고 설명한 뒤 마지막 줄에 요청
  assert.deepEqual(parseExpandRequest('요약에는 숫자가 없고 원문은 실려 있지 않습니다.\n\n펼치기: A2', 3, 2), [1])
  assert.deepEqual(parseExpandRequest('원문을 봐야 합니다.\n**펼치기: A1**', 3, 2), [0])
  // 한가운데의 줄은 읽지 않는다 — 다 쓴 답을 버리게 된다
  assert.deepEqual(parseExpandRequest('확인합니다.\n펼치기: A1\n답은 14개입니다.', 3, 2), [])
})

test('펼치기 요청은 첫 줄에서 읽는다', () => {
  assert.deepEqual(parseExpandRequest('펼치기: A1, A3', 3, 2), [0, 2])
  assert.deepEqual(parseExpandRequest('펼치기:A2', 3, 2), [1])
  // 답 한가운데의 말은 요청이 아니다 — 요청은 답 대신 오는 것이다
  assert.deepEqual(parseExpandRequest('정리했습니다.\n\nA1 을 펼치면 더 알 수 있습니다.', 3, 2), [])
  // 지어낸 번호는 버린다
  assert.deepEqual(parseExpandRequest('펼치기: A9', 3, 2), [])
  // 상한을 넘겨 부르지 못한다 — 전부 펼치면 요약을 둔 이유가 사라진다
  assert.deepEqual(parseExpandRequest('펼치기: A1, A2, A3', 3, 2), [0, 1])
  // 같은 것을 두 번 말해도 한 번만
  assert.deepEqual(parseExpandRequest('펼치기: A1, A1', 3, 2), [0])
  assert.deepEqual(parseExpandRequest('', 3, 2), [])
})

test('펼친 원문은 자른 사실을 적는다', () => {
  const long = 'x'.repeat(5_000)
  const out = renderExpanded([{ label: expandLabel(0), filename: 'big.csv', text: long }], 1_000)
  assert.match(out, /\[A1\] big\.csv/)
  assert.match(out, /앞 1,000자만/)
  assert.ok(!renderExpanded([{ label: 'A1', filename: 'small.txt', text: '짧다' }], 1_000).includes('앞 '))
})

test('요약 절은 «원문이 없다» 고 말하고, 펼친 뒤에는 말을 바꾼다', () => {
  const base = {
    id: 'att1', filename: 'sales.csv', mimeType: 'text/csv', bytes: 2_048,
    sha256: 'a'.repeat(64), summary: '월별 매출 표', summaryState: 'ready',
  }
  const before = attachmentSection({ ...base, label: 'A1' })
  assert.match(before.body, /\[A1\] sales\.csv/)
  assert.match(before.body, /원문은 이 자리에 실려 있지 않습니다/)

  const after = attachmentSection({ ...base, label: 'A1', expanded: true })
  assert.match(after.body, /원문도 함께 실렸습니다/)

  // 요약을 못 만든 첨부는 «내용 없음» 이 아니라 «왜 없는지» 를 말한다
  const missed = attachmentSection({ ...base, summary: '이 모델은 그림을 읽지 못합니다.', summaryState: 'unsupported' })
  assert.match(missed.body, /이 모델은 그림을 읽지 못합니다/)

  // 되짚기가 그 첨부를 다시 열 수 있게 — 표기는 그림 근거와 같은 `첨부id#해시`
  const [ground] = toGrounds([before])
  assert.equal(ground.kind, ATTACHMENT_KIND)
  assert.equal(ground.refId, `att1#${'a'.repeat(64)}`)
  assert.ok(ground.quote.includes('sales.csv'))
})
