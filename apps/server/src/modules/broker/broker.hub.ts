import { Injectable, Logger } from '@nestjs/common'
import {
  BROKER_POLL_BATCH, BROKER_POLL_CAP_MS, BROKER_STALE_MS,
  type BrokerCommand, type BrokerOp, type BrokerResult,
} from '@waggle/contracts'
import { loadConfig } from '../../config.js'
import { ulid } from 'ulid'
import { closedSince, isOpen, openSet } from '../code-session/paths.js'
import { BrokerSession } from './broker.session.js'

/**
 * 로컬 브로커 교환대 — **누구의 컴퓨터인가를 여기서 정한다.**
 *
 * 데스크탑 앱이 세션 토큰으로 연결을 걸어 두면 그 연결은 그 사람의 것이다.
 * 서버는 명령을 «그 사람의 줄» 에 넣고, 앱이 가져가 실행하고 결과를 돌려준다.
 * 주소도 포트도 등장하지 않는다 — 그래서 팀원이 몇이든 섞이지 않는다.
 *
 * 지금 이 표는 **api 프로세스 메모리**에 산다. 스텝 실행이 api 안에서 돌기 때문이다
 * (`worker` 는 아직 큐가 없다). 잡을 워커로 옮기는 날에는 이 표도 프로세스 밖으로
 * 나가야 한다 — 그때 고칠 곳은 이 파일 하나다.
 */

/** 브로커가 없을 때. 「조용히 빈 결과」로 바꾸지 않는다 — 못 하는 일은 못 한다고 말한다. */
export class BrokerUnavailable extends Error {
  constructor(cause: string) {
    super(`로컬 브로커에 연결할 수 없습니다. 데스크탑 앱이 켜져 있고 폴더가 승인되어 있어야 합니다. (${cause})`)
  }
}

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
  /** 어느 폴더에서 도는 일인가. 그 폴더가 닫히면 **이것만** 끊는다. */
  workdir: string | null
  /** 서버가 이 명령을 포기하는 시각. 내줄 때 남은 시간(`budgetMs`)을 여기서 잰다. */
  deadline: number
}

interface Connection {
  /**
   * 앱이 지금 열어 둔 폴더들 — **맨 앞이 가장 최근에 연 것.**
   *
   * 예전에는 `workdir` 하나였다. 그래서 에픽이 다른 세션을 번갈아 열면 그때마다
   * 폴더가 갈아 끼워졌고, 앞 세션에서 돌던 명령이 전부 버려졌다. 폴더는 사람의
   * 성질이 아니라 **세션의 성질**이라 목록이어야 한다.
   */
  workdirs: string[]
  lastSeen: number
  /** 아직 앱이 가져가지 않은 명령. */
  queue: BrokerCommand[]
  /** 지금 기다리고 있는 롱폴. 명령이 들어오면 즉시 깨운다. */
  waiters: Array<(commands: BrokerCommand[]) => void>
  /** 앱이 가져갔고 결과를 기다리는 것. */
  pending: Map<string, Pending>
}

/**
 * 사다리의 숫자는 **규약이 갖는다**(`@waggle/contracts`) — 서버와 앱이 같은 값을
 * 보지 않으면 성립하지 않기 때문이다. 여기서는 이름만 다시 붙인다.
 *
 * 예전 판정은 75초였고, 그건 앱의 실행 상한(120초)보다 짧았다. 그때 폴 루프는
 * 명령을 실행하는 동안 폴을 멈췄으므로, 80초짜리 테스트 하나면 서버가 그 연결을
 * 죽었다고 보고 진행 중이던 모든 명령을 버렸다 — 화면을 열심히 새로 고칠수록
 * 더 확실하게 죽었다(`online()` 이 거기서 불린다).
 */
export const POLL_CAP_MS = BROKER_POLL_CAP_MS
const POLL_BATCH = BROKER_POLL_BATCH
const STALE_MS = BROKER_STALE_MS

/**
 * 앱이 아직 가져가지 않은 명령의 상한.
 *
 * 없으면 앱이 뒤처지는 동안 이 배열이 무한히 자란다 — 그 끝은 서버 OOM 이고,
 * 그때는 이유가 아무 데도 안 남는다. 넘치면 **그 자리에서 거절한다**: 150초를
 * 기다렸다가 「응답이 없습니다」로 죽는 것보다 낫다.
 */
export const QUEUE_CAP = 1_000

/**
 * **폴더에 묶지 않는** 일 — 붙일 폴더가 뜻이 없다.
 *
 * `mcp` 는 작업 폴더 밖의 명령이고(`npx …`), `browser` 는 앱에 하나뿐인 화면이다
 * (`BrokerSession.browser` 주석). 예전에는 `browser` 에도 세션 폴더가 붙어서, 그 폴더가
 * 닫히면 「폴더로 묶지 않는다」던 브라우저 호출이 「앱이 «…» 를 열고 있지 않습니다」로
 * 거절당했다. 앱 쪽 짝은 `broker-agent.ts` 의 같은 이름이다.
 */
const FOLDERLESS: ReadonlySet<BrokerOp> = new Set<BrokerOp>(['mcp', 'browser'])

@Injectable()
export class BrokerHub {
  private readonly log = new Logger('broker')
  private readonly connections = new Map<string, Connection>()

  /* ── 앱 쪽 ─────────────────────────────────────────── */

  /**
   * 앱이 붙었다 — **열어 둔 폴더 전부**를 알린다.
   *
   * 목록이 통째로 온다. 그래서 «더해진 폴더» 는 그냥 더해지고, **빠진 폴더만**
   * 닫힌 것으로 본다. 예전에는 폴더 하나만 오고 그것이 달라지면 진행 중이던
   * 명령을 **전부** 버렸다 — 세션 A 가 테스트를 돌리는 중에 사람이 세션 B 를
   * 열기만 해도 A 가 죽었고, 화면에는 「승인 폴더가 바뀌었습니다」만 남았다.
   */
  hello(userId: string, workdirs: string[]): void {
    const next = openSet(workdirs)
    if (next.length === 0) return

    const existing = this.connections.get(userId)
    if (existing) {
      // 닫힌 폴더에서 돌던 것만 끊는다. 다른 폴더의 일은 아무 일 없이 계속 간다.
      const closed = closedSince(existing.workdirs, next)
      existing.workdirs = next
      existing.lastSeen = Date.now()
      if (closed.length > 0) this.dropIn(existing, closed)
      return
    }
    this.connections.set(userId, {
      workdirs: next,
      lastSeen: Date.now(),
      queue: [],
      waiters: [],
      pending: new Map(),
    })
    this.log.log({ userId, workdirs: next }, '브로커 연결')
  }

  /** 앱이 떠났다. 기다리던 것을 **즉시** 끊는다 — 타임아웃까지 붙잡고 있지 않는다. */
  bye(userId: string): void {
    const conn = this.connections.get(userId)
    if (!conn) return
    this.dropPending(conn, '데스크탑 앱이 연결을 끊었습니다')
    for (const wake of conn.waiters.splice(0)) wake([])
    this.connections.delete(userId)
    this.log.log({ userId }, '브로커 연결 해제')
  }

  /**
   * 롱폴 — 시킬 일이 있으면 바로, 없으면 `waitMs` 동안 기다렸다가 빈 배열.
   *
   * 빈 배열로 «없음» 을 돌려주는 이유: 앱이 연결을 계속 새로 걸어야 살아 있음이
   * 갱신되고, 프록시·방화벽이 오래된 연결을 끊어도 다음 폴에서 회복된다.
   */
  poll(userId: string, waitMs: number): Promise<BrokerCommand[] | null> {
    const conn = this.connections.get(userId)
    // **`null` 은 «너를 모른다» 다.** 빈 배열(시킬 일 없음)과 반드시 구분되어야 한다 —
    // 서버가 재시작하면 이 표가 비므로, 앱은 다시 인사해야 한다는 사실을 알아야 한다.
    // 예전 같으면 앱이 영원히 폴만 돌고 코딩 세션은 조용히 죽어 있었을 것이다.
    if (!conn) return Promise.resolve(null)
    conn.lastSeen = Date.now()

    if (conn.queue.length > 0) return Promise.resolve(this.handOut(conn))

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const i = conn.waiters.indexOf(wake)
        if (i >= 0) conn.waiters.splice(i, 1)
        resolve([])
      }, waitMs)

      const wake = (commands: BrokerCommand[]): void => {
        clearTimeout(timer)
        resolve(commands)
      }
      conn.waiters.push(wake)
    })
  }

  /** 앱이 결과를 돌려줬다. 모르는 `callId` 는 무시한다 — 이미 시간이 지난 것이다. */
  settle(userId: string, results: BrokerResult[]): void {
    const conn = this.connections.get(userId)
    // **조용히 버리지 않는다.** 여기로 왔다는 건 앱이 일을 다 해 놓고 돌아왔는데
    // 그사이 서버가 그 연결을 잊었다는 뜻이다(재시작·STALE 판정·폴더 변경).
    // 기다리던 쪽은 이미 거절당했고, 사람에게는 이유가 필요하다.
    if (!conn) {
      this.log.warn({ userId, count: results.length }, '결과가 왔지만 연결이 없습니다 — 버립니다')
      return
    }
    conn.lastSeen = Date.now()
    for (const r of results) {
      const pending = conn.pending.get(r.callId)
      if (!pending) continue
      conn.pending.delete(r.callId)
      clearTimeout(pending.timer)
      if (r.ok) pending.resolve(r.data)
      else pending.reject(new Error(r.error ?? '브로커가 이유 없이 거절했습니다'))
    }
  }

  /* ── 서버 쪽 ───────────────────────────────────────── */

  /**
   * 그 사람의 컴퓨터로 향하는 손잡이. 연결이 없어도 준다 — `available()` 로 묻는다.
   *
   * @param workdir 이 손잡이를 **한 폴더에 묶는다.** 세션이 있는 자리에서는 반드시
   *   그 세션이 승인한 폴더를 준다 — 안 주면 앱이 가장 최근에 연 폴더로 가고,
   *   그 폴더는 **사람이 방금 연 다른 세션의 것**일 수 있다.
   */
  for(userId: string, workdir?: string | null): BrokerSession {
    return new BrokerSession(this, userId, workdir ?? null)
  }

  online(userId: string): boolean {
    const conn = this.connections.get(userId)
    if (!conn) return false
    if (Date.now() - conn.lastSeen > STALE_MS) {
      this.bye(userId)
      return false
    }
    return true
  }

  /** 가장 최근에 연 폴더 — 화면이 「지금 이 폴더를 보고 있습니다」로 쓴다. */
  workdirOf(userId: string): string | null {
    return this.workdirsOf(userId)[0] ?? null
  }

  /** 앱이 지금 열어 둔 폴더 전부. 연결이 없으면 빈 목록이다. */
  workdirsOf(userId: string): string[] {
    return this.online(userId) ? [...(this.connections.get(userId)?.workdirs ?? [])] : []
  }

  /**
   * 앱이 **이 폴더**를 열고 있는가.
   *
   * 「붙어 있는가」와 다른 질문이다. 앱은 켜져 있는데 이 세션의 폴더만 안 열려
   * 있을 수 있고, 그때 사람에게 할 말은 「앱을 켜세요」가 아니다.
   */
  serves(userId: string, workdir: string): boolean {
    return isOpen(this.workdirsOf(userId), workdir)
  }

  /**
   * 명령 하나를 그 사람의 컴퓨터에서 실행하고 결과를 기다린다.
   *
   * @param workdir 어느 폴더에서 돌 것인가. 세션에 묶인 호출은 그 세션이 승인한
   *   폴더를 준다 — 주지 않으면 **가장 최근에 연 폴더**로 간다. 폴더가 뜻 없는
   *   일(`mcp`·`browser`)은 줘도 붙이지 않는다(`FOLDERLESS`).
   */
  call<T>(userId: string, op: BrokerOp, args: unknown, workdir?: string): Promise<T> {
    // **거절도 Promise 로 돌려준다.** 예전에는 여기서 그냥 던졌고, 그러면
    // `hub.call(…).catch(…)` 로 부른 자리의 `.catch` 는 아무것도 못 잡았다 —
    // 「앱이 꺼져 있습니다」가 처리되지 않은 예외로 요청 하나를 통째로 죽였다.
    if (!this.online(userId)) return Promise.reject(new BrokerUnavailable('연결 없음'))
    const conn = this.connections.get(userId)!

    const root = FOLDERLESS.has(op) ? null : (workdir ?? conn.workdirs[0] ?? null)
    if (root && !isOpen(conn.workdirs, root)) {
      // **여기서 말해 준다.** 안 그러면 앱이 엉뚱한 폴더에서 실행하거나,
      // 「응답이 없습니다」로 150초 뒤에 죽는다 — 둘 다 이유가 안 남는다.
      return Promise.reject(new BrokerUnavailable(
        `데스크탑 앱이 «${root}» 를 열고 있지 않습니다` +
        (conn.workdirs.length > 0 ? ` (지금 열린 폴더: ${conn.workdirs.join(' · ')})` : ''),
      ))
    }

    const callId = ulid()
    const command: BrokerCommand = { callId, op, args, ...(root ? { workdir: root } : {}) }

    if (conn.queue.length >= QUEUE_CAP) {
      return Promise.reject(new BrokerUnavailable(`가져가지 않은 명령이 ${QUEUE_CAP}개를 넘었습니다 — 앱이 따라오지 못하고 있습니다`))
    }

    const queuedAt = Date.now()
    const budget = loadConfig().BROKER_TIMEOUT_MS
    const promise = new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        conn.pending.delete(callId)
        // **줄에서도 뺀다.** 실패로 보고해 놓고 줄에 남겨 두면, 앱이 다음 폴에서 그걸
        // 가져가 실행한다 — 「응답이 없습니다」를 들은 쓰기가 몇 분 뒤에 파일을 바꾼다.
        // 이미 앱이 가져간 것은 앱이 `budgetMs` 를 보고 시작하지 않는다.
        const i = conn.queue.findIndex((c) => c.callId === callId)
        if (i >= 0) conn.queue.splice(i, 1)
        reject(new BrokerUnavailable(`${op} 응답이 없습니다`))
      }, budget)
      conn.pending.set(callId, {
        workdir: root,
        deadline: queuedAt + budget,
        resolve: ((v: unknown) => {
          // **한 왕복이 얼마였는지 남긴다.** 모델은 1.5초인데 턴은 몇 분이었다 —
          // 그 사이가 어디로 갔는지 볼 수단이 없었다.
          this.log.log({ op, ms: Date.now() - queuedAt }, '브로커 왕복')
          resolve(v as T)
        }) as (v: unknown) => void,
        reject,
        timer,
      })
    })

    // 줄 끝에 세우고, 기다리는 폴이 있으면 그 자리에서 **앞에서부터 한 묶음** 넘긴다.
    // 넘겨받는 쪽이 방금 것만 가져가면, 먼저 와서 큐에 앉은 것이 뒤로 밀린다.
    conn.queue.push(command)
    const wake = conn.waiters.shift()
    if (wake) wake(this.handOut(conn))

    return promise
  }

  /**
   * 줄 앞에서 한 묶음을 덜어 **남은 예산을 적어** 내준다.
   *
   * 예산은 내주는 순간에 잰다 — 줄에서 기다린 시간만큼 줄어 있어야, 앱이 「서버는 이미
   * 포기했다」를 알 수 있다. 시각을 보내지 않는 이유는 `BrokerCommand.budgetMs` 에 있다.
   */
  private handOut(conn: Connection): BrokerCommand[] {
    const now = Date.now()
    return conn.queue.splice(0, POLL_BATCH).map((c) => {
      const deadline = conn.pending.get(c.callId)?.deadline
      return deadline === undefined ? c : { ...c, budgetMs: Math.max(0, deadline - now) }
    })
  }

  private dropPending(conn: Connection, reason: string): void {
    for (const [, pending] of conn.pending) {
      clearTimeout(pending.timer)
      pending.reject(new BrokerUnavailable(reason))
    }
    conn.pending.clear()
    conn.queue.length = 0
  }

  /** 닫힌 폴더에서 돌던 것만 끊는다 — 옆 폴더의 세션은 건드리지 않는다. */
  private dropIn(conn: Connection, closed: string[]): void {
    const inClosed = (w: string | null | undefined): boolean => !!w && isOpen(closed, w)

    for (const [callId, pending] of conn.pending) {
      if (!inClosed(pending.workdir)) continue
      conn.pending.delete(callId)
      clearTimeout(pending.timer)
      pending.reject(new BrokerUnavailable(`승인 폴더 ${pending.workdir} 가 닫혔습니다`))
    }
    conn.queue = conn.queue.filter((c) => !inClosed(c.workdir))
  }
}

