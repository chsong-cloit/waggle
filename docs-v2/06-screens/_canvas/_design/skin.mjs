/**
 * ③ 화면 디자인 — 와이어(②)에 토큰을 입힌다.
 *
 * 마크업은 건드리지 않는다. `_canvas/screens/*.dc.html` 이 81장 모두 같은 클래스
 * 이름을 쓰므로, helmet 의 스타일시트만 토큰판으로 갈아끼우면 구조가 그대로 유지된다.
 * ③은 옷이고 구조는 ②가 정한다 (DESIGN-GUIDE §0).
 *
 * 설명 패널(.spec)은 «화면에 넣지 않습니다» 라고 와이어가 스스로 밝힌 영역이라 뺀다.
 * 시안은 .win 안쪽 — 실제 화면만 — 을 아트보드로 삼는다.
 */
import { readFileSync } from 'node:fs'

const R = new URL('../../../../', import.meta.url).pathname
export const TOKENS = readFileSync(R + 'docs-v2/06-screens/_canvas/design-system.css', 'utf8')

/** 와이어의 닫힌 회색 팔레트 → 토큰. 마크업에 남은 인라인 색까지 이 표로 옮긴다. */
export const GRAY = {
  '#fafafa': 'var(--surface-base)',
  '#ffffff': 'var(--surface-raised)',
  '#fff':    'var(--surface-raised)',
  '#f4f4f5': 'var(--surface-sunken)',
  '#e4e4e7': 'var(--border)',
  '#d4d4d8': 'var(--border-strong)',
  '#a1a1aa': 'var(--ink-muted)',
  '#71717a': 'var(--ink-muted)',
  '#52525b': 'var(--ink-secondary)',
  '#3f3f46': 'var(--ink-primary)',
  '#27272a': 'var(--ink-primary)',
  '#fafaf9': 'var(--surface-raised)',
  '#e7e5e4': 'var(--surface-sunken)',
  '#d6d3d1': 'var(--border)',
  '#a8a29e': 'var(--ink-muted)',
  '#78716c': 'var(--ink-muted)',
  '#44403c': 'var(--ink-secondary)',
  '#292524': 'var(--ink-primary)',
  '#1c1917': 'var(--ink-primary)',
}

/** 와이어 클래스 이름을 그대로 두고 토큰으로 다시 그린 스타일시트. */
export const SKIN = `
.win{width:1480px;height:990px;background:var(--surface-base);display:flex;overflow:hidden;
  font-family:var(--font-ui);color:var(--ink-primary)}
/* 좌측 레일 — ② 와이어가 정한 170px 라벨 레일 */
.rail{width:170px;flex:none;background:var(--surface-raised);border-right:1px solid var(--border);
  padding:12px 9px;display:flex;flex-direction:column;gap:1px}
.rg{font-size:11px;color:var(--ink-muted);padding:9px 8px 3px;letter-spacing:.05em;font-weight:500}
.ri{font-size:13px;color:var(--ink-secondary);padding:6px 8px;border-radius:var(--r-md)}
.ri.on{background:var(--accent);color:var(--accent-foreground);border:none;font-weight:500}
.main{flex-grow:1;display:flex;flex-direction:column;min-width:0}
.top{height:44px;flex:none;border-bottom:1px solid var(--border);background:var(--surface-raised);
  display:flex;align-items:center;gap:10px;padding:0 16px}
.search{width:260px;height:28px;border:1px solid var(--border);border-radius:var(--r-sm);
  background:var(--surface-sunken);display:flex;align-items:center;padding:0 9px;
  font-size:12px;color:var(--ink-muted)}
.body{flex-grow:1;padding:16px 20px;display:flex;flex-direction:column;gap:13px;overflow:hidden}
/* 타이포 — 정본 램프에 맞춘다 */
.h1{font:600 18px/1.4 var(--font-ui);color:var(--ink-primary)}
.h2{font:600 15px/1.45 var(--font-ui);color:var(--ink-primary)}
.sub{font:400 13px/1.5 var(--font-ui);color:var(--ink-secondary)}
.hint{font:400 12px/1.4 var(--font-ui);color:var(--ink-muted)}
.k{font:400 11px/1.4 var(--font-mono);color:var(--ink-muted);font-variant-numeric:tabular-nums}
.mono{font-family:var(--font-mono);font-size:11px}
/* 표면 */
.card{border:1px solid var(--border);border-radius:var(--r-md);background:var(--surface-raised)}
/* 버튼 — .btn 이 주 액션(앰버), .btn2 가 보조. 서피스당 앰버 하나 규칙은 화면별로 지킨다 */
.btn{border:none;border-radius:var(--r-md);background:var(--accent);color:var(--accent-foreground);
  padding:6px 12px;font:500 12px/1.4 var(--font-ui);display:inline-flex;align-items:center}
.btn2{border:1px solid var(--border-strong);border-radius:var(--r-md);background:var(--surface-raised);
  color:var(--ink-primary);padding:6px 12px;font:500 12px/1.4 var(--font-ui);display:inline-flex;align-items:center}
.in{border:1px solid var(--border-strong);border-radius:var(--r-sm);background:var(--surface-raised);
  height:30px;display:flex;align-items:center;padding:0 9px;font-size:13px;color:var(--ink-primary)}
.tag{border:1px solid var(--border);border-radius:var(--r-sm);padding:2px 6px;
  font:500 11px/1.4 var(--font-ui);color:var(--ink-secondary)}
.note{border:1px dashed var(--border-strong);border-radius:var(--r-md);padding:8px 10px;
  font:400 12px/1.65 var(--font-ui);color:var(--ink-muted)}
/* 좌변 강조 — 와이어의 3px 회색 바는 «처리 필요» 신호였다. 앰버로 올린다 */
.warn{border-left:2px solid var(--accent);background:var(--surface-sunken);
  padding:7px 10px;border-radius:0 var(--r-sm) var(--r-sm) 0}
.row{display:flex;gap:7px;align-items:center}
.col{display:flex;flex-direction:column}
`

/** 와이어 한 장 → 시안 한 장. */
export function skin(src, { dark = false, fontFace = '' } = {}) {
  // .win 안쪽만 남긴다 — .spec 은 «화면에 넣지 않습니다» 라고 와이어가 밝힌 설명 영역
  const i = src.indexOf('<div class="win">')
  if (i < 0) throw new Error('.win 없음')
  let win = src.slice(i)
  win = win.slice(0, win.indexOf('</x-dc>'))
  // 열린 태그 수만큼 닫아 균형을 맞춘다
  const open = (win.match(/<div\b/g) || []).length
  const close = (win.match(/<\/div>/g) || []).length
  win += '</div>'.repeat(Math.max(0, open - close))

  // 1) 인라인 회색 → 토큰
  for (const [hex, tok] of Object.entries(GRAY)) {
    win = win.replaceAll(hex, tok)
    win = win.replaceAll(hex.toUpperCase(), tok)
  }

  // 2) 인라인 글자 크기 → 정본 타이포 램프.
  //    와이어는 스케치라 9~10px 을 쓴다. 그대로 두면 «색만 입힌 와이어»가 된다.
  win = win.replace(/font-size:\s*(\d+(?:\.\d+)?)px/g, (_, px) => {
    const n = parseFloat(px)
    const to = n <= 9 ? 11        // mono-sm · 최소 메타
      : n <= 10 ? 12              // label
      : n <= 12 ? 13              // body-sm — 고밀도 행
      : n <= 14 ? 14              // body
      : n <= 16 ? 15              // heading-sm
      : n <= 19 ? 18              // heading
      : 24                        // display
    return `font-size:${to}px`
  })

  // 3) «처리 필요» 좌변 — 와이어의 굵은 회색 좌변이 이 신호였다. 앰버로 올린다.
  //    (선 정리보다 먼저 해야 한다 — 뒤에 하면 이미 헤어라인이 되어 신호가 사라진다)
  win = win.replace(/border-left:\s*(?:2|3)px solid var\(--ink-(?:secondary|primary)\)/g,
    'border-left:2px solid var(--accent)')

  // 4) 나머지 선 굵기 정리 — 깊이는 헤어라인과 표면이 만든다
  win = win.replace(/border(-(?:top|right|bottom|left))?:\s*(?:1\.5|2|3)px solid/g, 'border$1:1px solid')

  // 4) 반경 → 정본 3단(4·6·10)
  win = win.replace(/border-radius:\s*(\d+)px/g, (_, px) => {
    const n = +px
    return `border-radius:${n <= 4 ? 4 : n <= 7 ? 6 : 10}px`
  })


  // 6) 상태·경고 낱말은 색만으로 말하지 않는다 — 라벨은 이미 글자로 있고, 색을 얹는다.
  win = win.replace(/>마감 지남</g, ' style="color:var(--danger);font-weight:500">마감 지남<')
    .replace(/>진행 중</g, ' style="color:var(--running)">진행 중<')
    .replace(/>완료</g, ' style="color:var(--success)">완료<')
    .replace(/>실패</g, ' style="color:var(--danger)">실패<')
    .replace(/>차단</g, ' style="color:var(--danger)">차단<')

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet><style>${fontFace}${TOKENS}${SKIN}</style></helmet>
<div class="${dark ? 'dark' : ''}" style="width:1480px;height:990px">${win}</div>
</x-dc>
<script data-dc-script data-props='{}'>
class Component extends DCLogic { renderVals(){return {}} }
</script>
</body>
</html>
`
}
