import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify'
import { AppModule } from '../app.module.js'
import { loadConfig } from '../config.js'
import { ProblemFilter } from '../problem-filter.js'
import { AttachmentService } from '../modules/work/attachment.service.js'

/**
 * 요청 본문 상한 — **첨부 한 건이 들어올 수 있을 만큼.**
 *
 * Fastify 기본값은 1 MiB(`bodyLimit: 1048576`)이고, Nest 의 JSON 파서도 그 값을 그대로 쓴다
 * (`registerJsonContentParser` 가 `initialConfig.bodyLimit` 을 읽는다). 그런데 첨부는 원본을
 * base64 로 JSON 에 실어 받는다 — 서비스의 상한(10 MiB, `AttachmentService.MAX_BYTES`)에
 * 닿기 훨씬 전에 1 MiB 를 넘는 그림 한 장이 「413」으로 끝났고, 서비스가 준비한
 * 「첨부는 한 건에 10MB 까지입니다」는 한 번도 나간 적이 없었다.
 *
 * base64 는 3바이트를 4글자로 쓰므로 10 MiB → 약 13.4 MiB. 파일 이름 등 JSON 의 나머지
 * 칸에 1 MiB 를 더 둔다. 상한을 서비스 상수에서 계산하므로 한쪽만 바뀌는 일이 없다.
 */
const BODY_LIMIT = Math.ceil(AttachmentService.MAX_BYTES / 3) * 4 + 1024 * 1024

/**
 * `api` 진입점 — REST + SSE.
 *
 * A-2: 단일 서버 이미지에 진입점 2개(`api` / `worker`). 이 프로세스는 요청을 받고,
 * **뒤에서 도는 일은 잡 큐에 넣기만 한다**(`modules/jobs/queues.ts`).
 *
 * ## worker 로 가는 것 — 응답 뒤에 끝나는 일
 *
 *  · 코딩 세션 턴(`code-session.turn`) — 에이전트 루프 전체
 *  · 문서 세션 턴(`doc-session.turn`)
 *  · 첨부 요약·글 뽑기(`attachment.digest`) — 이슈·팀 문서·문서 세션에 붙일 때
 *  · 팀 문서 색인(`knowledge.doc-digest`) — 승인할 때 + 옛 승인본 채우기
 *  · 자동화 규칙 발화(`automation.rule`) — 이슈 생성·전이 뒤
 *
 * 응답의 모양과 시점은 그대로다 — 턴을 만들면 턴·실행 행(과 그 잡)만 적고 바로 돌려주고,
 * 화면은 예전처럼 DB 를 다시 묻거나 스트림(SSE)으로 따라온다. 멈춤·끼어들기·도구 접기는
 * DB 의 턴 칸이라 api 에서 눌러도 worker 의 루프가 다음 경계에서 본다.
 *
 * ## api 에 남는 것 — 사람이 그 응답을 기다리는 단발 호출
 *
 * 응답 계약이 동기다. 잡으로 돌리면 화면이 결과를 받을 자리가 없다.
 *  · 에픽·이슈·스프린트 AI — 초안·분할·추정·이슈 칸 작성(`work/*-ai.service`, `issue.service`)
 *  · 자연어 질의(`work/query.service`) · 스킬 초안(`skill.service`) · AI 연결 확인(`llm-status`)
 *  · «다시 읽기» — 첨부·팀 문서 요약을 사람이 눌러 결과를 기다린다
 *  · 문서 세션 «격리 실행» — 사람이 눌러 결과를 기다린다(`RunService`)
 *  · 사람이 승인한 제안 하나를 내보내기 — 편집 반영·명령 실행·MCP 호출(브로커 왕복 한 번)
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
      bodyLimit: BODY_LIMIT,
    }),
    /**
     * **받은 바이트를 남겨 둔다**(`req.rawBody`) — 코드 저장소 웹훅의 서명은 본문 원문에 대해 본다
     * (`repo/repo-hook.controller.ts`). 파싱한 JSON 을 다시 글자로 만들면 빈칸·키 차례가 달라 맞지 않는다.
     * 파서가 어차피 들고 있던 버퍼를 요청이 끝날 때까지 놓지 않는 것뿐이라 더 읽는 것은 없다.
     */
    { rawBody: true },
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
