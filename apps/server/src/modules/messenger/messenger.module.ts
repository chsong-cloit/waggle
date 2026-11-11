import { Module } from '@nestjs/common'
import { AutomationModule } from '../automation/automation.module.js'
import { JobsModule } from '../jobs/jobs.module.js'
import { MessengerController } from './messenger.controller.js'
import { MessengerService } from './messenger.service.js'

/**
 * 메신저 연동 모듈 (R-145) — 고른 일이 생기면 팀의 채팅방(Slack · Teams)에 한 줄을 올린다. 나가기만 한다.
 */
@Module({
  // AutomationModule — 이슈가 생기고 옮겨지는 사건을 거기서 듣는다(`RuleRunnerService.subscribe`)
  // JobsModule — 보내는 일은 worker 가 한다(A-2)
  imports: [AutomationModule, JobsModule],
  controllers: [MessengerController],
  providers: [MessengerService],
  // 스탠드업이 사람이 쓴 글을 채팅방에 올린다(`postNote`)
  exports: [MessengerService],
})
export class MessengerModule {}
