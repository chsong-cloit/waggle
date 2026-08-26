import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * 서버가 떠 있는 포트 — **한 곳에서만 정한다.**
 *
 * 이 값은 세 곳이 알아야 한다: compose(컨테이너를 그 포트로 내보낸다), 웹 vite,
 * 데스크탑 vite. 셋이 각자 알고 있으면 반드시 어긋난다.
 *
 * 실제로 어긋났다. 두 vite 가 `localhost:3000` 을 박아 두고 있었는데, 그 포트를
 * 다른 프로젝트가 쓰고 있어서 요청이 엉뚱한 서버로 갔다. 사람이 본 증상은
 * **「로그인 실패」** — 원인을 전혀 가리키지 않는 말이다.
 *
 * 그래서 compose 가 읽는 `infra/compose/.env` 를 여기서도 읽는다. 포트를 옮길
 * 때 고칠 곳이 한 군데면 어긋날 수가 없다. 셸 환경 변수가 있으면 그게 이긴다 —
 * 한 번만 다른 포트로 띄워 보는 경우가 있다.
 */
export function apiPort() {
  if (process.env.API_PORT) return Number(process.env.API_PORT)
  try {
    const env = readFileSync(fileURLToPath(new URL('../../infra/compose/.env', import.meta.url)), 'utf8')
    const hit = /^\s*API_PORT\s*=\s*(\d+)/m.exec(env)
    if (hit) return Number(hit[1])
  } catch {
    // `.env` 는 커밋되지 않는 파일이라 없을 수 있다. 없으면 기본값이 맞다.
  }
  return 3000
}
