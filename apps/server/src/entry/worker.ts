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

  // **아직 큐가 없다.** 스텝 실행은 지금 api 프로세스 안에서 돈다
  // (`agent.service.ts` 의 `void runTurn(...)`). 이 진입점은 그 부하를 옮길
  // 자리로 만들어 뒀지만, 옮길 잡이 아직 없다.
  logger.log('waggle worker ready — 처리할 잡 큐가 아직 없습니다. 대기만 합니다.')

  // **프로세스를 붙잡아 둔다.**
  //
  // `createApplicationContext` 는 서버도 타이머도 띄우지 않는다. 시그널 핸들러만
  // 걸어 두면 이벤트 루프에 아무것도 없어 **bootstrap 이 끝나는 순간 코드 0 으로
  // 그냥 죽었다** — 「ready」를 찍고 죽으니 `docker compose ps` 에는 exited 로
  // 보이고, 사람은 고장으로 읽는다. 실제로 이 워커는 한 번도 산 적이 없었다.
  const keepAlive = setInterval(() => { /* 잡 큐가 생기면 이 자리가 폴링이 된다 */ }, 60_000)

  const shutdown = async () => {
    clearInterval(keepAlive)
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
