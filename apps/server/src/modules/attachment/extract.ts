/**
 * **파이썬으로 열어야 글이 나오는 첨부** — pdf · xlsx · docx · pptx.
 *
 * 왜 서버가 직접 안 뜯나
 * ──────────────────────
 * 두 가지 이유가 있고 둘 다 무겁다.
 *
 *  ① **안전** — 첨부는 남이 준 파일이다. 문서 파서는 역사적으로 취약점이 가장 많이 나온
 *    자리이고(zip 폭탄·재귀 참조·정수 넘침), 그걸 **API 프로세스 안에서** 열면 DB 연결과
 *    세션 비밀을 들고 있는 프로세스가 남의 파일을 파싱하는 셈이 된다.
 *  ② **이미 있다** — 이 제품에는 망이 끊긴 격리 실행기가 있다(A-15). 읽기 전용 루트,
 *    CPU·메모리·벽시계 상한, 끝나면 사라지는 작업 폴더. 남의 파일을 여는 데 이보다
 *    나은 자리는 없다.
 *
 * 그래서 **뽑는 일만 저쪽에서** 하고, 뽑아 온 글은 다른 글 첨부와 똑같이 요약한다.
 *
 * 돌리는 코드는 **우리가 쓴 것**이지 모델이 쓴 것이 아니다. 여기서 모델에게 코드를 시키면
 * 「첨부를 열었더니 우리 서버에서 임의 코드가 돌더라」가 된다.
 */

import type { ExtractKind } from './digest.js'

/**
 * 실행기에 보낼 파일 이름.
 *
 * **원래 이름을 쓰지 않는다.** 이름은 남이 지은 문자열이고, 그것이 스크립트 안에 들어가면
 * 따옴표 하나로 코드가 된다. 갈래는 이미 알고 있으므로 이름이 필요 없다 — 라이브러리들은
 * 확장자가 아니라 내용을 보고 연다.
 */
export const EXTRACT_INPUT = 'input.bin'

/** 「열기는 했는데 글자가 없다」 — 스캔한 그림으로 만든 pdf 가 대표적이다. */
export const EXIT_NO_TEXT = 3

/**
 * 뽑는 프로그램. **바깥 값이 들어가는 자리는 `kind` 와 `limit` 둘뿐**이고, 둘 다
 * 우리가 고른 값이다(닫힌 목록의 키 · 숫자).
 *
 * 첫 줄에 «모양»(쪽수·시트 이름 같은 구조)을, 둘째 줄부터 글을 찍는다. 모양을 따로
 * 찍는 이유는 요약과 같다 — **기계가 세어 아는 것**과 모델이 읽어 말하는 것을 섞지 않는다.
 */
export function extractScript(kind: ExtractKind, limit: number): string {
  return `
import os, sys

LIMIT = ${Math.max(500, Math.floor(limit))}
KIND = ${JSON.stringify(kind)}
PATH = ${JSON.stringify(EXTRACT_INPUT)}

def head(parts):
    """LIMIT 까지만 모은다 — 전문을 stdout 으로 내보내면 실행기 상한에서 잘린다."""
    out, n = [], 0
    for p in parts:
        p = (p or "").strip()
        if not p:
            continue
        out.append(p)
        n += len(p) + 1
        if n >= LIMIT:
            break
    return "\\n".join(out)[:LIMIT]

def pdf():
    from pypdf import PdfReader
    r = PdfReader(PATH)
    if getattr(r, "is_encrypted", False):
        try:
            r.decrypt("")           # 빈 암호로 잠근 파일이 흔하다
        except Exception:
            raise RuntimeError("암호가 걸린 PDF 입니다")
    pages = len(r.pages)
    def texts():
        # 앞쪽만 본다 — 300쪽짜리를 전부 훑으면 CPU 상한에 먼저 걸린다.
        for i, page in enumerate(r.pages):
            if i >= 60:
                break
            yield page.extract_text() or ""
    return "PDF · %d쪽" % pages, head(texts())

def xlsx():
    from openpyxl import load_workbook
    # **파일 객체로 연다.** 경로를 주면 openpyxl 이 확장자를 보고 «.bin 은 모른다» 며 거절한다 —
    # 이름은 우리가 고정한 값이라 뜻이 없고(따옴표 주입을 막으려고), 내용만이 사실이다.
    # 닫지 않는 것은 일부러다: read_only 는 행을 훑는 동안 파일을 계속 읽는다.
    wb = load_workbook(open(PATH, "rb"), read_only=True, data_only=True)
    names = list(wb.sheetnames)
    def rows():
        for name in names:
            ws = wb[name]
            yield "## 시트 «%s» (%s행 × %s열)" % (name, ws.max_row, ws.max_column)
            for i, row in enumerate(ws.iter_rows(values_only=True)):
                if i >= 50:      # 칸 이름과 값의 «모양» 을 보면 된다. 집계는 모델이 하지 않는다.
                    break
                yield "\\t".join("" if c is None else str(c) for c in row)
    return "XLSX · 시트 %d개: %s" % (len(names), " · ".join(names[:20])), head(rows())

def docx():
    import docx as _docx
    d = _docx.Document(PATH)
    paragraphs = [p.text for p in d.paragraphs]
    def texts():
        for p in paragraphs:
            yield p
        for t in d.tables:
            for row in t.rows:
                yield "\\t".join(c.text.strip() for c in row.cells)
    return "DOCX · 문단 %d개 · 표 %d개" % (len(paragraphs), len(d.tables)), head(texts())

def pptx():
    from pptx import Presentation
    pr = Presentation(PATH)
    slides = list(pr.slides)
    def texts():
        for i, slide in enumerate(slides, 1):
            yield "## %d장" % i
            for shape in slide.shapes:
                if shape.has_text_frame:
                    yield shape.text_frame.text
    return "PPTX · %d장" % len(slides), head(texts())

try:
    shape, text = {"pdf": pdf, "xlsx": xlsx, "docx": docx, "pptx": pptx}[KIND]()
except Exception as e:
    # 자취(traceback)를 통째로 올리지 않는다 — 사람에게 보일 «사유» 이므로 한 줄이어야 한다.
    sys.stderr.write("%s: %s" % (type(e).__name__, e))
    sys.exit(1)
finally:
    # 입력 파일을 남기지 않는다 — 실행기가 남은 파일을 «산출물» 로 보고 미리보기를 만든다.
    try:
        os.remove(PATH)
    except OSError:
        pass

if not text.strip():
    sys.stderr.write("열기는 했지만 글자가 없습니다")
    sys.exit(${EXIT_NO_TEXT})

print(shape)
print(text)
`.trim()
}

/**
 * 뽑아 온 것을 «모양» 과 «글» 로 가른다.
 *
 * 첫 줄이 모양이다. 가르는 규칙을 부르는 쪽에 두면 스크립트의 출력 형식이 두 곳에
 * 적히게 되고, 한쪽만 고쳐진다.
 */
export function readExtractOutput(stdout: string): { shape: string; text: string } {
  const at = stdout.indexOf('\n')
  if (at < 0) return { shape: stdout.trim(), text: '' }
  return { shape: stdout.slice(0, at).trim(), text: stdout.slice(at + 1).trim() }
}
