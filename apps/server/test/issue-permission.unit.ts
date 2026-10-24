/**
 * 이슈·코멘트·스프린트 쓰기 — **권한 스킴을 지난다**(A-13.1).
 *
 * 실제로 있었던 일: 권한 탭에서 «이슈 삭제»를 팀장·관리자로 좁혀도 팀원 토큰의 `DELETE /api/issues/:id` 가
 * 지나갔다 — 이슈 경로는 스킴을 읽지 않았다. 컨트롤러는 데코레이터라 노드가 그대로 못 읽으므로 **소스를 읽어** 지킨다
 * (`settings-guard.unit.ts` 와 같은 방식). 실제 403 은 서버 E2E(`v2-core.e2e.mjs` ⑰)가 본다.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bulkActions, WORK_PERMISSION_DENIED } from '../src/modules/work/issue-permission.ts'

const WORK = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'src', 'modules', 'work')
const read = (name: string) => readFileSync(join(WORK, name), 'utf8')

/** 쓰기 라우트 → 몸통 첫 몇 줄. */
function writeRoutes(src: string): Array<{ key: string; head: string }> {
  const lines = src.split('\n')
  const out: Array<{ key: string; head: string }> = []
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*@(Post|Put|Patch|Delete)\(\s*'([^']*)'\s*\)/)
    if (!m) continue
    let j = i + 1
    while (j < lines.length && !/\)\s*(:\s*[^{]+)?\{\s*$/.test(lines[j])) j++
    out.push({ key: `${m[1].toUpperCase()} ${m[2]}`, head: lines.slice(j + 1, j + 8).join('\n') })
  }
  return out
}

/** 스킴 칸이 없는 쓰기 — 사유가 없으면 넣지 않는다. */
const OPEN: Record<string, string> = {
  'POST issues/query': '읽기 — 조건으로 찾기만 한다',
  'POST issues/:id/transition/check': '읽기 — 옮겨도 되는지 묻기만 한다',
  'PATCH comments/:id': '본인 코멘트 고치기 — 서비스가 «본인만»을 막는다',
  'DELETE comments/:id': '본인 코멘트 지우기 — 서비스가 «본인만»을 막는다',
  'POST issues/:id/watch': '개인 알림 구독 — 스킴 칸이 없다',
  'DELETE issues/:id/watch': '개인 알림 구독 — 스킴 칸이 없다',
  'POST issues/:id/vote': '개인 투표 — 스킴 칸이 없다',
  'DELETE issues/:id/vote': '개인 투표 — 스킴 칸이 없다',
  'POST saved-filters': '개인 저장 조건',
  'PATCH saved-filters/:id': '개인 저장 조건 — 서비스가 «주인만»을 막는다',
  'DELETE saved-filters/:id': '개인 저장 조건 — 서비스가 «주인만»을 막는다',
  'POST saved-filters/:id/subscribe': '개인 구독',
  'DELETE saved-filters/:id/subscribe': '개인 구독',
  'POST saved-filters/:id/clone': '개인 저장 조건',
  'POST issues/:id/draft': 'AI 초안 — 아무것도 쓰지 않는다(저장은 PATCH 가 한다)',
  'POST issues/:id/estimate': 'AI 추정 — 아무것도 쓰지 않는다(넣는 것은 PATCH 가 한다)',
  'POST issues/query/draft': 'AI 조건 초안 — 아무것도 쓰지 않는다',
  'POST issues/export': '읽기 — 내보내기',
}

test('issue.controller.ts — 쓰기 라우트는 전부 권한 스킴(`this.may` · `sprintManager`)을 먼저 지난다', () => {
  const routes = writeRoutes(read('issue.controller.ts'))
  assert.ok(routes.length > 20, '쓰기 라우트를 거의 못 찾았다 — 검사가 소스 모양을 놓쳤다')
  const missing = routes
    .filter((r) => !(r.key in OPEN))
    .filter((r) => !/await this\.(may|sprintManager)\(req/.test(r.head))
    .map((r) => r.key)
  assert.deepEqual(missing, [], '권한 스킴을 지나지 않는 이슈 쓰기')
})

test('면제 목록의 라우트는 실제로 있다', () => {
  const keys = new Set(writeRoutes(read('issue.controller.ts')).map((r) => r.key))
  for (const k of Object.keys(OPEN)) assert.ok(keys.has(k), `${k} 는 없는 라우트다`)
})

test('지우기·보관은 «이슈 삭제», 스프린트는 «스프린트 관리» — 행위 칸이 맞다', () => {
  const src = read('issue.controller.ts')
  for (const [route, action] of [["Delete('issues/:id')", 'issue_delete'], ["Post('issues/:id/archive')", 'issue_delete'], ["Patch('issues/:id')", 'issue_edit'], ["Post('issues/:id/transition')", 'issue_transition'], ["Post('issues/:id/comments')", 'comment_create']] as const) {
    const at = src.indexOf(`@${route}`)
    assert.ok(at >= 0, route)
    assert.match(src.slice(at, at + 600), new RegExp(`this\\.may\\(req, '${action}'`), `${route} → ${action}`)
  }
  assert.match(src, /private sprintManager\(req: FastifyRequest\): Promise<void> \{\s*return this\.may\(req, 'sprint_manage'\)/)
  assert.doesNotMatch(src, /assertLeadOrAdmin/, '스프린트를 역할로만 막으면 화면(스킴)과 서버가 다른 표를 본다')
})

test('AI 가 낸 후보를 만드는 길도 «이슈 만들기»를 지난다', () => {
  assert.match(read('issue-ai.controller.ts'), /assertMay\(this\.auth,[\s\S]{0,80}'issue_create'/)
  assert.match(read('sprint-ai.controller.ts'), /assertMay\(this\.auth,[\s\S]{0,80}'issue_create'/)
})

test('일괄 편집 — 삭제는 «이슈 삭제»만, 값은 «이슈 편집», 상태는 «상태 옮기기»도', () => {
  assert.deepEqual(bulkActions({ deleted: true }), ['issue_delete'])
  assert.deepEqual(bulkActions({ priority: 'high' }), ['issue_edit'])
  assert.deepEqual(bulkActions({ statusId: 's1' }), ['issue_transition'])
  assert.deepEqual(bulkActions({ statusId: 's1', assigneeId: null }), ['issue_edit', 'issue_transition'])
  assert.equal(WORK_PERMISSION_DENIED.issue_delete, '이 프로젝트에서 이슈를 지울 권한이 없습니다.')
})
