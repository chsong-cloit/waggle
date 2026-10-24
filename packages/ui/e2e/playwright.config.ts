import { defineConfig } from '@playwright/test'
import { fileURLToPath } from 'node:url'

/**
 * UI E2E — **실제 브라우저로 화면을 누른다.**
 *
 * 대상은 E2E 전용 스택이다(`pnpm e2e:up`, AGENTS.md 「E2E 스택」). 기본 스택(3000/3100)은
 * 사내 모델을 보고 있어 스텁 지시자(`[[TOOL:…]]`)를 따르지 않는다 — 시험이 결정적이지 않다.
 *
 * 흐름: 이 설정이 Vite 개발 서버를 `API_PORT=53000 UI_PORT=5275` 로 띄운다(이미 떠 있으면
 * 그대로 쓴다). 브라우저는 `http://127.0.0.1:5275` 를 열고, `/api` 는 Vite 프록시가 E2E 스택으로 넘긴다.
 *
 * 프로젝트 셋
 *  - `setup`  — 스택이 살아 있는지 · 개발 서버가 정말 E2E 스택을 보는지 확인하고, 역할별 세션을 한 번 만든다.
 *  - `ui`     — 표면 시험(`*.spec.ts`). 병렬로 돈다.
 *  - `global` — 프로젝트 전체 설정(상태·워크플로·이슈 타입)이나 공유 계정의 설정처럼 **다른 시험이
 *               보는 것을 바꾸는** 시험(`*.global.spec.ts`). `ui` 가 다 끝난 뒤 하나씩 돈다.
 *               `ui` 의 teardown 으로 붙여 둔 이유: dependencies 로 붙이면 `ui` 에 실패가 하나만 있어도
 *               통째로 건너뛰어져 「안 돌았는데 빨간 줄이 없는」 상태가 된다. teardown 은 실패해도 돈다.
 *
 * 실행: `pnpm test:ui` (루트) — 파일 하나만: `pnpm test:ui entry.spec.ts --no-deps`
 */

const UI_PORT = Number(process.env.WAGGLE_E2E_UI_PORT ?? 5275)
/** `apps/server/test/_auth.mjs` 와 같은 환경 변수 — 두 시험이 같은 스택을 본다. */
const API = process.env.WAGGLE_E2E_API ?? 'http://localhost:53000'
const API_PORT = new URL(API).port || '80'
const UI_DIR = fileURLToPath(new URL('..', import.meta.url))

export default defineConfig({
  testDir: '.',
  outputDir: './.results',
  /*
   * 병렬 3 — E2E 스택(api 하나 · worker 하나 · 스텁 모델 하나)이 함께 받는 양이다.
   * 더 올리면 AI 턴을 기다리는 시험이 서로의 잡 뒤에 줄을 서서 시간 초과로 떨어진다.
   */
  workers: Number(process.env.WAGGLE_E2E_WORKERS ?? 3),
  fullyParallel: true,
  /** 재시도하지 않는다 — 두 번째에 통과한 시험은 플레이키를 숨긴다. */
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { outputFolder: './.report', open: 'never' }]],

  use: {
    baseURL: `http://127.0.0.1:${UI_PORT}`,
    // 브라우저를 내려받지 않는다 — 이 컴퓨터의 Chrome 을 쓴다.
    channel: 'chrome',
    headless: !process.env.HEADED,
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 10_000,
    // 개발 서버는 처음 여는 모듈을 그 자리에서 변환한다 — 워커의 첫 화면은 몇 초 걸린다.
    navigationTimeout: 30_000,
  },

  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts$/ },
    {
      name: 'ui',
      testMatch: /\.spec\.ts$/,
      testIgnore: /\.global\.spec\.ts$/,
      dependencies: ['setup'],
      teardown: 'global',
    },
    {
      name: 'global',
      testMatch: /\.global\.spec\.ts$/,
      workers: 1,
      fullyParallel: false,
    },
  ],

  webServer: {
    command: 'pnpm exec vite --strictPort',
    cwd: UI_DIR,
    url: `http://127.0.0.1:${UI_PORT}`,
    // 이미 떠 있으면 그대로 쓴다(`.claude/launch.json` 의 `waggle-ui-e2e` 와 같은 값).
    // 다른 API_PORT 로 떠 있는 서버를 집어 오는 경우는 `auth.setup.ts` 가 잡는다.
    reuseExistingServer: true,
    timeout: 60_000,
    env: { API_PORT, UI_PORT: String(UI_PORT) },
    stdout: 'ignore',
    stderr: 'pipe',
  },
})
