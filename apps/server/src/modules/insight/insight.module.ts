import { Module } from '@nestjs/common'
import { ExecutionHistoryService } from './execution-history.service.js'
import { ReportReleaseService } from './report-release.service.js'
import { InsightController } from './insight.controller.js'
// 실행을 누가 볼 수 있는지는 실행 레일이 정한다 — 이력 화면이 따로 정하지 않는다.
import { LlmModule } from '../llm/llm.module.js'

@Module({
  imports: [LlmModule],
  controllers: [InsightController],
  providers: [ExecutionHistoryService, ReportReleaseService],
  exports: [ExecutionHistoryService, ReportReleaseService],
})
export class InsightModule {}
