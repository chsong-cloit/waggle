/**
 * E2E 스택 준비 대기.
 *
 * `docker compose up -d` 는 컨테이너가 뜬 시점에 돌아오지만 api 기동은 그보다 늦다.
 * 준비 전에 스위트를 시작하면 전 케이스가 ECONNREFUSED 로 깨지고, 그건 제품 결함처럼
 * 보인다 — 그래서 여기서 막는다.
 *
 * v2: 기다릴 대상은 **api · LLM 스텁 · worker** 셋이다. Keycloak 은 없다(서버 발급 계정).
 * 예전에는 없는 Keycloak 의 realm 문서를 180초 기다린 뒤 시간 초과로 끝났고,
 * 그 메시지는 「스택이 안 떴다」로 읽혀 원인을 반대로 가리켰다.
 *
 * **worker 도 기다린다.** 턴·요약·규칙은 worker 가 잡 큐에서 꺼내 돌린다. api 만 떠 있으면 턴은
 * 만들어지지만 아무도 돌리지 않아, 스위트는 「턴이 끝난다」에서 40번 기다린 뒤 `running` 으로 깨진다 —
 * 그 메시지는 «모델이 느리다» 로 읽힌다. worker 에는 HTTP 가 없고 api 에도 worker 를 묻는 길이 없으므로
 * (새 공개 엔드포인트는 만들지 않는다) **compose 의 worker healthcheck** 를 본다 — 잡 큐가 최근에 DB 까지
 * 닿았을 때만 healthy 다(`apps/server/src/entry/worker.ts`). healthcheck 첫 판정은 `interval`(30초) 뒤라
 * 그만큼은 기다린다.
 */
import { execFileSync } from 'node:child_process'

const API = process.env.WAGGLE_E2E_API ?? 'http://localhost:53000'
const LLM = process.env.WAGGLE_E2E_LLM ?? 'http://localhost:58000'
/** compose 프로젝트 이름 — `package.json` 의 `e2e:up` 이 `-p waggle-e2e` 로 띄운다. */
const PROJECT = process.env.WAGGLE_E2E_PROJECT ?? 'waggle-e2e'
const DEADLINE_MS = Number(process.env.WAGGLE_E2E_WAIT_MS ?? 180_000)

const ok = async (url) => {
  try {
    const r = await fetch(url)
    return r.ok
  } catch {
    return false
  }
}

/**
 * compose 의 worker 컨테이너 상태 — 라벨로 찾는다(compose 파일 경로를 몰라도 된다).
 * 돌려주는 것: `healthy` · `starting` · `unhealthy` · `exited`(죽었다) · `missing`(컨테이너가 없다).
 */
const workerHealth = () => {
  try {
    const ids = execFileSync('docker', [
      'ps', '-a', '-q',
      '--filter', `label=com.docker.compose.project=${PROJECT}`,
      '--filter', 'label=com.docker.compose.service=worker',
    ], { encoding: 'utf8' }).split('\n').map((s) => s.trim()).filter(Boolean)
    if (ids.length === 0) return 'missing'
    const state = JSON.parse(execFileSync('docker', ['inspect', '--format', '{{json .State}}', ids[0]], { encoding: 'utf8' }))
    if (state.Status !== 'running') return 'exited'
    return state.Health?.Status ?? 'starting'
  } catch {
    return 'missing'
  }
}

const started = Date.now()
const targets = [
  // DB 왕복까지 확인하는 프로브다 — 200 이면 스키마가 적용된 DB 에 닿는다는 뜻이다.
  ['api', `${API}/api/health`, () => ok(`${API}/api/health`)],
  ['llm 스텁', `${LLM}/health`, () => ok(`${LLM}/health`)],
  [
    'worker',
    `compose ${PROJECT} · worker healthcheck`,
    async () => {
      const h = workerHealth()
      // 죽은 worker 를 180초 기다리지 않는다 — 기동 실패(마이그레이션·설정)는 바로 말한다.
      if (h === 'exited') {
        console.log('\nworker 가 멈췄습니다 — `pnpm e2e:logs` 로 worker 기동 로그를 확인해 주세요.')
        process.exit(1)
      }
      return h === 'healthy'
    },
  ],
]

for (const [name, where, ready] of targets) {
  process.stdout.write(`대기: ${name} (${where}) `)
  for (;;) {
    if (await ready()) break
    if (Date.now() - started > DEADLINE_MS) {
      console.log('\n시간 초과 — `pnpm e2e:logs` 로 확인해 주세요.')
      process.exit(1)
    }
    process.stdout.write('.')
    await new Promise((r) => setTimeout(r, 2000))
  }
  console.log(' 준비됨')
}
