import { HttpException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { RuleRunnerService } from '../automation/rule-runner.service.js'
import { josa } from '@waggle/contracts'
import { SseService } from '../inbox/sse.service.js'
// 실행기가 아는 규칙 종류는 한 곳에 있다 — 워크플로 저장도 같은 목록으로 거른다.
import { VALIDATOR_TYPES } from './work-rules.js'

/**
 * 전이 검증이 가리키는 필드의 사람 이름.
 * 규칙 문구에 `assigneeId` 가 그대로 찍히면 규칙을 읽는 사람이 매번 번역해야 한다.
 */
const FIELD_LABEL: Record<string, string> = {
  assigneeId: '담당', statusId: '상태', epicId: '에픽', sprintId: '스프린트',
  size: '크기', priority: '우선순위', dueOn: '종료 예정', startsOn: '시작 예정',
  description: '설명', labels: '라벨', dod: '완료 조건',
}

/** 역할 이름 — 조건 문구에 `admin` 이 그대로 찍히지 않게. */
const ROLE_LABEL: Record<string, string> = { admin: '관리자', lead: '팀장', member: '팀원' }

/** 역할 서열 — 조건 «이 역할 이상»의 기준. 화면(App.tsx)이 레일을 가릴 때 쓰는 것과 같다. */
const ROLE_RANK: Record<string, number> = { member: 0, lead: 1, admin: 2 }

/** 후처리 한 건이 실패했다 — 어느 것이었는지와 원인을 함께 들고 트랜잭션 밖으로 나온다. */
class PostFunctionError extends Error {
  constructor(readonly pfType: string, readonly origin: unknown) {
    super(`후처리 «${pfType}» 실패`)
  }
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
 * 2. 조건 검사 — conditions 미충족 → 선택지 비노출 + 실행 시점에도 422 transition_denied
 * 3. 검증 — validators 미충족 → 422 transition_denied + detail.failed[]
 * 4. 후처리 — postFunctions 실패 시 전이 자체가 롤백
 *
 * 예외 전이 — 사유 필수(R-15). **검증(3)과 정의 밖 전이(1)만 넘는다 — 조건(2)은 못 넘는다.**
 */
@Injectable()
export class TransitionService {
  private readonly logger = new Logger('transition')

  constructor(
    private readonly prisma: PrismaService,
    private readonly sse: SseService,
    private readonly rules: RuleRunnerService,
  ) {}

  /**
   * `POST /api/issues/:id/transition` — 상태 전이
   *
   * `by` — **사람이 누르지 않은 이동**일 때 준다(코드 저장소의 PR 사건 — `repo` 모듈). 조건·검증은 `actorId` 로
   * 그대로 보지만, 활동 이력에는 그 사람이 아니라 `by.label`(«코드 저장소 · PR #128»)이 옮긴 것으로 남는다 —
   * 사람이 한 것처럼 남으면 나중에 「내가 왜 이걸 옮겼지」가 된다. 알림도 `actorId` 를 빼지 않고 전원에게 간다
   * (그 사람은 화면에서 누른 것이 아니라서 자기 보드도 따라와야 한다).
   */
  async transition(
    id: string,
    body: { to: string; version: number; override?: { reason: string } },
    actorId: string,
    by?: { label: string },
  ) {
    const issue = await this.prisma.issue.findUnique({ where: { id } })
    if (!issue || issue.archived) {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }
    // 에픽은 상태를 갖지 않는다 — 진척은 하위 이슈의 상태에서 센다.
    if (issue.level === 'epic') {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '에픽은 상태를 옮기지 않습니다.' })
    }

    if (issue.version !== body.version) {
      throw new UnprocessableEntityException({
        code: 'conflict',
        message: '다른 사람이 먼저 수정했습니다.',
      })
    }

    /*
      대상 상태는 **이 이슈의 프로젝트 것**이어야 한다. 정의된 전이를 탈 때는 전이 조회가
      프로젝트로 걸러 주지만, 예외 전이(정의 밖)는 그 조회를 거치지 않는다 — 그래서
      남의 프로젝트 상태 id 로 옮기면 그대로 들어가 이 보드 어느 열에도 없는 카드가 됐다.
    */
    const toStatus = typeof body?.to === 'string' && body.to
      ? await this.prisma.status.findUnique({ where: { id: body.to } })
      : null
    if (!toStatus || toStatus.projectId !== issue.projectId) {
      throw new UnprocessableEntityException({ code: 'transition_denied', message: '대상 상태를 찾을 수 없습니다.' })
    }

    // 전이 정의 확인
    const transition = await this.prisma.transition.findFirst({
      where: { fromStatusId: issue.statusId ?? '', toStatusId: body.to, projectId: issue.projectId },
    })

    if (!transition) {
      // 전이 정의가 없어도 예외 전이는 가능 — 사유 필수.
      //
      // **거절의 모양은 검증 실패와 같아야 한다.** 예전에는 `checks` 없이 문장만 보냈고,
      // 화면은 «검사 목록이 있는 거절»만 예외 창으로 열었다 — 그래서 정의되지 않은 전이는
      // 붉은 한 줄에서 끝났다. 사유를 대고 넘어갈 길이 가장 필요한 자리가 막혀 있었다.
      if (!body.override?.reason) {
        const fromStatus = issue.statusId
          ? await this.prisma.status.findUnique({ where: { id: issue.statusId }, select: { name: true } })
          : null
        throw new UnprocessableEntityException({
          code: 'transition_denied',
          detail: {
            from: fromStatus?.name ?? '',
            to: toStatus.name,
            total: 1,
            failedCount: 1,
            checks: [{
              type: 'transition_not_defined',
              label: '이 전이가 워크플로에 정의되어 있다',
              ok: false,
              message: '정의되지 않았습니다 — 워크플로에 없는 길입니다.',
            }],
            failed: [{ validator: 'transition_not_defined', message: '이 상태에서 저 상태로의 전이가 정의되지 않았습니다.' }],
          },
        })
      }
    }

    // 조건도 **실행 시점에** 본다.
    //
    // 예전에는 조건이 «목록에서 버튼을 숨기는» 일만 했다. 그런데 목록을 거치지 않는 길이
    // 여럿이다 — 판의 «옮기기» 메뉴, 카드 끌기, 이슈 한 장의 상태 칸. 그쪽으로 오면
    // 역할 조건이 통째로 비어 있었다. 숨기기만 하는 규칙은 규칙이 아니다.
    //
    // **예외 처리(사유)는 조건을 넘지 못한다.** 기획서에서 «이번은 예외로»는 검증(R-15 —
    // 무엇이 채워져야 하나)의 출구이고, 조건(R-14 — 누가 옮기나)에는 출구가 없다.
    // 예전에는 사유 한 줄이면 «팀장만» 걸어 둔 전이를 팀원이 넘었다.
    const conditionChecks = transition
      ? await this.runConditions(transition, issue, actorId)
      : []

    // 검증 — 통과한 것까지 전부 담아 넘긴다(시안 Issue7 이 「3건 중 2건」을 말하려면 3이 필요하다)
    const checks = [
      ...conditionChecks,
      ...(transition && !body.override ? await this.runChecks(transition, issue) : []),
    ]
    const failures = checks.filter((c) => !c.ok)

    if (failures.length > 0) {
      const fromName = issue.statusId
        ? (await this.prisma.status.findUnique({ where: { id: issue.statusId }, select: { name: true } }))?.name ?? ''
        : ''
      // 문구는 `ERROR_MESSAGE` 가 코드로 채운다(problem-filter). 개별 사정은 detail 로 간다 —
      // 여기서 message 를 지어 봐야 필터가 덮어쓴다.
      throw new UnprocessableEntityException({
        code: 'transition_denied',
        detail: {
          from: fromName,
          to: toStatus.name,
          total: checks.length,
          failedCount: failures.length,
          checks,
          // 기존 화면이 읽던 모양을 그대로 남긴다
          failed: failures.map((f) => ({ validator: f.type, message: f.message, goTo: f.goTo })),
        },
      })
    }

    // 전이 실행 — 트랜잭션 (후처리 실패 시 롤백)
    let updated: { id: string; statusId: string | null; doneAt: Date | null; version: number }
    try {
      updated = await this.prisma.$transaction(async (tx) => {
        const before = issue.statusId

        // 상태 변경 — **읽은 버전일 때만** 쓴다. 위의 비교는 빠른 거절일 뿐이고, 읽고 쓰는
        // 사이에 남이 먼저 옮기면 id 로만 쓰는 갱신은 그 이동을 말없이 덮는다.
        const written = await tx.issue.updateMany({
          where: { id, version: body.version, archived: false },
          data: {
            statusId: body.to,
            version: { increment: 1 },
            doneAt: toStatus.category === 'done' ? new Date() : null,
          },
        })
        if (written.count === 0) {
          throw new UnprocessableEntityException({ code: 'conflict', message: '다른 사람이 먼저 수정했습니다.' })
        }
        const issueUpdated = await tx.issue.findUniqueOrThrow({ where: { id } })

        // 후처리 — postFunctions. 실패는 **어느 후처리였는지**를 달고 올라간다.
        if (transition) {
          const postFunctions = (transition.postFunctions as any[]) ?? []
          for (const pf of postFunctions) {
            try {
              await this.runPostFunction(tx, pf, issueUpdated, actorId)
            } catch (cause) {
              throw new PostFunctionError(String(pf?.type ?? 'unknown'), cause)
            }
          }
        }

        // 활동 이력
        await tx.activity.create({
          data: {
            id: ulid(),
            issueId: id,
            actorKind: by ? 'system' : 'human',
            actorId,
            ...(by ? { actorLabel: by.label } : {}),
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

        return tx.issue.findUniqueOrThrow({
          where: { id },
          select: { id: true, statusId: true, doneAt: true, version: true },
        })
      })
    } catch (e: unknown) {
      /*
        **원인을 구분한다.** 예전에는 트랜잭션 안의 예외를 전부 「후처리 실패 422」로 덮었다.
        버전 충돌도, DB 가 끊긴 것도 «후처리 중 실패»로 보였고 원인은 어디에도 안 남았다.
        - 우리가 던진 거절(충돌 등) → 그대로
        - 후처리 실패 → 롤백됐다고 422 로 말하고, 원인은 로그에 남긴다
        - 그 밖의 것 → 로그에 남기고 그대로 올린다(500). 후처리 탓으로 돌리지 않는다
      */
      if (e instanceof HttpException) throw e
      if (e instanceof PostFunctionError) {
        this.logger.warn(`전이 후처리 «${e.pfType}» 실패 (${id}): ${String((e.origin as any)?.stack ?? e.origin)}`)
        throw new UnprocessableEntityException({
          code: 'transition_denied',
          message: '후처리 중 실패하여 전이가 취소되었습니다.',
          detail: { failed: [{ validator: 'post_function', message: (e.origin as any)?.message ?? '후처리 실패' }] },
        })
      }
      this.logger.error(`전이 실패 (${id}): ${String((e as any)?.stack ?? e)}`)
      throw e
    }

    // 규칙이 이 순간을 기다린다(R-24). 트랜잭션 밖에서 — 규칙이 실패해도
    // 이동은 이미 일어난 일이고, 되돌리면 사람은 카드가 왜 안 옮겨졌는지 모른다.
    this.rules.fire({
      kind: 'issue.transitioned', issueId: id, projectId: issue.projectId,
      from: issue.statusId, to: body.to,
    })

    /**
     * **판은 팀의 화면이다.** 카드가 움직였으면 남의 화면도 따라와야 한다.
     *
     * 트랜잭션 **밖에서** 보낸다 — 알림이 실패했다고 이미 성립한 이동을 되돌리면
     * 사람은 「왜 안 옮겨지지」만 겪고 원인이 알림이라는 것은 아무도 모른다.
     * 옮긴 본인은 자기 화면에서 이미 결과를 보고 있으므로 뺀다.
     */
    await this.sse.broadcast('issue', { id: updated.id, statusId: updated.statusId }, by ? undefined : actorId)

    return {
      id: updated.id,
      statusId: updated.statusId,
      doneAt: updated.doneAt?.toISOString() ?? null,
      version: updated.version,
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

    // 역할을 안 넘긴 호출(코딩 세션의 상태 선택지 등)도 **그 사람의 역할**로 본다.
    // 기본값을 팀원으로 두면 팀장에게 보여야 할 전이가 빠지고, 실행 시점 검사와 말이 갈린다.
    const role = userRole
      ?? (userId ? (await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } }))?.role : undefined)

    // 사용자 컨텍스트 — 조건 평가용
    const ctx = {
      userRole: role ?? 'member',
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

  /**
   * 조건 검사 — 통과한 것까지 돌려준다. 거절 패널이 «3건 중 1건»을 말하려면 전부 필요하다.
   */
  private async runConditions(transition: any, issue: any, actorId: string): Promise<TransitionCheck[]> {
    const conditions = (transition?.conditions as any[]) ?? []
    if (conditions.length === 0) return []

    const actor = await this.prisma.user.findUnique({ where: { id: actorId }, select: { role: true } })
    const ctx = {
      userRole: actor?.role ?? 'member',
      isAssignee: issue.assigneeId === actorId,
      isReporter: issue.reporterId === actorId,
    }
    return conditions.map((c) => {
      const ok = this.checkCondition(c, issue, ctx)
      return {
        type: c?.type ?? 'unknown',
        label: this.conditionLabel(c),
        ok,
        message: ok ? '충족' : '이 전이를 쓸 조건이 아닙니다.',
      }
    })
  }

  /** 조건 이름 — 검증기와 같은 «~다» 서술형으로 맞춘다. */
  private conditionLabel(c: any): string {
    switch (c?.type) {
      case 'role': return `${ROLE_LABEL[c.role] ?? c.role} 이상이다`
      case 'assignee_self': return '내가 담당자다'
      case 'reporter_self': return '내가 보고자다'
      case 'has_assignee': return '담당자가 있다'
      case 'has_size': return '크기가 있다'
      default: return String(c?.type ?? '알 수 없는 조건')
    }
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
      case 'subtasks_done': return '하위 이슈가 전부 완료'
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
    // 모르는 검사는 «통과»가 아니라 «못 봤다»다 — 사유를 대고 예외로 넘길 수는 있다.
    if (!VALIDATOR_TYPES.includes(v?.type)) {
      return { ok: false, message: `정의되지 않은 검사입니다 — ${String(v?.type ?? '(종류 없음)')}` }
    }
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
      if (children.length === 0) return { ok: true, message: '하위 이슈가 없습니다.' }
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
    // «이 역할 **이상**»이다. 예전에는 `역할 == 조건 || 관리자` 였는데, 그러면
    // «팀원 이상»으로 열어 둔 전이를 **팀장만 못 쓴다**(관리자는 통과, 팀원은 통과).
    if (c.type === 'role' && c.role) return (ROLE_RANK[ctx.userRole] ?? 0) >= (ROLE_RANK[c.role] ?? 0)
    if (c.type === 'assignee_self') return ctx.isAssignee
    if (c.type === 'reporter_self') return ctx.isReporter
    // 모르는 조건(역할이 빠진 «역할» 포함)은 **통과시키지 않는다.** 「누가 옮기나」를 정한
    // 규칙을 읽지 못했으면 아무나 옮기게 두는 쪽이 아니라 막는 쪽이 안전하다.
    return false
  }

  /**
   * 후처리 실행 — 트랜잭션 안에서. 실패하면 전이 자체가 롤백된다(R-16).
   *
   * **모르는 후처리는 실패로 본다.** 조용히 건너뛰면 «옮기면 담당을 비운다»를 걸어 둔
   * 전이가 담당을 그대로 둔 채 성공한다. 저장할 때 이미 거르지만(`POST_FUNCTION_TYPES`),
   * 그 전에 저장된 규칙이 남아 있을 수 있다.
   */
  private async runPostFunction(tx: any, pf: any, issue: any, actorId: string): Promise<void> {
    if (pf?.type === 'set_done_at') {
      await tx.issue.update({
        where: { id: issue.id },
        data: { doneAt: new Date() },
      })
      return
    }
    if (pf?.type === 'clear_assignee') {
      if (!issue.assigneeId) return
      await tx.issue.update({ where: { id: issue.id }, data: { assigneeId: null } })
      // 주체는 사람이 아니라 «전이 후처리»다(R-16) — 사람이 비운 것처럼 남으면
      // 나중에 「내가 왜 담당을 뺐지」가 된다. 누가 옮겼는지는 actorId 로 남긴다.
      await tx.activity.create({
        data: {
          id: ulid(), issueId: issue.id, actorKind: 'system', actorId, actorLabel: '전이 후처리',
          field: 'assigneeId', before: issue.assigneeId, after: null as any,
        },
      })
      return
    }
    throw new Error(`정의되지 않은 후처리입니다 — ${String(pf?.type ?? '(종류 없음)')}`)
  }
}
