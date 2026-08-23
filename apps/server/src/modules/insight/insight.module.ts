import { Module } from '@nestjs/common'
import { ExecutionHistoryService } from './execution-history.service.js'
import { ReportReleaseService } from './report-release.service.js'
import { InsightController } from './insight.controller.js'

@Module({
  controllers: [InsightController],
  providers: [ExecutionHistoryService, ReportReleaseService],
  exports: [ExecutionHistoryService, ReportReleaseService],
})
export class InsightModule {}
