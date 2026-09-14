import { Module } from '@nestjs/common'
import { OperationService } from './operation.service.js'
import { OperationController } from './operation.controller.js'
import { RuleRunnerService } from './rule-runner.service.js'

@Module({
  controllers: [OperationController],
  providers: [OperationService, RuleRunnerService],
  // work 모듈이 이슈 생성·전이에서 규칙을 물린다.
  exports: [OperationService, RuleRunnerService],
})
export class AutomationModule {}
