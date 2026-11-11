import { Module } from '@nestjs/common'
import { WorkModule } from '../work/work.module.js'
import { InboxModule } from '../inbox/inbox.module.js'
import { ErrorHookController, ErrorSourceController } from './error-source.controller.js'
import { ErrorSourceService } from './error-source.service.js'

/**
 * 오류 추적 연동 모듈 (R-146) — 도구(Sentry · 직접 보내기)가 알린 오류가 버그 이슈가 된다. 받기만 한다.
 */
@Module({
  // WorkModule — 이슈의 쓰기 경로는 거기 하나뿐이다(자동화 규칙 · 채팅방 소식이 똑같이 돈다)
  // InboxModule — 끝낸 이슈의 오류가 다시 나면 담당자에게 한 줄
  imports: [WorkModule, InboxModule],
  controllers: [ErrorSourceController, ErrorHookController],
  providers: [ErrorSourceService],
})
export class ErrorSourceModule {}
