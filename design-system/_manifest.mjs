import { readFileSync, writeFileSync, readdirSync } from 'node:fs'

// 카드 색인은 각 미리보기 첫 줄의 @dsCard 주석에서 나온다 — 손으로 두 번 적지 않는다.
const cards = []
for (const dir of ['foundations', 'components']) {
  for (const f of readdirSync(dir).sort()) {
    const head = readFileSync(`${dir}/${f}`, 'utf8').split('\n')[0]
    const m = head.match(/^<!--\s*@dsCard\s+(.*?)\s*-->$/)
    if (!m) { console.warn('!! @dsCard 없음:', `${dir}/${f}`); continue }
    const attrs = {}
    for (const a of m[1].matchAll(/(\w+)="([^"]*)"/g)) attrs[a[1]] = a[2]
    cards.push({ path: `${dir}/${f}`, group: attrs.group, viewport: attrs.viewport, subtitle: attrs.subtitle, name: attrs.name })
  }
}

// 토큰은 styles.css :root 에서 읽는다.
const css = readFileSync('styles.css', 'utf8')
const root = css.slice(css.indexOf(':root {'), css.indexOf('.dark {'))
const kindOf = (n) =>
  n.startsWith('--w-space') ? 'spacing'
  : n.startsWith('--w-radius') ? 'radius'
  : n.startsWith('--w-font') || n.startsWith('--w-text') ? 'font'
  : 'color'
const tokens = []
for (const m of root.matchAll(/(--w-[\w-]+):\s*([^;]+);/g)) {
  tokens.push({ name: m[1], value: m[2].trim(), kind: kindOf(m[1]), definedIn: 'styles.css' })
}

writeFileSync('_ds_manifest.json', JSON.stringify({
  namespace: 'Waggle_waggle',
  components: [],
  startingPoints: [],
  cards,
  templates: [],
  hasThumbnailHtml: true,
  globalCssPaths: ['styles.css'],
  tokens,
  themes: [],
  fonts: [],
  brandFonts: [
    { family: 'Pretendard Variable', status: 'ok', tokens: ['--w-font-sans'], path: 'styles.css' },
    { family: 'JetBrains Mono', status: 'ok', tokens: ['--w-font-mono'], path: 'styles.css' },
  ],
}, null, 2))

console.log('cards:', cards.length, '| tokens:', tokens.length)
console.log(cards.map((c) => `  ${c.group.padEnd(12)} ${c.name.padEnd(20)} ${c.viewport}`).join('\n'))
