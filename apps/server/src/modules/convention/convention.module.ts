import { Module } from '@nestjs/common'
import { InboxModule } from '../inbox/inbox.module.js'
import { ConventionController } from './convention.controller.js'
import { ConventionService } from './convention.service.js'

/**
 * 팀 컨벤션 모듈 (R-144) — 프로젝트의 코딩 세션이 늘 따르는 규칙과, 되풀이한 정정에서 올라오는 후보.
 *
 * 코딩 세션 모듈이 `ConventionService` 를 쓴다 — 턴을 보낼 때 되풀이를 관찰하고(`observe`),
 * 맥락을 지을 때 규칙을 싣는다(`rulesFor`). 감사 기록은 `safety` 가 @Global 이다.
 */
@Module({
  // InboxModule — 후보가 서면 주인에게, 제안하면 팀장·관리자에게 «나를 기다리는 것» 한 줄
  imports: [InboxModule],
  controllers: [ConventionController],
  providers: [ConventionService],
  exports: [ConventionService],
})
export class ConventionModule {}
