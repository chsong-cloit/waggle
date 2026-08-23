# design-canvas — Waggle 16표면 디자인 캔버스

클로드 디자인(캔버스 에디터) 아트보드의 원본입니다.
캔버스: https://claude.ai/code/artifact/4d5d5561-4bb9-4bab-8771-e9bc2408bd6f

## 무엇이 원본인가

`*.dc.html` 16장 + `canvas.json` 이 **원본**입니다. 캔버스는 이 파일들을 심어 만듭니다.

값의 출처는 앱입니다 — 여기서 지어낸 색·크기는 없습니다.

| 캔버스에 있는 것 | 어디서 왔나 |
|---|---|
| 색·타이포·간격·반경 | `packages/ui/src/styles/tokens.css` |
| 레일·상단바·화면 구조 | `packages/ui/src/App.tsx`, `packages/ui/src/screens/*.tsx` |
| 화면에 찍힌 내용 | `packages/ui/src/preview/fixtures.ts` |
| 서체 | `packages/ui/public/fonts/PretendardVariable.woff2` (쓰는 글자만 서브셋해 인라인) |

## 고치는 방법 두 가지

**① 캔버스에서 직접** — 링크를 열고 요소를 골라 고친 뒤 Save.
이렇게 저장한 뒤에는 캔버스가 최신입니다. `build.mjs` 를 다시 돌리면 그 수정이 **지워집니다.**
그 시점부터는 캔버스에서 내려받아 `*.dc.html` 을 직접 고칩니다.

**② 여기서 일괄로** — 토큰이 바뀌었거나 16장을 한꺼번에 손볼 때:

```bash
node build.mjs   # _tokens/_shell/_bodies-*.mjs → *.dc.html + canvas.json
```

`_bodies-a~d.mjs` 가 화면별 본문, `_shell.mjs` 가 레일·상단바, `_tokens.mjs` 가 토큰입니다.

## 서체 서브셋

아티팩트 CSP 는 외부 폰트 호스트를 막습니다(Google Fonts 만 예외). 그래서 Pretendard 는
**실제 쓰는 글자 428자만** 남겨 96KB 로 줄여 각 아트보드에 data: 로 심었습니다.
서브셋에 없는 글자를 캔버스에서 새로 치면 그 글자만 시스템 서체로 떨어집니다(깨지지는 않습니다).
글자를 많이 추가했다면 서브셋을 다시 뜹니다:

```bash
uvx --from "fonttools[woff]" pyftsubset ../packages/ui/public/fonts/PretendardVariable.woff2 --text-file=_charset.txt --output-file=_pretendard-subset.woff2 --flavor=woff2 --layout-features='*' --no-hinting
```
