import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common'
import { ResolveApproval, type ActionType, type ActorKind } from '@waggle/contracts'
import { AuthGuard, type AuthedRequest } from '../identity/auth.guard.js'
import { ZodPipe } from '../../zod.pipe.js'
import { ApprovalService } from './approval.service.js'
import { AuditService } from './audit.service.js'

@Controller('api/approvals')
@UseGuards(AuthGuard)
export class ApprovalController {
  constructor(private readonly approvals: ApprovalService) {}

  /** 내가 처리할 수 있는 요청 + 내가 올린 요청을 함께 돌려준다. */
  @Get()
  async list(@Req() req: AuthedRequest, @Query('projectId') projectId?: string) {
    const viewerId = req.principal!.id
    const [actionable, mine] = await Promise.all([
      this.approvals.listActionable({ viewerId, projectId }),
      this.approvals.listRequestedByMe({ viewerId, projectId }),
    ])
    return [...actionable, ...mine]
  }

  /** 확정 액션이 실제로 실행되는 유일한 경로다(AD-6). */
  @Post(':id')
  resolve(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(ResolveApproval)) body: ResolveApproval,
  ) {
    return this.approvals.resolve(id, body, req.principal!)
  }
}

/**
 * 감사 로그는 **전 팀원**이 열람한다(FR-23) — 정책 편집·팀 계정만 권한 보유자 전용이다.
 * 조회 축은 주체·기간·정책이며 **개인별 성과 집계 축은 제공하지 않는다**(§8 프라이버시).
 * 쓰기 엔드포인트는 존재하지 않는다 — 기록은 변이 트랜잭션 안에서만 남는다(AD-7).
 */
@Controller('api/audit')
@UseGuards(AuthGuard)
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  query(
    @Query('projectId') projectId?: string,
    @Query('actorKind') actorKind?: ActorKind,
    @Query('actionType') actionType?: ActionType,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.audit.query({
      projectId,
      actorKind,
      actionType,
      cursor,
      limit: Math.min(Number(limit) || 50, 100),
    })
  }
}
