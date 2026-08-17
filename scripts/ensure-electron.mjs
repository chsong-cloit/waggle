/**
 * Electron 런타임 바이너리 보증.
 *
 * pnpm 의 `allowBuilds` 는 스토어의 **평문 키**(`electron@43.4.0`)에는 postinstall 을
 * 돌려 주지만, peer 로 해석된 사본(`electron@43.4.0_supports-color@7.2.0`)에는 돌지 않는
 * 경우가 있다. 그런데 `apps/desktop` 이 실제로 링크하는 것은 후자다 — 그래서 설치는
 * 성공했는데 `electron-vite dev` 만 `Error: Electron uninstall` 로 죽는다.
 *
 * 오류 메시지가 원인을 전혀 가리키지 않으므로(설치 자체가 깨진 것처럼 읽힌다) 실행 전에
 * 확인하고 없으면 받아 온다. 이미 있으면 아무 일도 하지 않는다.
 */
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(join(process.cwd(), 'apps/desktop/package.json'))

let pkgPath
try {
  pkgPath = require.resolve('electron/package.json')
} catch {
  console.error('[ensure-electron] electron 패키지가 없습니다. `pnpm install` 을 먼저 실행하세요.')
  process.exit(1)
}

const dir = dirname(pkgPath)
if (existsSync(join(dir, 'path.txt'))) process.exit(0)

console.log('[ensure-electron] 런타임 바이너리가 없어 내려받습니다 —', dir)
try {
  execFileSync(process.execPath, ['install.js'], { cwd: dir, stdio: 'inherit' })
} catch {
  console.error(
    '[ensure-electron] 내려받기에 실패했습니다.\n' +
      `  수동: cd ${dir} && node install.js\n` +
      '  사내망이라면 ELECTRON_MIRROR 를 설정해야 할 수 있습니다.',
  )
  process.exit(1)
}
