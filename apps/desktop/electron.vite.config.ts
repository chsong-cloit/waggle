import { resolve } from 'node:path'
import { apiPort } from '../../packages/ui/api-port.mjs'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const uiRoot = resolve(__dirname, '../../packages/ui')

/**
 * 패키징된 앱이 바라볼 서버 — **빌드 시점에 고정한다**(A-18: 서버 주소는 데스크탑 앱
 * 배포 형상이 정하고 사용자에게 묻지 않는다).
 *
 * 예: `WAGGLE_SERVER_URL=https://waggle.사내주소 pnpm package:desktop`
 *
 * 개발에서는 비워 둔다 — renderer 가 Vite 프록시(`/api` → 로컬 api)를 타야 하기 때문이다.
 */
function serverUrl(): string {
  const raw = process.env.WAGGLE_SERVER_URL?.trim()
  if (!raw) return ''
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error(`WAGGLE_SERVER_URL 이 URL 이 아닙니다: ${raw}`)
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`WAGGLE_SERVER_URL 은 http(s) 여야 합니다: ${raw}`)
  }
  // 뒤 슬래시를 남기면 `${API_BASE}/api/me` 가 `//api/me` 가 된다.
  return raw.replace(/\/+$/, '')
}

const SERVER_URL = serverUrl()

/**
 * renderer 의 API 주소는 `import.meta.env.VITE_API_BASE` 단일 출처다 —
 * 웹 빌드(`packages/ui`)와 **같은 변수**를 쓴다. Vite 는 `VITE_` 로 시작하는
 * 프로세스 환경변수를 그대로 주입하므로 여기서 넘겨주면 된다.
 */
if (SERVER_URL) process.env.VITE_API_BASE = SERVER_URL

if (!SERVER_URL && process.argv.includes('build')) {
  // 죽이지는 않는다 — CI 의 컴파일 확인도 같은 명령을 쓴다. 대신 조용히 넘어가지 않는다.
  console.warn(
    '\n[waggle] ⚠ WAGGLE_SERVER_URL 없이 빌드합니다.\n' +
    '        이 산출물을 패키징하면 앱이 어떤 서버도 알지 못한 채 뜹니다(창에 그 사실이 뜹니다).\n' +
    '        배포용이면: WAGGLE_SERVER_URL=https://waggle.사내주소 pnpm package:desktop\n',
  )
}

/**
 * renderer 는 `packages/ui` 를 그대로 빌드한다 — 브라우저와 Electron 이
 * **SPA 단일 코드베이스**를 공유한다는 AD-10 요건 때문이다. 데스크톱 전용 renderer 소스는 없다.
 */
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    // main 도 같은 값을 알아야 한다 — CSP 의 connect-src 와 항해 허용 목록이 이 주소로 열린다.
    define: { __WAGGLE_SERVER_URL__: JSON.stringify(SERVER_URL) },
    build: { rollupOptions: { input: resolve(__dirname, 'src/main/index.ts') } },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        /**
         * preload 가 둘이다.
         *
         * `index` 는 **우리 화면**에 붙는 다리(OS 통합·브로커)이고, `browser-probe` 는
         * **열어 본 웹페이지**에 붙는 탐침이다. 둘을 한 파일로 합치면 남의 사이트에
         * 우리 IPC 다리가 실려 나간다 — 그 순간 아무 웹사이트나 Waggle 앱에 말을 걸 수 있다.
         */
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          'browser-probe': resolve(__dirname, 'src/preload/browser-probe.ts'),
        },
      },
    },
  },
  renderer: {
    root: uiRoot,
    plugins: [react(), tailwindcss()],
    resolve: { alias: { '@': resolve(uiRoot, 'src') } },
    // 포트를 고정한다. strictPort 없이 두면 electron-vite 가 "다른 포트로 옮긴다"고
    // 출력해 놓고 실제로는 원래 포트에 바인딩하는 경우가 있어, main 이 받는
    // ELECTRON_RENDERER_URL 과 실제 서버 포트가 어긋난다(창이 빈 채로 뜬다).
    server: {
      port: 5274,
      strictPort: true,
      proxy: {
        // 웹과 **같은 곳**에서 읽는다 — `infra/compose/.env`. 여기 박아 두면
        // 포트를 옮긴 순간 로그인부터 실패하고, 그 말은 원인을 안 가리킨다.
        '/api': `http://localhost:${apiPort()}`,
      },
    },
    build: {
      // electron-vite 는 renderer 도 미니파이하지 않고 넘긴다 — 명시적으로 켠다.
      // (main·preload 는 스택 트레이스를 위해 기본 비미니파이로 둔다.)
      minify: 'esbuild',
      rollupOptions: { input: resolve(uiRoot, 'index.html') },
    },
  },
})
