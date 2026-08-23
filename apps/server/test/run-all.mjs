/**
 * E2E 러너.
 *
 * 이전 구현(`for f in ...; do node "$f" || exit 1; done`)은 첫 실패에서 멈춰서
 * 뒤 스위트의 상태를 알 수 없었다. 게다가 호출부가 출력을 `| tail` 로 받으면
 * 파이프라인 종료 코드가 tail 의 0 이라 **실패가 통과로 보인다.**
 * 여기서는 전 스위트를 끝까지 돌리고, 집계를 찍고, 하나라도 실패하면 1 로 끝낸다.
 *
 * 대상 스택은 기본이 **E2E 전용 스택**(포트 53000/58080)이다 — 기본 스택은
 * `infra/compose/.env` 로 실제 vLLM 을 보고 있어 스텁 지시자 기반 단언이 비결정적이다.
 * 기본 스택을 향해 돌리려면 WAGGLE_E2E_API·WAGGLE_E2E_KC 를 직접 주면 된다.
 */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'

process.env.WAGGLE_E2E_API ??= 'http://localhost:53000'
process.env.WAGGLE_E2E_KC ??= 'http://localhost:58080'

const only = process.argv.slice(2)
const files = readdirSync('test')
  .filter((f) => f.endsWith('.e2e.mjs') || f.endsWith('.unit.ts'))
  .filter((f) => only.length === 0 || only.some((o) => f.includes(o)))
  .sort()

console.log(`대상 스택 — api=${process.env.WAGGLE_E2E_API} kc=${process.env.WAGGLE_E2E_KC}`)

const results = []
for (const f of files) {
  console.log(`\n=== test/${f} ===`)
  // `.unit.ts` 는 스택 없이 도는 단위 테스트 — 노드 타입 스트리핑 + 내장 러너로 돌린다.
  const argv = f.endsWith('.unit.ts') ? ['--test', `test/${f}`] : [`test/${f}`]
  const r = spawnSync(process.execPath, argv, { stdio: 'inherit' })
  results.push({ file: f, code: r.status ?? 1 })
}

console.log('\n────── 집계 ──────')
for (const { file, code } of results) {
  console.log(`${code === 0 ? '통과' : '실패'}  ${file}${code === 0 ? '' : ` (exit ${code})`}`)
}
const failed = results.filter((r) => r.code !== 0)
console.log(`\n${results.length - failed.length}/${results.length} 스위트 통과`)
process.exit(failed.length === 0 ? 0 : 1)
