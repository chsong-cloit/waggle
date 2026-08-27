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
  /**
   * CORS 는 **교차 오리진 클라이언트가 실재하기 때문에** 있다 — 패키징된 데스크탑 앱의
   * renderer 는 `waggle-app://desktop` 에서 돈다(개발의 Vite 프록시는 동일 오리진이라
   * 이 경로를 통째로 가린다).
   *
   * `methods` 를 **명시한다.** 기본값은 `GET,HEAD,POST` 라서 프리플라이트가 PATCH·PUT·
   * DELETE 를 허용하지 않는다 — 조회는 되는데 저장만 안 되는, 원인을 가장 안 가리키는
   * 형태로 실패한다. 라우트는 이 다섯 메서드를 모두 쓴다.
   */
  app.enableCors({
    origin: config.CORS_ORIGINS.length > 0 ? config.CORS_ORIGINS : false,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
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
