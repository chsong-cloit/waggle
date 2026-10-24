/**
 * 전역 시험 잠금 — **같은 컴퓨터에서 `*.global.spec.ts` 는 한 번에 한 실행만 돈다.**
 *
 * 전역 시험은 모두가 보는 것(상태·워크플로·스프린트·공유 계정의 설정)을 바꿨다가 되돌린다.
 * 두 실행(사람·에이전트)이 같은 스택에 동시에 돌리면 판(version)이 엇갈리고 서로의 «되돌리기» 를 덮는다.
 * 예전에는 G3 시험만 시험 하나씩 잠갔다(`helpers/g3.ts`) — 지금은 이 잠금 하나가 전역 시험 «전부»를 덮는다.
 *
 * 누가 잡나
 *  - 실행기(`e2e/run.ts`)가 global 단계 **전체**를 잡는다. 단계 안에서 워커가 죽었다 다시 떠도 놓지 않는다.
 *  - `fixtures.ts` 의 워커 픽스처가 global 프로젝트 워커마다 잡는다 — 실행기를 거치지 않고 playwright 를
 *    바로 부른 경우를 위한 것이다. 같은 실행(`WAGGLE_E2E_RUN_ID`)이 이미 쥐고 있으면 그대로 지나간다.
 *
 * 무엇으로: `e2e/.locks/global-<api 포트>/` 폴더 하나(mkdir 은 원자적이다) + 안의 `owner.json`.
 * 쥔 쪽은 5초마다 폴더 시각을 갱신한다. 쥔 프로세스가 죽었거나 30초 넘게 갱신이 없으면 버려진 잠금으로 보고 치운다.
 * 스택(api 포트)이 다르면 서로 막지 않는다.
 *
 * ⚠ 실행기가 node 의 타입 지우기로 이 파일을 바로 읽는다 — enum·매개변수 속성 같은 «지울 수 없는» 문법을 쓰지 않는다.
 */
import { mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { fileURLToPath } from 'node:url'

const LOCKS_DIR = fileURLToPath(new URL('./.locks/', import.meta.url))
const HEARTBEAT_MS = 5_000
const STALE_MS = 30_000

export interface LockOwner {
  runId: string
  pid: number
  host: string
  since: string
  /** 사람이 읽는 말 — «실행기» · «워커». */
  by: string
}

export interface HeldLock {
  /** 이미 같은 실행이 쥐고 있어서 새로 잡지 않았다 — 놓을 것도 없다. */
  reentrant: boolean
  release(): void
}

/** 잠금 폴더 — 스택(api 포트)마다 하나. */
export function globalLockDir(api = process.env.WAGGLE_E2E_API ?? 'http://localhost:53000'): string {
  const port = new URL(api).port || '80'
  return `${LOCKS_DIR}global-${port}`
}

function readOwner(dir: string): LockOwner | null {
  try {
    return JSON.parse(readFileSync(`${dir}/owner.json`, 'utf8')) as LockOwner
  } catch {
    return null
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    // EPERM 은 «있는데 내 것이 아니다» — 살아 있다.
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** 버려진 잠금인가 — 쥔 프로세스가 없거나, 갱신이 끊겼다. */
function stale(dir: string, owner: LockOwner | null): boolean {
  let age: number
  try {
    age = Date.now() - statSync(dir).mtimeMs
  } catch {
    return false // 그사이 풀렸다 — 다시 잡으러 간다
  }
  if (owner && owner.host === hostname() && !alive(owner.pid)) return true
  return age > STALE_MS
}

export function describeOwner(o: LockOwner | null): string {
  return o ? `${o.by} pid ${o.pid} · 실행 ${o.runId} · ${o.since} 부터` : '주인 정보 없음'
}

/**
 * 잠금을 잡는다. 못 잡으면 `waitMs` 까지 기다리고, 그래도 못 잡으면 던진다.
 * `onWait` 는 기다리기 시작할 때와 그 뒤 30초마다 한 번 불린다(무엇을 기다리는지 사람에게 알리려고).
 */
export async function acquireGlobalLock(opts: {
  runId: string
  by: string
  waitMs?: number
  onWait?: (owner: LockOwner | null, waitedMs: number) => void
  dir?: string
}): Promise<HeldLock> {
  const dir = opts.dir ?? globalLockDir()
  const waitMs = opts.waitMs ?? Number(process.env.WAGGLE_E2E_GLOBAL_LOCK_WAIT_MS ?? 30 * 60_000)
  const started = Date.now()
  let told = -Infinity
  mkdirSync(LOCKS_DIR, { recursive: true })

  for (;;) {
    try {
      mkdirSync(dir)
      const owner: LockOwner = { runId: opts.runId, pid: process.pid, host: hostname(), since: new Date().toISOString(), by: opts.by }
      writeFileSync(`${dir}/owner.json`, JSON.stringify(owner, null, 2))
      const beat = setInterval(() => {
        try {
          const now = new Date()
          utimesSync(dir, now, now)
        } catch { /* 누가 치웠다 — 놓을 때 확인한다 */ }
      }, HEARTBEAT_MS)
      beat.unref()
      let released = false
      return {
        reentrant: false,
        release() {
          if (released) return
          released = true
          clearInterval(beat)
          // 내 것일 때만 치운다 — 버려진 줄 알고 남이 치우고 다시 잡았을 수 있다.
          const now = readOwner(dir)
          if (now && now.pid === process.pid && now.runId === opts.runId) rmSync(dir, { recursive: true, force: true })
        },
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }

    const owner = readOwner(dir)
    if (owner && owner.runId === opts.runId && owner.host === hostname() && alive(owner.pid)) {
      return { reentrant: true, release() {} }
    }
    if (stale(dir, owner)) {
      rmSync(dir, { recursive: true, force: true })
      continue
    }
    const waited = Date.now() - started
    if (waited > waitMs) {
      throw new Error(
        `전역 시험 잠금을 ${Math.round(waitMs / 1000)}초 안에 얻지 못했습니다 — ${describeOwner(owner)}\n` +
          `  다른 실행이 같은 스택에서 전역 시험을 돌리는 중입니다. 잠금 폴더: ${dir}`,
      )
    }
    if (waited - told >= 30_000) {
      told = waited
      opts.onWait?.(owner, waited)
    }
    await new Promise((r) => setTimeout(r, 500))
  }
}
