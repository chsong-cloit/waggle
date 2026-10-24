/**
 * 프로젝트 설정 쓰기 — **팀원은 403**(A-13.1 · 기획서 project-settings §2 «팀장 이상»).
 *
 * 실제로 있었던 일: 상태·워크플로·일반 저장은 `leadOnly` 를 지났는데, 나중에 붙은 «P3» 라우트
 * (이슈 타입 · 컴포넌트 · 화면 배치 · 보드 설정)와 사용자 정의 필드(`board-advanced`)는 검사가
 * 없었다. 팀원 토큰으로 이슈 타입이 실제로 만들어졌다(UI 시험 2026-10-24). 화면은 버튼을 감췄지만
 * 주소를 아는 사람은 버튼 없이 부른다.
 *
 * 컨트롤러는 데코레이터라 노드가 그대로 읽지 못한다 — 그래서 **소스를 읽어** 지킨다:
 *  · 두 컨트롤러의 쓰기 라우트(POST·PUT·PATCH·DELETE)는 몸통 첫 줄이 `await this.leadOnly(req)` 다.
 *  · 빠지는 것은 아래 `OPEN` 셋뿐이고, 사유가 붙어 있다.
 *  · `leadOnly` 는 둘 다 같은 검사(`assertLeadOrAdmin`)와 같은 문구(`PROJECT_SETTINGS_DENIED`)다.
 * 실제 403 은 서버 E2E(`v2-core.e2e.mjs` ⑯)가 라우트마다 본다.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const WORK = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'src', 'modules', 'work')
const read = (name: string) => readFileSync(join(WORK, name), 'utf8')

/** 설정 쓰기 검사를 **지나지 않아도 되는** 쓰기 — 사유가 없으면 여기 넣지 않는다. */
const OPEN: Record<string, string> = {
  'POST projects/:id/statuses/impact': '저장 전 영향을 세기만 한다 — 아무것도 쓰지 않는다',
  'POST projects/:id/workflow/impact': '저장 전 영향을 세기만 한다 — 아무것도 쓰지 않는다',
  'PATCH issues/:id/custom-fields': '이슈 한 장에 값을 적는 것 — 설정이 아니라 이슈 편집이다',
}

interface Route { key: string; firstLine: string }

/** 데코레이터 다음의 메서드 몸통 첫 문장을 뽑는다. */
function writeRoutes(src: string): Route[] {
  const lines = src.split('\n')
  const out: Route[] = []
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*@(Post|Put|Patch|Delete)\(\s*'([^']*)'\s*\)/)
    if (!m) continue
    // 메서드 선언 줄(여러 줄일 수 있다)을 지나 `{` 로 끝나는 줄까지 간다.
    let j = i + 1
    while (j < lines.length && !/\)\s*(:\s*[^{]+)?\{\s*$/.test(lines[j])) j++
    let k = j + 1
    while (k < lines.length && lines[k].trim() === '') k++
    out.push({ key: `${m[1].toUpperCase()} ${m[2]}`, firstLine: (lines[k] ?? '').trim() })
  }
  return out
}

for (const file of ['project.controller.ts', 'board-advanced.controller.ts']) {
  test(`${file} — 쓰기 라우트는 전부 먼저 팀장·관리자 검사를 지난다`, () => {
    const routes = writeRoutes(read(file))
    assert.ok(routes.length > 0, '쓰기 라우트를 하나도 못 찾았다 — 검사가 소스 모양을 놓쳤다')
    const missing = routes
      .filter((r) => !(r.key in OPEN))
      .filter((r) => r.firstLine !== 'await this.leadOnly(req)')
      .map((r) => `${r.key} — 첫 줄: ${r.firstLine}`)
    assert.deepEqual(missing, [], '팀원에게 열려 있는 설정 쓰기')
  })

  test(`${file} — leadOnly 는 같은 검사 · 같은 문구다`, () => {
    const src = read(file)
    assert.match(src, /private leadOnly\(req: FastifyRequest\): Promise<void> \{\s*return assertLeadOrAdmin\(this\.prisma, \(req as any\)\.userId as string, PROJECT_SETTINGS_DENIED\)/)
  })
}

test('이 묶음에서 지켜야 하는 설정 쓰기가 전부 목록에 잡힌다 — 이슈 타입 · 컴포넌트 · 화면 배치 · 보드 · 필드', () => {
  const keys = new Set([...writeRoutes(read('project.controller.ts')), ...writeRoutes(read('board-advanced.controller.ts'))].map((r) => r.key))
  for (const k of [
    'POST projects', 'PATCH projects/:id', 'PUT projects/:id/statuses', 'PUT projects/:id/workflow',
    'POST projects/:id/issue-types', 'PATCH projects/:id/issue-types/:typeId',
    'POST projects/:id/components', 'PATCH projects/:id/components/:componentId', 'DELETE projects/:id/components/:componentId',
    'PUT projects/:id/screens/:typeId', 'PUT projects/:id/board-config',
    'POST projects/:id/custom-fields', 'PATCH projects/:id/custom-fields/:fieldId', 'DELETE projects/:id/custom-fields/:fieldId',
  ]) assert.ok(keys.has(k), `${k} 가 소스에서 안 보인다 — 라우트가 옮겨졌으면 이 목록도 고친다`)
})

test('면제 목록의 라우트는 실제로 있다 — 없어진 라우트가 면제로 남지 않는다', () => {
  const keys = new Set([...writeRoutes(read('project.controller.ts')), ...writeRoutes(read('board-advanced.controller.ts'))].map((r) => r.key))
  for (const k of Object.keys(OPEN)) assert.ok(keys.has(k), `${k} 는 없는 라우트다`)
})

test('검사는 매 요청 DB 의 역할 — 활성인 팀장·관리자만 지난다', () => {
  const guards = read('guards.ts')
  assert.match(guards, /select: \{ role: true, active: true \}/)
  assert.match(guards, /if \(user\?\.active && \(user\.role === 'lead' \|\| user\.role === 'admin'\)\) return/)
  assert.match(guards, /export const PROJECT_SETTINGS_DENIED = '프로젝트 설정은 팀장·관리자만 바꿀 수 있습니다\.'/)
})

test('없는 컴포넌트 · 필드를 고치거나 지우면 500 이 아니라 404 target_gone — 주소의 프로젝트 안에서만 찾는다', () => {
  const svc = read('project.service.ts')
  assert.match(svc, /private async mustHaveComponent\(projectId: string, componentId: string\)/)
  assert.match(svc, /component\.findFirst\(\{ where: \{ id: componentId, projectId \}/)
  assert.match(svc, /component\.deleteMany\(\{ where: \{ id: componentId, projectId \} \}\)/)
  assert.match(svc, /issueTypeDef\.findFirst\(\{ where: \{ id: typeId, projectId \} \}\)/)
  const fields = read('board-advanced.service.ts')
  assert.match(fields, /customFieldDef\.updateMany\(\{ where: \{ id: fieldId, projectId \}/)
  assert.match(fields, /customFieldDef\.deleteMany\(\{ where: \{ id: fieldId, projectId \} \}\)/)
  assert.doesNotMatch(fields, /customFieldDef\.(update|delete)\(\{ where: \{ id: fieldId \}/, '없는 id 에 P2025 가 나는 쓰기가 남았다')
})
