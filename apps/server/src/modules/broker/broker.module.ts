import { Global, Module } from '@nestjs/common'
import { BrokerHub } from './broker.hub.js'
import { BrokerController } from './broker.controller.js'

/**
 * 브로커 모듈.
 *
 * `@Global` 인 이유: 교환대는 **프로세스에 하나**여야 한다. 모듈마다 따로 주입받아
 * 인스턴스가 둘이 되면, 한 프로세스 안에서 롱폴 대기자·결과 대기자가 둘로 갈라지고
 * 같은 알림 채널을 두 번 듣는다. 프로세스 **사이**는 DB 와 `LISTEN/NOTIFY` 가 잇는다
 * (`broker.hub.ts` 머리말) — api 와 worker 가 각자 하나씩 들고 같은 표를 본다.
 */
@Global()
@Module({
  controllers: [BrokerController],
  providers: [BrokerHub],
  exports: [BrokerHub],
})
export class BrokerModule {}
