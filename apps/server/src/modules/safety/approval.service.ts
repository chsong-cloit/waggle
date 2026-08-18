import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { ulid } from 'ulid'
import {
  isImmune,
  isSelfApprovable,
  type ActionType,
  type ApprovalRequest,
  type Principal,
  type ResolveApproval,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { EventBus } from '../../events/event-bus.js'
import { AuditService } from './audit.service.js'
import { ConfirmRegistry } from './confirm-registry.js'
import { GateService } from './gate.service.js'
import { PROJECT_QUERY_PORT, type ProjectQueryPort } from './ports.js'

export interface OpenApprovalInput {
  projectId: string
  kind: 'promotion' | 'gate_action' | 'transition' | 'question'
  actionType: ActionType
  subjectType: ApprovalRequest['subjectType']
  subjectId: string
  subjectLabel: string
  subjectRevision?: number | null
  requester: Principal
  requesterKind: 'human' | 'agent'
  reviewerId?: string | null
  /** input 스텝 질문 프롬프트 — kind=question 일 때 사용(AD-23). */
  prompt?: string
  /** input 스텝 응답 schema 이름 — kind=question 일 때 사용(AD-23). */
  responseSchema?: string
}

/**
 * 승인 요청 — **safety 단독 소유**다(AD-6).
 *
 * 문서 승격의 계약 승인(FR-2)도 별도 엔티티가 아니라 `kind=promotion` 인 게이트 ask 의
 * 특수형으로 통합한다: **한 액션에 승인 요청은 정확히 1건.**
 */
@Injectable()
export class ApprovalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gate: GateService,
    private readonly audit: AuditService,
    private readonly confirm: ConfirmRegistry,
    private readonly bus: EventBus,
    @Inject(PROJECT_QUERY_PORT) private readonly projects: ProjectQueryPort,
  ) {}

  /** 이미 열려 있는 동일 대상 요청이 있으면 그것을 돌려준다 — 중복 승인 요청을 만들지 않는다. */
  async open(input: OpenApprovalInput) {
    const existing = await this.prisma.approvalRequest.findFirst({
      where: {
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        actionType: input.actionType,
        state: 'pending',
      },
    })
    if (existing) return existing

    const verdict = this.gate.evaluate({
      actionType: input.actionType,
      initiatorUserId: input.requester.id,
      initiatorRole: input.requester.role,
      actorKind: input.requesterKind,
    })

    if (verdict.decision === 'deny') {
      throw new ForbiddenException('정책이 이 작업을 거부했습니다')
    }

    return this.prisma.$transaction(async (tx) => {
      const created = await tx.approvalRequest.create({
        data: {
          id: ulid(),
          projectId: input.projectId,
          kind: input.kind,
          actionType: input.actionType,
          subjectType: input.subjectType,
          subjectId: input.subjectId,
          subjectLabel: input.subjectLabel,
          subjectRevision: input.subjectRevision ?? null,
          requesterId: input.requester.id,
          requesterName: input.requester.name,
          requesterKind: input.requesterKind,
          reviewerId: input.reviewerId ?? null,
          state: 'pending',
          immune: verdict.immune,
          prompt: input.prompt ?? null,
          responseSchema: input.responseSchema ?? null,
        },
      })

      // 게이트 판정은 전부 감사 로그에 남는다 — 같은 트랜잭션에서(AD-7).
      await this.audit.record(tx, {
        projectId: input.projectId,
        actorKind: input.requesterKind,
        actorUserId: input.requester.id,
        actorLabel: input.requester.name,
        action: `승인 요청 생성 — ${input.subjectLabel}`,
        actionType: input.actionType,
        decision: verdict.decision,
        subjectType: 'approval_request',
        subjectId: created.id,
        evidence: { stage: verdict.stage, immune: verdict.immune, sideEffect: verdict.sideEffect },
      })

      return created
    })
  }

  async resolve(id: string, decision: ResolveApproval, approver: Principal) {
    const request = await this.prisma.approvalRequest.findUnique({ where: { id } })
    if (!request) throw new NotFoundException('승인 요청을 찾을 수 없습니다')
    if (request.state !== 'pending') {
      throw new BadRequestException('이미 처리된 요청입니다')
    }
    // 프로젝트 구성원만 승인할 수 있다. query port 로 읽으므로 safety 는 work-graph 를
    // import 하지 않는다(AD-1). 관리자라도 소속 없이 남의 프로젝트를 확정하지 못한다.
    if (!(await this.projects.isMember(request.projectId, approver.id))) {
      throw new ForbiddenException('프로젝트 구성원만 승인할 수 있습니다')
    }
    // 자기 요청을 자기가 승인하는 경로를 막는다 — 팀에 영향이 가는 확정에서 승인 게이트의
    // 의미가 사라진다. 예외는 대상이 본인의 격리 자원인 액션뿐이다(`SELF_APPROVABLE`).
    if (request.requesterId === approver.id && !isSelfApprovable(request.actionType as ActionType)) {
      throw new ForbiddenException('본인이 요청한 승인은 본인이 처리할 수 없습니다')
    }
    if (request.reviewerId && request.reviewerId !== approver.id && approver.role !== 'admin') {
      throw new ForbiddenException('지정된 검토자만 처리할 수 있습니다')
    }

    const approved = decision.decision === 'approve' || decision.decision === 'respond'

    // 확정 액션은 승인 트랜잭션과 분리해 먼저 실행한다 — 확정이 실패하면 요청은 pending 으로
    // 남아 사용자가 다시 처리할 수 있다(승인만 기록되고 실행은 안 된 상태를 만들지 않는다).
    // input 스텝 응답(respond)은 확정 액션 없이 응답 데이터만 저장한다(AD-23).
    if (decision.decision === 'approve') {
      await this.confirm.run(request.actionType as ActionType, {
        approvalRequestId: request.id,
        projectId: request.projectId,
        subjectId: request.subjectId,
        subjectRevision: request.subjectRevision,
        approverId: approver.id,
        approverName: approver.name,
      })
    }

    const responsePayload =
      decision.decision === 'respond' ? (decision.response as never) : undefined
    const rejectReason =
      decision.decision === 'reject' ? decision.reason : null

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.approvalRequest.update({
        where: { id },
        data: {
          state: approved ? 'approved' : 'rejected',
          reason: approved ? null : rejectReason,
          // input 스텝 응답 데이터 저장(AD-23).
          responsePayload,
          resolvedAt: new Date(),
        },
      })
      await this.audit.record(tx, {
        projectId: request.projectId,
        actorKind: 'human',
        actorUserId: approver.id,
        actorLabel: approver.name,
        action: `${approved ? '승인' : '반려'} — ${request.subjectLabel}`,
        actionType: request.actionType as ActionType,
        decision: approved ? 'allow' : 'deny',
        subjectType: 'approval_request',
        subjectId: request.id,
        // 반려 사유는 감사 로그에 기록된다(FR-2).
        evidence: approved ? {} : { reason: decision.reason },
      })
      return row
    })

    await this.bus.emit({
      name: 'approval_request.resolved',
      at: new Date(),
      projectId: request.projectId,
      payload: {
        approvalRequestId: request.id,
        state: updated.state,
        requesterId: request.requesterId,
        reviewerId: request.reviewerId,
        subjectLabel: request.subjectLabel,
        reason: approved ? null : decision.reason,
      },
    })

    return updated
  }

  /**
   * 내가 **처리할 수 있는** 대기열.
   *
   * 검토자가 지정된 요청은 그 사람에게만 보인다. 검토자 미지정 요청은 프로젝트의
   * 다른 구성원 누구에게나 보인다 — 그렇지 않으면 아무도 볼 수 없어 영영 처리되지 않는다.
   * 본인이 요청한 건은 제외한다(자가 승인 차단과 같은 규칙).
   */
  async listActionable(params: { viewerId: string; projectId?: string }) {
    return this.prisma.approvalRequest.findMany({
      where: {
        state: 'pending',
        ...(params.projectId ? { projectId: params.projectId } : {}),
        requesterId: { not: params.viewerId },
        OR: [{ reviewerId: params.viewerId }, { reviewerId: null }],
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })
  }

  /** 내가 올린 대기 중 요청 — 상태 확인용이며 처리 액션은 렌더되지 않는다. */
  async listRequestedByMe(params: { viewerId: string; projectId?: string }) {
    return this.prisma.approvalRequest.findMany({
      where: {
        state: 'pending',
        ...(params.projectId ? { projectId: params.projectId } : {}),
        requesterId: params.viewerId,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })
  }

  /** 우회 불가 여부는 저장값이 아니라 폐쇄 enum 이 판정한다 — 행 조작으로 뚫리지 않는다. */
  isImmuneAction(actionType: ActionType): boolean {
    return isImmune(actionType)
  }
}
