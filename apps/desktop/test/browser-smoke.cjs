const { app, BrowserWindow } = require('electron')
const { createServer } = require('node:http')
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

const server = createServer((req, res) => {
  if (req.url === '/ping') {
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('pong')
    return
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end(PAGE)
})

const results = []
function check(name, ok, extra) {
  results.push(ok)
  const line = extra === undefined ? '' : ` — ${String(extra).slice(0, 110).replace(/\n/g, ' ')}`
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${line}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function run(base) {
  const win = new BrowserWindow({ width: 1200, height: 800, show: true })
  bv.setBrowserHost(win)
  bv.registerBrowserIpc()
  await win.loadURL('data:text/html,<body style="margin:0">waggle 연기 시험</body>')

  await bv.openBrowser(base)
  bv.setBrowserBounds({ x: 0, y: 0, width: 1200, height: 700 })
  await sleep(600)

  /* ── 경계: 넘기기 전에는 아무것도 못 본다 ─────────────── */

  const before = await bv.browserOp({ action: 'state' })
  check('넘기기 전 state 는 주소조차 숨긴다', before.open === true && before.url === null && before.granted === false)
  const blocked = await bv.browserOp({ action: 'snapshot' })
  check('넘기기 전 읽기는 «대기»로 돌아온다(실패가 아니다)', blocked.ok === false && blocked.needs === 'cross-origin')

  bv.grantBrowser(true)
  const after = await bv.browserOp({ action: 'state' })
  check('사람이 넘기면 보인다', after.granted === true && typeof after.url === 'string', after.url)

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

  /* ── 타임라인이 거짓말하지 않는다 ───────────────────── */

  const ev = await bv.browserOp({ action: 'events' })
  check('AI 의 클릭은 AI 것으로 기록된다', ev.events.some((e) => e.kind === 'click' && e.by === 'ai'))
  check('사람의 첫 이동은 사람 것으로 기록된다', ev.events.some((e) => e.kind === 'navigate' && e.by === 'user'))
  const changed = ev.events.find((e) => e.kind === 'change' && typeof e.value === 'string')
  check('입력값은 마스킹되어 기록된다', !changed || !changed.value.includes('가나다'), changed && changed.value)

  /* ── 거두기 ─────────────────────────────────────────── */

  bv.grantBrowser(false)
  const st = bv.browserState()
  check('거두면 스크립트 허용도 같이 꺼진다', st.granted === false && st.evalAllowed === false)
  const afterRevoke = await bv.browserOp({ action: 'snapshot' })
  check('거둔 뒤에는 다시 못 본다', afterRevoke.ok === false && afterRevoke.needs === 'cross-origin')
}

app.whenReady().then(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  try {
    await run(`http://127.0.0.1:${server.address().port}/`)
  } catch (e) {
    check('예외 없이 끝난다', false, (e && e.stack) || e)
  }
  const failed = results.filter((ok) => !ok).length
  console.log(`\n${results.length - failed}/${results.length} 통과`)
  app.exit(failed === 0 ? 0 : 1)
})
