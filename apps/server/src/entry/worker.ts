import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { Logger } from '@nestjs/common'
import { AppModule } from '../app.module.js'
import { loadConfig } from '../config.js'
import { JobsService } from '../modules/jobs/jobs.module.js'
import { RunDriver } from '../modules/orchestration/orchestration.module.js'
import { CalendarService } from '../modules/calendar/calendar.module.js'

/**
 * `worker` 진입점 — **api 와 같은 이미지, 다른 CMD**(AD-2).
 *
 * 무거운 AI 작업을 `api` 프로세스에서 실행하는 것은 금지이며(유일한 예외는 대화형
 * 스트리밍 런), 그래서 런 스텝 실행은 전부 여기서 돈다 — 잡 부하가 대화형 응답성을
 * 잠식하지 않게 하는 구조적 장치다(NFR-2).
 *
 * 우선순위는 **큐 분리**로 구현한다: 의식 > 배치.
 */
async function bootstrap(): Promise<void> {
  const config = loadConfig()
  const logger = new Logger('worker')

  // HTTP 리스너 없이 DI 컨텍스트만 띄운다.
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: config.NODE_ENV === 'production' ? ['error', 'warn', 'log'] : undefined,
  })
  await app.init()

  const jobs = app.get(JobsService)
  const driver = app.get(RunDriver)

  for (const priority of ['ceremony', 'batch', 'interactive'] as const) {
    await jobs.work(priority, async ({ runId }) => {
      logger.log(`런 진행 — ${runId} (${priority})`)
      await driver.drive(runId)
    })
  }

  // 회의 시작 임박 알림 스윕(FR-11·12 → FR-17).
  //
  // 잡 큐가 아니라 인터벌인 이유: 이 일은 **시각이 트리거**라 적재할 사건이 없다.
  // 큐에 넣으려면 회의를 만들 때마다 지연 잡을 잡아야 하는데, 그러면 일정 변경·삭제마다
  // 잡을 따라 고쳐야 하고 어긋나면 유령 알림이 남는다. 스윕은 항상 현재 DB 를 본다.
  const calendar = app.get(CalendarService)
  const sweepMs = 5 * 60_000
  const sweep = setInterval(() => {
    void calendar.sweepReminders().then(
      (n) => n > 0 && logger.log(`회의 임박 알림 ${n}건 발송`),
      (e) => logger.warn(`회의 알림 스윕 실패 — ${String(e)}`),
    )
  }, sweepMs)
  sweep.unref()

  logger.log('waggle worker ready — 큐 3종 구독 + 회의 알림 스윕')

  const shutdown = async () => {
    clearInterval(sweep)
    await app.close()
    process.exit(0)
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}

void bootstrap().catch((error) => {
  console.error('[waggle worker] 기동 실패:', error instanceof Error ? error.message : error)
  process.exit(1)
})
