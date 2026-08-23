import { readFileSync, writeFileSync } from 'node:fs'

const src = readFileSync('../packages/ui/src/components/icon.tsx', 'utf8')
const block = src.slice(src.indexOf('export const icons = {'), src.indexOf('} as const satisfies'))
const icons = {}
for (const m of block.matchAll(/^\s*(?:'([^']+?)'|([A-Za-z]+)):\s*\[([\s\S]*?)\],\s*$/gm)) {
  const key = m[1] || m[2]
  if (!key) continue
  const paths = [...m[3].matchAll(/'([^']*)'/g)].map((x) => x[1])
  if (paths.length) icons[key] = paths
}

const LABEL = {
  today: '오늘', epics: '에픽', issues: '이슈', issue: '이슈 상세',
  'code-session': '코딩 세션', 'craft-session': '일반 세션', knowledge: '팀 문서',
  skills: '스킬', flow: '흐름', releases: '내보내기', trace: '실행 이력',
  'project-settings': '프로젝트 설정', board: '보드', detail: '상세', docs: '문서',
  workspace: '작업 공간', calendar: '캘린더', inbox: '알림', jobs: '실행', admin: '관리',
  search: '검색', lock: '잠금', link: '연결', mcp: 'MCP', blocked: '차단',
  decompose: '쪼개기', chevronRight: '다음', code: '코드', index: '색인', bundle: '묶음',
}
const RAIL = new Set(['today', 'calendar', 'epics', 'issues', 'board', 'code-session',
  'craft-session', 'knowledge', 'skills', 'flow', 'releases', 'trace', 'admin', 'project-settings'])

const svg = (p, s) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p.map((d) => `<path d="${d}"/>`).join('')}</svg>`
const cell = (k) => `      <figure><i>${svg(icons[k], 20)}</i><figcaption>${LABEL[k] || k}<span>${k}</span></figcaption></figure>`
const rail = Object.keys(icons).filter((k) => RAIL.has(k))
const rest = Object.keys(icons).filter((k) => !RAIL.has(k))

writeFileSync('foundations/icons.html', `<!-- @dsCard group="Foundations" name="Icons" subtitle="24×24 스트로크 · fill 없음 · currentColor — 아이콘 단독으로 뜻을 전달하지 않는다" viewport="640x640" -->
<!doctype html>
<html lang="ko" class="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Waggle — 아이콘</title>
<link rel="stylesheet" href="../styles.css" />
<style>
.demo { max-width: 620px; margin: 0 auto; padding: var(--w-space-6) var(--w-space-4); }
.demo-head { font-size: 11px; letter-spacing: 0.1em; text-transform: uppercase;
  opacity: 0.55; margin: var(--w-space-6) 0 var(--w-space-3); font-weight: 600; }
.demo-head:first-child { margin-top: 0; }
.set { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--w-space-2); }
figure { margin: 0; display: flex; align-items: center; gap: var(--w-space-2);
  padding: var(--w-space-2); border: 1px solid var(--w-border-subtle); border-radius: var(--w-radius-md); }
figure i { display: flex; color: var(--w-ink-secondary); }
figcaption { font-size: var(--w-text-label); line-height: 1.3; }
figcaption span { display: block; font-family: var(--w-font-mono); font-size: 9px; color: var(--w-ink-muted); }
.note { font-size: var(--w-text-body-sm); color: var(--w-ink-muted); max-width: 60ch; }
code { font-family: var(--w-font-mono); font-size: 0.92em; }
</style>
</head>
<body>
<main class="demo">
  <div class="demo-head">표면 레일 — ScreenId 와 1:1</div>
  <div class="set">
${rail.map(cell).join('\n')}
  </div>

  <div class="demo-head">공용</div>
  <div class="set">
${rest.map(cell).join('\n')}
  </div>

  <div class="demo-head">규칙</div>
  <p class="note">24×24 뷰박스에 <code>fill</code> 없이 <code>stroke-width:2</code>, 끝은 둥글게. 색은 항상 <code>currentColor</code> 라 놓인 자리의 잉크를 따라갑니다. 레일에서는 20px, 본문 안에서는 14~15px 로 씁니다.</p>
  <p class="note">표면마다 <b>다른 형태</b>를 줍니다 — 레일 전체가 같은 모양이면 아이콘이 아무것도 구분해 주지 못합니다. 그리고 아이콘은 장식이므로 항상 <code>aria-hidden</code> 입니다. 뜻은 동반 텍스트 라벨이 전달합니다.</p>
</main>
</body>
</html>
`)
console.log('icons:', Object.keys(icons).length, '| rail:', rail.length, '| other:', rest.length)
