import { test } from 'node:test'
import assert from 'node:assert/strict'
import { McpServerInput, McpServerName } from '../dist/index.js'

const http = { name: 'wiki', transport: 'http', url: 'https://mcp.내부/wiki' }

test('이름은 도구 이름이 되므로 좁다', () => {
  for (const bad of ['Wiki', '위키', 'a b', '-x', '', 'x'.repeat(33)]) {
    assert.equal(McpServerName.safeParse(bad).success, false, bad)
  }
  for (const good of ['wiki', 'jira-2', 'my_tool']) assert.equal(McpServerName.safeParse(good).success, true, good)
})

test('방식마다 채워야 할 칸이 다르다', () => {
  assert.equal(McpServerInput.safeParse(http).success, true)
  assert.equal(McpServerInput.safeParse({ ...http, url: 'ftp://x/y' }).success, false, 'http, https 만')
  assert.equal(McpServerInput.safeParse({ name: 'w', transport: 'http' }).success, false, '주소 없음')
  assert.equal(McpServerInput.safeParse({ ...http, command: 'npx' }).success, false, 'http 에 명령')
  assert.equal(McpServerInput.safeParse({ name: 'w', transport: 'stdio', command: 'npx', args: ['-y', 'x'] }).success, true)
  assert.equal(McpServerInput.safeParse({ name: 'w', transport: 'stdio' }).success, false, '명령 없음')
  assert.equal(McpServerInput.safeParse({ name: 'w', transport: 'stdio', command: 'npx', url: 'https://x' }).success, false, 'stdio 에 주소')
  assert.equal(McpServerInput.safeParse({ name: 'w', transport: 'stdio', command: 'npx', headers: { a: 'b' } }).success, false, 'stdio 에 헤더')
})

test('기본값은 안전한 쪽이다 — 승인을 받는다', () => {
  const v = McpServerInput.parse(http)
  assert.equal(v.autoApprove, false)
  assert.equal(v.enabled, true)
  assert.deepEqual(v.args, [])
})
