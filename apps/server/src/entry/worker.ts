import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { Logger } from '@nestjs/common'
import { AppModule } from '../app.module.js'
import { loadConfig } from '../config.js'

/**
 * `worker` 진입점 — **api와 같은 이미지, 다른 CMD**(A-2).
 *
 * 무거운 AI 스텝 실행은 전부 여기서 돈다 — 잡 부하가 대화형 응답성을
 * 잠식하지 않게 하는 구조적 장치다.
 *
 * v2: 스텝 종류 4종(step · fanout · ask · check). 잡=스텝 슬롯(A-5).
 */
async function bootstrap(): Promise<void> {
  const config = loadConfig()
  const logger = new Logger('worker')

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: config.NODE_ENV === 'production' ? ['error', 'warn', 'log'] : undefined,
  })
  await app.init()

  logger.log('waggle worker ready')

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
