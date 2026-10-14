/**
 * MCP 등록의 **나가는 주소**와 **비밀이 따라가는 곳**을 지킨다.
 *
 * 개인 등록은 역할 검사 없이 누구나 한다. 그래서 두 가지가 문이었다:
 *  ① 링크 로컬·클라우드 메타데이터 주소를 MCP 서버로 등록하면, 서버가 그 사람 대신
 *    자기 기계의 자격증명 자리를 두드렸다(사내망 주소는 그대로 받는다 — A-18).
 *  ② 프로젝트 등록의 주소만 바꾸면, 남이 넣어 둔 `Authorization` 이 새 주소로 따라갔다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { isLinkLocalOrMetadata, McpServerInput, McpServerPatch } from '@waggle/contracts'
import { egressProblem } from '../src/modules/mcp/egress.ts'
import { patchSecrets } from '../src/modules/mcp/secrets-patch.ts'

/* ── ① 나가는 주소 ──────────────────────────────────────── */

test('링크 로컬과 메타데이터는 막는다', () => {
  for (const host of [
    '169.254.169.254', '169.254.0.1', '[fe80::1]', 'fe80::abcd', 'febf::1',
    'metadata.google.internal', 'metadata', 'METADATA.GOOGLE.INTERNAL.',
    '100.100.100.200', '[fd00:ec2::254]',
  ]) {
    assert.equal(isLinkLocalOrMetadata(host), true, host)
  }
})

test('IPv6 에 싸 넣은 IPv4 도 속을 본다 — 겉만 보면 한 겹으로 지나간다', () => {
  for (const host of ['::ffff:169.254.169.254', '[::ffff:a9fe:a9fe]', '64:ff9b::a9fe:a9fe', '::169.254.169.254']) {
    assert.equal(isLinkLocalOrMetadata(host), true, host)
  }
})

test('사내망·루프백·보통 이름은 그대로 간다 — MCP 서버는 대개 사내에 있다', () => {
  for (const host of ['10.0.0.1', '172.16.3.4', '192.168.1.10', '127.0.0.1', '::1', 'fec0::1', 'mcp.내부', 'wiki.corp', '169.255.0.1']) {
    assert.equal(isLinkLocalOrMetadata(host), false, host)
  }
})

test('숫자 하나로 쓴 주소도 URL 이 펴 준 뒤에 본다', () => {
  // 2852039166 = 169.254.169.254. 글자 비교만 하면 지나간다.
  const r = McpServerInput.safeParse({ name: 'x', transport: 'http', url: 'http://2852039166/' })
  assert.equal(r.success, false)
})

test('등록과 고치기가 같은 검사를 지난다 — 고치기만 열려 있던 것이 문이었다', () => {
  for (const url of ['http://169.254.169.254/latest', 'http://[fe80::1]/', 'file:///etc/passwd', 'ftp://mcp/x']) {
    assert.equal(McpServerPatch.safeParse({ url }).success, false, url)
    assert.equal(McpServerInput.safeParse({ name: 'x', transport: 'http', url }).success, false, url)
  }
  assert.equal(McpServerPatch.safeParse({ url: 'https://mcp.내부/wiki' }).success, true)
  assert.equal(McpServerPatch.safeParse({ url: 'http://10.1.2.3:8080/mcp' }).success, true)
})

test('나가기 직전 검사도 같은 판정을 쓴다', async () => {
  assert.notEqual(await egressProblem('http://169.254.169.254/'), null)
  assert.notEqual(await egressProblem('http://[fe80::1]:8080/'), null)
  assert.equal(await egressProblem('http://10.0.0.1/mcp'), null)
  assert.equal(await egressProblem('http://127.0.0.1:3000/mcp'), null)
})

test('이름은 풀어서 본다 — 못 풀면 판정하지 않고 fetch 에 맡긴다', async () => {
  assert.equal(await egressProblem('http://localhost:3000/mcp'), null)
  assert.equal(await egressProblem('http://no-such-host.invalid/mcp'), null)
})

/* ── ② 비밀은 어디로 따라가나 ────────────────────────────── */

const saved = { headers: { authorization: 'Bearer 남의-토큰' }, env: { TOKEN: 't' } }
const never = () => {
  throw new Error('봉투를 열 일이 아닌데 열었다')
}

test('이름·켜기만 고치면 봉투를 열지도 않는다 — 못 연 날 비밀이 사라지던 자리', () => {
  assert.equal(patchSecrets('https://mcp.a/x', {}, never), null)
  assert.equal(patchSecrets('https://mcp.a/x', { url: 'https://mcp.a/y' }, never), null, '같은 오리진의 경로만 바뀌었다')
})

test('주소의 오리진이 바뀌면 저장된 헤더는 따라가지 않는다 — 이게 원래 사고였다', () => {
  const next = patchSecrets('https://mcp.a/x', { url: 'https://evil.example/x' }, () => saved)
  assert.deepEqual(next?.headers, {}, '남이 넣은 Authorization 이 새 주소로 가면 안 된다')
})

test('새 주소의 열쇠는 같은 요청에 함께 준다', () => {
  const next = patchSecrets('https://mcp.a/x', { url: 'https://mcp.b/x', headers: { authorization: 'Bearer 새것' } }, () => saved)
  assert.deepEqual(next?.headers, { authorization: 'Bearer 새것' })
})

test('포트가 바뀌어도 다른 오리진이다', () => {
  const next = patchSecrets('https://mcp.a/x', { url: 'https://mcp.a:8443/x' }, () => saved)
  assert.deepEqual(next?.headers, {})
})

test('준 것만 갈아 끼우고, null 을 준 이름은 지운다', () => {
  const next = patchSecrets('https://mcp.a/x', { headers: { 'x-extra': '1', authorization: null } }, () => saved)
  assert.deepEqual(next?.headers, { 'x-extra': '1' })
  assert.deepEqual(next?.env, saved.env, '안 준 쪽은 그대로')
})

test('못 연 옛 비밀은 되살리지 않는다 — 준 것만으로 새로 봉한다', () => {
  const next = patchSecrets('https://mcp.a/x', { headers: { authorization: 'Bearer 다시' } }, () => null)
  assert.deepEqual(next, { headers: { authorization: 'Bearer 다시' }, env: {} })
})
