import { readFileSync } from 'node:fs'
import { TOKENS } from './_tokens.mjs'

// 앱은 폰트를 자체 호스팅한다(public/fonts/fonts.css). 아티팩트는 외부 호스트를 못 받으므로
// 실제 쓰는 글자만 남긴 서브셋을 data: 로 심는다. 서브셋에 없는 글자는 다음 폴백으로 떨어진다.
const PRETENDARD = readFileSync(new URL('./_pretendard-subset.woff2', import.meta.url)).toString('base64')
const FONT_FACE = `
@font-face{font-family:'Pretendard Variable';font-weight:45 920;font-style:normal;
  font-display:swap;src:url(data:font/woff2;base64,${PRETENDARD}) format('woff2-variations')}
`

// packages/ui/src/components/icon.tsx 의 path 데이터 그대로.
const ICONS = {
  today: ['M3 11 12 4l9 7', 'M5 10v10h14V10'],
  calendar: ['M4 5h16v16H4z', 'M4 10h16', 'M9 3v4', 'M15 3v4'],
  epics: ['M4 5h9v4H4z', 'M8 10h12v4H8z', 'M4 15h11v4H4z'],
  issues: ['M8 6h12', 'M8 12h12', 'M8 18h12', 'M4 6h.01', 'M4 12h.01', 'M4 18h.01'],
  board: ['M3 4h18v16H3z', 'M9 4v16', 'M15 4v16'],
  'code-session': ['M3 5h18v14H3z', 'm7 10 2.5 2L7 14', 'M12.5 14H17'],
  'craft-session': ['m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z', 'M18 16v4', 'M16 18h4'],
  knowledge: ['M5 4h14v16H7a2 2 0 0 1-2-2z', 'M5 17h14', 'M9 8h6'],
  skills: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'm17 13 3 3-3 3-3-3z'],
  flow: ['M4 19V5', 'M4 19h16', 'm7 15 4-5 3 3 5-7'],
  releases: ['m12 3 8 4.5v9L12 21l-8-4.5v-9z', 'M12 12 4 7.5', 'm12 12 8-4.5', 'M12 12v9'],
  trace: ['M12 7v5l3 2', 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z'],
  admin: ['M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z'],
  'project-settings': [
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    'M12 2.5 13 5l2.6-.7 1.4 2.4-1.7 2 1.7 2-1.4 2.4L13 15l-1 2.5h-2L9 15l-2.6.7L5 13.3l1.7-2L5 9.3l1.4-2.4L9 5l1-2.5z',
  ],
  code: ['m9 8-4 4 4 4', 'm15 8 4 4-4 4'],
  decompose: ['M12 3v5', 'M5 21v-5a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v5'],
  blocked: ['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z', 'm5 5 14 14'],
}

export function icon(name, size = 20, sw = 2) {
  const paths = (ICONS[name] || ICONS.board).map((d) => `<path d="${d}"></path>`).join('')
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`
}

// lib/screens.ts SCREENS 의 그룹 순서·구성 그대로 (me.role = admin 이라 전 항목 노출).
const RAIL = [
  ['today', 'calendar'],
  ['epics', 'issues', 'board'],
  ['code-session', 'craft-session'],
  ['knowledge', 'skills'],
  ['flow', 'releases', 'trace'],
  ['admin', 'project-settings'],
]

function rail(active) {
  return RAIL.map((grp, gi) => {
    const sep = gi < RAIL.length - 1 ? ' sep' : ''
    const items = grp
      .map((id) => `<div class="rail-btn${id === active ? ' on' : ''}">${icon(id)}</div>`)
      .join('')
    return `<div class="rail-grp${sep}">${items}</div>`
  }).join('')
}

/** 16표면 셸 — App.tsx 의 레일 + 상단바 + 표면 구조 그대로. */
export function shell({ active, label, body, row = false }) {
  // row=true 는 컴포넌트 루트가 <div className="flex min-h-0 flex-1"> 인 화면 —
  // 사이드바가 본문 옆에 서려면 main(flex-col) 안에 행 컨테이너가 한 겹 있어야 한다.
  const main = row
    ? `<div style="display:flex;min-height:0;flex:1">\n${body}\n</div>`
    : body
  return `<div class="app {{ themeClass }}">
<nav class="rail">${rail(active)}</nav>
<div style="display:flex;min-width:0;flex:1;flex-direction:column">
<header class="top">
<span class="team">플랫폼팀</span>
<span style="color:var(--w-ink-muted)" aria-hidden="true">/</span>
<h1 class="t-heading-sm" style="margin:0;color:var(--w-ink-primary)">${label}</h1>
<div class="grow"></div>
<span class="who"><span class="who-av" aria-hidden="true">송</span><span class="t-label" style="color:var(--w-ink-secondary)">송찬흠</span></span>
<button class="t-label" style="border:none;background:transparent;border-radius:6px;padding:4px 8px;color:var(--w-ink-muted);cursor:pointer">로그아웃</button>
</header>
<main class="surface">
${main}
</main>
</div>
</div>`
}

/** .dc.html 한 장 — 셸 없는 화면(관문)은 raw 를 쓴다. */
export function page(inner, extraCss = '') {
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500&display=swap">
  <style>${FONT_FACE}${TOKENS}${extraCss}</style>
</helmet>
${inner}
</x-dc>
<script data-dc-script data-props='{"dark":{"editor":"boolean","default":true,"section":"테마"}}'>
class Component extends DCLogic {
  renderVals() {
    return { themeClass: (this.props.dark ?? true) ? 'dark' : '' }
  }
}
</script>
</body>
</html>
`
}

export function secH(title, count) {
  const c = count === undefined ? '' : `<span class="mono t-mono-sm" style="color:var(--w-ink-muted)">${count}</span>`
  return `<div class="sec-h"><h2>${title}</h2>${c}<span class="rule"></span></div>`
}
