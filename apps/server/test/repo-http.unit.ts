/**
 * 코드 저장소 호스트의 답을 사람이 읽을 사유로(`repo/http.ts`).
 *
 * 지키는 것: 거절은 **무엇을 고쳐야 하는지**까지 말한다(토큰 · 권한 · 이름 · 주소) — 그 문장이 설정 화면의
 * 연결 줄에 그대로 뜬다. 호출 한도를 «권한이 없다» 로 읽히게 두면 사람은 멀쩡한 토큰을 다시 만든다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { hostHttp, refusal, RepoHostError, type RawGet } from '../src/modules/repo/http.ts'

test('상태 코드마다 고칠 것을 말한다', () => {
  assert.match(refusal(401, {}), /401.*토큰을 확인/)
  assert.match(refusal(403, {}), /403.*읽을 권한/)
  assert.match(refusal(404, {}), /404.*이름과 토큰의 범위/)
  assert.match(refusal(302, {}), /다른 주소로 넘겼습니다\(302\)/)
  assert.equal(refusal(500, {}), '저장소가 요청을 처리하지 못했습니다(500).')
})

test('호출 한도는 권한 문제로 읽히지 않는다', () => {
  assert.match(refusal(403, { 'x-ratelimit-remaining': '0' }), /호출 한도/)
  assert.match(refusal(429, {}), /호출 한도/)
  // 한도가 남아 있는 403 은 권한이다
  assert.match(refusal(403, { 'x-ratelimit-remaining': '12' }), /읽을 권한/)
})

/** 부른 주소·머리를 적어 두고 정해 둔 답을 주는 가짜 소켓. */
function fakeGet(reply: { status: number; body: string; headers?: Record<string, string> }) {
  const seen: Array<{ url: string; headers: Record<string, string>; timeoutMs: number }> = []
  const get: RawGet = async (url, headers, timeoutMs) => {
    seen.push({ url, headers, timeoutMs })
    return { status: reply.status, headers: reply.headers ?? {}, body: reply.body }
  }
  return { get, seen }
}

test('주소를 잇는다 — 머리의 길(`/api/v3`)은 남기고 끝의 `/` 만 뗀다', async () => {
  const { get, seen } = fakeGet({ status: 200, body: '{"ok":true}' })
  const http = hostHttp('https://ghe.사내/api/v3/', { authorization: 'Bearer t' }, 5_000, get)
  assert.deepEqual(await http.get('/repos/acme/app/pulls', { state: 'all', page: 2 }), { ok: true })
  assert.equal(seen[0]?.url, 'https://ghe.사내/api/v3/repos/acme/app/pulls?state=all&page=2')
  assert.equal(seen[0]?.headers.authorization, 'Bearer t')
  assert.equal(seen[0]?.timeoutMs, 5_000)
})

test('2xx 가 아니면 사유로 던진다 — 상태 코드가 같이 간다', async () => {
  const http = hostHttp('https://api.github.com', {}, 1_000, fakeGet({ status: 401, body: '{}' }).get)
  await assert.rejects(http.get('/repos/acme/app'), (e) => {
    assert.ok(e instanceof RepoHostError)
    assert.equal(e.status, 401)
    assert.match(e.message, /토큰을 확인/)
    return true
  })
})

test('`optional` — 403 · 404 는 «없음» 으로, 그 밖의 거절은 그대로 던진다', async () => {
  const none = hostHttp('https://api.github.com', {}, 1_000, fakeGet({ status: 403, body: '{}' }).get)
  assert.equal(await none.get('/x', {}, { optional: true }), null)
  const gone = hostHttp('https://api.github.com', {}, 1_000, fakeGet({ status: 404, body: '{}' }).get)
  assert.equal(await gone.get('/x', {}, { optional: true }), null)
  const broken = hostHttp('https://api.github.com', {}, 1_000, fakeGet({ status: 500, body: '{}' }).get)
  await assert.rejects(broken.get('/x', {}, { optional: true }), /처리하지 못했습니다\(500\)/)
})

test('JSON 이 아닌 답은 주소를 의심하게 말한다 — 로그인 화면이 돌아온 경우', async () => {
  const http = hostHttp('https://gitlab.사내', {}, 1_000, fakeGet({ status: 200, body: '<html>Sign in</html>' }).get)
  await assert.rejects(http.get('/api/v4/projects/x'), /답을 읽지 못했습니다.*주소가 API/)
})
