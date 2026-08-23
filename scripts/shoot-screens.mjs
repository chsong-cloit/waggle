/**
 * 16표면 시안 캡처 — 프리뷰 페이지를 라이트·다크로 전부 찍는다.
 *
 *   pnpm --filter @waggle/ui dev   # 먼저 5273 을 띄운다
 *   node scripts/shoot-screens.mjs [--mode dark|light|both]
 *
 * 결과: docs-v2/06-screens/_shots/<표면>.<모드>.png
 * 시안은 실제 앱 코드를 찍은 것이다 — 손으로 그린 아트보드가 아니다.
 */
import { chromium } from '/Users/4dplex/.npm/_npx/9833c18b2d85bc59/node_modules/playwright/index.mjs'
import { mkdir } from 'node:fs/promises'

const BASE = 'http://localhost:5273/preview.html'
const OUT = new URL('../docs-v2/06-screens/_shots/', import.meta.url).pathname

const SCREENS = [
  'entry', 'today', 'calendar', 'epics', 'issues', 'issue', 'board',
  'code-session', 'craft-session', 'knowledge', 'skills',
  'flow', 'releases', 'trace', 'admin', 'project-settings',
]

const modeArg = process.argv.includes('--mode') ? process.argv[process.argv.indexOf('--mode') + 1] : 'both'
const MODES = modeArg === 'both' ? ['dark', 'light'] : [modeArg]

await mkdir(OUT, { recursive: true })

// MCP가 받아둔 브라우저를 재사용한다 — 이그레스 없이 캡처하기 위함(추가 다운로드 금지).
const CHROME =
  process.env.WAGGLE_CHROME ??
  '/Users/4dplex/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'

const browser = await chromium.launch({ executablePath: CHROME })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })

for (const mode of MODES) {
  for (const id of SCREENS) {
    const url = `${BASE}?screen=${id}&bare${mode === 'light' ? '&light' : ''}`
    await page.goto(url, { waitUntil: 'networkidle' })
    await page.waitForTimeout(350)
    const file = `${OUT}${id}.${mode}.png`
    await page.screenshot({ path: file })
    console.log(`✓ ${id} (${mode})`)
  }
}

await browser.close()
console.log(`\n${SCREENS.length * MODES.length}장 → docs-v2/06-screens/_shots/`)
