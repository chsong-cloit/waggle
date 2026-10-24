import { test as setup, expect } from '@playwright/test'
import { API_DIRECT, ROLES, loginSession, writeSessionFile } from './fixtures.ts'

/**
 * 시험 전 한 번 — **스택을 확인하고 역할별 세션을 만든다.**
 *
 * 스택이 없으면 건너뛰지 않고 실패한다. 「스택이 없어서 건너뜀」이 초록으로 보이면
 * 아무도 안 돌린 채 통과가 쌓인다(`apps/server/test/_auth.mjs` 의 `requireStack` 과 같은 이유).
 */
setup('E2E 스택에 닿고, 역할별 세션을 만든다', async ({ request }) => {
  /*
   * 몇 번 두드린다 — 개발 서버를 막 띄운 직후 프록시를 지나는 첫 요청이 5~10초 멈춘 적이 있다(원인 미확정).
   * 한 번만 보고 실패시키면 스택은 멀쩡한데 실행 전체가 빨개진다. 30초 안에 한 번도 못 닿으면 그때 실패한다.
   */
  let last = ''
  let reached = false
  for (let i = 0; i < 10 && !reached; i++) {
    const health = await request.get('/api/health', { timeout: 3_000 }).catch((e: Error) => e)
    if (!(health instanceof Error) && health.ok()) reached = true
    else last = health instanceof Error ? health.message.split('\n')[0] : `health ${health.status()}`
  }
  if (!reached) {
    throw new Error(`개발 서버를 거쳐 API 에 닿지 못했습니다 — ${last}\n  E2E 스택을 먼저 띄우세요: pnpm e2e:up`)
  }

  for (const role of ROLES) writeSessionFile(await loginSession(request, role))

  /*
   * 개발 서버가 **정말 E2E 스택으로** 넘기는가.
   *
   * 실행기·`reuseExistingServer` 는 그 포트에 떠 있는 것이면 무엇이든 집는다. 다른 API_PORT 로 띄운 vite 였다면
   * 시험은 기본 스택(사내 모델)을 향해 돌고, 증상은 「스텁 지시자를 안 따른다」로만 보인다.
   * 프록시로 받은 토큰을 E2E 스택에 직접 내밀어 본다 — 같은 스택이면 받아 준다.
   */
  const viaProxy = await loginSession(request, 'member')
  const direct = await request.get(`${API_DIRECT}/api/me`, {
    headers: { authorization: `Bearer ${viaProxy.token}` },
  }).catch((e: Error) => e)
  const sameStack = !(direct instanceof Error) && direct.ok()
  await request.post('/api/auth/logout', { headers: { authorization: `Bearer ${viaProxy.token}` } })
  expect(
    sameStack,
    `화면 서버(${new URL(setup.info().project.use.baseURL ?? '').port})의 /api 가 E2E 스택(${API_DIRECT})이 아닌 곳을 보고 있습니다 — ` +
      '그 포트의 vite 를 끄고 다시 돌리면 실행기가 API_PORT=53000 으로 띄웁니다(얼린 빌드면 test:ui:frozen 이 띄운 것만 쓰세요).',
  ).toBe(true)
})

/*
 * 개발 서버 데우기 — 처음 여는 화면은 vite 가 모듈을 그 자리에서 변환한다(수 초).
 * 여기서 한 번 열어 두지 않으면 워커 셋이 동시에 차가운 서버를 두드려 첫 시험들이 15초씩 걸린다.
 */
setup('개발 서버가 화면을 그린다', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: '로그인', exact: true })).toBeVisible({ timeout: 30_000 })
})
