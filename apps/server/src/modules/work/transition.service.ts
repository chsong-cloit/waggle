import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'

/**
 * 상태 전이 서비스 — `issue` · `board` 화면(R-22~R-25).
 *
 * 전이 4단계:
 * 1. 전이 정의 확인 — Transition 존재 여부
 * 2. 조건 검사 — conditions 미충족 → 선택지 비노출 (여기서는 이미 전이 요청이 왔으므로 통과한 것)
 * 3. 검증 — validators 미충족 → 422 transition_denied + detail.failed[]
 * 4. 후처리 — postFunctions 실패 시 전이 자체가 롤백
 *
 * 예외 전이 — 사유 필수(R-15).
 */
@Injectable()
export class TransitionService {
  constructor(private readonly prisma: PrismaService) {}

  /** `POST /api/issues/:id/transition` — 상태 전이 */
  async transition(id: string, body: { to: string; version: number; override?: { reason: string } }, actorId: string) {
    const issue = await this.prisma.issue.findUnique({ where: { id } })
    if (!issue || issue.archived) {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }

    if (issue.version !== body.version) {
      throw new UnprocessableEntityException({
        code: 'conflict',
        message: '다른 사람이 먼저 수정했습니다.',
      })
    }

    // 전이 정의 확인
    const transition = await this.prisma.transition.findFirst({
      where: { fromStatusId: issue.statusId ?? '', toStatusId: body.to, projectId: issue.projectId },
    })

    if (!transition) {
      // 전이 정의가 없어도 예외 전이는 가능 — 사유 필수
      if (!body.override?.reason) {
        throw new UnprocessableEntityException({
          code: 'transition_denied',
          message: '정의되지 않은 전이입니다. 예외 처리하려면 사유가 필요합니다.',
          detail: { failed: [{ validator: 'transition_not_defined', message: '이 상태에서 저 상태로의 전이가 정의되지 않았습니다.' }] },
        })
      }
    }

    // 검증 — validators 실행
    const failures: Array<{ validator: string; message: string; goTo?: { kind: string; ref: string } }> = []
    if (transition && !body.override) {
      const validators = (transition.validators as any[]) ?? []
      for (const v of validators) {
        const result = await this.runValidator(v, issue)
        if (!result.ok) {
          failures.push({ validator: v.type ?? v.name ?? 'unknown', message: result.message, goTo: result.goTo })
        }
      }
    }

    if (failures.length > 0) {
      throw new UnprocessableEntityException({
        code: 'transition_denied',
        message: '전이 조건이 충족되지 않았습니다.',
        detail: { failed: failures },
      })
    }

    // 전이 실행 — 트랜잭션 (후처리 실패 시 롤백)
    const toStatus = await this.prisma.status.findUnique({ where: { id: body.to } })
    if (!toStatus) {
      throw new UnprocessableEntityException({ code: 'transition_denied', message: '대상 상태를 찾을 수 없습니다.' })
    }

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const before = issue.statusId

        // 상태 변경
        const issueUpdated = await tx.issue.update({
          where: { id },
          data: {
            statusId: body.to,
            version: { increment: 1 },
            doneAt: toStatus.category === 'done' ? new Date() : null,
          },
        })

        // 후처리 — postFunctions
        if (transition) {
          const postFunctions = (transition.postFunctions as any[]) ?? []
          for (const pf of postFunctions) {
            await this.runPostFunction(tx, pf, issueUpdated, actorId)
          }
        }

        // 활동 이력
        await tx.activity.create({
          data: {
            id: ulid(),
            issueId: id,
            actorKind: 'human',
            actorId,
            field: 'status',
            before: before as any,
            after: body.to as any,
          },
        })

        return issueUpdated
      })

      return {
        id: updated.id,
        statusId: updated.statusId,
        doneAt: updated.doneAt?.toISOString() ?? null,
        version: updated.version,
      }
    } catch (e: any) {
      // 후처리 실패 → 롤백됨
      throw new UnprocessableEntityException({
        code: 'transition_denied',
        message: '후처리 중 실패하여 전이가 취소되었습니다.',
        detail: { failed: [{ validator: 'post_function', message: e?.message ?? '후처리 실패' }] },
      })
    }
  }

  /** `GET /api/issues/:id/transitions` — 가능한 전이 목록 (조건 미충족은 제외) */
  async listTransitions(id: string, userId?: string, userRole?: string) {
    const issue = await this.prisma.issue.findUnique({ where: { id } })
    if (!issue || issue.archived) {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }

    const transitions = await this.prisma.transition.findMany({
      where: { fromStatusId: issue.statusId ?? '', projectId: issue.projectId },
      include: { toS: true },
    })

    // 사용자 컨텍스트 — 조건 평가용
    const ctx = {
      userRole: userRole ?? 'member',
      isAssignee: userId ? issue.assigneeId === userId : false,
      isReporter: userId ? issue.reporterId === userId : false,
    }

    // 조건 검사 — 미충족 전이는 제외
    const available: Array<{ id: string; to: string; name: string }> = []
    for (const t of transitions) {
      const conditions = (t.conditions as any[]) ?? []
      let ok = true
      for (const c of conditions) {
        if (!this.checkCondition(c, issue, ctx)) { ok = false; break }
      }
      if (ok) {
        available.push({ id: t.id, to: t.toStatusId, name: t.name })
      }
    }

    return available
  }

  /** 검증기 실행 */
  private async runValidator(v: any, issue: any): Promise<{ ok: boolean; message: string; goTo?: { kind: string; ref: string } }> {
    if (v.type === 'dod_checked') {
      const dod = (issue.dod as any[]) ?? []
      if (dod.length === 0) return { ok: true, message: '' } // 기준 없으면 막지 않되 표식
      const allChecked = dod.every((d) => d.checked)
      if (!allChecked) {
        return {
          ok: false,
          message: '완료 조건이 모두 체크되지 않았습니다.',
          goTo: { kind: 'field', ref: 'dod' },
        }
      }
    }
    if (v.type === 'assignee_required') {
      if (!issue.assigneeId) {
        return {
          ok: false,
          message: '담당자가 지정되지 않았습니다.',
          goTo: { kind: 'field', ref: 'assigneeId' },
        }
      }
    }
    if (v.type === 'size_required') {
      if (issue.size === null || issue.size === undefined) {
        return {
          ok: false,
          message: '크기가 추정되지 않았습니다.',
          goTo: { kind: 'field', ref: 'size' },
        }
      }
    }
    return { ok: true, message: '' }
  }

  /** 조건 검사 — 역할/담당 본인/보고자 본인 (AND 결합) */
  private checkCondition(c: any, issue: any, ctx: { userRole: string; isAssignee: boolean; isReporter: boolean }): boolean {
    if (c.type === 'has_assignee') return !!issue.assigneeId
    if (c.type === 'has_size') return issue.size !== null && issue.size !== undefined
    if (c.type === 'role' && c.role) return ctx.userRole === c.role || ctx.userRole === 'admin'
    if (c.type === 'assignee_self') return ctx.isAssignee
    if (c.type === 'reporter_self') return ctx.isReporter
    return true
  }

  /** 후처리 실행 */
  private async runPostFunction(tx: any, pf: any, issue: any, _actorId: string): Promise<void> {
    if (pf.type === 'set_done_at') {
      await tx.issue.update({
        where: { id: issue.id },
        data: { doneAt: new Date() },
      })
    }
    // 추가 후처리 타입은 워크플로 순위(4순위)에서 확장
  }
}
