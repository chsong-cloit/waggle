/**
 * `sandbox-runner` — 격리 실행 (AD-13).
 *
 * 두 종류의 실행을 담당한다:
 *
 *  ① **1회용 코드 실행**(`/execute`) — 코드인터프리터(FR-19). 매번 새 디렉터리에서 돌고
 *    끝나면 지운다. 상태가 남지 않는 것이 요구사항이다.
 *
 *  ② **세션 작업공간**(`/session/*`) — 코딩 에이전트(FR-26). 세션이 살아 있는 동안
 *    디렉터리가 유지되어야 파일을 고치고 테스트를 돌리는 흐름이 성립한다.
 *
 * 공통 강제:
 *  - **네트워크 차단** — 컨테이너가 `internal: true` 네트워크에만 붙어 외부 경로가 구조적으로
 *    없고, 파이썬 프로세스 안에서도 소켓 계열을 봉인한다(이중).
 *  - **경로 탈출 차단** — 모든 파일 경로는 세션 루트 기준으로 정규화한 뒤 루트 밖이면 거절한다.
 *    `../` 하나로 호스트 파일을 읽는 것이 가장 흔한 실수다.
 *  - **자원 상한** — CPU 시간·메모리·파일 크기·벽시계.
 *
 * 한계(정직하게): 이것은 **프로세스 격리**이지 커널 격리가 아니다. 컨테이너 탈출을 막는 것은
 * 이 파일이 아니라 배포 형상이며, 운영에서는 gVisor·Firecracker 같은 커널 격리 런타임 위에
 * 올리는 것을 전제한다. v1 의 위협 모델은 "사내 사용자의 실수·폭주"다.
 */
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, relative, dirname, basename } from 'node:path'

const PORT = Number(process.env.PORT ?? 8100)
const CPU_SECONDS = Number(process.env.SANDBOX_CPU_SECONDS ?? 10)
const MEMORY_MB = Number(process.env.SANDBOX_MEMORY_MB ?? 512)
const WALL_SECONDS = Number(process.env.SANDBOX_WALL_SECONDS ?? 30)
/** 세션 명령은 빌드·테스트가 돌 수 있어 1회용 실행보다 넉넉하다. */
const SESSION_WALL_SECONDS = Number(process.env.SANDBOX_SESSION_WALL_SECONDS ?? 120)
const SESSIONS_ROOT = process.env.SANDBOX_SESSIONS_ROOT ?? '/workspaces'

const MAX_OUTPUT = 64 * 1024
const MAX_FILE_BYTES = 512 * 1024
const MAX_ARTIFACT_PREVIEW = 96 * 1024

const BOOTSTRAP = `
import builtins, os, resource, socket, sys

resource.setrlimit(resource.RLIMIT_CPU, (${CPU_SECONDS}, ${CPU_SECONDS}))
resource.setrlimit(resource.RLIMIT_AS, (${MEMORY_MB} * 1024 * 1024, ${MEMORY_MB} * 1024 * 1024))
resource.setrlimit(resource.RLIMIT_FSIZE, (16 * 1024 * 1024, 16 * 1024 * 1024))
resource.setrlimit(resource.RLIMIT_NPROC, (64, 64))

def _blocked(*a, **k):
    raise PermissionError('샌드박스에서 네트워크·프로세스 실행은 차단되어 있습니다')

# 한글이 네모로 나오지 않게 — 폰트가 있어도 matplotlib 은 **고르지 않으면 안 쓴다.**
# 코드마다 폰트를 지정하게 두면 어떤 그래프는 읽히고 어떤 것은 안 읽힌다.
try:
    import matplotlib
    matplotlib.rcParams['font.family'] = ['NanumGothic', 'NanumBarunGothic', 'DejaVu Sans']
    matplotlib.rcParams['axes.unicode_minus'] = False
except Exception:
    pass

# **소켓은 «치우지» 않고 «막는다».**
#
# 예전에는 \`socket.socket = _blocked\` 로 클래스 자리에 함수를 꽂았다. 그러면 소켓을 만들
# 수는 없지만, **\`socket.socket\` 을 상속하는 표준 라이브러리가 통째로 죽는다** —
# \`ssl.py\` 의 \`class SSLSocket(socket)\` 이 그렇다. 그리고 \`ssl\` 은 \`urllib.request\` 가,
# \`urllib\` 은 \`xml.sax.saxutils\` 가 끌어온다. 즉 **xml 을 다루는 라이브러리를 import 하는
# 것만으로** 다음이 터졌다:
#
#     TypeError: function() argument 'code' must be code, not str
#
# 이 말은 사람에게 「네 코드가 틀렸다」로 읽힌다. 실제로는 **우리가 깐 덫**이다.
# (첨부 pptx 에서 글을 뽑다가 실제로 걸렸다. 같은 덫에 다른 문서 라이브러리도 언제든 걸린다.)
#
# 클래스는 클래스로 두고 **연결만** 막는다. 막는 세기는 그대로다 — 나가는 길은 애초에
# 컨테이너가 \`internal: true\` 망에만 붙어 구조적으로 없고, 이 층은 어디까지나 이중이다.
_real_socket = socket.socket


class _NoNetSocket(_real_socket):
    def connect(self, *a, **k):
        _blocked()

    def connect_ex(self, *a, **k):
        _blocked()


socket.socket = _NoNetSocket
socket.create_connection = _blocked
os.system = _blocked
os.popen = _blocked
os.execv = _blocked
try:
    import subprocess
    subprocess.Popen = _blocked
    subprocess.run = _blocked
except ImportError:
    pass
`

const readBody = (req) =>
  new Promise((resolve) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'))
      } catch {
        resolve({})
      }
    })
  })

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}\n… (${s.length - n}바이트 잘림)` : s)

/** 세션 id 는 ULID(26자 영숫자)만 허용한다 — 경로 조각으로 쓰이므로. */
const SESSION_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/i
const sessionRoot = (id) => join(SESSIONS_ROOT, id)

/**
 * 세션 루트 안의 안전한 절대 경로로 바꾼다.
 *
 * `resolve` 후 루트 바깥이면 거절한다 — `../../etc/passwd` 를 막는 것은 문자열 검사가
 * 아니라 정규화 후 접두사 비교여야 한다(`..%2f` 같은 변형이 문자열 검사를 통과한다).
 */
function safePath(root, rel) {
  if (typeof rel !== 'string' || rel.length === 0) return null
  const abs = resolve(root, rel)
  const inside = relative(root, abs)
  if (inside.startsWith('..') || resolve(root, inside) !== abs) return null
  return abs
}

function classify(name) {
  if (name.endsWith('.csv') || name.endsWith('.tsv')) return 'table'
  if (/\.(png|jpg|jpeg|webp|gif|svg)$/.test(name)) return 'chart'
  return 'file'
}

/**
 * 그림의 실제 형식.
 *
 * 예전에는 무엇이든 `data:image/png` 를 붙였다. jpg 를 png 라고 말하면 브라우저는
 * 대개 눈치껏 그리지만 **모델은 거절한다** — 그림을 실을 수 있게 된 지금은
 * 이 한 줄이 「보냈는데 못 봤다」의 원인이 된다.
 */
function imageMime(name) {
  if (/\.(jpg|jpeg)$/.test(name)) return 'image/jpeg'
  if (name.endsWith('.webp')) return 'image/webp'
  if (name.endsWith('.gif')) return 'image/gif'
  if (name.endsWith('.svg')) return 'image/svg+xml'
  return 'image/png'
}

async function collectArtifacts(dir) {
  const out = []
  for (const name of await readdir(dir)) {
    if (name === 'main.py') continue
    const path = join(dir, name)
    const info = await stat(path)
    if (!info.isFile()) continue
    const kind = classify(name)
    let preview = null
    if (info.size <= MAX_ARTIFACT_PREVIEW) {
      const buf = await readFile(path)
      preview = kind === 'chart' ? `data:${imageMime(name)};base64,${buf.toString('base64')}` : buf.toString('utf8')
    }
    out.push({ name, kind, bytes: info.size, preview })
  }
  return out
}

/** 디렉터리 트리 — 세션 시작 시 에이전트가 무엇이 있는지 알아야 한다. */
async function listTree(root, dir = root, depth = 0, acc = []) {
  if (depth > 6 || acc.length > 800) return acc
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '__pycache__') continue
    const abs = join(dir, entry.name)
    const rel = relative(root, abs)
    if (entry.isDirectory()) {
      acc.push({ path: rel, kind: 'dir' })
      await listTree(root, abs, depth + 1, acc)
    } else {
      const info = await stat(abs)
      acc.push({ path: rel, kind: 'file', bytes: info.size })
    }
  }
  return acc
}

/**
 * 자식 프로세스에 **반드시 물려줘야 하는** 환경변수.
 *
 * 왜 여기 적나 — 이미지(`Dockerfile`)에도 같은 값이 있지만, `spawn` 에 `env` 를 통째로
 * 새로 주면 **이미지의 값은 하나도 안 간다.** 그래서 이 세 개는 지금까지 **아무 효력이
 * 없었다.** 이미지 주석에는 「OpenBLAS 스레드를 1로 제한」이라고 적혀 있는데 실제로는
 * 제한되지 않고 있었던 것이다.
 *
 * 무엇이 터지나 — 파이썬이 뜰 때마다 numpy/OpenBLAS 가 **스레드를 15개** 만들려 한다.
 * 리눅스에서 스레드는 `RLIMIT_NPROC` 에 함께 세어지고 그 상한은 **프로세스가 아니라
 * 사용자 단위**다. 실행이 서넛만 겹쳐도 넘친다:
 *
 *     OpenBLAS blas_thread_init: pthread_create failed ... Resource temporarily unavailable
 *
 * 그리고 그 뒤가 진짜 문제다 — 프로세스가 **나감값 0 에 빈 출력**으로 끝난다.
 * 부르는 쪽에서는 「성공했는데 결과가 없다」로 보인다. 첨부 넷을 한꺼번에 올렸을 때
 * 넷 다 「글자가 없습니다」로 적힌 적이 있다. 파일에는 글이 멀쩡히 있었다.
 */
const CHILD_ENV = {
  PATH: '/usr/local/bin:/usr/bin:/bin',
  PYTHONDONTWRITEBYTECODE: '1',
  // 스레드를 1로 — 위 설명. 이게 없으면 동시 실행이 서로를 죽인다.
  OPENBLAS_NUM_THREADS: '1',
  OMP_NUM_THREADS: '1',
  MKL_NUM_THREADS: '1',
  NUMEXPR_NUM_THREADS: '1',
  // 화면 없는 곳에서 그림을 그린다. 없으면 백엔드를 고르다 죽는 형상이 있다.
  MPLBACKEND: 'Agg',
  // matplotlib 이 폰트 목록을 캐시할 곳. 못 쓰면 매 실행이 폰트를 다시 훑는다.
  MPLCONFIGDIR: '/tmp/mpl',
}

/** 명령 실행 — 셸을 거치지 않는다(`sh -c` 는 인자 주입 경로가 된다). */
function execCommand(cwd, command, args, wallSeconds) {
  return new Promise((done) => {
    const started = Date.now()
    const child = spawn(command, args, {
      cwd,
      env: { ...CHILD_ENV, HOME: cwd },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    child.stdout.on('data', (c) => (stdout += c))
    child.stderr.on('data', (c) => (stderr += c))
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, wallSeconds * 1000)
    const finish = (exitCode) => {
      clearTimeout(timer)
      done({
        exitCode,
        timedOut,
        stdout: clip(stdout, MAX_OUTPUT),
        stderr: clip(
          timedOut ? `${stderr}\n실행 시간 상한 ${wallSeconds}초를 초과해 중단했습니다.` : stderr,
          MAX_OUTPUT,
        ),
        durationMs: Date.now() - started,
      })
    }
    child.on('close', finish)
    child.on('error', (e) => finish(-1, e))
  })
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`)
  const path = url.pathname

  if (path === '/health') {
    return json(res, 200, {
      status: 'ok',
      policy: { CPU_SECONDS, MEMORY_MB, WALL_SECONDS, SESSION_WALL_SECONDS },
    })
  }

  /* ── ① 1회용 코드 실행 (FR-19) ───────────────────────── */
  if (req.method === 'POST' && path === '/execute') {
    const { code, files } = await readBody(req)
    if (typeof code !== 'string' || !code.trim()) {
      return json(res, 400, { error: '실행할 코드가 없습니다' })
    }
    const dir = await mkdtemp(join(tmpdir(), 'waggle-exec-'))
    const started = Date.now()
    try {
      /*
       * 데이터 파일을 **같은 폴더에** 둔다.
       *
       * 없었다. 그래서 「올린 파일을 정리해 줘」로 나온 코드가 `pd.read_csv("walls.csv")`
       * 에서 곧장 죽었다 — 모델에게는 파일이 거기 있다고 말해 놓고 넣어 주지 않았다.
       *
       * 이름은 **바닥 이름만** 쓴다. `../` 가 섞여 들어오면 작업 폴더 밖에 쓰게 된다.
       */
      for (const f of Array.isArray(files) ? files : []) {
        const name = basename(String(f?.name ?? ''))
        if (!name || name === '.' || name === '..') continue
        await writeFile(join(dir, name), Buffer.from(String(f?.contentBase64 ?? ''), 'base64'))
      }
      await writeFile(join(dir, 'main.py'), `${BOOTSTRAP}\n${code}\n`, 'utf8')
      const r = await execCommand(dir, 'python3', ['-I', 'main.py'], WALL_SECONDS)
      const artifacts = await collectArtifacts(dir)
      return json(res, 200, { ...r, artifacts, durationMs: Date.now() - started })
    } catch (error) {
      return json(res, 500, { error: String(error) })
    } finally {
      // 성공·실패·타임아웃 어느 경우든 작업 디렉터리는 사라진다(AD-13).
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /* ── ② 코딩 세션 작업공간 (FR-26) ─────────────────────── */
  const session = path.match(/^\/session\/([^/]+)(\/.*)?$/)
  if (session) {
    const id = session[1]
    const action = session[2] ?? ''
    if (!SESSION_ID.test(id)) return json(res, 400, { error: '세션 식별자가 올바르지 않습니다' })
    const root = sessionRoot(id)

    if (req.method === 'POST' && action === '/open') {
      const { files } = await readBody(req)
      await mkdir(root, { recursive: true })
      // 시드 파일 — 스토리 컨텍스트에서 시작 파일을 넣어 줄 수 있다.
      for (const f of Array.isArray(files) ? files : []) {
        const abs = safePath(root, f?.path)
        if (!abs || typeof f.content !== 'string') continue
        await mkdir(dirname(abs), { recursive: true })
        await writeFile(abs, f.content, 'utf8')
      }
      return json(res, 200, { root: `/workspaces/${id}`, tree: await listTree(root) })
    }

    if (!existsSync(root)) return json(res, 404, { error: '세션 작업공간이 없습니다' })

    if (action === '/tree') {
      return json(res, 200, { tree: await listTree(root) })
    }

    if (req.method === 'POST' && action === '/read') {
      const { path: rel } = await readBody(req)
      const abs = safePath(root, rel)
      if (!abs) return json(res, 400, { error: '작업공간 밖의 경로입니다' })
      if (!existsSync(abs)) return json(res, 404, { error: '파일이 없습니다' })
      const info = await stat(abs)
      if (info.size > MAX_FILE_BYTES) return json(res, 413, { error: '파일이 너무 큽니다' })
      return json(res, 200, { path: rel, content: await readFile(abs, 'utf8'), bytes: info.size })
    }

    if (req.method === 'POST' && action === '/write') {
      const { path: rel, content } = await readBody(req)
      const abs = safePath(root, rel)
      if (!abs) return json(res, 400, { error: '작업공간 밖의 경로입니다' })
      if (typeof content !== 'string') return json(res, 400, { error: '내용이 없습니다' })
      if (Buffer.byteLength(content) > MAX_FILE_BYTES) {
        return json(res, 413, { error: '파일이 너무 큽니다' })
      }
      const before = existsSync(abs) ? await readFile(abs, 'utf8') : null
      await mkdir(dirname(abs), { recursive: true })
      await writeFile(abs, content, 'utf8')
      // 이전 내용을 함께 돌려준다 — 승인 화면이 무엇이 바뀌는지 보여줘야 한다.
      return json(res, 200, { path: rel, created: before === null, before })
    }

    if (req.method === 'POST' && action === '/exec') {
      const { command, args } = await readBody(req)
      if (typeof command !== 'string' || !command) {
        return json(res, 400, { error: '실행할 명령이 없습니다' })
      }
      const r = await execCommand(
        root,
        command,
        Array.isArray(args) ? args.map(String) : [],
        SESSION_WALL_SECONDS,
      )
      return json(res, 200, r)
    }

    if (req.method === 'POST' && action === '/close') {
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
      return json(res, 200, { closed: true })
    }
  }

  return json(res, 404, { error: 'not found' })
})

await mkdir(SESSIONS_ROOT, { recursive: true }).catch(() => undefined)
server.listen(PORT, () =>
  console.log(
    `[sandbox] :${PORT} · CPU ${CPU_SECONDS}s · MEM ${MEMORY_MB}MB · 1회용 ${WALL_SECONDS}s · 세션 ${SESSION_WALL_SECONDS}s · 네트워크 차단`,
  ),
)
