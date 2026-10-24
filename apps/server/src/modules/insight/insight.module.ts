import { Module } from '@nestjs/common'
import { ExecutionHistoryService } from './execution-history.service.js'
import { ReportReleaseService } from './report-release.service.js'
import { InsightController } from './insight.controller.js'
// 실행을 누가 볼 수 있는지는 실행 레일이 정한다 — 이력 화면이 따로 정하지 않는다.
import { LlmModule } from '../llm/llm.module.js'
// 릴리스 관리 권한(`release_manage`)은 `/me` 와 같은 함수로 판정한다(`AuthService.can`).
import { AuthModule } from '../auth/auth.module.js'

@Module({
  imports: [LlmModule, AuthModule],
  controllers: [InsightController],
  providers: [ExecutionHistoryService, ReportReleaseService],
  exports: [ExecutionHistoryService, ReportReleaseService],
})
export class InsightModule {}
