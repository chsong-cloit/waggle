/**
 * 서버 작업 공간 — 사람의 앱 없이 코딩 세션이 파일을 읽고 고치고 명령을 돌리는 자리(T-20).
 *
 * ## 이 컨테이너가 아는 것과 모르는 것
 *
 * 아는 것: 받은 소스(보관 파일), 그 위에서 바뀐 것.
 * **모르는 것: 저장소 호스트의 주소, 읽기 토큰, 쓰기 토큰, DB, 모델.** 소스는 worker 가 받아서 넘겨주고,
 * 바뀐 것은 worker 가 물어 가서 호스트에 올린다. 그래서 여기서 도는 명령이 무엇을 하든 토큰을 읽어 갈 길이 없다.
 *
 * ## 작업 공간마다 다른 계정
 *
 * 이 프로세스는 루트로 뜨고(계정을 바꾸려면 필요하다), 작업 공간마다 계정(uid)을 하나씩 배정한다.
 * 파일 읽기 · 쓰기 · 명령은 전부 그 계정으로 뜬 실행기(`helper.mjs`) 안에서 일어난다 — 한 작업 공간의 명령이
 * 다른 작업 공간의 폴더(0700)나 이 프로세스의 환경값(열쇠)을 읽지 못하게 막는 것은 커널이다.
 *
 * ## 바뀐 것을 세는 저장소는 따로 있다
 *
 * 모델은 작업 폴더 안의 `.git` 을 마음대로 다룬다(커밋도 한다). 그걸 믿고 «무엇이 바뀌었나» 를 세면
 * 모델이 커밋한 것은 빠지고, 고친 기록은 그대로 따라온다. 그래서 루트만 여는 자리(`META`)에 저장소를 하나 더 두고
 * 작업 폴더를 그 저장소의 눈으로 본다 — 마지막으로 올린 뒤에 바뀐 파일이 그대로 나온다.
 *
 * ## 길
 *
 *   GET    /health
 *   GET    /ws                     지금 있는 작업 공간의 id 전부 — 서버가 주인 없는 것을 찾아 지운다
 *   GET    /ws/:id                 있는가
 *   PUT    /ws/:id/source?branch=  보관 파일(tar.gz)을 받아 작업 공간을 세운다
 *   POST   /ws/:id/op              { op, args, budgetMs } — 앱의 브로커와 같은 명령
 *   POST   /ws/:id/changes         마지막으로 올린 뒤에 바뀐 파일(내용까지)
 *   POST   /ws/:id/commit          { message } — 방금 물어 간 것을 «올렸다» 로 적는다
 *   DELETE /ws/:id                 프로세스를 내리고 폴더를 지운다
 *
 * `/health` 말고는 전부 열쇠(`x-waggle-workspace-key`)가 있어야 한다 — 이 컨테이너 안에서 도는 명령이
 * `localhost` 로 이 서버를 불러 남의 작업 공간을 건드리지 못하게.
 */
import { spawn } from 'node:child_process'
import { timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, chown, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const PORT = Number(process.env.PORT ?? 8200)
const KEY = process.env.WORKSPACE_KEY ?? ''
const REPOS = process.env.WORKSPACE_DIR ?? '/waggle-workspace'
const META = process.env.WORKSPACE_META_DIR ?? '/waggle-meta'
const HOMES = process.env.WORKSPACE_HOME_DIR ?? '/waggle-home'
const ARCHIVE_MAX = Number(process.env.WORKSPACE_ARCHIVE_MAX_MB ?? 200) * 1024 * 1024
const CHANGE_MAX_FILES = Number(process.env.WORKSPACE_CHANGE_MAX_FILES ?? 300)
const CHANGE_MAX_BYTES = Number(process.env.WORKSPACE_CHANGE_MAX_MB ?? 20) * 1024 * 1024
const IDLE_MS = Number(process.env.WORKSPACE_IDLE_MINUTES ?? 30) * 60_000
const UID_BASE = 30_000
const HELPER = new URL('./helper.mjs', import.meta.url).pathname
const ID = /^[0-9A-Za-z]{10,40}$/

class Refused extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

/* ── 프로세스 한 번 돌리기 ───────────────────────────────── */

/** 끝날 때까지 기다린다. 0 이 아니면 던진다(`allowFail` 이면 결과로 돌려준다). 출력은 바이트 그대로. */
function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd, env: opts.env, uid: opts.uid, gid: opts.gid,
      stdio: [opts.input ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      timeout: opts.timeoutMs ?? 120_000,
    })
    const out = []
    let err = ''
    let size = 0
    child.stdout.on('data', (c) => {
      size += c.length
      if (opts.maxBytes && size > opts.maxBytes) return child.kill('SIGKILL')
      out.push(c)
    })
    child.stderr.on('data', (c) => { if (err.length < 8_000) err += c })
    child.on('error', reject)
    child.on('close', (code, signal) => {
      const stdout = Buffer.concat(out)
      if (code === 0 || opts.allowFail) return resolve({ code: code ?? -1, signal, stdout, stderr: err })
      reject(new Error(`${cmd} ${args[0] ?? ''} 가 실패했습니다(${code ?? signal}). ${err.trim().slice(0, 400)}`))
    })
    if (opts.input) {
      // 받는 쪽이 먼저 끝나면(깨진 보관 파일) 쓰던 쪽에 EPIPE 가 난다 — 사유는 종료 코드가 말한다.
      child.stdin.on('error', () => undefined)
      opts.input.pipe(child.stdin)
    }
  })
}

/* ── 작업 공간의 자리 ───────────────────────────────────── */

const rootOf = (id) => join(REPOS, id)
const metaOf = (id) => join(META, id)
const homeOf = (id) => join(HOMES, id)

async function uidOf(id) {
  const raw = await readFile(join(metaOf(id), 'uid'), 'utf8').catch(() => null)
  const uid = raw === null ? NaN : Number(raw.trim())
  if (!Number.isInteger(uid) || uid < UID_BASE) throw new Refused(404, '그 작업 공간이 없습니다.')
  return uid
}

/** 다음 계정 번호 — 한 번 쓴 번호는 다시 쓰지 않는다(지운 작업 공간의 남은 파일을 새 주인이 열지 않게). */
let allocating = Promise.resolve()
function allocateUid() {
  const next = allocating.then(async () => {
    const file = join(META, 'next-uid')
    const last = Number((await readFile(file, 'utf8').catch(() => '')).trim())
    const uid = Number.isInteger(last) && last >= UID_BASE ? last + 1 : UID_BASE
    await writeFile(file, String(uid), 'utf8')
    return uid
  })
  allocating = next.catch(() => undefined)
  return next
}

/** 모델이 돌리는 명령의 환경 — **이 프로세스의 환경을 물려주지 않는다**(열쇠가 거기 있다). */
function userEnv(id) {
  const home = homeOf(id)
  return {
    PATH: process.env.PATH ?? '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    HOME: home,
    USER: 'waggle',
    LANG: 'C.UTF-8',
    TMPDIR: join(home, 'tmp'),
    COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
    GIT_TERMINAL_PROMPT: '0',
  }
}

/** 바뀐 것을 세는 저장소로 git 을 돌린다(루트). 작업 폴더의 훅 · 설정은 읽지 않는다. */
function shadow(id, args, opts = {}) {
  return run('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'safe.directory=*', ...args], {
    cwd: rootOf(id),
    env: {
      PATH: process.env.PATH,
      HOME: '/nonexistent',
      GIT_DIR: join(metaOf(id), 'git'),
      GIT_WORK_TREE: rootOf(id),
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'waggle', GIT_AUTHOR_EMAIL: 'waggle@invalid',
      GIT_COMMITTER_NAME: 'waggle', GIT_COMMITTER_EMAIL: 'waggle@invalid',
    },
    ...opts,
  })
}

/* ── 한 작업 공간에 한 번에 한 가지 ─────────────────────── */

const locks = new Map()
function locked(id, job) {
  const prev = locks.get(id) ?? Promise.resolve()
  const next = prev.then(job, job)
  const tail = next.catch(() => undefined)
  locks.set(id, tail)
  tail.then(() => { if (locks.get(id) === tail) locks.delete(id) })
  return next
}

/* ── 실행기 ──────────────────────────────────────────────── */

/** id → { child, pending, timer } */
const helpers = new Map()

async function helperFor(id) {
  const have = helpers.get(id)
  if (have) return have
  const uid = await uidOf(id)
  if (!existsSync(rootOf(id))) throw new Refused(404, '그 작업 공간이 없습니다.')
  const child = spawn(process.execPath, [HELPER, rootOf(id)], {
    cwd: rootOf(id), uid, gid: uid, env: userEnv(id), stdio: ['pipe', 'pipe', 'inherit'],
  })
  const h = { child, pending: new Map(), seq: 0, idle: null }
  createInterface({ input: child.stdout }).on('line', (raw) => {
    let msg
    try { msg = JSON.parse(raw) } catch { return }
    const wait = h.pending.get(msg.id)
    if (!wait) return
    h.pending.delete(msg.id)
    clearTimeout(wait.timer)
    wait.resolve(msg.ok ? { ok: true, data: msg.data } : { ok: false, error: String(msg.error ?? '알 수 없는 오류') })
  })
  child.on('close', () => {
    if (helpers.get(id) === h) helpers.delete(id)
    clearTimeout(h.idle)
    for (const wait of h.pending.values()) {
      clearTimeout(wait.timer)
      wait.resolve({ ok: false, error: '작업 공간의 실행기가 내려갔습니다. 다시 시도하세요.' })
    }
    h.pending.clear()
  })
  child.on('error', () => undefined)
  helpers.set(id, h)
  return h
}

function touch(id, h) {
  clearTimeout(h.idle)
  // 오래 조용하면 실행기를 내린다 — 띄워 둔 프로세스도 같이 내려간다. 다음 명령이 오면 다시 뜬다.
  h.idle = setTimeout(() => { if (h.pending.size === 0) stopHelper(id) }, IDLE_MS)
}

function stopHelper(id) {
  const h = helpers.get(id)
  if (!h) return
  helpers.delete(id)
  clearTimeout(h.idle)
  try { h.child.stdin.end() } catch { /* 이미 닫혔다 */ }
  setTimeout(() => { try { h.child.kill('SIGKILL') } catch { /* 무시 */ } }, 2_000)
}

async function op(id, body) {
  if (typeof body.op !== 'string') throw new Refused(400, '명령이 없습니다.')
  const h = await helperFor(id)
  touch(id, h)
  const budget = Number.isFinite(body.budgetMs) ? Math.max(1_000, Math.min(Number(body.budgetMs), 150_000)) : 150_000
  const callId = `c${++h.seq}`
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      h.pending.delete(callId)
      resolve({ ok: false, error: `${Math.round(budget / 1000)}초 안에 끝나지 않았습니다.` })
    }, budget + 5_000)
    h.pending.set(callId, { resolve, timer })
    h.child.stdin.write(`${JSON.stringify({ id: callId, op: body.op, args: body.args ?? {}, budgetMs: budget })}\n`)
  })
}

/* ── 세우기 · 바뀐 것 · 지우기 ───────────────────────────── */

async function killAll(uid) {
  await run('pkill', ['-KILL', '-U', String(uid)], { allowFail: true, timeoutMs: 10_000 }).catch(() => undefined)
}

async function destroy(id) {
  stopHelper(id)
  const uid = await uidOf(id).catch(() => null)
  if (uid !== null) await killAll(uid)
  await rm(rootOf(id), { recursive: true, force: true })
  await rm(homeOf(id), { recursive: true, force: true })
  await rm(metaOf(id), { recursive: true, force: true })
}

async function create(id, req, branch) {
  if (existsSync(metaOf(id))) throw new Refused(409, '이미 있는 작업 공간입니다.')
  const uid = await allocateUid()
  try {
    await mkdir(metaOf(id), { recursive: true, mode: 0o700 })
    await writeFile(join(metaOf(id), 'uid'), String(uid), 'utf8')
    for (const dir of [rootOf(id), homeOf(id), join(homeOf(id), 'tmp')]) {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await chown(dir, uid, uid)
      await chmod(dir, 0o700)
    }

    // 받은 보관 파일을 **그 계정으로** 푼다 — 보관 파일 속의 링크가 밖을 가리켜도 그 계정이 못 여는 곳에는 쓰이지 않는다.
    let size = 0
    let tooBig = false
    req.on('data', (c) => {
      size += c.length
      if (size > ARCHIVE_MAX && !tooBig) {
        tooBig = true
        req.destroy()
      }
    })
    const untar = await run('tar', ['-xzf', '-', '--strip-components=1', '--no-same-owner', '--no-same-permissions', '-C', rootOf(id)], {
      uid, gid: uid, env: userEnv(id), input: req, allowFail: true, timeoutMs: 300_000,
    })
    if (tooBig) throw new Refused(413, `소스가 너무 큽니다(상한 ${Math.round(ARCHIVE_MAX / 1024 / 1024)}MB).`)
    if (untar.code !== 0) throw new Refused(422, `받은 소스를 풀지 못했습니다. ${untar.stderr.trim().slice(0, 200)}`)

    // 바뀐 것을 세는 저장소 — 받은 그대로가 바닥이다(무시 규칙에 걸리는 파일까지 넣는다: 저장소에 실제로 있던 것이다).
    await shadow(id, ['init', '-q'])
    await shadow(id, ['add', '-A', '-f'], { timeoutMs: 300_000 })
    await shadow(id, ['commit', '-q', '--allow-empty', '-m', 'base'], { timeoutMs: 300_000 })
    const listed = await shadow(id, ['ls-files', '-z'])
    const files = listed.stdout.toString('utf8').split('\0').filter(Boolean).length

    // 모델이 쓰는 저장소 — `git status` · `git diff` · `git grep` 이 돌게. 못 세워도 작업 공간은 선다.
    const asUser = (args) => run('git', args, { cwd: rootOf(id), uid, gid: uid, env: userEnv(id), allowFail: true, timeoutMs: 300_000 })
    await asUser(['init', '-q', '-b', branch])
    await asUser(['config', 'user.name', 'Waggle AI'])
    await asUser(['config', 'user.email', 'waggle@localhost'])
    await asUser(['add', '-A', '-f'])
    await asUser(['commit', '-q', '--allow-empty', '-m', `${branch} 에서 받은 그대로`])
    return { ok: true, files }
  } catch (e) {
    await destroy(id).catch(() => undefined)
    throw e
  }
}

async function changes(id) {
  await uidOf(id)
  await shadow(id, ['add', '-A'], { timeoutMs: 300_000 })
  const diff = await shadow(id, ['diff', '--cached', '--no-renames', '--name-status', '-z', 'HEAD'])
  const parts = diff.stdout.toString('utf8').split('\0').filter(Boolean)
  const entries = []
  for (let i = 0; i + 1 < parts.length; i += 2) entries.push({ status: parts[i][0], path: parts[i + 1] })
  if (entries.length === 0) return { files: [], skipped: [], count: 0 }
  if (entries.length > CHANGE_MAX_FILES) {
    return { files: [], skipped: [], count: entries.length, refused: `바뀐 파일이 ${entries.length}개입니다(상한 ${CHANGE_MAX_FILES}개). 설치한 의존성이나 빌드 산출물이 .gitignore 에 빠져 있는지 확인하세요.` }
  }

  const staged = new Map()
  const index = await shadow(id, ['ls-files', '-s', '-z'], { maxBytes: 256 * 1024 * 1024 })
  for (const line of index.stdout.toString('utf8').split('\0')) {
    const m = /^(\d+) ([0-9a-f]+) \d+\t(.*)$/s.exec(line)
    if (m) staged.set(m[3], { mode: m[1], sha: m[2] })
  }

  const files = []
  const skipped = []
  let bytes = 0
  for (const e of entries) {
    if (e.status === 'D') {
      files.push({ path: e.path, status: 'D' })
      continue
    }
    const at = staged.get(e.path)
    if (!at) continue
    if (at.mode === '120000') { skipped.push({ path: e.path, reason: '심볼릭 링크는 올리지 않습니다.' }); continue }
    if (at.mode === '160000') { skipped.push({ path: e.path, reason: '안에 든 다른 저장소는 올리지 않습니다.' }); continue }
    const blob = await shadow(id, ['cat-file', 'blob', at.sha], { maxBytes: CHANGE_MAX_BYTES + 1 })
    bytes += blob.stdout.length
    if (bytes > CHANGE_MAX_BYTES) {
      return { files: [], skipped: [], count: entries.length, refused: `바뀐 내용이 ${Math.round(CHANGE_MAX_BYTES / 1024 / 1024)}MB 를 넘습니다. 큰 파일이 섞였는지 확인하세요.` }
    }
    files.push({
      path: e.path,
      status: e.status === 'A' ? 'A' : 'M',
      executable: at.mode === '100755',
      contentBase64: blob.stdout.toString('base64'),
    })
  }
  return { files, skipped, count: entries.length }
}

async function commit(id, body) {
  await uidOf(id)
  const message = typeof body.message === 'string' && body.message.trim() ? body.message.trim().slice(0, 2_000) : 'published'
  // 물어 간 뒤로 또 바뀌었을 수 있다 — 지금 올려 둔 것(색인)만 적는다. 그 뒤의 것은 다음에 다시 나온다.
  await shadow(id, ['commit', '-q', '--allow-empty', '-m', message])
  return { ok: true }
}

/* ── HTTP ────────────────────────────────────────────────── */

function authed(req) {
  if (!KEY) return false
  const given = Buffer.from(String(req.headers['x-waggle-workspace-key'] ?? ''))
  const want = Buffer.from(KEY)
  return given.length === want.length && timingSafeEqual(given, want)
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > 4 * 1024 * 1024) {
        reject(new Refused(413, '요청이 너무 큽니다.'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {})
      } catch {
        reject(new Refused(400, '요청을 읽지 못했습니다.'))
      }
    })
    req.on('error', reject)
  })
}

function send(res, status, body) {
  if (res.headersSent) return
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://workspace')
    if (url.pathname === '/health') return send(res, 200, { ok: true, ready: KEY.length > 0 })
    if (!KEY) throw new Refused(503, '작업 공간의 열쇠(WORKSPACE_KEY)가 설정되지 않았습니다.')
    if (!authed(req)) throw new Refused(401, '열쇠가 맞지 않습니다.')

    if (url.pathname === '/ws' && req.method === 'GET') {
      const ids = (await readdir(META, { withFileTypes: true })).filter((e) => e.isDirectory() && ID.test(e.name)).map((e) => e.name)
      return send(res, 200, { ids })
    }

    const m = /^\/ws\/([^/]+)(?:\/(source|op|changes|commit))?$/.exec(url.pathname)
    if (!m || !ID.test(m[1])) throw new Refused(404, '없는 길입니다.')
    const [, id, what] = m

    if (!what && req.method === 'GET') return send(res, 200, { exists: existsSync(metaOf(id)) && existsSync(rootOf(id)) })
    if (!what && req.method === 'DELETE') {
      await locked(id, () => destroy(id))
      return send(res, 200, { ok: true })
    }
    if (what === 'source' && req.method === 'PUT') {
      const branch = /^[\w./-]{1,200}$/.test(url.searchParams.get('branch') ?? '') ? url.searchParams.get('branch') : 'main'
      return send(res, 200, await locked(id, () => create(id, req, branch)))
    }
    if (req.method !== 'POST') throw new Refused(405, '쓸 수 없는 방법입니다.')
    const body = await readJson(req)
    // 명령은 줄을 서지 않는다 — 읽기 여럿과 긴 명령 하나가 같이 돈다(앱과 같다).
    if (what === 'op') return send(res, 200, await op(id, body))
    if (what === 'changes') return send(res, 200, await locked(id, () => changes(id)))
    if (what === 'commit') return send(res, 200, await locked(id, () => commit(id, body)))
    throw new Refused(404, '없는 길입니다.')
  } catch (e) {
    const status = e instanceof Refused ? e.status : 500
    send(res, status, { error: e instanceof Error ? e.message : '알 수 없는 오류' })
  }
})

for (const dir of [REPOS, HOMES]) {
  await mkdir(dir, { recursive: true })
  // 누구나 지나가되 목록은 못 본다 — 아래 폴더는 저마다 0700 이다.
  await chmod(dir, 0o711)
}
await mkdir(META, { recursive: true, mode: 0o700 })
await chmod(META, 0o700)

server.listen(PORT, () => {
  process.stdout.write(`workspace listening on ${PORT}${KEY ? '' : ' (열쇠가 없어 모든 요청을 거절합니다)'}\n`)
})

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    for (const id of [...helpers.keys()]) stopHelper(id)
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 3_000).unref()
  })
}
