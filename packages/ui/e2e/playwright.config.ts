import { defineConfig, type ReporterDescription } from '@playwright/test'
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
 *               보는 것을 바꾸는** 시험(`*.global.spec.ts`). 하나씩 돈다.
 *
 * **ui → global 순서는 실행기(`e2e/run.ts`)가 정한다** — 두 단계를 차례로 따로 돌리고 종료 코드를 합친다.
 *  예전에는 global 을 ui 의 teardown 으로 붙였다(dependencies 로 붙이면 ui 에 실패가 하나만 있어도 global 이
 *  통째로 건너뛰어진다 — teardown 은 실패해도 돈다). 그런데 teardown·dependency 프로젝트에는 파일 필터가 안 먹어서
 *  `pnpm test:ui entry.spec.ts` 가 전역 시험을 «전부» 함께 돌렸다. 실행기는 같은 필터를 두 단계에 그대로 넘긴다 —
 *  그래서 필터에 걸린 전역 시험만 돌고, ui 가 실패해도 global 단계는 돈다.
 *  global 은 setup 에만 기댄다. 전역 시험끼리 다른 실행과 겹치지 않게 하는 잠금은 `global-lock.ts`.
 *
 * 실행 하나 = 결과 폴더 하나 — `e2e/.results/<실행 id>/<프로젝트>/`, 보고서 `e2e/.report/<실행 id>/`.
 *  동시에 돈 실행이 공용 폴더를 지워 서로의 trace 쓰기가 `ENOENT` 로 깨졌다. 실행 id 는 `WAGGLE_E2E_RUN_ID`
 *  (없으면 여기서 만든다 — 워커는 이 환경을 물려받는다), 폴더는 `WAGGLE_E2E_RESULTS`·`WAGGLE_E2E_REPORT` 로 바꾼다.
 *
 * 화면 서버: `WAGGLE_E2E_UI_PORT` 가 있으면 **그 포트에 떠 있는 것**을 쓰고 아무것도 띄우지 않는다(얼린 빌드 —
 *  `pnpm --filter @waggle/ui test:ui:frozen`). 없으면 5275 의 개발 서버를 쓰거나 띄운다.
 *
 * 실행: `pnpm test:ui [파일·옵션]` (루트) — README 「돌리는 법」.
 */

/** 실행 id — 사람이 읽을 수 있게 시각 + pid. 같은 초에 두 실행이 떠도 pid 로 갈린다. */
process.env.WAGGLE_E2E_RUN_ID ||= `${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}-${process.pid}`
const RUN_ID = process.env.WAGGLE_E2E_RUN_ID

/** 얼린 빌드·이미 띄운 서버를 쓰는 경우 — 있으면 webServer 를 두지 않는다. */
const FIXED_UI_PORT = process.env.WAGGLE_E2E_UI_PORT
const UI_PORT = Number(FIXED_UI_PORT ?? 5275)
/** `apps/server/test/_auth.mjs` 와 같은 환경 변수 — 두 시험이 같은 스택을 본다. */
const API = process.env.WAGGLE_E2E_API ?? 'http://localhost:53000'
const API_PORT = new URL(API).port || '80'
const UI_DIR = fileURLToPath(new URL('..', import.meta.url))
const E2E_DIR = fileURLToPath(new URL('.', import.meta.url))
const RESULTS = process.env.WAGGLE_E2E_RESULTS ?? `${E2E_DIR}.results/${RUN_ID}`
const REPORT = process.env.WAGGLE_E2E_REPORT ?? `${E2E_DIR}.report/${RUN_ID}`

/**
 * 보고. 실행기는 단계마다 blob 을 받아 끝에 html 하나로 합친다(`WAGGLE_E2E_BLOB_DIR`) — 단계마다 html 을 쓰면
 * 뒤 단계가 앞 단계 보고서를 덮는다. 실행기 없이 바로 부르면 html 을 바로 쓴다.
 */
const reporter: ReporterDescription[] = process.env.WAGGLE_E2E_BLOB_DIR
  ? [['list'], ['blob', { outputDir: process.env.WAGGLE_E2E_BLOB_DIR }]]
  : [['list'], ['html', { outputFolder: REPORT, open: 'never' }]]

export default defineConfig({
  testDir: '.',
  outputDir: RESULTS,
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
  reporter,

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

  // 프로젝트마다 결과 폴더를 따로 둔다 — Playwright 는 실행을 시작할 때 «그 실행이 도는» 프로젝트의 폴더를 비운다.
  // 한 폴더를 같이 쓰면 global 단계가 시작하면서 앞 ui 단계의 trace 를 지운다.
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts$/, outputDir: `${RESULTS}/setup` },
    {
      name: 'ui',
      testMatch: /\.spec\.ts$/,
      testIgnore: /\.global\.spec\.ts$/,
      dependencies: ['setup'],
      outputDir: `${RESULTS}/ui`,
    },
    {
      name: 'global',
      testMatch: /\.global\.spec\.ts$/,
      dependencies: ['setup'],
      workers: 1,
      fullyParallel: false,
      outputDir: `${RESULTS}/global`,
    },
  ],

  webServer: FIXED_UI_PORT ? undefined : {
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
