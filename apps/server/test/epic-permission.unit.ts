/**
 * 에픽 쓰기 — **권한 스킴을 지난다**(A-13.1). 무늬는 `issue-permission.unit.ts` 와 같다.
 *
 * 실제로 있었던 일: 이슈 경로를 스킴으로 막은 뒤에도 에픽 컨트롤러(만들기·고치기·선후·지우기)와 에픽 쪼개기의
 * 일괄 만들기(`POST /api/issues/bulk`)는 스킴을 안 읽었다 — 권한 탭에서 «이슈 만들기»를 좁혀도 에픽 화면의
 * «선택한 N건 만들기»로는 그대로 이슈가 섰다. 데코레이터라 노드가 못 읽으므로 **소스를 읽어** 지킨다.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const WORK = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'src', 'modules', 'work')
const read = (name: string) => readFileSync(join(WORK, name), 'utf8')

/** 쓰기 라우트 → 몸통 첫 몇 줄. `@Post()` 처럼 경로가 빈 것도 센다. */
function writeRoutes(src: string): Array<{ key: string; head: string }> {
  const lines = src.split('\n')
  const out: Array<{ key: string; head: string }> = []
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*@(Post|Put|Patch|Delete)\(\s*(?:'([^']*)')?\s*\)/)
    if (!m) continue
    let j = i + 1
    while (j < lines.length && !/\)\s*(:\s*[^{]+)?\{\s*$/.test(lines[j])) j++
    out.push({ key: `${m[1].toUpperCase()} ${m[2] ?? ''}`.trim(), head: lines.slice(j + 1, j + 8).join('\n') })
  }
  return out
}

test('epic.controller.ts — 쓰기 라우트는 전부 권한 스킴(`this.may`)을 먼저 지나고, 행위 칸이 맞다', () => {
  const routes = writeRoutes(read('epic.controller.ts'))
  assert.ok(routes.length >= 5, '쓰기 라우트를 거의 못 찾았다 — 검사가 소스 모양을 놓쳤다')
  const want: Record<string, string> = {
    POST: 'issue_create',
    'PATCH :id': 'issue_edit',
    'POST :id/deps': 'issue_edit',
    'DELETE :id/deps': 'issue_edit',
    'DELETE :id': 'issue_delete',
  }
  for (const r of routes) {
    const action = want[r.key]
    assert.ok(action, `${r.key} — 이 쓰기의 스킴 칸을 정해 이 표에 넣는다`)
    assert.match(r.head, new RegExp(`await this\\.may\\(req, '${action}'`), `${r.key} → ${action}`)
  }
  assert.match(read('epic.controller.ts'), /assertMay\(this\.auth,/, '판정은 이슈 경로와 같은 함수(`assertMay` → `AuthService.can`)')
})

/** AI 초안·후보·재판정은 아무것도 쓰지 않는다 · 실행 기록은 그 실행의 주인만 — 스킴 칸이 없다. */
const OPEN: Record<string, string> = {
  'POST epics/:id/draft': 'AI 초안 — 아무것도 쓰지 않는다(넣는 것은 에픽 PATCH 가 한다)',
  'POST epics/:id/split': 'AI 후보 — 아무것도 만들지 않는다',
  'POST epics/:id/split/dedupe': '읽기 — 중복만 다시 본다',
  'POST runs/:runId/artifacts/:artifactId/accept': '실행 기록 — 그 실행의 주인만(서비스가 본다)',
  'POST runs/:id/answer': '실행 — 그 실행의 주인만',
  'POST runs/:id/sandbox': '격리 실행 — 그 실행의 주인만',
}

test('epic-ai.controller.ts — 이슈를 세우는 «선택한 N건 만들기»와 그 되돌리기는 «이슈 만들기»를 지난다', () => {
  const routes = writeRoutes(read('epic-ai.controller.ts'))
  const keys = new Set(routes.map((r) => r.key))
  for (const k of Object.keys(OPEN)) assert.ok(keys.has(k), `${k} 는 없는 라우트다`)
  const missing = routes
    .filter((r) => !(r.key in OPEN))
    .filter((r) => !/assertMay\(this\.auth,[\s\S]{0,80}'issue_create'/.test(r.head))
    .map((r) => r.key)
  assert.deepEqual(missing, [], '권한 스킴을 지나지 않는 에픽 AI 쓰기')
})
