import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import {
  BROKER_POLL_BATCH, BROKER_POLL_CAP_MS, BROKER_STALE_MS,
  type BrokerCommand, type BrokerOp, type BrokerResult,
} from '@waggle/contracts'
import { ulid } from 'ulid'
import { loadConfig } from '../../config.js'
import { PrismaService } from '../../prisma.service.js'
import { openSecret, sealSecret } from '../../secret-box.js'
import { closedSince, isOpen, openSet } from '../code-session/paths.js'
import { WorkspaceClient, WorkspaceError } from '../workspace/workspace.client.js'
import { workspaceIdOf } from '../workspace/paths.js'
import { BrokerSession } from './broker.session.js'
import { BrokerListener } from './broker.signal.js'
import {
  CACHE_REFRESH_MS, FINAL_STATES, LIVE_STATES, ORPHAN_GRACE_MS, QUEUE_CAP, RECHECK_MS, RETAIN_MS,
  SIGNAL_CHANNEL, SWEEP_MS,
  budgetLeft, decodeSignal, encodeSignal, inClosedFolders, isLive, openFolders, outcomeOf, routeCommand, waiterKey,
  type ConnView, type Signal,
} from './relay-rules.js'

/**
 * 로컬 브로커 교환대 — **누구의 컴퓨터인가를 여기서 정한다.**
 *
 * 데스크탑 앱이 세션 토큰으로 연결을 걸어 두면 그 연결은 그 사람의 것이다.
 * 서버는 명령을 «그 사람의 줄» 에 넣고, 앱이 가져가 실행하고 결과를 돌려준다.
 * 주소도 포트도 등장하지 않는다 — 그래서 팀원이 몇이든 섞이지 않는다.
 *
 * ## 표는 프로세스 밖에 있다
 *
 * 예전에는 연결·줄·대기자가 전부 **api 프로세스 메모리**였다. 그래서 worker 는 브로커를
 * 부를 수 없었고, 같은 사람이 앱 두 대를 켜면 연결 키가 사용자 id 하나라 두 앱이 한 줄을
 * 나눠 가져갔다 — `hello` 는 서로의 폴더 목록을 덮었고 `bye` 하나가 둘 다 끊었다.
 *
 * 이제 연결은 **앱 한 대에 한 행**(`broker_connection`), 명령은 **한 건에 한 행**
 * (`broker_command`)이다. 앱의 폴을 받은 프로세스와 명령을 건 프로세스가 달라도 그 행에서
 * 만난다. 서로를 깨우는 것은 `LISTEN/NOTIFY` 이고(`broker.signal.ts`), 알림을 놓쳐도
 * 짧은 주기 재확인이 줍는다(`RECHECK_MS`). 판단(누구의 줄인가·언제 죽었나)은 `relay-rules.ts`.
 *
 * ## 공개 손잡이는 그대로다
 *
 * `hub.for(userId, root?)`·`online()`·`call()` 은 예전 모양 그대로다 — 부르는 쪽(코딩 세션·MCP·
 * worker)은 고칠 것이 없다. `online()` 같은 동기 판정은 이 프로세스가 들고 있는 **연결 그림**을
 * 본다. 그 그림은 이 프로세스가 직접 바꾼 것은 즉시, 다른 프로세스가 바꾼 것은 알림으로 곧바로,
 * 알림을 놓쳤으면 `CACHE_REFRESH_MS` 안에 따라온다. 명령을 실제로 세우는 `call()` 은 그림이 아니라
 * DB 를 보고 정한다.
 */

/** 브로커가 없을 때. 「조용히 빈 결과」로 바꾸지 않는다 — 못 하는 일은 못 한다고 말한다. */
export class BrokerUnavailable extends Error {
  constructor(cause: string) {
    super(`로컬 브로커에 연결할 수 없습니다. 데스크탑 앱이 켜져 있고 폴더가 승인되어 있어야 합니다. (${cause})`)
  }
}

/**
 * 서버 작업 공간에 닿지 못했다(T-20) — 같은 갈래의 오류다(부르는 쪽이 «파일이 없다» 와 갈라 읽고, 화면에는 422 와 사유로 나간다).
 * 다만 할 말이 다르다: 앱을 켜라고 하면 안 된다. 그 세션은 앱으로 가지 않는다.
 */
export class WorkspaceUnavailable extends BrokerUnavailable {
  constructor(cause: string) {
    super(cause)
    this.message = cause
  }
}

/** 작업 공간의 주인 확인을 이만큼 기억한다 — 명령마다 DB 를 묻지 않게. 지운 작업 공간은 이 시간 안에 반영된다. */
const WORKSPACE_OWNER_TTL_MS = 30_000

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

export { QUEUE_CAP } from './relay-rules.js'

/**
 * 명령 본문·결과를 넣는 봉투의 용도(`secret-box`). 둘을 가르는 이유는 그 파일 머리말에 있다 —
 * 결과 봉투를 인자 자리에 밀어 넣어 앱에 보내는 일이 없게.
 */
const ARGS_BOX = 'broker-command-args'
const RESULT_BOX = 'broker-command-result'

/** 이 프로세스가 건 명령 하나 — 결말이 DB 로 오든 메모리로 오든 여기서 끝난다. */
interface Pending {
  op: BrokerOp
  userId: string
  connectionId: string
  queuedAt: number
  timer: NodeJS.Timeout
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

/** 이 프로세스가 붙잡고 있는 롱폴 하나. */
interface Waiting {
  key: string
  userId: string
  connectionId: string
  resolve: (commands: BrokerCommand[]) => void
  timer: NodeJS.Timeout
  /** 지금 DB 에서 가져오는 중 — 그사이 깨우면 `again`, 그사이 끝내라면 `closing`. */
  claiming: boolean
  again: boolean
  closing: boolean
  done: boolean
}

type Outcome = { ok: true; data: unknown } | { ok: false; error: Error }

@Injectable()
export class BrokerHub implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('broker')

  /** 이 프로세스가 아는 연결 — 사용자마다 앱 대수만큼. 동기 판정이 본다. 진실은 DB 다. */
  private readonly conns = new Map<string, ConnView[]>()
  /**
   * 이 프로세스가 그 사람의 연결 그림을 **직접 고친 순번.** 그보다 먼저 시작한 통째 읽기가
   * 방금 고친 것을 옛 그림으로 덮지 못하게 한다(인사 직후 「앱이 꺼져 있습니다」).
   */
  private readonly wrote = new Map<string, number>()
  private seq = 0

  private readonly waiting = new Map<string, Set<Waiting>>()
  private readonly pending = new Map<string, Pending>()

  private listener: BrokerListener | null = null
  private readonly timers: NodeJS.Timeout[] = []
  /** 주기 작업이 겹쳐 돌지 않게 — 느린 DB 앞에서 같은 청소가 줄줄이 쌓이면 그게 장애가 된다. */
  private readonly busy = new Set<string>()

  /** 서버 작업 공간의 주인 확인 — `사용자 id + 경로` → 그때까지 믿는다. */
  private readonly workspaceOwners = new Map<string, number>()

  constructor(
    private readonly prisma: PrismaService,
    /** 작업 폴더가 서버 작업 공간인 세션의 명령은 사람의 앱이 아니라 여기로 간다(T-20). */
    private readonly workspaces: WorkspaceClient,
  ) {}

  async onModuleInit(): Promise<void> {
    // 그림부터 채운다 — 재시작 직후 「앱이 꺼져 있습니다」를 말하지 않게. 연결은 DB 에 남아 있다.
    await this.refreshAll().catch((e) => this.log.warn({ err: errorText(e) }, '브로커 연결 목록을 읽지 못했습니다 — 주기 재확인으로 채웁니다'))
    this.listener = new BrokerListener(
      loadConfig().DATABASE_URL,
      (payload) => this.onSignal(payload),
      () => {
        this.kick('recheck', () => this.recheck())
        this.kick('refresh', () => this.refreshAll())
      },
    )
    this.listener.start()
    this.every(RECHECK_MS, 'recheck', () => this.recheck())
    this.every(CACHE_REFRESH_MS, 'refresh', () => this.refreshAll())
    this.every(SWEEP_MS, 'sweep', () => this.sweep())
  }

  async onModuleDestroy(): Promise<void> {
    for (const t of this.timers.splice(0)) clearInterval(t)
    await this.listener?.stop()
    for (const set of [...this.waiting.values()]) for (const w of [...set]) this.finishWait(w, [])
    // 줄에 선 명령은 DB 에 남는다 — 다른 프로세스가 건 것이면 그쪽이 결말을 받는다.
    // 이 프로세스가 건 것은 기다리는 쪽이 같이 내려가므로 여기서 끝낸다.
    for (const callId of [...this.pending.keys()]) this.finish(callId, unavailable('서버가 내려갑니다'))
  }

  /* ── 앱 쪽 ─────────────────────────────────────────── */

  /**
   * 앱 한 대가 붙었다 — **열어 둔 폴더 전부**를 알린다.
   *
   * 목록이 통째로 온다. 그래서 «더해진 폴더» 는 그냥 더해지고, **빠진 폴더만**
   * 닫힌 것으로 본다. 예전에는 폴더 하나만 오고 그것이 달라지면 진행 중이던
   * 명령을 **전부** 버렸다 — 세션 A 가 테스트를 돌리는 중에 사람이 세션 B 를
   * 열기만 해도 A 가 죽었고, 화면에는 「승인 폴더가 바뀌었습니다」만 남았다.
   *
   * 목록은 **그 앱 한 대의 것**이다. 같은 사람의 다른 앱이 연 폴더는 건드리지 않는다.
   */
  async hello(userId: string, connectionId: string, workdirs: string[]): Promise<void> {
    const next = openSet(workdirs)
    if (next.length === 0) return

    const now = new Date()
    const where = { userId_id: { userId, id: connectionId } }
    const before = await this.prisma.brokerConnection.findUnique({ where, select: { workdirs: true } })
    await this.prisma.brokerConnection.upsert({
      where,
      create: { userId, id: connectionId, workdirs: next, lastPollAt: now, createdAt: now },
      update: { workdirs: next, lastPollAt: now },
    })
    this.remember(userId, { id: connectionId, workdirs: next, lastPollAt: now.getTime() })

    if (before) {
      // 닫힌 폴더에서 돌던 것만 끊는다. 다른 폴더의 일은 아무 일 없이 계속 간다.
      const closed = closedSince(before.workdirs, next)
      if (closed.length > 0) await this.dropIn(userId, connectionId, closed)
    } else {
      this.log.log({ userId, connectionId, workdirs: next }, '브로커 연결')
    }
    await this.signal({ k: 'conn', u: userId })
  }

  /**
   * 앱 한 대가 떠났다. 그 앱의 줄에 있던 것을 **즉시** 끊는다 — 타임아웃까지 붙잡고 있지 않는다.
   *
   * 같은 사람의 다른 앱은 그대로다. 예전에는 연결이 사람 하나라, 노트북을 덮는 순간
   * 데스크탑에서 돌던 일까지 끊겼다.
   */
  async bye(userId: string, connectionId: string): Promise<void> {
    const gone = await this.prisma.brokerConnection.deleteMany({ where: { userId, id: connectionId } })
    this.forget(userId, connectionId)
    if (gone.count === 0) return
    await this.dropWhere({ userId, connectionId }, '데스크탑 앱이 연결을 끊었습니다')
    await this.signal({ k: 'conn', u: userId })
    this.log.log({ userId, connectionId }, '브로커 연결 해제')
  }

  /**
   * 롱폴 — 시킬 일이 있으면 바로, 없으면 `waitMs` 동안 기다렸다가 빈 배열.
   *
   * 빈 배열로 «없음» 을 돌려주는 이유: 앱이 연결을 계속 새로 걸어야 살아 있음이
   * 갱신되고, 프록시·방화벽이 오래된 연결을 끊어도 다음 폴에서 회복된다.
   *
   * 기다리는 동안 명령이 서면 — 이 프로세스가 건 것이면 그 자리에서, 다른 프로세스가 건
   * 것이면 알림으로, 알림을 놓쳤으면 `RECHECK_MS` 안에 — 깨어나 가져간다.
   */
  async poll(userId: string, connectionId: string, waitMs: number): Promise<BrokerCommand[] | null> {
    const now = new Date()
    const seen = await this.prisma.brokerConnection.updateManyAndReturn({
      where: { userId, id: connectionId },
      data: { lastPollAt: now },
      select: { id: true, workdirs: true, lastPollAt: true },
    })
    // **`null` 은 «너를 모른다» 다.** 빈 배열(시킬 일 없음)과 반드시 구분되어야 한다 —
    // 연결이 죽었다고 판정됐거나(`STALE_MS`) 작별 뒤에 온 폴이면, 앱은 다시 인사해야 한다.
    // 서버가 재시작한 것만으로는 여기 오지 않는다 — 연결은 DB 에 남아 있다.
    if (seen.length === 0) {
      this.forget(userId, connectionId)
      return null
    }
    this.remember(userId, viewOf(seen[0]!))
    return this.wait(userId, connectionId, waitMs)
  }

  /**
   * 앱이 결과를 돌려줬다. 기다리는 쪽이 없는 `callId` 는 버린다 — 이미 시간이 지난 것이다.
   *
   * 건 쪽이 **이 프로세스**면 결과를 DB 에 싣지 않는다 — 메모리로 바로 넘기고 행만 지운다.
   * 묶음 읽기 결과는 2MB 가 넘기도 하고, 그건 서버가 갖지 않기로 한 파일 본문이다(A-14).
   * 건 쪽이 다른 프로세스(worker)일 때만 봉투에 넣어 행에 적고 초인종을 누른다.
   */
  async settle(userId: string, connectionId: string, results: BrokerResult[]): Promise<void> {
    const seen = await this.prisma.brokerConnection.updateMany({
      where: { userId, id: connectionId },
      data: { lastPollAt: new Date() },
    })
    // **조용히 버리지 않는다.** 여기로 왔다는 건 앱이 일을 다 해 놓고 돌아왔는데
    // 그사이 서버가 그 연결을 잊었다는 뜻이다(작별·STALE 판정). 기다리던 쪽은 이미
    // 그 이유로 거절당했고, 로그에는 그 사실이 남아야 한다.
    if (seen.count === 0) {
      this.log.warn({ userId, connectionId, count: results.length }, '결과가 왔지만 연결이 없습니다 — 버립니다')
      return
    }
    this.touch(userId, connectionId, Date.now())

    const here: BrokerResult[] = []
    const there: BrokerResult[] = []
    for (const r of results) {
      const p = this.pending.get(r.callId)
      // 명령을 받은 그 앱이 돌려준 것만 받는다 — 같은 사람의 다른 앱이 남의 줄 결과를 덮지 못하게.
      if (p && p.userId === userId && p.connectionId === connectionId) here.push(r)
      else there.push(r)
    }

    for (const r of here) this.finish(r.callId, outcomeOfResult(r))
    if (here.length > 0) {
      await this.prisma.brokerCommand.deleteMany({ where: { callId: { in: here.map((r) => r.callId) }, userId, connectionId } })
    }

    if (there.length === 0) return
    const settled: string[] = []
    for (const r of there) {
      const n = await this.prisma.brokerCommand.updateMany({
        // `delivered` 만 — 서버가 이미 거둔 것(닫힌 폴더·마감)을 늦게 온 결과가 뒤집지 못하게.
        where: { callId: r.callId, userId, connectionId, state: 'delivered' },
        data: r.ok
          ? { state: 'done', result: sealResult(r.data) }
          : { state: 'failed', error: r.error ?? '브로커가 이유 없이 거절했습니다' },
      })
      if (n.count > 0) settled.push(r.callId)
    }
    if (settled.length < there.length) {
      this.log.warn({ userId, connectionId, count: there.length - settled.length }, '결과가 왔지만 기다리는 쪽이 없습니다 — 버립니다')
    }
    if (settled.length > 0) await this.signal({ k: 'res', ids: settled })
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

  /**
   * 그 사람의 앱이 **한 대라도** 붙어 있는가 — 왕복이 아니라 이 프로세스의 그림을 본다.
   *
   * 죽은 연결을 보면 그 자리에서 거두기를 건다 — 거기 걸린 명령이 청소 주기까지
   * 기다리지 않게(예전에는 이 판정이 곧바로 `bye` 였다).
   */
  online(userId: string): boolean {
    const conns = this.conns.get(userId) ?? []
    const now = Date.now()
    const live = conns.filter((c) => isLive(c.lastPollAt, now))
    if (live.length < conns.length) this.kick('stale', () => this.sweepStale())
    return live.length > 0
  }

  /** 가장 최근에 폴한 앱이 가장 최근에 연 폴더 — 폴더를 안 준 명령이 실제로 가는 곳이다. */
  workdirOf(userId: string): string | null {
    return this.workdirsOf(userId)[0] ?? null
  }

  /** 그 사람의 앱들이 지금 열어 둔 폴더 전부. 연결이 없으면 빈 목록이다. */
  workdirsOf(userId: string): string[] {
    return openFolders(this.conns.get(userId) ?? [], Date.now(), isOpen)
  }

  /**
   * 그 사람의 앱 중 하나라도 **이 폴더**를 열고 있는가.
   *
   * 「붙어 있는가」와 다른 질문이다. 앱은 켜져 있는데 이 세션의 폴더만 안 열려
   * 있을 수 있고, 그때 사람에게 할 말은 「앱을 켜세요」가 아니다.
   */
  serves(userId: string, workdir: string): boolean {
    return isOpen(this.workdirsOf(userId), workdir)
  }

  /**
   * 명령 하나를 그 사람의 컴퓨터에서 실행하고 결과를 기다린다 — **어느 프로세스에서 불러도.**
   *
   * 줄은 거는 순간 정한다(`routeCommand`): 그 폴더를 연 앱 중 가장 최근에 폴한 쪽,
   * 폴더가 뜻 없는 일(`mcp`·`browser`)은 가장 최근에 폴한 앱.
   *
   * @param workdir 어느 폴더에서 돌 것인가. 세션에 묶인 호출은 그 세션이 승인한
   *   폴더를 준다 — 주지 않으면 **가장 최근에 연 폴더**로 간다.
   */
  async call<T>(userId: string, op: BrokerOp, args: unknown, workdir?: string): Promise<T> {
    // 작업 폴더가 서버 작업 공간이면 앱의 줄에 세우지 않는다 — 그 세션은 앱 없이 돈다.
    const workspaceId = workspaceIdOf(workdir)
    if (workspaceId && workdir) return this.callWorkspace<T>(userId, workspaceId, workdir, op, args)

    // **거절도 Promise 로 돌려준다**(async 라 던지면 거절이 된다). 예전에 여기서 동기로
    // 던졌을 때는 `hub.call(…).catch(…)` 의 `.catch` 가 아무것도 못 잡았다 —
    // 「앱이 꺼져 있습니다」가 처리되지 않은 예외로 요청 하나를 통째로 죽였다.
    const now = Date.now()
    const route = routeCommand(await this.loadUser(userId), op, workdir ?? null, now, isOpen)
    if (!route.ok) throw new BrokerUnavailable(route.reason)

    const queued = await this.prisma.brokerCommand.count({
      where: { userId, connectionId: route.connectionId, state: 'queued' },
    })
    if (queued >= QUEUE_CAP) {
      throw new BrokerUnavailable(`가져가지 않은 명령이 ${QUEUE_CAP}개를 넘었습니다. 앱이 따라오지 못하고 있습니다`)
    }

    const callId = ulid()
    const budget = loadConfig().BROKER_TIMEOUT_MS
    // 기다림을 **먼저** 건다 — 행을 세우자마자 결과가 와도(같은 프로세스의 롱폴) 받을 자리가 있게.
    const promise = new Promise<T>((resolve, reject) => {
      this.pending.set(callId, {
        op,
        userId,
        connectionId: route.connectionId,
        queuedAt: now,
        timer: setTimeout(() => void this.expire(callId), budget),
        resolve: resolve as (value: unknown) => void,
        reject,
      })
    })

    try {
      await this.prisma.brokerCommand.create({
        data: {
          callId,
          userId,
          connectionId: route.connectionId,
          root: route.root,
          op,
          args: sealArgs(args),
          state: 'queued',
          createdAt: new Date(now),
          deadline: new Date(now + budget),
        },
      })
    } catch (e) {
      this.finish(callId, unavailable(`명령을 줄에 세우지 못했습니다. ${errorText(e)}`))
      return promise
    }

    // 그 앱의 롱폴을 이 프로세스가 들고 있으면 알림을 기다리지 않고 바로 깨운다.
    this.wake(waiterKey(userId, route.connectionId))
    void this.signal({ k: 'cmd', u: userId, c: route.connectionId })
    return promise
  }

  /* ── 서버 작업 공간 (T-20) ──────────────────────────── */

  /** 서버 작업 공간이 켜져 있는가 — 앱의 «붙어 있는가» 에 해당하는 질문이다. 닿는지는 명령을 걸 때 안다. */
  workspaceReady(): boolean {
    return this.workspaces.enabled()
  }

  /**
   * 명령 하나를 서버 작업 공간에서 실행한다.
   *
   * **그 작업 공간이 이 사람의 것인지 먼저 본다.** 경로는 세션의 폴더 승인에서 오고, 사람은 그 경로를 승인할 수 없지만
   * (`grantAccess` 가 거절한다) 여기서 한 번 더 본다 — 이 문 하나가 뚫리면 남의 프로젝트의 코드가 읽힌다.
   */
  private async callWorkspace<T>(userId: string, id: string, workdir: string, op: BrokerOp, args: unknown): Promise<T> {
    const key = `${userId}\n${workdir}`
    const now = Date.now()
    if ((this.workspaceOwners.get(key) ?? 0) < now) {
      const row = await this.prisma.delegation.findFirst({
        where: { workspace: workdir, ownerId: userId },
        select: { workspaceGoneAt: true },
      })
      if (!row) throw new WorkspaceUnavailable('이 세션의 서버 작업 공간을 찾지 못했습니다.')
      if (row.workspaceGoneAt) {
        throw new WorkspaceUnavailable('이 세션의 서버 작업 공간은 정리되었습니다. 올린 것은 브랜치에 남아 있습니다. 이어서 하려면 이슈에서 다시 맡기세요.')
      }
      this.workspaceOwners.set(key, now + WORKSPACE_OWNER_TTL_MS)
    }
    let reply: { ok: true; data: unknown } | { ok: false; error: string }
    try {
      reply = await this.workspaces.op(id, op, args, loadConfig().BROKER_TIMEOUT_MS)
    } catch (e) {
      this.workspaceOwners.delete(key)
      throw new WorkspaceUnavailable(e instanceof WorkspaceError ? e.message : `서버 작업 공간에 닿지 못했습니다. ${errorText(e)}`)
    }
    // 작업 공간이 돌려준 실패는 앱이 돌려준 실패와 같다 — 그 말 그대로 평범한 오류다.
    if (!reply.ok) throw new Error(reply.error)
    return reply.data as T
  }

  /** 작업 공간을 지웠다 — 기억해 둔 주인 확인을 버린다(이 프로세스의 것만. 다른 프로세스는 TTL 안에 따라온다). */
  forgetWorkspace(workdir: string): void {
    for (const key of this.workspaceOwners.keys()) {
      if (key.endsWith(`\n${workdir}`)) this.workspaceOwners.delete(key)
    }
  }

  /* ── 줄에서 꺼내기 ──────────────────────────────────── */

  /**
   * 그 앱의 줄 앞에서 한 묶음을 덜어 **남은 예산을 적어** 내준다.
   *
   * 예산은 내주는 순간에 잰다 — 줄에서 기다린 시간만큼 줄어 있어야, 앱이 「서버는 이미
   * 포기했다」를 알 수 있다. 시각을 보내지 않는 이유는 `BrokerCommand.budgetMs` 에 있다.
   * 마감이 지난 것은 내주지 않는다 — 실패로 보고한 명령이 뒤늦게 앱에서 돌면 안 된다.
   */
  private async claim(userId: string, connectionId: string): Promise<BrokerCommand[]> {
    const now = new Date()
    const ready = await this.prisma.brokerCommand.findMany({
      where: { userId, connectionId, state: 'queued', deadline: { gt: now } },
      orderBy: [{ createdAt: 'asc' }, { callId: 'asc' }],
      take: POLL_BATCH,
      select: { callId: true },
    })
    if (ready.length === 0) return []

    // **조건을 다시 걸어 바꾼다** — 같은 줄을 두 폴(또는 두 프로세스)이 같이 봐도, 행 잠금 뒤
    // `state = 'queued'` 를 다시 보므로 한 명령은 한 번만 나간다.
    const taken = await this.prisma.brokerCommand.updateManyAndReturn({
      where: { callId: { in: ready.map((r) => r.callId) }, state: 'queued' },
      data: { state: 'delivered', deliveredAt: now },
      select: { callId: true, op: true, args: true, root: true, deadline: true },
    })
    const byId = new Map(taken.map((t) => [t.callId, t]))

    const at = Date.now()
    const out: BrokerCommand[] = []
    const unreadable: string[] = []
    // 줄 순서를 지킨다 — 먼저 와서 앉은 것이 뒤로 밀리지 않게.
    for (const { callId } of ready) {
      const row = byId.get(callId)
      if (!row) continue
      const args = openBox(ARGS_BOX, row.args)
      if (!args) {
        unreadable.push(callId)
        continue
      }
      out.push({
        callId,
        // 이 서버가 모르는 op 일 수 있다(새 판 프로세스가 건 것) — 앱이 그 명령만 거절한다.
        op: row.op as BrokerOp,
        args: args.value,
        ...(row.root ? { workdir: row.root } : {}),
        budgetMs: budgetLeft(row.deadline.getTime(), at),
      })
    }
    if (unreadable.length > 0) {
      // 봉투를 못 열면 앱에 보낼 것이 없다 — 「응답이 없습니다」로 150초를 끌지 않고 이유를 남긴다.
      const n = await this.prisma.brokerCommand.updateManyAndReturn({
        where: { callId: { in: unreadable } },
        data: { state: 'failed', error: '명령 봉투를 열 수 없습니다. 서버 비밀(SESSION_SECRET)이 바뀌었을 수 있습니다' },
        select: { callId: true },
      })
      await this.announce(n.map((r) => r.callId))
    }
    return out
  }

  /**
   * 롱폴 하나를 세우고 **곧바로 한 번 꺼내 본다.** 자리를 먼저 세우는 이유: 꺼내 본 뒤에
   * 자리를 세우면, 그 사이에 선 명령의 «깨우기» 가 빈자리에 떨어져 알림·재확인까지 기다린다.
   */
  private wait(userId: string, connectionId: string, waitMs: number): Promise<BrokerCommand[]> {
    const key = waiterKey(userId, connectionId)
    return new Promise((resolve) => {
      const w: Waiting = {
        key, userId, connectionId, resolve,
        timer: setTimeout(() => this.closeWait(w), waitMs),
        claiming: false, again: false, closing: false, done: false,
      }
      let set = this.waiting.get(key)
      if (!set) this.waiting.set(key, (set = new Set()))
      set.add(w)
      void this.tryClaim(w)
    })
  }

  /** 그 앱의 롱폴을 깨운다. 둘이면 둘 다 — DB 가 한 명령을 한 번만 내준다. */
  private wake(key: string): void {
    const set = this.waiting.get(key)
    if (!set) return
    for (const w of [...set]) void this.tryClaim(w)
  }

  private async tryClaim(w: Waiting): Promise<void> {
    if (w.done) return
    if (w.claiming) {
      w.again = true
      return
    }
    w.claiming = true
    try {
      do {
        w.again = false
        const got = await this.claim(w.userId, w.connectionId)
        // 가져온 것은 **반드시** 내준다 — 그사이 폴 시간이 다 됐어도. 행은 이미 `delivered` 라
        // 여기서 버리면 앱은 그 명령을 영영 못 받고, 건 쪽은 150초 뒤 「응답이 없습니다」를 듣는다.
        if (got.length > 0) {
          w.claiming = false
          this.finishWait(w, got)
          return
        }
      } while (w.again && !w.closing && !w.done)
    } catch (e) {
      this.log.warn({ userId: w.userId, err: errorText(e) }, '줄에서 명령을 꺼내지 못했습니다 — 다음 재확인에서 다시 봅니다')
    }
    w.claiming = false
    if (w.closing) this.finishWait(w, [])
  }

  /** 폴을 끝낸다 — 꺼내는 중이면 꺼낸 뒤에(가져온 명령을 잃지 않게). */
  private closeWait(w: Waiting): void {
    if (w.claiming) w.closing = true
    else this.finishWait(w, [])
  }

  private finishWait(w: Waiting, commands: BrokerCommand[]): void {
    if (w.done) return
    w.done = true
    clearTimeout(w.timer)
    const set = this.waiting.get(w.key)
    set?.delete(w)
    if (set && set.size === 0) this.waiting.delete(w.key)
    w.resolve(commands)
  }

  /** 이 사람의 롱폴 중 `drop` 에 걸리는 연결의 것을 빈손으로 돌려보낸다 — 다음 폴이 «다시 인사하라» 를 듣는다. */
  private closeWaiters(userId: string, drop: (connectionId: string) => boolean): void {
    for (const set of [...this.waiting.values()]) {
      for (const w of [...set]) if (w.userId === userId && drop(w.connectionId)) this.closeWait(w)
    }
  }

  /* ── 결말 ───────────────────────────────────────────── */

  /** 이 프로세스가 건 명령 하나를 끝낸다. 두 번 불려도 한 번만 끝난다. */
  private finish(callId: string, outcome: Outcome): void {
    const p = this.pending.get(callId)
    if (!p) return
    this.pending.delete(callId)
    clearTimeout(p.timer)
    if (outcome.ok) {
      // **한 왕복이 얼마였는지 남긴다.** 모델은 1.5초인데 턴은 몇 분이었다 —
      // 그 사이가 어디로 갔는지 볼 수단이 없었다.
      this.log.log({ op: p.op, ms: Date.now() - p.queuedAt }, '브로커 왕복')
      p.resolve(outcome.data)
    } else {
      p.reject(outcome.error)
    }
  }

  /**
   * 끝난 행을 가져간다 — 이 프로세스가 건 것만. 가져간 행은 지운다(결과는 한 번 읽으면 그만이다).
   *
   * 알림·재확인·마감 셋 중 어디서 불려도 같은 일을 한다. 둘이 겹쳐도 `finish` 가 한 번만 끝낸다.
   */
  private async collect(ids: string[]): Promise<void> {
    const mine = ids.filter((id) => this.pending.has(id))
    if (mine.length === 0) return
    const rows = await this.prisma.brokerCommand.findMany({
      where: { callId: { in: mine }, state: { in: [...FINAL_STATES] } },
      select: { callId: true, op: true, state: true, result: true, error: true },
    })
    if (rows.length === 0) return
    await this.prisma.brokerCommand.deleteMany({ where: { callId: { in: rows.map((r) => r.callId) } } })
    for (const row of rows) {
      const outcome = outcomeOf(row.state, row.error, row.op)
      if (!outcome.ok) {
        this.finish(row.callId, { ok: false, error: outcome.unavailable ? new BrokerUnavailable(outcome.message) : new Error(outcome.message) })
        continue
      }
      const data = row.result === null ? { value: undefined } : openBox(RESULT_BOX, row.result)
      this.finish(row.callId, data
        ? { ok: true, data: data.value }
        : { ok: false, error: new Error('결과 봉투를 열 수 없습니다. 서버 비밀(SESSION_SECRET)이 바뀌었을 수 있습니다') })
    }
  }

  /**
   * 마감 — 서버가 이 명령을 포기한다.
   *
   * **줄에서도 뺀다.** 실패로 보고해 놓고 줄에 남겨 두면, 앱이 다음 폴에서 그걸 가져가 실행한다 —
   * 「응답이 없습니다」를 들은 쓰기가 몇 분 뒤에 파일을 바꾼다. 이미 앱이 가져간 것은 앱이
   * `budgetMs` 를 보고 시작하지 않는다.
   */
  private async expire(callId: string): Promise<void> {
    const p = this.pending.get(callId)
    if (!p) return
    try {
      const n = await this.prisma.brokerCommand.updateMany({
        where: { callId, state: { in: [...LIVE_STATES] } },
        data: { state: 'expired' },
      })
      if (n.count > 0) {
        await this.prisma.brokerCommand.deleteMany({ where: { callId, state: 'expired' } })
      } else {
        // 그 사이에 끝났다(결과가 행에 막 적혔다) — 버리지 말고 가져간다.
        await this.collect([callId])
      }
    } catch (e) {
      this.log.warn({ callId, err: errorText(e) }, '마감된 명령을 줄에서 빼지 못했습니다')
    }
    // 여기까지 와서도 기다리고 있으면 더 붙잡지 않는다.
    this.finish(callId, unavailable(`${p.op} 응답이 없습니다`))
  }

  /** 끝난 명령을 알린다 — 이 프로세스가 건 것은 그 자리에서 거두고, 나머지는 초인종으로. */
  private async announce(ids: string[]): Promise<void> {
    if (ids.length === 0) return
    const others = ids.filter((id) => !this.pending.has(id))
    await this.collect(ids)
    if (others.length > 0) await this.signal({ k: 'res', ids: others })
  }

  /** 살아 있는 명령을 거둔다(`dropped`) — 앱이 떠났거나 그 폴더가 닫혔다. */
  private async dropWhere(
    where: { userId: string; connectionId: string; callId?: { in: string[] } },
    reason: string,
  ): Promise<void> {
    const rows = await this.prisma.brokerCommand.updateManyAndReturn({
      where: { ...where, state: { in: [...LIVE_STATES] } },
      data: { state: 'dropped', error: reason },
      select: { callId: true },
    })
    await this.announce(rows.map((r) => r.callId))
  }

  /** 닫힌 폴더에서 돌던 것만 끊는다 — 옆 폴더의 세션은 건드리지 않는다. */
  private async dropIn(userId: string, connectionId: string, closed: string[]): Promise<void> {
    const live = await this.prisma.brokerCommand.findMany({
      where: { userId, connectionId, state: { in: [...LIVE_STATES] }, root: { not: null } },
      select: { callId: true, root: true },
    })
    for (const [root, ids] of inClosedFolders(live, closed, isOpen)) {
      await this.dropWhere({ userId, connectionId, callId: { in: ids } }, `승인 폴더 ${root} 가 닫혔습니다`)
    }
  }

  /* ── 프로세스 사이 ──────────────────────────────────── */

  private onSignal(payload: string): void {
    const s = decodeSignal(payload)
    if (!s) return
    const failed = (e: unknown): void => { this.log.warn({ kind: s.k, err: errorText(e) }, '브로커 알림을 처리하지 못했습니다 — 재확인으로 넘어갑니다') }
    switch (s.k) {
      case 'cmd': this.wake(waiterKey(s.u, s.c)); return
      case 'res': void this.collect(s.ids).catch(failed); return
      case 'conn': void this.loadUser(s.u).catch(failed); return
    }
  }

  /** 초인종 — 실패해도 일은 안 멈춘다. 받을 쪽이 `RECHECK_MS` 안에 스스로 확인한다. */
  private async signal(s: Signal): Promise<void> {
    try {
      for (const payload of encodeSignal(s)) {
        await this.prisma.$executeRaw`SELECT pg_notify(${SIGNAL_CHANNEL}, ${payload})`
      }
    } catch (e) {
      this.log.warn({ kind: s.k, err: errorText(e) }, '브로커 알림을 보내지 못했습니다 — 재확인 주기로 넘어갑니다')
    }
  }

  /**
   * 알림을 놓쳤을 때의 그물 — 기다리는 롱폴의 줄에 선 것이 있는가, 기다리는 호출이 끝났는가.
   * 이 프로세스가 기다리는 것이 없으면 DB 에 묻지도 않는다.
   */
  private async recheck(): Promise<void> {
    if (this.waiting.size > 0) {
      const users = [...new Set([...this.waiting.values()].flatMap((set) => [...set].map((w) => w.userId)))]
      const lines = await this.prisma.brokerCommand.findMany({
        where: { userId: { in: users }, state: 'queued', deadline: { gt: new Date() } },
        select: { userId: true, connectionId: true },
        distinct: ['userId', 'connectionId'],
      })
      for (const l of lines) this.wake(waiterKey(l.userId, l.connectionId))
    }
    if (this.pending.size > 0) await this.collect([...this.pending.keys()])
  }

  /* ── 청소 ───────────────────────────────────────────── */

  /**
   * 주기 청소 — 어느 프로세스가 돌려도, 여럿이 같이 돌려도 같은 결과다(조건부로만 바꾼다).
   *
   *  ① 죽은 연결(`STALE_MS` 동안 폴 없음)을 지우고 그 줄의 명령을 거둔다.
   *  ② 건 프로세스가 죽은 명령(마감이 지났는데 아직 살아 있음)을 `expired` 로.
   *  ③ 줄 주인이 없어진 명령 — 작별과 거의 같은 순간에 걸린 것 — 을 거둔다.
   *  ④ 아무도 안 가져간 행을 지운다.
   */
  private async sweep(): Promise<void> {
    await this.sweepStale()
    const now = Date.now()

    const orphans = await this.prisma.brokerCommand.updateManyAndReturn({
      where: { state: { in: [...LIVE_STATES] }, deadline: { lt: new Date(now - ORPHAN_GRACE_MS) } },
      data: { state: 'expired' },
      select: { callId: true },
    })
    await this.announce(orphans.map((r) => r.callId))

    const owners = await this.prisma.brokerCommand.findMany({
      where: { state: { in: [...LIVE_STATES] } },
      select: { userId: true, connectionId: true },
      distinct: ['userId', 'connectionId'],
    })
    if (owners.length > 0) {
      const present = await this.prisma.brokerConnection.findMany({
        where: { OR: owners.map((o) => ({ userId: o.userId, id: o.connectionId })) },
        select: { userId: true, id: true },
      })
      const alive = new Set(present.map((c) => waiterKey(c.userId, c.id)))
      for (const o of owners) {
        if (alive.has(waiterKey(o.userId, o.connectionId))) continue
        await this.dropWhere({ userId: o.userId, connectionId: o.connectionId }, '데스크탑 앱이 연결을 끊었습니다')
      }
    }

    await this.prisma.brokerCommand.deleteMany({ where: { deadline: { lt: new Date(now - RETAIN_MS) } } })
  }

  /** 죽은 연결 — 폴이 `STALE_MS` 동안 없었다. 예전 `online()` 이 곧바로 `bye` 하던 그 판정이다. */
  private async sweepStale(): Promise<void> {
    const cutoff = new Date(Date.now() - STALE_MS)
    const stale = await this.prisma.brokerConnection.findMany({
      where: { lastPollAt: { lt: cutoff } },
      select: { userId: true, id: true },
    })
    for (const c of stale) {
      // 조건을 다시 건다 — 그사이 폴이 와서 살아났으면 지우지 않는다.
      const gone = await this.prisma.brokerConnection.deleteMany({ where: { userId: c.userId, id: c.id, lastPollAt: { lt: cutoff } } })
      if (gone.count > 0) {
        this.forget(c.userId, c.id)
        await this.dropWhere(
          { userId: c.userId, connectionId: c.id },
          `데스크탑 앱이 ${Math.round(STALE_MS / 1000)}초 동안 폴하지 않아 연결을 끊었습니다`,
        )
        await this.signal({ k: 'conn', u: c.userId })
        this.log.log({ userId: c.userId, connectionId: c.id }, '브로커 연결 만료')
      } else {
        await this.loadUser(c.userId)
      }
    }
  }

  /* ── 연결 그림 ──────────────────────────────────────── */

  /** 그 사람의 연결을 DB 에서 새로 읽어 그림에 옮긴다. */
  private async loadUser(userId: string): Promise<ConnView[]> {
    const startedAt = this.seq
    const rows = await this.prisma.brokerConnection.findMany({
      where: { userId },
      select: { id: true, workdirs: true, lastPollAt: true },
    })
    const views = rows.map(viewOf)
    this.place(userId, views, startedAt)
    return views
  }

  private async refreshAll(): Promise<void> {
    const startedAt = this.seq
    const rows = await this.prisma.brokerConnection.findMany({
      select: { userId: true, id: true, workdirs: true, lastPollAt: true },
    })
    const byUser = new Map<string, ConnView[]>()
    for (const r of rows) {
      const list = byUser.get(r.userId) ?? []
      list.push(viewOf(r))
      byUser.set(r.userId, list)
    }
    for (const userId of new Set([...this.conns.keys(), ...byUser.keys()])) {
      this.place(userId, byUser.get(userId) ?? [], startedAt)
    }
  }

  /**
   * DB 에서 읽은 그 사람의 연결로 그림을 바꾼다. 읽는 사이 이 프로세스가 직접 고쳤으면
   * 옛 읽기로 덮지 않는다. 없어진 연결에 걸린 롱폴은 빈손으로 돌려보낸다.
   */
  private place(userId: string, views: ConnView[], startedAt: number): void {
    if ((this.wrote.get(userId) ?? 0) > startedAt) return
    if (views.length > 0) this.conns.set(userId, views)
    else this.conns.delete(userId)
    const ids = new Set(views.map((v) => v.id))
    this.closeWaiters(userId, (id) => !ids.has(id))
  }

  /** 이 프로세스가 방금 알게 된 연결 한 대. */
  private remember(userId: string, view: ConnView): void {
    const list = (this.conns.get(userId) ?? []).filter((c) => c.id !== view.id)
    list.push(view)
    this.conns.set(userId, list)
    this.wrote.set(userId, ++this.seq)
  }

  private touch(userId: string, connectionId: string, at: number): void {
    const c = this.conns.get(userId)?.find((v) => v.id === connectionId)
    if (c) c.lastPollAt = Math.max(c.lastPollAt, at)
  }

  private forget(userId: string, connectionId: string): void {
    const list = (this.conns.get(userId) ?? []).filter((c) => c.id !== connectionId)
    if (list.length > 0) this.conns.set(userId, list)
    else this.conns.delete(userId)
    this.wrote.set(userId, ++this.seq)
    this.closeWaiters(userId, (id) => id === connectionId)
  }

  /* ── 주기 ───────────────────────────────────────────── */

  private every(ms: number, name: string, job: () => Promise<void>): void {
    const t = setInterval(() => this.kick(name, job), ms)
    // 이 타이머가 프로세스를 붙잡지 않는다 — 내려갈 때 「아직 할 일이 있다」가 되지 않게.
    t.unref()
    this.timers.push(t)
  }

  /** 같은 이름의 일이 돌고 있으면 건너뛴다. */
  private kick(name: string, job: () => Promise<void>): void {
    if (this.busy.has(name)) return
    this.busy.add(name)
    void job()
      .catch((e) => this.log.warn({ job: name, err: errorText(e) }, '브로커 주기 작업이 실패했습니다'))
      .finally(() => this.busy.delete(name))
  }
}

/* ── 잎 ─────────────────────────────────────────────────── */

function viewOf(row: { id: string; workdirs: string[]; lastPollAt: Date }): ConnView {
  return { id: row.id, workdirs: [...row.workdirs], lastPollAt: row.lastPollAt.getTime() }
}

function unavailable(reason: string): Outcome {
  return { ok: false, error: new BrokerUnavailable(reason) }
}

/** 앱이 돌려준 결과 그대로 — 실패는 앱의 말이다(`BrokerUnavailable` 이 아니다). */
function outcomeOfResult(r: BrokerResult): Outcome {
  return r.ok
    ? { ok: true, data: r.data }
    : { ok: false, error: new Error(r.error ?? '브로커가 이유 없이 거절했습니다') }
}

/** `undefined` 까지 되살아나게 한 겹 싼다 — `JSON.stringify(undefined)` 는 문자열이 아니다. */
function sealArgs(args: unknown): string {
  return sealSecret(ARGS_BOX, JSON.stringify({ v: args }))
}

function sealResult(data: unknown): string {
  return sealSecret(RESULT_BOX, JSON.stringify({ v: data }))
}

/** 못 열면 `null` — 부르는 쪽이 그 사실을 이유와 함께 돌려준다. */
function openBox(purpose: string, stored: string): { value: unknown } | null {
  const plain = openSecret(purpose, stored)
  if (plain === null) return null
  try {
    return { value: (JSON.parse(plain) as { v?: unknown }).v }
  } catch {
    return null
  }
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
