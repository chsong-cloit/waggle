import { Injectable, Logger } from '@nestjs/common'
import {
  BROKER_POLL_BATCH, BROKER_POLL_CAP_MS, BROKER_STALE_MS,
  type BrokerCommand, type BrokerOp, type BrokerResult,
} from '@waggle/contracts'
import { loadConfig } from '../../config.js'
import { ulid } from 'ulid'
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
}

interface Connection {
  workdir: string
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

@Injectable()
export class BrokerHub {
  private readonly log = new Logger('broker')
  private readonly connections = new Map<string, Connection>()

  /* ── 앱 쪽 ─────────────────────────────────────────── */

  /** 앱이 붙었다. 이미 있으면 폴더만 갱신한다(앱이 다른 폴더를 승인했을 수 있다). */
  hello(userId: string, workdir: string): void {
    const existing = this.connections.get(userId)
    if (existing) {
      if (existing.workdir !== workdir) {
        // 폴더가 바뀌면 진행 중이던 것은 **버린다.** 다른 폴더에서 이어 실행하면
        // 그건 사람이 승인한 일이 아니다.
        this.dropPending(existing, `승인 폴더가 ${workdir} 로 바뀌었습니다`)
        existing.workdir = workdir
      }
      existing.lastSeen = Date.now()
      return
    }
    this.connections.set(userId, {
      workdir,
      lastSeen: Date.now(),
      queue: [],
      waiters: [],
      pending: new Map(),
    })
    this.log.log({ userId, workdir }, '브로커 연결')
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

    if (conn.queue.length > 0) return Promise.resolve(conn.queue.splice(0, POLL_BATCH))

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

  /** 그 사람의 컴퓨터로 향하는 손잡이. 연결이 없어도 준다 — `available()` 로 묻는다. */
  for(userId: string): BrokerSession {
    return new BrokerSession(this, userId)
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

  workdirOf(userId: string): string | null {
    return this.online(userId) ? (this.connections.get(userId)?.workdir ?? null) : null
  }

  /** 명령 하나를 그 사람의 컴퓨터에서 실행하고 결과를 기다린다. */
  call<T>(userId: string, op: BrokerOp, args: unknown): Promise<T> {
    if (!this.online(userId)) throw new BrokerUnavailable('연결 없음')
    const conn = this.connections.get(userId)!
    const callId = ulid()
    const command: BrokerCommand = { callId, op, args }

    if (conn.queue.length >= QUEUE_CAP) {
      throw new BrokerUnavailable(`가져가지 않은 명령이 ${QUEUE_CAP}개를 넘었습니다 — 앱이 따라오지 못하고 있습니다`)
    }

    const queuedAt = Date.now()
    const promise = new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        conn.pending.delete(callId)
        reject(new BrokerUnavailable(`${op} 응답이 없습니다`))
      }, loadConfig().BROKER_TIMEOUT_MS)
      conn.pending.set(callId, {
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
    if (wake) wake(conn.queue.splice(0, POLL_BATCH))

    return promise
  }

  private dropPending(conn: Connection, reason: string): void {
    for (const [, pending] of conn.pending) {
      clearTimeout(pending.timer)
      pending.reject(new BrokerUnavailable(reason))
    }
    conn.pending.clear()
    conn.queue.length = 0
  }
}
