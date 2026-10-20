/**
 * MCP 등록의 **나가는 주소**와 **비밀이 따라가는 곳**을 지킨다.
 *
 * 개인 등록은 역할 검사 없이 누구나 한다. 그래서 두 가지가 문이었다:
 *  ① 링크 로컬·클라우드 메타데이터 주소를 MCP 서버로 등록하면, 서버가 그 사람 대신
 *    자기 기계의 자격증명 자리를 두드렸다(사내망 주소는 그대로 받는다 — A-18).
 *  ② 프로젝트 등록의 주소만 바꾸면, 남이 넣어 둔 `Authorization` 이 새 주소로 따라갔다.
 *  ③ 부르기 직전에 한 번 풀어 보고 `fetch` 에 맡겼다 — `fetch` 가 이름을 **다시** 풀어서,
 *    그 사이에 답을 바꾸는 이름(DNS 리바인딩)은 검사를 지나 메타데이터에 붙었다.
 *  ④ 루프백(`localhost` · 127.0.0.0/8 · `::1` · `0.0.0.0` · `::`)을 받았다 — 이 길은 서버가 부르므로
 *    그 주소는 등록한 사람의 컴퓨터가 아니라 **서버 자신**이다. 자기 컴퓨터의 MCP 는 개인 `stdio` 로 붙는다.
 */
import { strict as assert } from 'node:assert'
import type { LookupAddress } from 'node:dns'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo, LookupFunction } from 'node:net'
import { test } from 'node:test'
import { isLinkLocalOrMetadata, McpServerInput, McpServerPatch } from '@waggle/contracts'
import {
  blockedAmong, connectAnswer, egressBlockReason, egressProblem, guardedLookup, guardedPost, isLoopbackHost, type Resolve,
} from '../src/modules/mcp/egress.ts'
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

test('규약의 글자 검사는 링크 로컬·메타데이터만 본다 — 루프백은 서버의 나가는 길이 판정한다', () => {
  for (const host of ['10.0.0.1', '172.16.3.4', '192.168.1.10', '127.0.0.1', '::1', 'fec0::1', 'mcp.내부', 'wiki.corp', '169.255.0.1']) {
    assert.equal(isLinkLocalOrMetadata(host), false, host)
  }
})

/* ── ④ 루프백 — 서버가 부르는 주소의 localhost 는 서버 자신이다 ── */

test('루프백·미지정 주소는 막는다 — IPv6 에 싸 넣은 꼴까지', () => {
  for (const host of [
    'localhost', 'LOCALHOST.', 'api.localhost', '127.0.0.1', '127.255.0.9', '0.0.0.0', '0.1.2.3',
    '::1', '[::1]', '0:0:0:0:0:0:0:1', '::', '[::]', '::ffff:127.0.0.1', '[::ffff:7f00:1]', '::ffff:0.0.0.0',
    '::127.0.0.1', '::7f00:1', '::1%lo0',
  ]) {
    assert.equal(isLoopbackHost(host), true, host)
    assert.match(egressBlockReason(host) ?? '', /루프백/, host)
  }
})

test('사내망(사설 대역)·보통 이름은 그대로 간다 — MCP 서버는 대개 사내에 있다', () => {
  for (const host of [
    '10.0.0.1', '172.16.3.4', '192.168.1.10', 'fd00::5', 'fec0::1', '::ffff:10.0.0.1', '128.0.0.1', '1.0.0.0',
    'mcp.내부', 'wiki.corp', 'localhost.corp', 'mylocalhost', '169.255.0.1',
  ]) {
    assert.equal(isLoopbackHost(host), false, host)
    assert.equal(egressBlockReason(host), null, host)
  }
})

test('루프백 거절은 사람이 할 일을 말한다 — 내 컴퓨터의 MCP 는 개인 stdio 로', () => {
  const reason = egressBlockReason('127.0.0.1') ?? ''
  assert.match(reason, /서버 자신/)
  assert.match(reason, /내 MCP 서버/)
  assert.match(reason, /stdio/)
  assert.match(egressBlockReason('169.254.169.254') ?? '', /메타데이터/, '링크 로컬은 제 문구 그대로')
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
  assert.equal(await egressProblem('http://192.168.1.10:8080/mcp'), null)
})

test('등록 때 루프백을 거절한다 — URL 이 펴 준 꼴(127.1 · 숫자 하나 · 0)까지', async () => {
  for (const url of [
    'http://127.0.0.1:3000/mcp', 'http://localhost:3000/mcp', 'http://LOCALHOST./mcp', 'http://api.localhost/mcp',
    'http://[::1]:8080/mcp', 'http://[::]/mcp', 'http://0.0.0.0:8080/mcp', 'http://[::ffff:127.0.0.1]/mcp',
    'http://127.1/mcp', 'http://2130706433/mcp', 'http://0/mcp',
  ]) {
    assert.match(await egressProblem(url) ?? '', /루프백/, url)
  }
})

test('이름은 풀어서 본다 — 못 풀면 판정하지 않고 부르는 쪽에 맡긴다', async () => {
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

/* ── ③ 연결하는 순간의 주소 (DNS 리바인딩) ────────────────── */

const v4 = (address: string): LookupAddress => ({ address, family: 4 })
const v6 = (address: string): LookupAddress => ({ address, family: 6 })

test('풀린 주소 중 하나라도 걸리면 그 주소를 짚는다', () => {
  assert.equal(blockedAmong([v4('10.0.0.5'), v4('169.254.169.254')]), '169.254.169.254')
  assert.equal(blockedAmong([v6('::ffff:169.254.169.254')]), '::ffff:169.254.169.254', '싸 넣은 IPv4 도 속을 본다')
  assert.equal(blockedAmong([v6('fe80::1%en0')]), 'fe80::1%en0', '영역 표시가 붙은 링크 로컬')
  assert.equal(blockedAmong([v4('10.0.0.5'), v4('127.0.0.1'), v6('::1')]), '127.0.0.1', '루프백도 막을 주소다')
  assert.equal(blockedAmong([v6('::ffff:127.0.0.1')]), '::ffff:127.0.0.1', '싸 넣은 루프백도 속을 본다')
  assert.equal(blockedAmong([v4('10.0.0.5'), v6('fd00::5')]), null)
  assert.equal(blockedAmong([]), null)
})

test('섞인 답은 전부 거절한다 — 안전한 쪽만 골라 붙으면 어디로 갈지를 DNS 순서가 정한다', () => {
  const r = connectAnswer('mcp.x', [v4('10.0.0.5'), v4('169.254.169.254')], true)
  assert.equal(r.ok, false)
  assert.ok(!r.ok && r.code === 'EGRESS_BLOCKED' && r.message.includes('169.254.169.254'), JSON.stringify(r))
})

test('연결 때 답이 루프백이면 거절한다 — 이름이 서버 자신으로 풀리는 경우', () => {
  const r = connectAnswer('mcp.x', [v4('10.0.0.5'), v6('::1')], true)
  assert.ok(!r.ok && r.code === 'EGRESS_BLOCKED' && r.message.includes('::1') && /루프백/.test(r.message), JSON.stringify(r))
})

test('주소 고르기 — 소켓이 목록을 물으면 목록을, 아니면 DNS 가 준 첫 주소를', () => {
  const answers = [v6('fd00::5'), v4('10.0.0.5')]
  assert.deepEqual(connectAnswer('mcp.x', answers, true), { ok: true, all: answers })
  assert.deepEqual(connectAnswer('mcp.x', answers, false), { ok: true, address: 'fd00::5', family: 6 })
  const none = connectAnswer('mcp.x', [], false)
  assert.ok(!none.ok && none.code === 'ENOTFOUND')
})

/** 물을 때마다 다음 답을 주는 이름 — 리바인딩 하는 DNS 의 흉내. */
function rebinding(...answers: string[]): Resolve & { asked: number } {
  const fn = ((_host: string, _opts: unknown, cb: (e: NodeJS.ErrnoException | null, a: LookupAddress[]) => void) => {
    const next = answers[Math.min(fn.asked, answers.length - 1)]!
    fn.asked += 1
    cb(null, [next.includes(':') ? v6(next) : v4(next)])
  }) as Resolve & { asked: number }
  fn.asked = 0
  return fn
}

function lookupOnce(resolve: Resolve, all: boolean): Promise<{ err: Error | null; address: unknown; family?: number }> {
  return new Promise((done) => {
    guardedLookup(resolve)('mcp.x', { all }, (err, address, family) => done({ err, address, family }))
  })
}

test('연결 단계의 lookup 도 루프백 답을 거절한다 — 등록 뒤에 답을 바꾸는 이름', async () => {
  const dns = rebinding('10.0.0.5', '127.0.0.1')
  assert.equal((await lookupOnce(dns, true)).err, null)
  const second = await lookupOnce(dns, false)
  assert.equal((second.err as NodeJS.ErrnoException).code, 'EGRESS_BLOCKED')
  assert.match(second.err!.message, /127\.0\.0\.1 로 풀립니다 — 루프백/)
})

test('검사한 답과 붙는 답이 같은 한 번의 풀기다 — 두 번째 답이 바뀌어도 그 답으로 판정한다', async () => {
  const dns = rebinding('10.0.0.5', '169.254.169.254')
  const first = await lookupOnce(dns, false)
  assert.equal(first.err, null)
  assert.equal(first.address, '10.0.0.5')
  assert.equal(first.family, 4)
  const second = await lookupOnce(dns, true)
  assert.ok(second.err, '바뀐 답으로는 붙지 않는다')
  assert.equal((second.err as NodeJS.ErrnoException).code, 'EGRESS_BLOCKED')
  assert.equal(dns.asked, 2, '한 번 붙을 때 한 번만 묻는다')
})

test('못 푼 이름은 그 오류 그대로 — 판정이 이유를 덮지 않는다', async () => {
  const failing: Resolve = (_h, _o, cb) => cb(Object.assign(new Error('getaddrinfo ENOTFOUND mcp.x'), { code: 'ENOTFOUND' }), [])
  const r = await lookupOnce(failing, true)
  assert.equal((r.err as NodeJS.ErrnoException).code, 'ENOTFOUND')
})

/* 진짜 소켓으로 — `lookup` 자리가 실제로 연결 단계에 쓰이는지 본다.
 *
 * 시험 서버는 127.0.0.1 에서만 듣는데, 루프백은 이제 막을 주소다. 그래서 시험의 DNS 는 이름을
 * **사설 대역(10.0.0.5)으로** 풀고, 판정을 지난 그 답을 소켓에 넘기기 직전에만 시험 서버 주소로
 * 바꿔 준다(사내망 NAT 의 흉내 — `toTestServer`). 판정은 제품과 같은 `guardedLookup` 이 한다:
 * 막을 답이면 바꾸기 전에 오류로 끝나고, 소켓은 열리지 않는다. 판정 함수에 시험용 허용을 두지 않는다. */

/** 판정을 지난 답만 시험 서버(127.0.0.1)로 보낸다 — 판정이 거절하면 그 오류를 그대로 돌려준다. */
function toTestServer(guarded: LookupFunction): LookupFunction {
  return (hostname, options, callback) => {
    guarded(hostname, options, (err, address) => {
      if (err) return callback(err, '')
      if (Array.isArray(address)) return callback(null, [{ address: '127.0.0.1', family: 4 }])
      callback(null, '127.0.0.1', 4)
    })
  }
}

async function serve(handler: (req: IncomingMessage, res: ServerResponse) => void) {
  let connections = 0
  let requests = 0
  const server = createServer((req, res) => {
    requests += 1
    // 묶음 소켓을 다음 시험이 물려받지 않게 — 시험마다 새로 붙어야 판정을 본다.
    res.setHeader('connection', 'close')
    handler(req, res)
  })
  server.on('connection', () => { connections += 1 })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://mcp.rebind.test:${port}/mcp`,
    get connections() { return connections },
    get requests() { return requests },
    close: () => new Promise<void>((ok) => {
      server.closeAllConnections()
      server.close(() => ok())
    }),
  }
}

const post = (url: string, lookup = toTestServer(guardedLookup(rebinding('10.0.0.5'))), timeoutMs = 5_000) =>
  guardedPost(url, { headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}', timeoutMs, lookup })

test('허용된 답이면 붙고, 머리·본문·세션 id 를 그대로 돌려준다', async () => {
  const srv = await serve((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 's-1' })
      res.end(`data: ${body}\n\n`)
    })
  })
  try {
    const r = await post(srv.url)
    assert.equal(r.status, 200)
    assert.equal(r.ok, true)
    assert.equal(r.headers.get('mcp-session-id'), 's-1')
    assert.equal(await r.text(), 'data: {"jsonrpc":"2.0","id":1,"method":"ping"}\n\n')
  } finally {
    await srv.close()
  }
})

test('리바인딩 — 연결 때 답이 메타데이터면 소켓을 열지도 않는다', async () => {
  const srv = await serve((_req, res) => res.end('{}'))
  try {
    // 등록 때 본 답(10.0.0.5)과 연결 때 답(169.254.169.254)이 다르다.
    const dns = rebinding('10.0.0.5', '169.254.169.254')
    const lookup = toTestServer(guardedLookup(dns))
    await post(srv.url, lookup).then((r) => r.release())
    const before = srv.connections
    await assert.rejects(post(srv.url, lookup), /169\.254\.169\.254/)
    assert.equal(srv.connections, before, '막힌 답으로는 한 번도 붙지 않았다')
  } finally {
    await srv.close()
  }
})

test('연결 때 답이 루프백이면 서버가 자기 자신에게 붙지 않는다 — 진짜 소켓으로', async () => {
  const srv = await serve((_req, res) => res.end('{}'))
  try {
    // 판정한 답을 **그대로** 소켓에 넘긴다(바꿔 주지 않는다) — 판정이 통과시키면 시험 서버에 실제로 붙는다.
    await assert.rejects(post(srv.url, guardedLookup(rebinding('127.0.0.1'))), /127\.0\.0\.1 로 풀립니다 — 루프백/)
    await assert.rejects(post(srv.url, guardedLookup(rebinding('::ffff:127.0.0.1'))), /루프백/)
    assert.equal(srv.connections, 0, '루프백 답으로는 한 번도 붙지 않았다')
  } finally {
    await srv.close()
  }
})

test('글자로 적은 IP 는 이름 풀기를 지나지 않으므로 앞에서 막는다', async () => {
  const dns = rebinding('10.0.0.5')
  await assert.rejects(post('http://169.254.169.254/latest', guardedLookup(dns)), /메타데이터/)
  await assert.rejects(post('http://[fe80::1]:8080/', guardedLookup(dns)), /메타데이터/)
  await assert.rejects(post('ftp://mcp/x', guardedLookup(dns)), /http · https/)
  assert.equal(dns.asked, 0)
})

test('글자로 적은 루프백 · localhost 도 이름 풀기 전에 막는다', async () => {
  const dns = rebinding('10.0.0.5')
  for (const url of [
    'http://127.0.0.1:1/mcp', 'http://localhost:1/mcp', 'http://[::1]:1/mcp', 'http://0.0.0.0:1/mcp',
    'http://[::]:1/mcp', 'http://[::ffff:127.0.0.1]:1/mcp',
  ]) {
    await assert.rejects(post(url, guardedLookup(dns)), /루프백/, url)
  }
  assert.equal(dns.asked, 0)
})

test('넘겨주는 주소를 따라가지 않는다 — 3xx 는 부르는 쪽에 그대로', async () => {
  const srv = await serve((_req, res) => {
    res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' })
    res.end()
  })
  try {
    const r = await post(srv.url)
    r.release()
    assert.equal(r.status, 302)
    assert.equal(r.ok, false)
    assert.equal(srv.requests, 1, '한 번만 불렀다')
  } finally {
    await srv.close()
  }
})

test('시간 상한은 본문 끝까지 덮는다 — 머리만 주고 멈춘 서버', async () => {
  const srv = await serve((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(': 기다려\n')
  })
  try {
    const r = await post(srv.url, undefined, 300)
    const started = Date.now()
    await assert.rejects(r.text(), /초 안에 답하지 않았습니다/)
    assert.ok(Date.now() - started < 3_000)
  } finally {
    await srv.close()
  }
})

test('답이 아예 없으면 요청이 같은 문장으로 끝난다', async () => {
  const srv = await serve(() => { /* 답하지 않는다 */ })
  try {
    await assert.rejects(post(srv.url, undefined, 300), /0\.3초 안에 답하지 않았습니다/)
  } finally {
    await srv.close()
  }
})
