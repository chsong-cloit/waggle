import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { Logger } from '@nestjs/common'
import { AppModule } from '../app.module.js'
import { loadConfig } from '../config.js'
import { JobsService } from '../modules/jobs/jobs.module.js'
import { RunDriver } from '../modules/orchestration/orchestration.module.js'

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

  logger.log('waggle worker ready — 큐 3종 구독 중')

  const shutdown = async () => {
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
