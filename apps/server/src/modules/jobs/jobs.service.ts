import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common'
import { PgBoss, fromPrisma, type JobWithMetadata, type PrismaTransactionLike } from 'pg-boss'
import { loadConfig } from '../../config.js'
import { isWorkerProcess } from './process-role.js'
import { JOBS_MIGRATION, JOBS_SCHEMA, QUEUES, type JobPayloads, type QueueName, type QueueSpec } from './queues.js'
import { failureText, judgePending, judgeTurn, type JobState, type JobView } from './recovery.js'

/** 처리기가 받는 잡의 사정 — 중단 신호는 pg-boss 가 시간 상한·종료 때 올린다. */
export interface JobContext {
  id: string
  signal: AbortSignal
}

export type JobHandler<Q extends QueueName> = (data: JobPayloads[Q], job: JobContext) => Promise<void>

/**
 * 복구 한 차례에 모듈이 받는 손잡이.
 *
 * **무엇이 «도는 중» 인지는 그 모듈만 안다**(턴은 세션이, 요약은 첨부·문서가). 그래서 복구는
 * 모듈이 각자 등록하고(A-1 핸들러 역전), 여기서는 «잡이 살아 있나» 와 «어떻게 닫나» 의
 * 판정만 같은 규칙으로 내준다(`recovery.ts`).
 */
export interface SweepContext {
  /** 워커가 막 떴다 — 지난 프로세스가 남긴 것을 처음 보는 차례다. */
  boot: boolean
  now: Date
  /**
   * `running` 인 턴들 — 산 잡이 없으면 `close` 로 닫는다(다시 돌리지 않는다). 닫은 수를 돌려준다.
   * `close` 는 **아직 도는 중일 때만** 바꿔야 한다 — 판정과 쓰기 사이에 끝난 턴을 덮지 않게.
   */
  turns(
    queue: QueueName,
    rows: Array<{ turnId: string; createdAt: Date }>,
    close: (turnId: string, reason: string) => Promise<void>,
  ): Promise<number>
  /** 「읽는 중」에 묶인 것들 — 산 잡이 없으면 다시 넣고, 너무 여러 번 실패했으면 `giveUp`. */
  pending<Q extends QueueName>(
    queue: Q,
    rows: Array<{ key: string; data: JobPayloads[Q] }>,
    giveUp: (key: string, reason: string) => Promise<void>,
    opts?: { maxFailed?: number },
  ): Promise<{ requeued: number; gaveUp: number }>
}

export type Sweep = (ctx: SweepContext) => Promise<void>

/** 복구를 도는 간격. 하트비트(1분)를 두 번 놓친 잡은 다음 차례에 잡힌다. */
const SWEEP_MS = 60_000
/** 턴을 만든 뒤 잡이 보이기까지 기다려 주는 시간 — 같은 트랜잭션으로 넣지만 옛 턴·다른 길을 위해. */
const TURN_GRACE_MS = 2 * 60_000
/** 실패한 요약 잡이 이만큼 쌓이면 더 넣지 않는다(잡 하나가 제 안에서 재시도를 이미 다 썼다). */
const PENDING_MAX_FAILED = 3
/** 한 차례에 보는 줄 수 상한 — 몰려 있어도 한 차례가 몇 분씩 걸리지 않게. */
const SWEEP_BATCH = 200
/** 종료 때 도는 잡이 끝나기를 기다리는 시간. 도커의 기본 종료 유예(10초) 안에 들어와야 한다. */
const STOP_GRACE_MS = 5_000
/** 이 시간 안에 DB 왕복이 성공했어야 «건강하다» — worker 컨테이너 헬스체크가 본다. */
const HEALTHY_WITHIN_MS = 3 * SWEEP_MS

/**
 * 잡 큐 — **api 는 넣고, worker 가 받아 돌린다**(A-2). pg-boss 하나를 감싼다.
 *
 * 왜 큐인가
 * ────────
 * 예전에는 턴·요약·규칙이 전부 api 프로세스 안의 `void promise` 로 돌았다. 그래서
 *  · 무거운 AI 실행이 대화형 응답과 같은 이벤트 루프를 나눠 썼고(A-2 어긋남),
 *  · api 가 다시 뜨면 도는 턴은 «도는 중» 으로, 요약은 «읽는 중» 으로 영영 남았다.
 * 이제 일은 DB 의 줄에 선다. 넣는 순간 남고, 받은 프로세스가 죽으면 그 사실도 남는다
 * (하트비트가 끊긴다) — 복구는 그걸 보고 닫거나 다시 넣는다.
 *
 * 스키마
 * ──────
 * 런타임 롤(`waggle_app`)은 스키마를 만들 권한이 없다(A-7 의 롤 분리). 그래서 pg-boss 스키마는
 * 마이그레이션(`20261016200000_jobs`, 소유자 롤)이 만들고, 여기서는 `migrate: false` 로 **판만 맞는지**
 * 본다 — 판이 다르면 뜨지 않는다. pg-boss 를 올릴 때는 마이그레이션을 같이 쓴다
 * (`getMigrationPlans('pgboss', 지금 판)` 의 SQL + 새 테이블 GRANT).
 */
@Injectable()
export class JobsService implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('jobs')
  private readonly worker = isWorkerProcess()
  private boss: PgBoss | null = null
  private opening: Promise<PgBoss> | null = null
  private stopping: Promise<void> | null = null

  private readonly handlers = new Map<QueueName, JobHandler<QueueName>>()
  private readonly sweeps = new Map<string, Sweep>()
  /** 이 프로세스가 **지금** 돌리고 있는 잡의 키 — 복구는 이것을 DB 보다 먼저 믿는다. */
  private readonly running = new Map<QueueName, Set<string>>()
  private consuming = false
  private sweepTimer: NodeJS.Timeout | null = null
  private sweepingNow = false
  private aliveAt = 0

  async onModuleInit(): Promise<void> {
    await this.open()
  }

  /** 모든 모듈이 처리기·복구를 등록한 뒤다(`onModuleInit` 이 다 끝난 다음 차례). */
  async onApplicationBootstrap(): Promise<void> {
    if (this.worker) await this.consume()
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop()
  }

  /* ── 등록 — 모듈이 부팅 때 부른다(두 프로세스 모두) ─────────────── */

  /** 이 큐의 처리기. **worker 에서만 돈다** — api 에서는 등록만 되고 아무도 부르지 않는다. */
  handle<Q extends QueueName>(queue: Q, fn: JobHandler<Q>): void {
    if (this.handlers.has(queue)) throw new Error(`잡 큐 «${queue}» 의 처리기가 둘입니다.`)
    this.handlers.set(queue, fn as unknown as JobHandler<QueueName>)
  }

  /** 복구 한 갈래. worker 가 뜰 때 한 번(`boot`), 그 뒤 1분마다 돈다. */
  sweep(name: string, fn: Sweep): void {
    if (this.sweeps.has(name)) throw new Error(`복구 «${name}» 가 둘입니다.`)
    this.sweeps.set(name, fn)
  }

  /* ── 넣기 — 어느 프로세스에서든 ──────────────────────────────── */

  /**
   * 잡을 넣는다. `key` 가 같은 잡이 줄에 있거나 돌고 있으면 넣지 않고 `null`(그 큐가 `exclusive` 일 때).
   *
   * `tx` 를 주면 **그 트랜잭션 안에서** 넣는다 — 턴 행과 그 턴의 잡이 함께 생기고 함께 사라진다.
   * 따로 넣으면 그 사이에 api 가 죽었을 때 «잡 없는 도는 턴» 이 남는다.
   *
   * 넣지 못하면 503 이다. 부르는 쪽이 화면 요청 안에 있으면 사람은 «다시 보내기» 를 하면 된다.
   */
  async send<Q extends QueueName>(
    queue: Q,
    data: JobPayloads[Q],
    opts: { key?: string; tx?: PrismaTransactionLike } = {},
  ): Promise<string | null> {
    try {
      const boss = await this.opened()
      return await boss.send(queue, data as object, {
        ...(opts.key ? { singletonKey: opts.key } : {}),
        ...(opts.tx ? { db: fromPrisma(opts.tx) } : {}),
      })
    } catch (err) {
      this.log.warn(`잡을 넣지 못했습니다(${queue}${opts.key ? ` · ${opts.key}` : ''}): ${errText(err)}`)
      throw new ServiceUnavailableException({
        code: 'unreachable',
        message: '실행 대기열에 넣지 못했습니다. 잠시 뒤 다시 보내 주세요.',
      })
    }
  }

  /**
   * **기다리지 않고** 넣는다 — 부르는 쪽이 이미 자기 쓰기를 끝낸 뒤라 실패를 돌려줄 자리가 없을 때.
   *
   * 못 넣은 것은 로그에 남고, 「읽는 중」으로 남은 행은 복구가 다시 넣는다. 사건(규칙)은 잃는다 —
   * 그건 예전에 api 가 그 순간 죽었을 때와 같은 손실이다.
   */
  post<Q extends QueueName>(queue: Q, data: JobPayloads[Q], opts: { key?: string } = {}): void {
    void this.send(queue, data, opts).catch(() => undefined)
  }

  /* ── 받아 돌리기 — worker 만 ─────────────────────────────────── */

  /** worker 진입점에서만 — 등록된 처리기를 큐에 붙이고 복구를 시작한다. */
  async consume(): Promise<void> {
    if (!this.worker) throw new Error('잡은 worker 만 받아 돌립니다(A-2).')
    if (this.consuming) return
    this.consuming = true
    const boss = await this.opened()

    for (const [queue, handler] of this.handlers) {
      const spec = QUEUES[queue]
      const mine = this.runningOf(queue)
      await boss.work(
        queue,
        {
          includeMetadata: true,
          localConcurrency: spec.concurrency,
          // 넣는 순간 NOTIFY 로 깨어난다. 폴링은 알림이 끊겼을 때의 바닥이다.
          notifyPollingIntervalSeconds: 10,
        },
        async (jobs: JobWithMetadata<JobPayloads[QueueName]>[]) => {
          for (const job of jobs) {
            const key = job.singletonKey ?? job.id
            mine.add(key)
            try {
              await handler(job.data, { id: job.id, signal: job.signal })
            } catch (err) {
              // 던지면 pg-boss 가 실패로 적고, 큐의 재시도 규칙을 따른다(턴은 재시도하지 않는다).
              this.log.warn(`잡 실패(${queue} · ${key}): ${errText(err)}`)
              throw err
            } finally {
              mine.delete(key)
            }
          }
        },
      )
    }
    this.log.log(`받아 돌리는 큐 — ${[...this.handlers.keys()].join(' · ') || '없음'}`)

    // 뜨자마자 한 번 — 지난 프로세스가 남긴 «도는 중» 을 본다. 부팅을 붙잡지 않는다.
    void this.sweepAll(true)
    this.sweepTimer = setInterval(() => void this.sweepAll(false), SWEEP_MS)
    this.sweepTimer.unref()
  }

  /** 최근에 DB 까지 닿았나 — worker 헬스체크 파일을 쓸지 정한다(`entry/worker.ts`). */
  healthy(): boolean {
    return !this.stopping && this.aliveAt > 0 && Date.now() - this.aliveAt < HEALTHY_WITHIN_MS
  }

  /** 받아 돌리는 큐 이름들(로그용). */
  consumed(): QueueName[] {
    return this.consuming ? [...this.handlers.keys()] : []
  }

  /**
   * 멈춘다 — 도는 잡은 잠깐(5초) 기다리고, 그래도 안 끝난 것은 pg-boss 가 실패로 적는다.
   *
   * 실패로 적힌 턴 잡은 다음 worker 가 뜰 때 복구가 «서버가 다시 시작되어 멈췄습니다» 로 닫는다.
   * 여기서 직접 닫지 않는 이유: 프로세스가 내려가는 중이라 DB 쓰기가 끝까지 간다는 보장이 없다.
   */
  async stop(): Promise<void> {
    if (this.stopping) return this.stopping
    this.stopping = (async () => {
      if (this.sweepTimer) clearInterval(this.sweepTimer)
      const boss = this.boss ?? (await this.opening?.catch(() => null)) ?? null
      if (!boss) return
      try {
        await boss.stop({ graceful: true, timeout: STOP_GRACE_MS, close: true })
      } catch (err) {
        this.log.warn(`잡 큐를 닫다 실패했습니다: ${errText(err)}`)
      }
    })()
    return this.stopping
  }

  /* ── 안쪽 ─────────────────────────────────────────────────────── */

  private open(): Promise<PgBoss> {
    this.opening ??= this.start()
    return this.opening
  }

  private async opened(): Promise<PgBoss> {
    if (this.stopping) throw new Error('잡 큐가 닫혔습니다.')
    return this.boss ?? this.open()
  }

  private async start(): Promise<PgBoss> {
    /*
      연결 문자열의 `?schema=public` 은 Prisma 의 것이다 — pg 는 모르는 칸이라 빼고 넘긴다.
      pg-boss 의 표는 제 스키마(`pgboss`)에 있고, 이름을 모두 스키마로 한정해 쓴다.
    */
    const url = new URL(loadConfig().DATABASE_URL)
    url.searchParams.delete('schema')

    const boss = new PgBoss({
      connectionString: url.toString(),
      schema: JOBS_SCHEMA,
      application_name: this.worker ? 'waggle-worker' : 'waggle-api',
      // 스키마는 마이그레이션이 만든다 — 런타임은 판이 맞는지만 본다(안 맞으면 `start` 가 던진다).
      migrate: false,
      createSchema: false,
      // 감시(시간 초과·하트비트·보관 정리)는 받아 돌리는 쪽 하나만 한다. api 는 넣기만 한다.
      supervise: this.worker,
      // 정해진 시각에 도는 잡(cron)은 없다.
      schedule: false,
      // 통계 이력은 날짜별 파티션을 런타임에 만든다 — 런타임 롤은 표를 못 만든다.
      persistQueueStats: false,
      // 넣는 순간 깨우는 알림. 듣는 것은 worker 뿐이다(넣는 쪽은 알림을 보내기만 한다).
      useListenNotify: this.worker,
      max: this.worker ? 10 : 4,
    })
    // `error` 를 듣지 않으면 EventEmitter 가 그 오류로 프로세스를 죽인다 — DB 가 잠깐 끊긴 것만으로.
    boss.on('error', (err) => this.log.warn(`잡 큐 오류: ${errText(err)}`))
    boss.on('warning', (w) => this.log.warn(`잡 큐 경고: ${w.message}`))

    try {
      await boss.start()
      await this.ensureQueues(boss)
    } catch (err) {
      await boss.stop({ graceful: false, close: true }).catch(() => undefined)
      throw new Error(
        `잡 큐를 열 수 없습니다 — 마이그레이션 ${JOBS_MIGRATION} 이 적용됐는지, ` +
        `pg-boss 판과 스키마 판이 같은지 확인하세요. (${errText(err)})`,
      )
    }
    this.boss = boss
    this.aliveAt = Date.now()
    return boss
  }

  /**
   * 큐를 만들고 **지금 코드의 값으로 맞춘다.** 이미 있으면 `createQueue` 는 아무것도 안 하므로,
   * 재시도·시간 상한을 바꾼 판이 배포돼도 옛 값이 남는다 — `updateQueue` 가 그걸 덮는다.
   */
  private async ensureQueues(boss: PgBoss): Promise<void> {
    for (const [queue, spec] of Object.entries(QUEUES) as Array<[QueueName, QueueSpec]>) {
      const options = queueOptions(spec)
      await boss.createQueue(queue, { policy: spec.policy, ...options })
      await boss.updateQueue(queue, options)
      const made = await boss.getQueue(queue)
      if (made && made.policy !== spec.policy) {
        // 정책은 만든 뒤 못 바꾼다 — 조용히 옛 정책으로 돌면 «같은 턴 두 번» 이 다시 열린다.
        this.log.error(`잡 큐 «${queue}» 의 정책이 ${made.policy} 입니다(코드는 ${spec.policy}). 큐 이름을 새로 지어야 합니다.`)
      }
    }
  }

  private runningOf(queue: QueueName): Set<string> {
    let set = this.running.get(queue)
    if (!set) this.running.set(queue, (set = new Set()))
    return set
  }

  /** 키마다 그 큐의 잡들(끝난 것 포함) + 이 프로세스가 지금 돌리는 중인가. */
  private async look(queue: QueueName, keys: string[]): Promise<Map<string, { jobs: JobView[]; local: boolean }>> {
    const boss = await this.opened()
    const mine = this.runningOf(queue)
    const out = new Map<string, { jobs: JobView[]; local: boolean }>()
    for (const key of keys) {
      const rows = await boss.findJobs<unknown>(queue, { key })
      out.set(key, { jobs: rows.map(toView), local: mine.has(key) })
    }
    return out
  }

  private context(boot: boolean): SweepContext {
    const now = new Date()
    return {
      boot,
      now,
      turns: async (queue, rows, close) => {
        const batch = rows.slice(0, SWEEP_BATCH)
        const seen = await this.look(queue, batch.map((r) => r.turnId))
        let closed = 0
        for (const r of batch) {
          const s = seen.get(r.turnId) ?? { jobs: [], local: false }
          const v = judgeTurn({ createdAt: r.createdAt, jobs: s.jobs, local: s.local, now, graceMs: TURN_GRACE_MS })
          if (v.kind !== 'fail') continue
          try {
            await close(r.turnId, v.reason)
            closed += 1
          } catch (err) {
            this.log.warn(`턴 ${r.turnId} 을 닫지 못했습니다: ${errText(err)}`)
          }
        }
        if (closed > 0) this.log.log(`${queue} — 잡 없이 «도는 중» 이던 턴 ${closed}건을 실패로 닫았습니다.`)
        return closed
      },
      pending: async (queue, rows, giveUp, opts = {}) => {
        const batch = rows.slice(0, SWEEP_BATCH)
        const seen = await this.look(queue, batch.map((r) => r.key))
        let requeued = 0
        let gaveUp = 0
        for (const r of batch) {
          const s = seen.get(r.key) ?? { jobs: [], local: false }
          const v = judgePending({ jobs: s.jobs, local: s.local, now, maxFailed: opts.maxFailed ?? PENDING_MAX_FAILED })
          try {
            if (v.kind === 'requeue') {
              await this.send(queue, r.data, { key: r.key })
              requeued += 1
            } else if (v.kind === 'give_up') {
              await giveUp(r.key, v.reason)
              gaveUp += 1
            }
          } catch (err) {
            this.log.warn(`${queue} · ${r.key} 을 되살리지 못했습니다: ${errText(err)}`)
          }
        }
        if (requeued + gaveUp > 0) this.log.log(`${queue} — 다시 넣음 ${requeued}건 · 그만둠 ${gaveUp}건`)
        return { requeued, gaveUp }
      },
    }
  }

  /** 복구 한 차례 — 겹치지 않게 하나씩. 한 갈래가 넘어져도 나머지는 돈다. */
  private async sweepAll(boot: boolean): Promise<void> {
    if (this.sweepingNow || this.stopping) return
    this.sweepingNow = true
    try {
      // DB 까지 닿는지 먼저 — 헬스체크는 이것을 본다(복구 한 갈래의 결함과 섞지 않는다).
      const boss = await this.opened()
      await boss.getQueue(Object.keys(QUEUES)[0]!)
      this.aliveAt = Date.now()

      const ctx = this.context(boot)
      for (const [name, fn] of this.sweeps) {
        if (this.stopping) return
        try {
          await fn(ctx)
        } catch (err) {
          this.log.warn(`복구 «${name}» 실패: ${errText(err)}`)
        }
      }
    } catch (err) {
      this.log.warn(`복구를 돌리지 못했습니다: ${errText(err)}`)
    } finally {
      this.sweepingNow = false
    }
  }
}

/** pg-boss 큐 옵션으로. **없는 값은 키째 뺀다** — pg-boss 는 `undefined` 인 칸도 검사해서 거절한다. */
function queueOptions(spec: QueueSpec) {
  return {
    retryLimit: spec.retryLimit,
    expireInSeconds: spec.expireInSeconds,
    deleteAfterSeconds: spec.deleteAfterSeconds,
    notify: true,
    ...(spec.retryDelay !== undefined ? { retryDelay: spec.retryDelay } : {}),
    ...(spec.retryBackoff !== undefined ? { retryBackoff: spec.retryBackoff } : {}),
    ...(spec.heartbeatSeconds !== undefined ? { heartbeatSeconds: spec.heartbeatSeconds } : {}),
  }
}

function toDate(v: unknown): Date | null {
  if (v instanceof Date) return v
  if (typeof v === 'string' || typeof v === 'number') {
    const d = new Date(v)
    return Number.isNaN(d.getTime()) ? null : d
  }
  return null
}

function toView(row: JobWithMetadata<unknown>): JobView {
  return {
    state: row.state as JobState,
    createdOn: toDate(row.createdOn) ?? new Date(0),
    startedOn: toDate(row.startedOn),
    heartbeatOn: toDate(row.heartbeatOn),
    heartbeatSeconds: row.heartbeatSeconds ?? null,
    failure: row.state === 'failed' ? failureText(row.output) : null,
  }
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
