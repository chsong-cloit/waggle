import { readFileSync, writeFileSync } from 'node:fs'

const src = readFileSync('../packages/ui/src/components/icon.tsx', 'utf8')
const block = src.slice(src.indexOf('export const icons = {'), src.indexOf('} as const satisfies'))
const icons = {}
for (const m of block.matchAll(/^\s*(?:'([^']+?)'|([A-Za-z]+)):\s*\[([\s\S]*?)\],\s*$/gm)) {
  const key = m[1] || m[2]
  const paths = [...m[3].matchAll(/'([^']*)'/g)].map((x) => x[1])
  if (key && paths.length) icons[key] = paths
}
const svg = (k, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[k].map((d) => `<path d="${d}"/>`).join('')}</svg>`

// lib/screens.ts — GROUP_ORDER 와 SCREENS 그대로. 그룹은 «상시·일·만들기·지식·되돌아보기·설정».
const GROUPS = [
  [['today', '오늘', 'h'], ['calendar', '캘린더', 'c']],
  [['epics', '에픽', 'e'], ['issues', '이슈', 'i'], ['board', '보드', 'b']],
  [['code-session', '코딩 세션', 'a'], ['craft-session', '일반 세션', 'w']],
  [['knowledge', '팀 문서', 'd'], ['skills', '스킬', 's']],
  [['flow', '흐름', 'f'], ['releases', '내보내기', 'v'], ['trace', '실행 이력', 'j']],
  [['admin', '공통 스킬', null], ['project-settings', '프로젝트 설정', null]],
]
const ACTIVE = 'epics'
const rail = GROUPS.map((g) => `      <div class="w-rail-group">
${g.map(([id, label]) => `        <button class="w-rail-btn"${id === ACTIVE ? ' aria-current="page"' : ''} title="${label}">${svg(id)}</button>`).join('\n')}
      </div>`).join('\n')

const kbdRows = GROUPS.flat().filter(([, , k]) => k).map(([, label, k]) =>
  `      <div class="kb"><span class="w-kbd">g</span><span class="w-kbd">${k}</span><b>${label}</b></div>`).join('\n')

writeFileSync('components/navigation.html', `<!-- @dsCard group="Components" name="Navigation" subtitle="16표면 레일 5그룹 + 상단바 — 아이콘만으로는 위치를 말하지 않는다" viewport="640x620" -->
<!doctype html>
<html lang="ko" class="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Waggle — 내비게이션</title>
<link rel="stylesheet" href="../styles.css" />
<style>
.demo { max-width: 620px; margin: 0 auto; padding: var(--w-space-6) var(--w-space-4); }
.demo-head { font-size: 11px; letter-spacing: 0.1em; text-transform: uppercase;
  opacity: 0.55; margin: var(--w-space-6) 0 var(--w-space-3); font-weight: 600; }
.demo-head:first-child { margin-top: 0; }
.shell { display: flex; height: 400px; border: 1px solid var(--w-border);
  border-radius: var(--w-radius-lg); overflow: hidden; background: var(--w-canvas); }
.body { display: flex; min-width: 0; flex: 1; flex-direction: column; }
.stage { flex: 1; display: flex; align-items: center; justify-content: center;
  color: var(--w-ink-muted); font-size: var(--w-text-body-sm); }
.kb { display: flex; align-items: center; gap: 6px; font-size: var(--w-text-label); }
.kb b { font-weight: 400; color: var(--w-ink-secondary); margin-left: 2px; }
.kbs { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--w-space-2); }
.note { font-size: var(--w-text-body-sm); color: var(--w-ink-muted); max-width: 60ch; }
code { font-family: var(--w-font-mono); font-size: 0.92em; }
</style>
</head>
<body>
<main class="demo">
  <div class="demo-head">셸</div>
  <div class="shell">
    <nav class="w-rail">
${rail}
    </nav>
    <div class="body">
      <header class="w-top">
        <span class="w-top-team">플랫폼팀</span>
        <span class="w-ink-muted" aria-hidden="true">/</span>
        <h1 class="w-heading-sm" style="margin:0">에픽</h1>
        <div class="w-grow"></div>
        <span class="w-top-who"><span class="w-avatar w-avatar-accent">송</span><span class="w-label w-ink-secondary">송찬흠</span></span>
        <button class="w-btn w-btn-sm w-btn-ghost">로그아웃</button>
      </header>
      <div class="stage">표면</div>
    </div>
  </div>

  <div class="demo-head">레일 — 5그룹으로 끊는다</div>
  <p class="note">
    상시(오늘·캘린더) / 일(에픽·이슈·보드) / 만들기(코딩 세션·일반 세션) / 지식(팀 문서·스킬) /
    되돌아보기(흐름·내보내기·실행 이력) / 설정. 그룹 사이는 1px 선으로 끊습니다.
    표면마다 <b>다른 아이콘 형태</b>를 주고, 활성 표면만 앰버 채움입니다.
  </p>
  <p class="note">
    권한이 없는 표면은 <b>비활성이 아니라 부재</b>입니다 — 회색으로 남겨 «있는데 못 쓴다»고 말하지 않고 레일에서 아예 뺍니다.
  </p>

  <div class="demo-head">상단바 — 지금 어디인지 말한다</div>
  <p class="note">
    <code>팀이름 / 표면이름</code> 입니다. 레일 아이콘만으로는 지금 어디인지 읽히지 않습니다.
    레일에 없는 상세 표면(이슈 상세 등)도 반드시 이름을 갖습니다 — 그러지 않으면 «플랫폼팀 /» 로 끝나 버립니다.
    화면 본문에서 같은 제목을 한 번 더 말하지 않습니다.
  </p>

  <div class="demo-head">키보드 완주 — <code>g</code> 다음 한 글자</div>
  <div class="kbs">
${kbdRows}
  </div>
  <p class="note">드래그 전용 조작은 두지 않습니다. 마우스로 되는 것은 키보드로도 됩니다.</p>
</main>
</body>
</html>
`)
console.log('navigation.html ok')
