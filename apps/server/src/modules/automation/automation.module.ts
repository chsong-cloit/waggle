import { Module } from '@nestjs/common'
import { OperationService } from './operation.service.js'
import { OperationController } from './operation.controller.js'
import { RuleRunnerService } from './rule-runner.service.js'
// 규칙 발화는 잡 큐로 간다 — api 는 넣고 worker 가 규칙을 돌린다(A-2).
import { JobsModule } from '../jobs/jobs.module.js'

@Module({
  imports: [JobsModule],
  controllers: [OperationController],
  providers: [OperationService, RuleRunnerService],
  // work 모듈이 이슈 생성·전이에서 규칙을 물린다.
  exports: [OperationService, RuleRunnerService],
})
export class AutomationModule {}
