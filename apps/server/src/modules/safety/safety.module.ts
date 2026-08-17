import { Global, Module } from '@nestjs/common'
import { EventBus } from '../../events/event-bus.js'
import { PrismaService } from '../../prisma.service.js'
import { ApprovalService } from './approval.service.js'
import { AuditService } from './audit.service.js'
import { ConfirmRegistry } from './confirm-registry.js'
import { GateService } from './gate.service.js'
import { ApprovalController, AuditController } from './safety.controllers.js'

/**
 * safety — 권한 게이트(AD-6) + 감사 로그(AD-7).
 *
 * 거의 모든 변이 경로가 이 모듈을 지나므로 `@Global` 로 둔다. 반대로 safety 는 어떤
 * 도메인 모듈도 import 하지 않는다 — 확정 액션 호출은 `ConfirmRegistry` 핸들러 역전으로
 * 이뤄져 의존 방향을 만들지 않는다(AD-1).
 */
@Global()
@Module({
  controllers: [ApprovalController, AuditController],
  providers: [PrismaService, EventBus, GateService, AuditService, ConfirmRegistry, ApprovalService],
  exports: [PrismaService, EventBus, GateService, AuditService, ConfirmRegistry, ApprovalService],
})
export class SafetyModule {}
