import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { Logger } from '@nestjs/common'
import { writeFile } from 'node:fs/promises'
import { AppModule } from '../app.module.js'
import { loadConfig } from '../config.js'
import { runAsWorker } from '../modules/jobs/process-role.js'
import { JobsService } from '../modules/jobs/jobs.service.js'

/**
 * worker 헬스체크 파일 — **compose 의 worker `healthcheck` 가 이 경로를 그대로 읽는다.**
 *
 * worker 에는 HTTP 가 없다. 프로세스가 살아 있는 것만으로 healthy 라 하면 `docker compose ps`
 * 가 배포한 사람을 속인다 — 그래서 잡 큐가 최근에 DB 까지 닿았을 때만(`JobsService.healthy`) 적는다.
 */
const ALIVE_FILE = '/tmp/waggle-worker.alive'
/** 헬스체크 파일을 새로 적는 간격. compose 쪽 판정은 90초다. */
const BEAT_MS = 30_000

/**
 * `worker` 진입점 — **api와 같은 이미지, 다른 CMD**(A-2).
 *
 * 뒤에서 도는 AI 실행은 전부 여기서 돈다 — 잡 부하가 대화형 응답성을 잠식하지 않게 하는
 * 구조적 장치다. 무엇이 여기서 도는지는 잡 큐 목록(`modules/jobs/queues.ts`)이 전부다:
 * 코딩 세션 턴 · 문서 세션 턴 · 첨부 요약 · 팀 문서 색인 · 자동화 규칙.
 *
 * 받아 돌리는 것 말고 하는 일이 하나 더 있다 — **재시작 복구.** 뜰 때와 1분마다, 잡이 죽었는데
 * «도는 중» 인 턴은 실패로 닫고, «읽는 중» 에 묶인 요약은 다시 줄에 세운다(`JobsService.sweep`).
 *
 * v2: 스텝 종류 4종(step · fanout · ask · check). 잡=스텝 슬롯(A-5).
 */
async function bootstrap(): Promise<void> {
  // **모듈이 뜨기 전에** 말해 둔다 — 잡 큐는 만들 때 «받아 돌리는 쪽인가» 를 정해야 한다.
  runAsWorker()
  const config = loadConfig()
  const logger = new Logger('worker')

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: config.NODE_ENV === 'production' ? ['error', 'warn', 'log'] : undefined,
  })
  // 처리기·복구는 각 모듈이 `onModuleInit` 에서 걸고, 받기는 `onApplicationBootstrap` 에서 시작한다.
  await app.init()
  const jobs = app.get(JobsService)
  logger.log(`waggle worker ready — 받는 큐: ${jobs.consumed().join(' · ') || '없음'}`)

  /*
    **프로세스를 붙잡아 두는 것도 이 타이머다.**

    `createApplicationContext` 는 서버도 타이머도 띄우지 않는다. 예전에는 시그널 핸들러만 걸어
    두어서 bootstrap 이 끝나는 순간 코드 0 으로 그냥 죽었다 — 「ready」를 찍고 죽으니 `docker
    compose ps` 에는 exited 로 보였다. 잡 큐의 폴링도 루프를 붙잡지만, 그것에 기대지 않는다.
  */
  const beat = async () => {
    if (!jobs.healthy()) return
    await writeFile(ALIVE_FILE, String(Date.now())).catch(() => undefined)
  }
  void beat()
  const keepAlive = setInterval(() => void beat(), BEAT_MS)

  let closing = false
  const shutdown = async () => {
    if (closing) return
    closing = true
    clearInterval(keepAlive)
    // **잡 큐를 먼저 닫는다.** 도는 잡을 잠깐 기다리고, 그 뒤에 DB 연결(Prisma)을 내린다 —
    // 순서가 반대면 도는 턴이 DB 를 잃은 채 실패를 적으려다 그것마저 실패한다.
    await jobs.stop()
    await app.close()
    process.exit(0)
  }
  process.on('SIGTERM', () => void shutdown())
  process.on('SIGINT', () => void shutdown())
}

void bootstrap().catch((error) => {
  console.error('[waggle worker] 기동 실패:', error instanceof Error ? error.message : error)
  process.exit(1)
})
