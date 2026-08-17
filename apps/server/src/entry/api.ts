import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify'
import { AppModule } from '../app.module.js'
import { loadConfig } from '../config.js'
import { ProblemFilter } from '../problem-filter.js'

/**
 * `api` 진입점 — REST + (향후) SSE + MCP 마운트.
 *
 * AD-2: 단일 서버 이미지에 진입점 2개(`api` / `worker`). 무거운 AI 작업을 `api` 에서
 * 실행하는 것은 금지이며 유일한 예외는 대화형 스트리밍 런이다.
 */
async function bootstrap(): Promise<void> {
  // 설정이 유효하지 않으면 여기서 죽는다.
  const config = loadConfig()

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      logger: {
        level: config.LOG_LEVEL,
        // 로깅은 pino 구조화 JSON — requestId/runId/stepId 상관관계는 런 모델이 붙을 때 확장한다.
        redact: ['req.headers.authorization', 'req.headers.cookie'],
      },
      trustProxy: true,
    }),
  )

  app.useGlobalFilters(new ProblemFilter())
  app.enableCors({
    origin: config.CORS_ORIGINS.length > 0 ? config.CORS_ORIGINS : false,
    credentials: true,
    // `last-event-id` 는 SSE 재접속 커서다 — 허용 목록에 없으면 preflight 에서 막힌다(AD-11).
    allowedHeaders: ['authorization', 'content-type', 'last-event-id'],
  })

  await app.listen({ port: config.PORT, host: '0.0.0.0' })

  app.getHttpAdapter().getInstance().log.info(
    {
      port: config.PORT,
      issuer: config.OIDC_ISSUER,
      jwks: config.OIDC_JWKS_URI,
      audience: config.OIDC_AUDIENCE,
      cors: config.CORS_ORIGINS,
    },
    'waggle api ready',
  )
}

void bootstrap().catch((error) => {
  console.error('[waggle] 기동 실패:', error instanceof Error ? error.message : error)
  process.exit(1)
})
