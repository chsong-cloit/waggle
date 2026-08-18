/**
 * E2E 스택 준비 대기.
 *
 * `docker compose up -d` 는 컨테이너가 뜬 시점에 돌아오지만, Keycloak 렐름 임포트와
 * api 기동은 그보다 늦다. 준비 전에 스위트를 시작하면 전 케이스가 401/ECONNREFUSED 로
 * 깨지고, 그건 제품 결함처럼 보인다 — 그래서 여기서 막는다.
 */
const API = process.env.WAGGLE_E2E_API ?? 'http://localhost:53000'
const KC = process.env.WAGGLE_E2E_KC ?? 'http://localhost:58080'
const DEADLINE_MS = Number(process.env.WAGGLE_E2E_WAIT_MS ?? 180_000)

const ok = async (url) => {
  try {
    const r = await fetch(url)
    return r.ok
  } catch {
    return false
  }
}

const started = Date.now()
const targets = [
  ['api', `${API}/api/health`],
  ['keycloak', `${KC}/realms/waggle/.well-known/openid-configuration`],
]

for (const [name, url] of targets) {
  process.stdout.write(`대기: ${name} (${url}) `)
  for (;;) {
    if (await ok(url)) break
    if (Date.now() - started > DEADLINE_MS) {
      console.log('\n시간 초과 — `docker compose -p waggle-e2e logs` 로 확인해 주세요.')
      process.exit(1)
    }
    process.stdout.write('.')
    await new Promise((r) => setTimeout(r, 2000))
  }
  console.log(' 준비됨')
}
