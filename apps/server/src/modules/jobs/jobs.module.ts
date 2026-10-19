import { Module } from '@nestjs/common'
import { JobsService } from './jobs.service.js'

/**
 * 잡 큐 모듈 — **api 는 넣고 worker 가 받아 돌린다**(A-2 · A-5 의 «잡은 슬롯»).
 *
 * 무엇이 큐에 서는지는 `queues.ts` 한 장이 전부다. 처리기와 복구는 그 일을 아는 모듈이
 * 부팅 때 등록한다(A-1 핸들러 역전) — 이 모듈은 세션·첨부·문서의 표를 읽지 않는다.
 *
 * 전역이 아니다. 넣는 모듈이 이 모듈을 import 해서 «누가 잡을 넣나» 가 모듈 선언에 드러나게 둔다.
 * 인스턴스는 그래도 하나다(Nest 모듈은 싱글턴) — pg-boss 연결이 모듈마다 생기지 않는다.
 */
@Module({
  providers: [JobsService],
  exports: [JobsService],
})
export class JobsModule {}
