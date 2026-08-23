import { Module } from '@nestjs/common'
import { HomeService } from './home.service.js'
import { InboxService } from './inbox.service.js'
import { SseService } from './sse.service.js'
import { InboxController } from './inbox.controller.js'

/**
 * v2 inbox 모듈 — 홈·수신함·SSE.
 *
 * A-16: 사용자당 이벤트 스트림 1개. 변이는 REST만.
 * 수신함은 별도 화면이 아니라 「홈」의 «나를 기다리는 것»으로 흡수.
 */
@Module({
  controllers: [InboxController],
  providers: [HomeService, InboxService, SseService],
  exports: [InboxService, SseService],
})
export class InboxModule {}
