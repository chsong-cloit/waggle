/**
 * `stdio` MCP 명령을 **이 컴퓨터에서 처음 띄우기 전에 사람에게 묻는다.**
 *
 * 서버가 준 명령을 대조 없이 띄우면, 서버 결함 하나·DB 에 직접 넣은 행 하나가 곧 이 사람
 * 컴퓨터에서 도는 임의 명령이다. 「본인이 화면에서 등록했다」는 것은 서버의 말이고, 앱은
 * 그 말을 대조할 길이 없다. 그래서 경계를 앱이 쥔다 — 공유 브라우저의 「AI에 넘기기」와
 * 같은 자리다(서버가 검사하는 경계는 서버 결함 하나로 없어진다).
 *
 * - 지문은 **(명령, 인자)** 다. 환경값은 넣지 않는다 — 토큰을 바꿀 때마다 다시 물으면,
 *   그건 읽지 않고 누르는 승인이 된다. 명령이나 인자가 하나라도 바뀌면 다시 묻는다.
 * - 승인한 지문은 userData 의 JSON 에 **해시로만** 적는다 — 인자에 토큰을 적는 도구도 있다.
 * - 같은 지문을 동시에 여러 호출이 물어도 대화상자는 **하나**다. 기다리는 호출은 같은 답을 받는다.
 * - **물어볼 창이 없으면 거절과 같다** — 띄우지 않고 그 호출은 실패한다. 사람이 거절한 것은
 *   아니므로 이유는 따로 적는다(「거절했습니다」라고 남기면 기록이 거짓말을 한다). 기억하지도 않는다.
 * - 거절은 기억하지 않는다 — 다음에 그 도구를 부르면 다시 묻는다.
 */
import { createHash } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BrowserWindow, app, dialog } from 'electron'

/* 문구는 기획서 §7 과 같다 — 여기서 바꾸지 않는다. */
const TITLE = '이 컴퓨터에서 MCP 서버를 실행할까요?'
const BODY = 'Waggle 이 등록된 MCP 서버를 띄우려고 합니다. 처음 보는 명령이라 한 번 확인합니다.'
const RUN = '실행'
const DONT_RUN = '실행하지 않기'

const REFUSED = '사람이 이 컴퓨터에서 실행을 거절했습니다.'
const NO_WINDOW = '물어볼 앱 창이 없어 실행하지 않았습니다 — 앱 창을 연 뒤 다시 시도해 주세요.'

/**
 * 한 호출이 사람의 답을 기다리는 상한. 서버는 브로커 호출 하나를 150초 기다리고, 그 안에
 * 인사(최대 60초)와 호출(최대 60초)도 들어가야 한다 — 그 너머로 기다리면 답이 와도 받을
 * 사람이 없다. 대화상자는 그대로 남고, 나중에 「실행」을 누르면 기억해서 다음 호출부터 띄운다.
 */
const WAIT_MS = 60_000

const FILE = 'mcp-approved-commands.json'

type Verdict = 'run' | 'refused' | 'no-window'

/** 승인한 지문 → 승인 시각. 처음 물을 때 한 번 읽는다. */
let approved: Promise<Map<string, string>> | null = null
/** 지금 떠 있는 대화상자 — 지문마다 하나. */
const asking = new Map<string, Promise<Verdict>>()
/** 파일 쓰기는 한 줄로 — 두 승인이 겹쳐도 나중 것이 앞의 것을 지우지 않는다. */
let writing: Promise<void> = Promise.resolve()

/** (명령, 인자)의 지문. 배열째 적는다 — `['a b']` 와 `['a', 'b']` 는 다른 명령이다. */
export function launchFingerprint(command: string, args: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify([command, args])).digest('hex')
}

/**
 * 띄워도 되는가 — 이 컴퓨터에서 승인한 적 있으면 바로 지나가고, 아니면 묻는다.
 * 안 되면 이유를 담아 던진다(그 호출은 실패로 회신된다).
 */
export async function confirmLaunch(command: string, args: readonly string[]): Promise<void> {
  const print = launchFingerprint(command, args)
  if ((await loadApproved()).has(print)) return

  let pending = asking.get(print)
  if (!pending) {
    pending = ask(command, args)
      .then(async (verdict) => {
        if (verdict === 'run') await remember(print)
        return verdict
      })
      .finally(() => asking.delete(print))
    asking.set(print, pending)
  }

  let timer: NodeJS.Timeout | undefined
  const verdict = await Promise.race([
    pending,
    new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), WAIT_MS)
    }),
  ]).finally(() => clearTimeout(timer))

  if (verdict === 'run') return
  if (verdict === 'refused') throw new Error(REFUSED)
  if (verdict === 'no-window') throw new Error(NO_WINDOW)
  throw new Error(`사람의 확인을 ${WAIT_MS / 1000}초 동안 기다렸지만 답이 없어 실행하지 않았습니다 — 앱 창의 확인 창에 답한 뒤 다시 시도해 주세요.`)
}

/* ── 대화상자 ───────────────────────────────────────────── */

async function ask(command: string, args: readonly string[]): Promise<Verdict> {
  const win = hostWindow()
  if (!win) return 'no-window'
  // 내려 둔 창에 붙은 확인 창은 사람 눈에 안 띈다 — 기다리는 것은 AI 다.
  if (win.isMinimized()) win.restore()
  if (!win.isVisible()) win.show()

  const line = `명령: ${[command, ...args].map(visible).join(' ')}`
  // macOS 의 확인 창은 제목 줄을 그리지 않는다 — 제목이 사라지지 않게 거기서는 제목을 본문 자리에,
  // 본문과 명령을 자세히 자리에 둔다. 다른 곳은 제목 줄 · 본문 · 자세히 그대로다.
  const mac = process.platform === 'darwin'
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    title: TITLE,
    message: mac ? TITLE : BODY,
    detail: mac ? `${BODY}\n\n${line}` : line,
    buttons: [RUN, DONT_RUN],
    // 기본 선택과 Esc 는 「실행하지 않기」 — 엔터를 친 손이 명령을 띄우지 않게.
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  })
  return response === 0 ? 'run' : 'refused'
}

/** 앞에 있는 창, 없으면 살아 있는 아무 창. 창이 하나도 없으면 물어볼 곳이 없다. */
function hostWindow(): BrowserWindow | null {
  const focused = BrowserWindow.getFocusedWindow()
  if (focused && !focused.isDestroyed()) return focused
  return BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()) ?? null
}

/**
 * 보이지 않는 글자를 보이는 꼴로 — 줄바꿈이나 방향 바꾸기 글자로 명령의 진짜 모양을
 * 가리지 못하게 한다(`npx 안전한-도구⏎⏎…` 뒤에 진짜 인자를 숨기는 식).
 */
function visible(part: string): string {
  return part.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g,
    (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`)
}

/* ── 기억 ──────────────────────────────────────────────── */

function filePath(): string {
  return join(app.getPath('userData'), FILE)
}

function loadApproved(): Promise<Map<string, string>> {
  approved ??= readFile(filePath(), 'utf8')
    .then((text) => {
      const parsed = JSON.parse(text) as { commands?: unknown }
      const commands = parsed && typeof parsed.commands === 'object' && parsed.commands ? parsed.commands : {}
      return new Map(Object.entries(commands as Record<string, unknown>)
        .filter(([k, v]) => /^[0-9a-f]{64}$/.test(k) && typeof v === 'string') as Array<[string, string]>)
    })
    .catch((e: NodeJS.ErrnoException) => {
      // 없으면 처음이다. 깨졌으면 **다시 묻는 쪽으로** — 승인을 지어내지 않는다.
      if (e?.code !== 'ENOENT') console.warn(`[mcp] 승인 기록(${FILE})을 읽지 못해 처음부터 다시 묻습니다: ${e?.message ?? e}`)
      return new Map<string, string>()
    })
  return approved
}

/**
 * 승인을 기억한다. 메모리에 먼저 넣으므로, 파일에 못 적어도 **이 실행 동안**은 다시 묻지 않는다
 * (다음에 앱을 켜면 다시 묻는다 — 그 편이 잘못 기억하는 것보다 낫다).
 */
async function remember(print: string): Promise<void> {
  const map = await loadApproved()
  map.set(print, new Date().toISOString())
  const text = `${JSON.stringify({ commands: Object.fromEntries(map) }, null, 2)}\n`
  writing = writing.then(async () => {
    // 반쯤 쓴 파일을 남기지 않는다 — 옆에 쓰고 바꿔 끼운다.
    const tmp = `${filePath()}.tmp`
    await writeFile(tmp, text, { encoding: 'utf8', mode: 0o600 })
    await rename(tmp, filePath())
  }).catch((e: unknown) => {
    console.warn(`[mcp] 승인을 파일에 적지 못했습니다 — 앱을 다시 켜면 다시 묻습니다: ${e instanceof Error ? e.message : String(e)}`)
  })
  await writing
}
