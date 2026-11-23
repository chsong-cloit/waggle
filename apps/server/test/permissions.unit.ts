/**
 * 권한 규칙 — **막는 쪽이 언제나 이기는가**가 요점이다.
 *
 * 규칙이 겹칠 때 무엇이 이기는지 헷갈리면 규칙 자체를 못 믿는다. 그리고
 * 코드에 박힌 안전장치를 파일로 풀 수 있으면 그건 안전장치가 아니다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { EMPTY_RULES, commandSegments, decide, parseRules, subjectOf } from '../src/modules/code-session/permissions.ts'

const R = (o: Partial<{ deny: string[]; ask: string[]; allow: string[] }>) => ({ ...EMPTY_RULES, ...o })

test('규칙이 없으면 기본 흐름 그대로다', () => {
  assert.equal(decide('edit_file', { path: 'src/a.ts' }, EMPTY_RULES).decision, 'default')
})

test('막는 규칙은 제안조차 못 세우게 한다', () => {
  const v = decide('edit_file', { path: 'src/generated/api.ts' }, R({ deny: ['Edit(src/generated/**)'] }))
  assert.equal(v.decision, 'deny')
  assert.match(v.reason ?? '', /src\/generated/)
  assert.equal(v.rule, 'Edit(src/generated/**)')
})

test('막는 쪽이 허용을 이긴다 — 순서와 무관하게', () => {
  const v = decide('propose_command', { command: 'npm', args: ['run', 'deploy'] },
    R({ allow: ['Bash(npm run *)'], deny: ['Bash(* deploy*)'] }))
  assert.equal(v.decision, 'deny')
})

test('코드에 박힌 것은 파일로 풀 수 없다', () => {
  // 팀이 허용한다고 적어도 .env 쓰기는 사람이 누른다
  const v = decide('edit_file', { path: '.env' }, R({ allow: ['Edit(*)', 'Edit(.env)'] }))
  assert.equal(v.decision, 'ask')
  assert.equal(v.builtin, true, '박힌 규칙임을 밝힌다')

  const c = decide('propose_command', { command: 'rm', args: ['-rf', 'build'] }, R({ allow: ['Bash(*)'] }))
  assert.equal(c.decision, 'ask')
  assert.equal(c.builtin, true)
})

test('허용 규칙은 반복되는 안전한 명령을 지나가게 한다', () => {
  const v = decide('propose_command', { command: 'npm', args: ['run', 'test'] }, R({ allow: ['Bash(npm run test*)'] }))
  assert.equal(v.decision, 'allow')
})

test('물어보기는 허용을 이긴다', () => {
  const v = decide('edit_file', { path: 'src/migrations/001.sql' },
    R({ allow: ['Edit(src/**)'], ask: ['Edit(src/migrations/**)'] }))
  assert.equal(v.decision, 'ask')
})

test('무늬 — * 는 한 칸, ** 는 여러 칸', () => {
  assert.equal(decide('edit_file', { path: 'src/a.ts' }, R({ deny: ['Edit(src/*)'] })).decision, 'deny')
  assert.equal(decide('edit_file', { path: 'src/deep/a.ts' }, R({ deny: ['Edit(src/*)'] })).decision, 'default',
    '* 는 / 를 넘지 않는다')
  assert.equal(decide('edit_file', { path: 'src/deep/a.ts' }, R({ deny: ['Edit(src/**)'] })).decision, 'deny')
})

test('./ 로 시작해도 같은 경로로 본다', () => {
  assert.equal(decide('edit_file', { path: './src/a.ts' }, R({ deny: ['Edit(src/a.ts)'] })).decision, 'deny')
})

test('규칙이 겨누는 대상 — 경로냐 명령 한 줄이냐', () => {
  assert.equal(subjectOf('edit_file', { path: './a.ts' }), 'a.ts')
  assert.equal(subjectOf('propose_command', { command: 'npm', args: ['run', 'lint'] }), 'npm run lint')
})

test('깨진 규칙 파일로 세션이 멎지 않는다', () => {
  const bad = parseRules('{ 이건 JSON 이 아니다 }')
  assert.deepEqual(bad.rules, EMPTY_RULES)
  assert.match(bad.error ?? '', /읽지 못했습니다/)
})

test('모양이 틀린 규칙만 버리고 나머지는 산다', () => {
  const r = parseRules('{"deny":["Edit(.env)","이건 규칙이 아님"],"allow":["Bash(npm run test)"]}')
  assert.deepEqual(r.rules.deny, ['Edit(.env)'])
  assert.deepEqual(r.rules.allow, ['Bash(npm run test)'])
  assert.match(r.error ?? '', /1개/)
})

test('규칙이 없는 도구는 판단하지 않는다', () => {
  assert.equal(decide('write_todos', { items: [] }, R({ deny: ['Edit(*)'] })).decision, 'default')
})

/* ═══ 막은 «경로» 는 도구를 가리지 않는다 ═══ */
import { deniedPathPatterns, deniedPathsNote, isDeniedPath } from '../src/modules/code-session/permissions.ts'

test('deny 규칙에서 경로 무늬만 뽑는다 — Bash 무늬는 경로가 아니다', () => {
  const pats = deniedPathPatterns(R({ deny: ['Edit(generated/**)', 'Read(.env)', 'Bash(rm *)'] }))
  assert.deepEqual(pats, ['generated/**', '.env'])
})

test('막힌 경로 판정 — 명령이 건드렸는지 잴 때 쓴다', () => {
  const pats = ['generated/**', 'dist/*.js']
  assert.equal(isDeniedPath('generated/api.ts', pats), true)
  assert.equal(isDeniedPath('./generated/deep/x.ts', pats), true)
  assert.equal(isDeniedPath('src/api.ts', pats), false)
  assert.equal(isDeniedPath('dist/main.js', pats), true)
  assert.equal(isDeniedPath('dist/deep/main.js', pats), false, '* 는 / 를 안 넘는다')
})

test('모델에게 «도구가 아니라 경로가 막혔다»고 말한다', () => {
  const note = deniedPathsNote(R({ deny: ['Edit(generated/**)'] }))
  assert.match(note, /generated/)
  assert.match(note, /명령으로 우회/)
  assert.match(note, /경로/)
})

test('막은 경로가 없으면 아무 말도 안 한다', () => {
  assert.equal(deniedPathsNote(EMPTY_RULES), '')
})

/* ── 공유 브라우저 ────────────────────────────────────────
 *
 * 팀이 적고 싶은 것은 대개 도구가 아니라 **사이트**다 — 「관리 콘솔은 늘 사람이
 * 본다」. 그래서 주어가 «행위 + 대상»이고, 주소가 들어오므로 `/` 가 경계가 아니다.
 * 경로 무늬로 해석하면 `Browser(navigate https://admin.내부/*)` 가 한 칸도 못 넘는다.
 */

test('브라우저 주어는 행위와 대상을 함께 말한다', () => {
  assert.equal(subjectOf('browser_act', { action: 'navigate', url: 'https://admin.내부/users' }), 'navigate https://admin.내부/users')
  assert.equal(subjectOf('browser_act', { action: 'click', ref: 'ref_3' }), 'click ref_3')
  assert.equal(subjectOf('browser_inspect', { what: 'storage', kind: 'cookie' }), 'storage')
  assert.equal(subjectOf('browser_inspect', { what: 'storage', reveal: true }), 'storage reveal')
  assert.match(subjectOf('browser_eval', { script: 'location.reload()' }), /^eval location/)
})

test('주소는 «명령»처럼 재어 본다 — 슬래시가 경계가 아니다', () => {
  const rules = R({ ask: ['Browser(navigate *admin*)'] })
  assert.equal(decide('browser_act', { action: 'navigate', url: 'https://admin.내부/users/3' }, rules).decision, 'ask')
  assert.equal(decide('browser_act', { action: 'navigate', url: 'https://wiki.내부/문서' }, rules).decision, 'default')
})

test('팀은 브라우저 행위를 통째로 막을 수 있다', () => {
  const v = decide('browser_eval', { script: 'fetch("/x")' }, R({ deny: ['Browser(eval *)'] }))
  assert.equal(v.decision, 'deny')
  assert.equal(v.rule, 'Browser(eval *)')
  // 읽기는 같은 규칙에 걸리지 않는다 — 막은 것은 스크립트지 브라우저가 아니다.
  assert.equal(decide('browser_snapshot', {}, R({ deny: ['Browser(eval *)'] })).decision, 'default')
})

test('쿠키 «값»만 골라 막을 수 있다', () => {
  const rules = R({ deny: ['Browser(* reveal)'] })
  assert.equal(decide('browser_inspect', { what: 'storage', kind: 'cookie', reveal: true }, rules).decision, 'deny')
  assert.equal(decide('browser_inspect', { what: 'storage', kind: 'cookie' }, rules).decision, 'default')
})

/* ── 정규화한 경로·주소로 잰다 ─────────────────────────────
 *
 * 원문으로 재면 `src/../.git/config` 가 보호 경로를, `admin.내부` 가 `https://admin*` 를
 * 비켜 간다. 브로커와 앱은 그 글자를 풀어서 쓰므로, 규칙도 푼 글자를 봐야 한다.
 */
import { navigateTarget, normalizePath, subjectsOf, withoutDeniedDiff, withoutDeniedMatches } from '../src/modules/code-session/permissions.ts'

test('경로를 풀어서 잰다 — .. · ./ · 겹친 / 로 보호 경로를 비켜 가지 못한다', () => {
  assert.equal(normalizePath('src/../.git/config'), '.git/config')
  assert.equal(normalizePath('./src//generated/./a.ts'), 'src/generated/a.ts')
  assert.equal(normalizePath('../outside.ts'), '../outside.ts', '폴더 밖으로 나가는 것은 나간 그대로')
  assert.equal(normalizePath('/repo/src/a.ts', '/repo'), 'src/a.ts', '승인 폴더의 절대 경로는 상대 경로로')

  for (const path of ['src/../.git/config', './/.git/hooks/pre-commit', 'pkg/.git/config', '.GIT/config', 'a/../.ENV']) {
    const v = decide('edit_file', { path }, R({ allow: ['Edit(**)'] }))
    assert.equal(v.decision, 'ask', path)
    assert.equal(v.builtin, true, path)
  }
  assert.equal(decide('edit_file', { path: 'src//generated/a.ts' }, R({ deny: ['Edit(src/generated/**)'] })).decision, 'deny')
  // 이름만 비슷한 것은 보호 경로가 아니다
  assert.equal(decide('edit_file', { path: '.github/workflows/ci.yml' }, EMPTY_RULES).decision, 'default')
  assert.equal(decide('edit_file', { path: '.gitignore' }, EMPTY_RULES).decision, 'default')
})

test('읽기 규칙은 묶음 읽기·그림·diff 에도 걸린다', () => {
  const rules = R({ deny: ['Read(.env)', 'Read(secret/**)'] })
  assert.equal(decide('read_file', { paths: ['src/a.ts', '.env'] }, rules).decision, 'deny', '묶음 속에 끼워 읽지 못한다')
  assert.equal(decide('read_file', { path: './src/../.env' }, rules).decision, 'deny')
  assert.equal(decide('read_image', { path: 'secret/plan.png' }, rules).decision, 'deny')
  assert.equal(decide('git_diff', { path: 'secret/keys.txt' }, rules).decision, 'deny')
  assert.equal(decide('read_file', { paths: ['src/a.ts', 'src/b.ts'] }, rules).decision, 'default')
  assert.deepEqual(subjectsOf('read_file', { paths: ['a.ts', './a.ts'], path: 'b.ts' }), ['a.ts', 'b.ts'])
  // 통째로 막으면 검색·문서·목록도 막힌다
  for (const tool of ['search_code', 'search_docs', 'read_doc', 'list_files']) {
    assert.equal(decide(tool, { query: 'x', doc: 'D1' }, R({ deny: ['Read(*)'] })).decision, 'deny', tool)
  }
})

test('지나가는 것은 주어가 전부 허용될 때뿐이다', () => {
  const rules = R({ allow: ['Read(src/**)'] })
  assert.equal(decide('read_file', { paths: ['src/a.ts', 'src/b.ts'] }, rules).decision, 'allow')
  assert.equal(decide('read_file', { paths: ['src/a.ts', 'docs/b.md'] }, rules).decision, 'default')
})

test('검색 결과·diff 에서 읽기가 막힌 파일을 뺀다', () => {
  const pats = ['.env', 'secret/**']
  const r = withoutDeniedMatches(['./src/a.ts:3:API_KEY', './.env:1:API_KEY=x', './secret/k.txt:9:키', 'Binary file ./x matches'], pats)
  assert.deepEqual(r.lines, ['./src/a.ts:3:API_KEY', 'Binary file ./x matches'])
  assert.equal(r.hidden, 2)

  const diff = 'diff --git a/src/a.ts b/src/a.ts\n+ok\ndiff --git a/.env b/.env\n+API_KEY=x\n'
  const d = withoutDeniedDiff(diff, pats)
  assert.equal(d.diff, 'diff --git a/src/a.ts b/src/a.ts\n+ok\n')
  assert.deepEqual(d.hidden, ['.env'])
})

test('주소는 앱이 열 모양으로 잰다 — 스킴을 빼고 와도 규칙에 걸린다', () => {
  assert.equal(navigateTarget('admin.내부/users'), 'https://admin.내부/users')
  assert.equal(navigateTarget('localhost:3000/x'), 'http://localhost:3000/x', '루프백은 http')
  assert.equal(navigateTarget('127.0.0.1:5173'), 'http://127.0.0.1:5173')
  assert.equal(navigateTarget('https:////admin.내부'), 'https://admin.내부')
  assert.equal(navigateTarget('back'), 'back')

  const rules = R({ deny: ['Browser(navigate https://admin*)'] })
  for (const url of ['https://admin.내부/users', 'admin.내부/users', '//admin.내부/users', 'HTTPS://admin.내부']) {
    assert.equal(decide('browser_act', { action: 'navigate', url }, rules).decision, 'deny', url)
  }
  assert.equal(decide('browser_act', { action: 'navigate', url: 'wiki.내부' }, rules).decision, 'default')
})

test('MCP 도구는 «서버 도구» 를 주어로 규칙을 받는다', () => {
  assert.equal(subjectOf('mcp', { server: 'github', tool: 'delete_repo' }), 'github delete_repo')
  assert.equal(decide('mcp', { server: 'github', tool: 'delete_repo' }, R({ deny: ['Mcp(github delete_*)'] })).decision, 'deny')
  assert.equal(decide('mcp', { server: 'jira', tool: 'create_issue' }, R({ ask: ['Mcp(jira *)'] })).decision, 'ask')
  assert.equal(decide('mcp', { server: 'github', tool: 'list_prs' }, R({ deny: ['Mcp(github delete_*)'] })).decision, 'default')
})

test('경로 규칙으로 읽는 것은 Edit · Read 뿐이다 — 브라우저·MCP 무늬는 경로가 아니다', () => {
  const pats = deniedPathPatterns(R({ deny: ['Edit(gen/**)', 'Browser(navigate *admin*)', 'Mcp(github *)', 'Read(.env)'] }))
  assert.deepEqual(pats, ['gen/**', '.env'])
  assert.doesNotMatch(deniedPathsNote(R({ deny: ['Browser(eval *)'] })), /eval/)
})

test('연산자로 이은 줄은 조각마다 잰다 — 뒤쪽 명령이 막는 규칙을 비켜 가지 못한다', () => {
  assert.deepEqual(commandSegments('ls a && rm -rf x; echo "b | c" | head'), ['ls a', 'rm -rf x', 'echo "b | c"', 'head'])
  assert.deepEqual(commandSegments('ssh host "a && b"'), ['ssh host "a && b"'])
  assert.deepEqual(commandSegments('npm run test'), ['npm run test'])

  const rules = R({ deny: ['Bash(rm *)'], ask: ['Bash(git push*)'], allow: ['Bash(ls *)'] })
  assert.equal(decide('propose_command', { command: 'ls a && rm -rf x' }, rules).decision, 'deny')
  assert.equal(decide('propose_command', { command: 'ls a | rm x' }, rules).decision, 'deny')
  assert.equal(decide('propose_command', { command: 'ls a; git push origin main' }, rules).decision, 'ask')
  // 지나가는 것은 조각 전부가 지나갈 때뿐이다
  assert.equal(decide('propose_command', { command: 'ls a && cat b' }, rules).decision, 'default')
  assert.equal(decide('propose_command', { command: 'ls a' }, rules).decision, 'allow')
  // 따옴표 안은 이 컴퓨터에서 도는 명령이 아니다
  assert.equal(decide('propose_command', { command: 'ssh host "ls && rm x"' }, R({ deny: ['Bash(rm *)'] })).decision, 'default')
})
