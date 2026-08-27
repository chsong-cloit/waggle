import { Global, Module } from '@nestjs/common'
import { BrokerHub } from './broker.hub.js'
import { BrokerController } from './broker.controller.js'

/**
 * 브로커 모듈.
 *
 * `@Global` 인 이유: 교환대는 **프로세스에 하나**여야 한다. 모듈마다 따로 주입받아
 * 인스턴스가 둘이 되면 앱은 A 에 붙어 있는데 코딩 세션은 B 에 물어보는 일이 생기고,
 * 그 증상은 「데스크탑 앱이 꺼져 있습니다」다 — 켜져 있는데도.
 */
@Global()
@Module({
  controllers: [BrokerController],
  providers: [BrokerHub],
  exports: [BrokerHub],
})
export class BrokerModule {}
