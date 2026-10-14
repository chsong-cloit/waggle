const { app, BrowserWindow } = require('electron')
const { createServer, get: httpGet } = require('node:http')
const { networkInterfaces } = require('node:os')
const bv = require('./browser-view.cjs')

/**
 * 공유 브라우저 연기 시험 — **진짜 크로미움에서 돌린다.**
 *
 * 이 기능의 위험한 부분은 타입이 잡아 주지 않는다: 탐침과의 IPC, `ref` 가 실제
 * 요소로 풀리는지, 쏜 입력이 페이지에 먹는지, 그리고 **누가 눌렀는지를 바로
 * 적는지.** 전부 런타임에서만 드러난다.
 *
 * 실제로 여기서 두 가지가 잡혔고, 둘 다 「됐다고 보고하고 안 되는」 모양이었다:
 *  ① AI 의 클릭이 타임라인에 «사람이 눌렀다» 로 남았다. 입력 사건과 IPC 가 다른
 *    길로 가서, 「AI 가 손 뗐다」는 말이 클릭보다 먼저 도착했다.
 *  ② 사라진 `ref` 로 굴려도 `ok: true` 가 돌아왔다.
 *
 * ## 창이 뜬다
 *
 * 일부러 띄운다. **한 번도 보인 적 없는 창**의 web contents 에는 입력이 먹지
 * 않는다(크로미움이 그 창을 실현하지 않는다). 그걸 모르고 `show: false` 로 짰다가
 * 「클릭이 안 먹는다」를 제품 결함으로 오해했다 — 실제 앱의 창은 언제나 떠 있다.
 */

const PAGE = `<!doctype html><meta charset="utf-8"><title>시험 페이지</title>
<body>
  <h1>브라우저 시험</h1>
  <button id="go" onclick="document.getElementById('out').textContent='눌렸다'">저장하기</button>
  <p id="out">아직</p>
  <input id="q" placeholder="검색어" />
  <p id="typed">비었다</p>
  <input id="pw" type="password" placeholder="비밀번호" />
  <input id="f" type="file" />
  <a id="out-link" href="__OUT__">바깥 링크</a>
  <a id="pop" href="__OUT__" target="_blank">바깥 새 창</a>
  <script>
    console.log('시험 로그 한 줄')
    console.error('시험 오류 한 줄')
    document.cookie = 'sid=super-secret-value; path=/'
    localStorage.setItem('token', 'local-secret')
    document.getElementById('q').addEventListener('input', (e) => {
      document.getElementById('typed').textContent = e.target.value
    })
    fetch('/ping').then((r) => r.text())
  </script>
</body>`

/**
 * 넘기기 경계를 재려면 **루프백이 아닌 주소**가 필요하다.
 *
 * 루프백(localhost·127.0.0.0/8)은 이제 묻지 않고 넘어간다 — 자기 개발 서버에까지
 * 사람 손을 빌리면 AI 가 주체가 되어야 할 자리에서 사람이 주체가 되기 때문이다.
 * 그래서 경계 자체는 루프백 아닌 주소로 잰다.
 *
 * **후보를 재 보고 고른다.** 처음에는 «internal 이 아닌 첫 IPv4» 를 그냥 썼는데,
 * 그게 VPN·Docker 의 가상 NIC(198.19.254.2)를 집어 시험이 연결 타임아웃으로 죽었다.
 * 실제로 응답하는 주소만 쓴다. 하나도 없으면 그 항목을 **건너뛰었다고 말한다** —
 * 조용히 통과시키지 않는다.
 */
function candidates() {
  const out = []
  for (const list of Object.values(networkInterfaces())) {
    for (const n of list ?? []) {
      if (n.family === 'IPv4' && !n.internal) out.push(n.address)
    }
  }
  // 0.0.0.0 은 대개 이 기계로 연결된다 — LAN 이 없는 기계(랜선도 와이파이도 없음)의 마지막 수단.
  out.push('0.0.0.0')
  return out
}

function reachable(host, port) {
  return new Promise((resolve) => {
    const req = httpGet({ host, port, path: '/ping', timeout: 1200 }, (res) => {
      res.resume()
      resolve(res.statusCode === 200)
    })
    req.on('timeout', () => { req.destroy(); resolve(false) })
    req.on('error', () => resolve(false))
  })
}

async function outsideHost(port) {
  for (const host of candidates()) {
    if (await reachable(host, port)) return host
  }
  return null
}

/**
 * 넘겨받은 **바깥** 페이지가 루프백으로 보내는 자리. 하나는 처음 보는 루프백 오리진
 * (`localhost` — 시험은 `127.0.0.1` 로만 연다), 하나는 이미 띄운 루프백이다.
 */
const OUTSIDE = (port) => `<!doctype html><meta charset="utf-8"><title>바깥 페이지</title>
<body>
  <a href="http://localhost:${port}/">처음 보는 루프백</a>
  <a href="http://127.0.0.1:${port}/">띄운 적 있는 루프백</a>
</body>`

/** 바깥 오리진 — LAN 주소를 찾은 뒤에 정해진다. 없으면 링크가 제자리를 가리킨다. */
let outside = null

const server = createServer((req, res) => {
  const port = server.address().port
  if (req.url === '/ping') {
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('pong')
    return
  }
  if (req.url === '/bounce') {
    res.writeHead(302, { location: outside ? `${outside}/?token=leak` : '/' })
    res.end()
    return
  }
  if (req.url === '/outside') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(OUTSIDE(port))
    return
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end(PAGE.replaceAll('__OUT__', outside ? `${outside}/` : '#'))
})

const results = []
function check(name, ok, extra) {
  results.push(ok)
  const line = extra === undefined ? '' : ` — ${String(extra).slice(0, 110).replace(/\n/g, ' ')}`
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${line}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function run(port, lan) {
  const base = `http://127.0.0.1:${port}/`
  const loopOrigin = `http://127.0.0.1:${port}`
  const lanOrigin = lan ? `http://${lan}:${port}` : null
  outside = lanOrigin
  const win = new BrowserWindow({ width: 1200, height: 800, show: true })
  bv.setBrowserHost(win)
  bv.registerBrowserIpc()
  await win.loadURL('data:text/html,<body style="margin:0">waggle 연기 시험</body>')

  /* ── 바깥 오리진은 사람이 넘긴다 ─────────────────────── */

  if (lan) {
    await bv.openBrowser(`http://${lan}:${port}/`)
    bv.setBrowserBounds({ x: 0, y: 0, width: 1200, height: 700 })
    await sleep(700)
    const before = await bv.browserOp({ action: 'state' })
    check('넘기기 전 state 는 주소조차 숨긴다', before.open === true && before.url === null && before.granted === false)
    const blocked = await bv.browserOp({ action: 'snapshot' })
    check('넘기기 전 읽기는 «대기»로 돌아온다(실패가 아니다)', blocked.ok === false && blocked.needs === 'cross-origin')
    const mismatched = bv.grantBrowser(true, 'http://elsewhere.example')
    check('화면이 보여 주던 오리진과 다르면 넘기지 않는다', mismatched.granted === false)
    bv.grantBrowser(true, lanOrigin)
    const after = await bv.browserOp({ action: 'state' })
    check('사람이 넘기면 보인다', after.granted === true && typeof after.url === 'string', after.url)
    bv.grantBrowser(false)
    bv.closeBrowser()
    await sleep(200)
  } else {
    console.log('건너뜀  넘기기 경계 3항목 — 이 기계에 LAN 주소가 없습니다')
  }

  /* ── 자기 컴퓨터는 AI 가 스스로 연다 ─────────────────── */

  const opened = await bv.browserOp({ action: 'navigate', url: `127.0.0.1:${port}` })
  check('브라우저가 닫혀 있어도 AI 가 자기 컴퓨터 주소를 연다', opened.ok === true, opened.url || JSON.stringify(opened))
  bv.setBrowserBounds({ x: 0, y: 0, width: 1200, height: 700 })
  await sleep(600)
  const loop = await bv.browserOp({ action: 'state' })
  check('루프백은 넘기기 없이 바로 보인다', loop.granted === true && typeof loop.url === 'string', loop.url)
  check('스킴 없는 localhost 는 http 로 붙는다(https 면 SSL 오류로 끝난다)', String(loop.url).startsWith('http://'), loop.url)

  /* ── 읽기 ───────────────────────────────────────────── */

  const snap = await bv.browserOp({ action: 'snapshot' })
  const btn = snap.nodes.find((n) => n.name === '저장하기')
  const input = snap.nodes.find((n) => n.name === '검색어')
  check('스냅샷이 요소마다 ref 를 준다', snap.nodes.length > 3 && !!btn && !!input, `${snap.nodes.length}개`)

  const pw = snap.nodes.find((n) => n.role === 'password')
  check('비밀번호 칸의 값은 스냅샷에도 안 실린다', !pw || !pw.value || pw.value.includes('가려짐'), pw && pw.value)

  /* ── 조작 ───────────────────────────────────────────── */

  const clicked = await bv.browserOp({ action: 'click', ref: btn.ref })
  await sleep(200)
  const t1 = await bv.browserOp({ action: 'text' })
  check('클릭이 페이지에 먹는다', clicked.ok === true && t1.text.includes('눌렸다'))

  await bv.browserOp({ action: 'type', ref: input.ref, text: '가나다' })
  await sleep(200)
  const t2 = await bv.browserOp({ action: 'text' })
  check('입력이 페이지에 먹는다(React 가 알아듣는 길)', t2.text.includes('가나다'))

  const stale = await bv.browserOp({ action: 'click', ref: 'ref_9999' })
  check('사라진 ref 는 도구 오류로 돌아온다(던지지 않는다)', !!stale.error, stale.error)
  const staleScroll = await bv.browserOp({ action: 'scroll', ref: 'ref_9999' })
  check('사라진 ref 로 굴려도 «했다»고 하지 않는다', !!staleScroll.error)

  const snap2 = await bv.browserOp({ action: 'snapshot' })
  const file = snap2.nodes.find((n) => n.role === 'file')
  const fileTry = file ? await bv.browserOp({ action: 'click', ref: file.ref }) : {}
  check('파일 고르기는 사람 몫이다', fileTry.needs === 'file', fileTry.needs)

  /* ── 진단 ───────────────────────────────────────────── */

  const con = await bv.browserOp({ action: 'console' })
  check(
    '콘솔이 레벨과 함께 잡힌다',
    con.lines.some((l) => l.text.includes('시험 로그')) && con.lines.some((l) => l.level === 'error' && l.text.includes('시험 오류')),
    `${con.lines.length}줄`,
  )

  const net = await bv.browserOp({ action: 'network' })
  const ping = net.requests.find((r) => r.url.endsWith('/ping'))
  check('오간 요청이 상태와 함께 잡힌다', !!ping && ping.status === 200, ping && `${ping.method} ${ping.status}`)

  if (lan) {
    // 바깥 페이지도 같은 글을 콘솔에 찍고 같은 /ping 을 불렀다 — 넘기기를 거둔 뒤에는 안 보여야 한다.
    check(
      '넘기기를 거둔 사이트의 콘솔·네트워크 기록은 AI 에 안 간다',
      !con.lines.some((l) => l.origin === lanOrigin) && !net.requests.some((r) => r.url.startsWith(lanOrigin)),
      `${con.lines.length}줄 · ${net.requests.length}건`,
    )
  }

  /* ── 자격증명은 따로 잠근다 ─────────────────────────── */

  const ck = await bv.browserOp({ action: 'storage', kind: 'cookie' })
  const sid = ck.entries.find((e) => e.name === 'sid')
  check('쿠키는 값 없이 온다 — 길이만', !!sid && sid.value === undefined && sid.size > 0, sid && `size=${sid.size}`)

  const reveal = await bv.browserOp({ action: 'storage', kind: 'cookie', reveal: true })
  check('값을 보려면 사람이 따로 켜야 한다', reveal.ok === false && reveal.needs === 'reveal')

  const evalTry = await bv.browserOp({ action: 'eval', script: '1+1' })
  check('스크립트도 넘기기와 따로다', evalTry.ok === false && evalTry.needs === 'eval')

  bv.allowBrowserEval(true)
  const evalOk = await bv.browserOp({ action: 'eval', script: 'document.title' })
  check('켜면 스크립트가 돈다', evalOk.ok === true && evalOk.result === '시험 페이지')
  const localOk = await bv.browserOp({ action: 'storage', kind: 'local', reveal: true })
  check('켠 뒤에는 스토리지 값도 온다', localOk.entries.some((e) => e.name === 'token' && e.value === 'local-secret'))

  /* ── 넘겨받은 곳 밖으로는 AI 가 나가지 않는다 ─────────────
   *
   * 링크는 `eval` 안에서 누른다(위에서 이 오리진에 값·스크립트를 켜 두었다). 클릭과 같은
   * «AI 가 손대는 중» 구간을 지나므로 지키는 자리가 같고, 합성 입력이 창에 닿는지와
   * 상관없이 경계만 잴 수 있다 — 입력이 안 닿는 환경에서는 위의 클릭 항목만 깨진다.
   */

  if (lan) {
    const viaOut = await bv.browserOp({ action: 'eval', script: "document.getElementById('out-link').click(); 1" })
    await sleep(500)
    check(
      'AI 가 손대는 중의 링크 이동도 넘겨받지 않은 오리진으로는 안 간다',
      bv.browserState().origin === loopOrigin && /막았습니다/.test(viaOut.note || ''),
      viaOut.note,
    )

    const viaPop = await bv.browserOp({ action: 'eval', script: "document.getElementById('pop').click(); 1" })
    await sleep(500)
    check('새 창으로 여는 링크도 같다', bv.browserState().origin === loopOrigin && /막았습니다/.test(viaPop.note || ''), viaPop.note)

    const bounced = await bv.browserOp({ action: 'navigate', url: `127.0.0.1:${port}/bounce` })
    check(
      '넘긴 주소가 남의 오리진으로 넘기면 «대기»로 돌아오고 주소는 새지 않는다',
      bounced.needs === 'cross-origin' && bounced.origin === lanOrigin && !JSON.stringify(bounced).includes('token=leak') &&
        bv.browserState().origin === loopOrigin,
      JSON.stringify(bounced),
    )

    // 사람이 바깥 페이지에 들렀다 돌아왔다 — AI 의 «뒤로» 는 거기로 가지 않는다.
    await bv.openBrowser(`${lanOrigin}/`)
    await bv.browserOp({ action: 'navigate', url: base })
    const back = await bv.browserOp({ action: 'navigate', url: 'back' })
    check(
      '«뒤로» 도 넘겨받지 않은 곳으로는 안 가고, 그 주소를 말하지 않는다',
      back.needs === 'cross-origin' && back.origin === undefined && !String(back.note).includes(lan) && bv.browserState().origin === loopOrigin,
      JSON.stringify(back),
    )

    // 넘겨받은 바깥 페이지가 루프백으로 보낼 때 — 처음 보는 포트는 막고, 띄운 적 있는 곳은 간다.
    await bv.openBrowser(`${lanOrigin}/outside`)
    bv.grantBrowser(true, lanOrigin)
    bv.allowBrowserEval(true, lanOrigin)
    const toFresh = await bv.browserOp({ action: 'eval', script: "document.querySelectorAll('a')[0].click(); 1" })
    await sleep(500)
    check(
      '넘겨받은 바깥 페이지가 처음 보는 루프백으로 데려가지 못한다',
      bv.browserState().origin === lanOrigin && /navigate 로 직접/.test(toFresh.note || ''),
      toFresh.note,
    )
    await bv.browserOp({ action: 'eval', script: "document.querySelectorAll('a')[1].click(); 1" })
    await sleep(800)
    check('띄운 적 있는 루프백으로 돌아오는 것은 된다(로그인 콜백)', bv.browserState().origin === loopOrigin, bv.browserState().origin)
    bv.grantBrowser(false, lanOrigin)
  } else {
    console.log('건너뜀  경계 밖 이동 6항목 — 이 기계에 LAN 주소가 없습니다')
  }

  /* ── 타임라인이 거짓말하지 않는다 ───────────────────── */

  // 사람이 주소를 직접 연다 — 이건 사람의 이동이다.
  await bv.openBrowser(base)
  bv.setBrowserBounds({ x: 0, y: 0, width: 1200, height: 700 })
  await sleep(400)

  const ev = await bv.browserOp({ action: 'events' })
  check('AI 의 클릭은 AI 것으로 기록된다', ev.events.some((e) => e.kind === 'click' && e.by === 'ai'))
  check('AI 가 연 페이지의 첫 이동은 AI 것으로 기록된다', ev.events.some((e) => e.kind === 'navigate' && e.by === 'ai'))
  check('사람이 연 페이지의 이동은 사람 것으로 기록된다', ev.events.some((e) => e.kind === 'navigate' && e.by === 'user'))
  if (lan) check('넘겨받지 않은 사이트의 조작 기록은 안 간다', !ev.events.some((e) => e.origin === lanOrigin))
  const changed = ev.events.find((e) => e.kind === 'change' && typeof e.value === 'string')
  check('입력값은 마스킹되어 기록된다', !changed || !changed.value.includes('가나다'), changed && changed.value)

  /* ── 값 스위치는 되돌릴 수 있다 ─────────────────────── */

  bv.allowBrowserEval(false)
  check('값 스위치를 끄면 바로 닫힌다', bv.browserState().evalAllowed === false)
  const afterOff = await bv.browserOp({ action: 'eval', script: '1' })
  check('끈 뒤에는 스크립트가 다시 막힌다', afterOff.ok === false && afterOff.needs === 'eval')
  const stillReadable = await bv.browserOp({ action: 'snapshot' })
  check('값을 꺼도 읽기는 남는다 — 루프백이므로', Array.isArray(stillReadable.nodes))
}

app.whenReady().then(async () => {
  // LAN 쪽에서도 받아야 «바깥 오리진» 을 흉내낼 수 있다.
  await new Promise((r) => server.listen(0, '0.0.0.0', r))
  try {
    const port = server.address().port
    await run(port, await outsideHost(port))
  } catch (e) {
    check('예외 없이 끝난다', false, (e && e.stack) || e)
  }
  const failed = results.filter((ok) => !ok).length
  console.log(`\n${results.length - failed}/${results.length} 통과`)
  app.exit(failed === 0 ? 0 : 1)
})
