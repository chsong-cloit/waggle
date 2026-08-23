import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify'
import { AppModule } from '../app.module.js'
import { loadConfig } from '../config.js'
import { ProblemFilter } from '../problem-filter.js'

/**
 * `api` 진입점 — REST + SSE.
 *
 * A-2: 단일 서버 이미지에 진입점 2개(`api` / `worker`). 무거운 AI 작업을 `api`에서
 * 실행하는 것은 금지이며 유일한 예외는 대화형 스트리밍 런이다.
 */
async function bootstrap(): Promise<void> {
  const config = loadConfig()

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      logger: {
        level: config.LOG_LEVEL,
        redact: ['req.headers.authorization', 'req.headers.cookie'],
      },
      trustProxy: true,
    }),
  )

  app.useGlobalFilters(new ProblemFilter())
  app.enableCors({
    origin: config.CORS_ORIGINS.length > 0 ? config.CORS_ORIGINS : false,
    credentials: true,
    allowedHeaders: ['authorization', 'content-type', 'last-event-id'],
  })

  await app.listen({ port: config.PORT, host: '0.0.0.0' })

  app.getHttpAdapter().getInstance().log.info(
    { port: config.PORT, cors: config.CORS_ORIGINS },
    'waggle api ready',
  )
}

void bootstrap().catch((error) => {
  console.error('[waggle] 기동 실패:', error instanceof Error ? error.message : error)
  process.exit(1)
})
