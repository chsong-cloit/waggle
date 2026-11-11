import { Module, forwardRef } from '@nestjs/common'
import { HomeService } from './home.service.js'
import { InboxService } from './inbox.service.js'
import { SseService } from './sse.service.js'
import { InboxController } from './inbox.controller.js'
import { KnowledgeModule } from '../knowledge/knowledge.module.js'
import { AuthModule } from '../auth/auth.module.js'
import { MessengerModule } from '../messenger/messenger.module.js'
import { StandupService } from './standup.service.js'

/**
 * v2 inbox 모듈 — 홈·수신함·SSE.
 *
 * A-16: 사용자당 이벤트 스트림 1개. 변이는 REST만.
 * 수신함은 별도 화면이 아니라 「홈」의 «나를 기다리는 것»으로 흡수.
 */
@Module({
  // «나를 기다리는 것» 의 인라인 승인이 실제 문서 승인을 부른다(컨트롤러에서).
  // 팀 문서 쪽도 승인 요청을 여기 넣으므로 모듈끼리는 서로를 쓴다 — forwardRef.
  // 스트림이 열려 있는 동안 세션을 다시 볼 때 가드와 같은 판정(`AuthService.verifySession`)을 쓴다.
  // MessengerModule — 스탠드업을 채팅방에 보낸다(팀장이 받기로 한 방에만)
  imports: [forwardRef(() => KnowledgeModule), AuthModule, MessengerModule],
  controllers: [InboxController],
  providers: [HomeService, InboxService, SseService, StandupService],
  exports: [InboxService, SseService],
})
export class InboxModule {}
