import { Global, Injectable, Logger, Module, OnModuleDestroy } from '@nestjs/common'
import { PgBoss, type Job } from 'pg-boss'
import type { PriorityClass } from '@waggle/contracts'
import { loadConfig } from '../../config.js'

export const RUN_QUEUE: Record<PriorityClass, string> = {
  // 대화형은 큐를 타지 않는다(api 에서 SSE 로 직접 스트리밍) — 여기 있는 것은 재개용이다.
  interactive: 'run.interactive',
  ceremony: 'run.ceremony',
  batch: 'run.batch',
}

export interface RunJobData {
  runId: string
}

/**
 * 잡 레일 (AD-5).
 *
 * **잡은 사용자 가시 단위가 아니라 스텝 하나를 실행하는 슬롯**이고, 사용자가 보는 "잡"은
 * 런이다 — 그래서 이 모듈은 **REST 표면을 갖지 않는다**.
 *
 * `retryLimit` 은 0으로 고정한다: **스텝 재시도의 유일한 주체는 orchestration** 이다.
 * pg-boss 가 자체 재시도하면 재시도 정책이 두 곳으로 갈라진다.
 * 우선순위는 큐 분리로 구현한다(의식 > 배치).
 */
@Injectable()
export class JobsService implements OnModuleDestroy {
  private readonly logger = new Logger(JobsService.name)
  private boss: PgBoss | null = null

  private async client(): Promise<PgBoss> {
    if (this.boss) return this.boss
    const boss = new PgBoss({
      connectionString: loadConfig().DATABASE_URL,
      // 감사 로그와 달리 잡 테이블은 앱 롤이 관리한다.
      schema: 'pgboss',
    })
    boss.on('error', (e: unknown) => this.logger.error({ err: e }, 'pg-boss 오류'))
    await boss.start()
    for (const queue of Object.values(RUN_QUEUE)) {
      await boss.createQueue(queue).catch(() => undefined)
    }
    this.boss = boss
    return boss
  }

  /** 런을 큐에 넣는다. 우선순위 클래스가 큐를 고른다. */
  async enqueue(runId: string, priorityClass: PriorityClass, delaySeconds = 0): Promise<void> {
    const boss = await this.client()
    await boss.send(RUN_QUEUE[priorityClass], { runId } satisfies RunJobData, {
      // 스텝 재시도의 주체는 orchestration 이다 — pg-boss 는 재시도하지 않는다.
      retryLimit: 0,
      ...(delaySeconds > 0 ? { startAfter: delaySeconds } : {}),
    })
  }

  async work(
    priorityClass: PriorityClass,
    handler: (data: RunJobData) => Promise<void>,
  ): Promise<void> {
    const boss = await this.client()
    await boss.work<RunJobData>(RUN_QUEUE[priorityClass], { batchSize: 1 }, async ([job]: Array<Job<RunJobData>>) => {
      await handler(job.data)
    })
  }

  async onModuleDestroy(): Promise<void> {
    await this.boss?.stop({ graceful: true }).catch(() => undefined)
  }
}

@Global()
@Module({ providers: [JobsService], exports: [JobsService] })
export class JobsModule {}
