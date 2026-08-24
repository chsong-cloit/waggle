import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { josa } from '@waggle/contracts'

/**
 * 전이 검증이 가리키는 필드의 사람 이름.
 * 규칙 문구에 `assigneeId` 가 그대로 찍히면 규칙을 읽는 사람이 매번 번역해야 한다.
 */
const FIELD_LABEL: Record<string, string> = {
  assigneeId: '담당', statusId: '상태', epicId: '에픽', sprintId: '스프린트',
  size: '크기', priority: '우선순위', dueOn: '종료 예정', startsOn: '시작 예정',
  description: '설명', labels: '라벨', dod: '완료 조건',
}

/** 전이 검증 한 건의 결과 — 통과 여부와 «왜»를 함께 들고 다닌다. */
export interface TransitionCheck {
  type: string
  label: string
  ok: boolean
  message: string
  goTo?: { kind: string; ref: string }
}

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

    // 검증 — 통과한 것까지 전부 담아 넘긴다(시안 Issue7 이 「3건 중 2건」을 말하려면 3이 필요하다)
    const checks = transition && !body.override ? await this.runChecks(transition, issue) : []
    const failures = checks.filter((c) => !c.ok)

    if (failures.length > 0) {
      const toName = (await this.prisma.status.findUnique({ where: { id: body.to }, select: { name: true } }))?.name ?? ''
      const fromName = issue.statusId
        ? (await this.prisma.status.findUnique({ where: { id: issue.statusId }, select: { name: true } }))?.name ?? ''
        : ''
      // 문구는 `ERROR_MESSAGE` 가 코드로 채운다(problem-filter). 개별 사정은 detail 로 간다 —
      // 여기서 message 를 지어 봐야 필터가 덮어쓴다.
      throw new UnprocessableEntityException({
        code: 'transition_denied',
        detail: {
          from: fromName,
          to: toName,
          total: checks.length,
          failedCount: failures.length,
          checks,
          // 기존 화면이 읽던 모양을 그대로 남긴다
          failed: failures.map((f) => ({ validator: f.type, message: f.message, goTo: f.goTo })),
        },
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

        // 예외 전이 — **사유를 남긴다.**
        // 화면은 「사유 필수 · 기록에 남습니다」라고 약속한다. 사유를 받아 놓고
        // 버리면 그 약속이 거짓이 되고, 나중에 «왜 규칙을 건너뛰었나»를 답할 수 없다.
        if (body.override?.reason) {
          await tx.activity.create({
            data: {
              id: ulid(),
              issueId: id,
              actorKind: 'human',
              actorId,
              field: 'transition_override',
              before: before as any,
              after: { to: body.to, reason: body.override.reason } as any,
            },
          })
        }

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
  /**
   * 검증기 이름 — «무엇을 보는 규칙인지»를 서술형으로.
   *
   * 화면은 충족한 것도 함께 보여 준다(시안 Issue7). 실패한 것만 보이면
   * 「3건 중 2건이 안 됐다」의 3이 어디서 온 숫자인지 알 수 없고, 통과한 규칙이
   * 무엇이었는지도 알 수 없다.
   */
  private validatorLabel(v: any): string {
    switch (v?.type) {
      case 'assignee_required': return '담당자가 지정되어 있다'
      case 'dod_checked': return '완료 조건 대조'
      case 'size_required': return '크기가 추정되어 있다'
      case 'subtasks_done': return '하위태스크가 전부 완료'
      case 'field_required': return `${FIELD_LABEL[v.field] ?? v.field}${josa(FIELD_LABEL[v.field] ?? v.field ?? '', '이/가')} 채워져 있다`
      default: return String(v?.type ?? '알 수 없는 규칙')
    }
  }

  /**
   * 전이 검증 **전수** 실행 — 통과한 것까지 돌려준다.
   * `transition()` 과 `checkTransition()` 이 같은 함수를 쓴다. 미리보기와 실제 실행이
   * 다른 코드를 타면 「된다고 했는데 안 된다」가 생긴다.
   */
  private async runChecks(transition: any, issue: any): Promise<TransitionCheck[]> {
    const validators = (transition?.validators as any[]) ?? []
    const out: TransitionCheck[] = []
    for (const v of validators) {
      const r = await this.runValidator(v, issue)
      out.push({ type: v.type ?? v.name ?? 'unknown', label: this.validatorLabel(v), ...r })
    }
    return out
  }

  /**
   * `POST /api/issues/:id/transition/check` — 옮기기 전에 물어본다.
   * 눌러 보고 나서 거절당하는 대신, 무엇이 막고 있는지 먼저 보여 주기 위한 길이다.
   */
  async checkTransition(id: string, to: string): Promise<{ ok: boolean; defined: boolean; checks: TransitionCheck[] }> {
    const issue = await this.prisma.issue.findUnique({ where: { id } })
    if (!issue || issue.archived) {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }
    const transition = await this.prisma.transition.findFirst({
      where: { fromStatusId: issue.statusId ?? '', toStatusId: to, projectId: issue.projectId },
    })
    if (!transition) {
      return {
        ok: false,
        defined: false,
        checks: [{
          type: 'transition_not_defined',
          label: '이 전이가 정의되어 있다',
          ok: false,
          message: '이 상태에서 저 상태로의 전이가 정의되지 않았습니다.',
        }],
      }
    }
    const checks = await this.runChecks(transition, issue)
    return { ok: checks.every((c) => c.ok), defined: true, checks }
  }

  private async runValidator(v: any, issue: any): Promise<{ ok: boolean; message: string; goTo?: { kind: string; ref: string } }> {
    if (v.type === 'dod_checked') {
      const dod = (issue.dod as any[]) ?? []
      if (dod.length === 0) return { ok: true, message: '완료 조건이 없습니다.' } // 기준 없으면 막지 않는다
      const unchecked = dod.filter((d) => !d.checked).length
      if (unchecked > 0) {
        return {
          ok: false,
          message: `${dod.length}항목 중 ${unchecked}항목 미체크`,
          goTo: { kind: 'field', ref: 'dod' },
        }
      }
      return { ok: true, message: `${dod.length}항목 전부 체크` }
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
    if (v.type === 'field_required') {
      // 프로젝트 설정이 «이 칸이 비면 못 넘어간다»고 정한 규칙. 처리하지 않으면
      // 설정 화면에서 켠 규칙이 아무 일도 하지 않는다 — 규칙을 켠 사람이 속는다.
      const value = (issue as Record<string, unknown>)[v.field]
      const empty = value === null || value === undefined || value === ''
        || (Array.isArray(value) && value.length === 0)
      if (empty) {
        return {
          ok: false,
          message: v.message ?? `${FIELD_LABEL[v.field] ?? v.field}${josa(FIELD_LABEL[v.field] ?? v.field ?? '', '이/가')} 비어 있습니다.`,
          goTo: { kind: 'field', ref: v.field },
        }
      }
      return { ok: true, message: '' }
    }
    if (v.type === 'subtasks_done') {
      const children = await this.prisma.issue.findMany({
        where: { parentId: issue.id, archived: false },
        select: { id: true, key: true, statusId: true },
      })
      if (children.length === 0) return { ok: true, message: '하위태스크가 없습니다.' }
      const doneIds = (await this.prisma.status.findMany({
        where: { projectId: issue.projectId, category: 'done' },
        select: { id: true },
      })).map((s) => s.id)
      const open = children.filter((c) => !c.statusId || !doneIds.includes(c.statusId))
      if (open.length > 0) {
        return {
          ok: false,
          // 어느 하위가 막고 있는지 **키로** 지목한다 — 「하위가 남았다」로는 찾아갈 수 없다
          message: open.map((c) => c.key).join(' · '),
          goTo: { kind: 'issue', ref: open[0].key },
        }
      }
      return { ok: true, message: `하위 ${children.length}건 전부 완료` }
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
