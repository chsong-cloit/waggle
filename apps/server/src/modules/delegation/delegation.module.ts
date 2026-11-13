import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module.js'
import { CodeSessionModule } from '../code-session/code-session.module.js'
import { InboxModule } from '../inbox/inbox.module.js'
import { JobsModule } from '../jobs/jobs.module.js'
import { DelegationController } from './delegation.controller.js'
import { DelegationService } from './delegation.service.js'

/**
 * 이슈를 AI에게 맡기기 (R-148 · T-20) — 맡긴 사람의 코딩 세션이 서버 작업 공간에서 돌고, 바뀐 것이 가지와 PR 로 올라간다.
 *
 * CodeSessionModule — 세션을 세우고 턴을 여는 길은 거기 하나다. 턴이 끝나는 순간을 여기서 듣는다(A-1 핸들러 역전).
 * JobsModule — 소스를 받아 작업 공간을 세우는 일은 worker 가 한다(A-2).
 * InboxModule — 올라왔거나 끝나지 못했으면 맡긴 사람에게 한 줄.
 * 작업 공간에 말을 거는 길(`WorkspaceClient`)과 교환대(`BrokerHub`)는 전역이다.
 */
@Module({
  imports: [AuthModule, CodeSessionModule, JobsModule, InboxModule],
  controllers: [DelegationController],
  providers: [DelegationService],
})
export class DelegationModule {}
