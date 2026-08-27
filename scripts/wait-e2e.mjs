/**
 * E2E 스택 준비 대기.
 *
 * `docker compose up -d` 는 컨테이너가 뜬 시점에 돌아오지만 api 기동은 그보다 늦다.
 * 준비 전에 스위트를 시작하면 전 케이스가 ECONNREFUSED 로 깨지고, 그건 제품 결함처럼
 * 보인다 — 그래서 여기서 막는다.
 *
 * v2: 기다릴 대상은 **api 와 LLM 스텁** 둘이다. Keycloak 은 없다(서버 발급 계정).
 * 예전에는 없는 Keycloak 의 realm 문서를 180초 기다린 뒤 시간 초과로 끝났고,
 * 그 메시지는 「스택이 안 떴다」로 읽혀 원인을 반대로 가리켰다.
 */
const API = process.env.WAGGLE_E2E_API ?? 'http://localhost:53000'
const LLM = process.env.WAGGLE_E2E_LLM ?? 'http://localhost:58000'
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
  // DB 왕복까지 확인하는 프로브다 — 200 이면 스키마가 적용된 DB 에 닿는다는 뜻이다.
  ['api', `${API}/api/health`],
  ['llm 스텁', `${LLM}/health`],
]

for (const [name, url] of targets) {
  process.stdout.write(`대기: ${name} (${url}) `)
  for (;;) {
    if (await ok(url)) break
    if (Date.now() - started > DEADLINE_MS) {
      console.log('\n시간 초과 — `pnpm e2e:logs` 로 확인해 주세요.')
      process.exit(1)
    }
    process.stdout.write('.')
    await new Promise((r) => setTimeout(r, 2000))
  }
  console.log(' 준비됨')
}
