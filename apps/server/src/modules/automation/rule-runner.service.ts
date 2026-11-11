import { Injectable, Logger, type OnModuleInit } from '@nestjs/common'
import { AsyncLocalStorage } from 'node:async_hooks'
import { ulid } from 'ulid'
import type { Issue, Prisma } from '../../../node_modules/.prisma/client/index.js'
import {
  StoredRule,
  canBeChildOf,
  describeRuleIssues,
  ruleConditionsHold,
  type IssueType,
  type RuleSetField,
  type StoredRuleAction,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { JobsService } from '../jobs/jobs.service.js'
import { AuditService } from '../safety/audit.service.js'

/** 규칙이 반응하는 순간. 지금 실제로 발화하는 두 곳만 받는다. */
export type RuleEvent =
  | { kind: 'issue.created'; issueId: string; projectId: string }
  | { kind: 'issue.transitioned'; issueId: string; projectId: string; from: string | null; to: string }

/** 액션이 그 이슈에 적용될 수 없다 — 사유가 실행 이력에 그대로 남는다. */
class RuleActionError extends Error {}

/**
 * 자동화 규칙을 **실제로 돌린다** (R-24).
 *
 * 여기가 없었다. 규칙을 저장하고 시험 실행하고 켜는 것까지 다 있었는데, 이벤트가
 * 났을 때 규칙을 집어 드는 곳이 저장소 어디에도 없었다 — `RuleExecution` 테이블을
 * 쓰는 코드가 읽기 말고는 하나도 없었던 것이 그 증거다. 사람은 규칙을 켜 두고
 * 며칠 뒤에야 「왜 안 돌지」를 발견하고, 그때 제품이 아니라 자기 규칙을 의심한다.
 *
 * ## 네 가지를 지킨다
 *
 * **① 루프는 끊는다.** 규칙의 액션이 다시 트리거를 발화시키면 무한히 돈다.
 * 자기 액션으로 생긴 이벤트인지는 «지금 자동화 안에서 도는 중인가» 하나로 안다 —
 * `AsyncLocalStorage` 가 그 한 겹을 들고 다닌다. 끊을 때는 조용히 넘기지 않고
 * `loop_blocked` 로 남긴다(R-24 수용 기준). 지금 액션은 발화하는 서비스를 거치지 않아
 * 이 자리에 오지 않는다 — 액션이 그런 서비스를 부르게 되는 날을 위한 울타리다.
 *
 * **② 주체를 속이지 않는다.** 규칙이 바꾼 것은 활동 이력에 `automation` 으로,
 * 규칙 이름과 함께 남는다. 사람이 한 것처럼 남으면 나중에 「내가 왜 이걸 바꿨지」가 된다.
 *
 * **③ 한 규칙의 액션은 전부 되거나 전부 안 된다.** 둘째 액션이 실패했는데 첫째가
 * 남으면, 이력에는 「실패」로 적혔는데 이슈는 반쯤 바뀌어 있다. 한 트랜잭션으로 돈다.
 * 못 하는 액션·틀린 값은 **«정상 · 건너뜀»이 아니라 «실패»** 다.
 *
 * **④ 한 규칙이 실패해도 나머지는 돈다.** 그리고 **부르는 쪽을 실패시키지 않는다** —
 * 자동화가 깨졌다고 이슈 생성이 롤백되면, 사람은 이슈가 안 만들어진 이유를 영영 모른다.
 * 이력 한 줄을 못 적었다고 남은 규칙을 버리지도 않는다.
 *
 * ## 어디서 도나
 *
 * **worker 다**(A-2). `fire` 는 api 에서 사건을 잡 큐(`automation.rule`)에 넣기만 하고, 규칙을
 * 집어 액션을 하는 것은 worker 의 처리기다. 루프 차단의 «지금 자동화 안인가» 는 넣는 순간에
 * 재서 함께 싣는다(`blockedBy`) — `AsyncLocalStorage` 는 프로세스를 넘어가지 않는다.
 */
@Injectable()
export class RuleRunnerService implements OnModuleInit {
  private readonly logger = new Logger('automation')

  /** 「지금 자동화가 일으킨 변경 안에 있는가」. 있으면 그 안의 이벤트는 발화하지 않는다. */
  private static readonly inside = new AsyncLocalStorage<{ ruleId: string }>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    /**
     * 규칙이 이슈를 바꾸면 **감사 기록에도** 남는다(A-7) — 액션과 같은 트랜잭션이라, 기록이 실패하면
     * 그 규칙의 액션 전부가 없던 일이 되고 실행 이력에는 «실패» 로 남는다. 행위자는 `automation`,
     * 사람이 아니다(worker 라 요청의 사람도 없다 — 지어내지 않는다).
     */
    private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    this.jobs.handle('automation.rule', ({ event, blockedBy }) => this.run(event, blockedBy))
  }

  /**
   * 이벤트 하나를 규칙들에 물린다.
   *
   * **기다리지 않는다.** 이슈 생성 응답이 규칙 세 개가 도는 동안 멈춰 있으면,
   * 사람은 제품이 느려진 줄 안다. 큐에 넣고 돌아가며, 결과는 이력에 남는다.
   * 넣지 못하면 로그에 남는다 — 이미 끝난 이슈 생성·이동을 그 때문에 실패시키지 않는다.
   */
  fire(event: RuleEvent): void {
    const outer = RuleRunnerService.inside.getStore()
    this.jobs.post('automation.rule', { event, blockedBy: outer?.ruleId ?? null })
    // 같은 사건을 듣는 다른 모듈 — 하나가 넘어져도 나머지와 부르는 쪽은 그대로 간다
    for (const listen of this.listeners) {
      try { listen(event) } catch (e) { this.logger.warn(`사건을 듣던 쪽이 실패했습니다(${event.kind}): ${String(e)}`) }
    }
  }

  private readonly listeners: Array<(event: RuleEvent) => void> = []

  /**
   * 이슈가 생기고 옮겨지는 순간을 **다른 모듈도 듣는다**(A-1 핸들러 역전) — 메신저 연동이 여기 붙는다.
   * 듣는 쪽은 기다리지 않는 일만 한다(줄에 넣기) — 여기는 이슈를 만든 요청 안이다.
   */
  subscribe(listener: (event: RuleEvent) => void): void {
    this.listeners.push(listener)
  }

  /** worker 의 처리기 — `blockedBy` 가 있으면 자동화가 일으킨 사건이다(루프 차단). */
  private async run(event: RuleEvent, blockedBy: string | null): Promise<void> {
    const rules = await this.prisma.rule.findMany({
      where: { projectId: event.projectId, enabled: true },
    })
    const matching = rules.filter((r) => (r.trigger as any)?.kind === event.kind)
    if (matching.length === 0) return

    for (const rule of matching) {
      // ① 자기가 일으킨 변경이 다시 자기를 부르는 자리 — 끊고 남긴다.
      if (blockedBy) {
        await this.record(rule.id, event, 'loop_blocked', 0, {
          blockedBy,
          note: '자동화가 일으킨 변경이라 규칙을 다시 돌리지 않았습니다.',
        })
        continue
      }

      const began = Date.now()
      try {
        const issue = await this.prisma.issue.findUnique({ where: { id: event.issueId } })
        if (!issue || issue.archived) continue

        // 저장 검사가 생기기 전에 들어간 규칙도 있다 — 못 읽는 규칙은 돌리지 않고 실패로 남긴다.
        const shape = StoredRule.safeParse({ trigger: rule.trigger, condition: rule.condition, actions: rule.actions })
        if (!shape.success) {
          await this.record(rule.id, event, 'failed', Date.now() - began, {
            error: `규칙을 읽을 수 없어 돌리지 않았습니다 — ${describeRuleIssues(shape.error)}`,
          })
          continue
        }

        // 시험 실행(dry-run)과 **같은 판정**이다.
        if (!ruleConditionsHold(shape.data.condition, issue as unknown as Record<string, unknown>)) {
          await this.record(rule.id, event, 'ok', Date.now() - began, { skipped: '조건 불일치' })
          continue
        }

        const applied = await RuleRunnerService.inside.run({ ruleId: rule.id }, () =>
          this.apply(rule.id, rule.name, shape.data.actions, event.issueId),
        )
        await this.record(rule.id, event, 'ok', Date.now() - began, { applied })
      } catch (e) {
        const error = e instanceof RuleActionError ? e.message : String(e)
        await this.record(rule.id, event, 'failed', Date.now() - began, { error })
        this.logger.warn(`규칙 «${rule.name}» 실패: ${error}`)
      }
    }
  }

  /**
   * 액션을 수행한다 — **한 트랜잭션으로.** 하나라도 못 하면 아무것도 안 바뀐다.
   *
   * **이슈의 칸을 바꾸는 것과 코멘트를 다는 것까지만** 한다. 상태 전이는 전이 검증·
   * 후처리를 지나야 하는데 그건 `transition.service` 의 일이고, 여기서 흉내 내면
   * 검증을 건너뛴 이동이 생긴다 — 그런 이동은 보드를 못 믿게 만든다. 전이 액션은
   * 실행기가 생길 때까지 저장 단계에서 받지 않는다(`RuleAction`).
   */
  private apply(ruleId: string, ruleName: string, actions: StoredRuleAction[], issueId: string): Promise<string[]> {
    const label = `자동화 규칙 «${ruleName}»`

    return this.prisma.$transaction(async (tx) => {
      const done: string[] = []
      for (const a of actions) {
        // 앞 액션이 바꾼 값을 뒤 액션이 보게 매번 다시 읽는다.
        const issue = await tx.issue.findUnique({ where: { id: issueId } })
        if (!issue || issue.archived) throw new RuleActionError('대상 이슈가 사라졌습니다.')

        if (a.kind === 'set_field') {
          const value = await this.checkSetField(tx, issue, a.field, a.value)
          const before = issue[a.field]
          if (sameValue(before, value)) continue

          await tx.issue.update({
            where: { id: issueId },
            data: { [a.field]: value, version: { increment: 1 } } as never,
          })
          // 에픽은 parent 체인에서 유도한 값이다 — 하위 이슈가 옛 에픽에 남으면 맥락 경계가 갈린다(A-9).
          if (a.field === 'epicId') {
            await tx.issue.updateMany({ where: { parentId: issueId }, data: { epicId: value as string | null } })
          }
          await tx.activity.create({
            data: {
              id: ulid(), issueId, actorKind: 'automation', actorLabel: label,
              field: a.field, before: shown(before) as never, after: a.value as never,
              refRuleId: ruleId,
            },
          })
          await this.audit.record({
            action: 'rule.applied', actorKind: 'automation', actorId: null,
            targetKind: 'issue', targetId: issueId,
            detail: { ruleId, field: a.field, before: shown(before), after: a.value ?? null },
          }, tx)
          done.push(`${a.field} 를 바꿨습니다`)
          continue
        }

        // a.kind === 'comment'
        const c = await tx.comment.create({
          data: { id: ulid(), issueId, authorId: a.authorId ?? LEGACY_AUTHOR, body: `${a.body}\n\n— ${label}` },
        })
        await tx.activity.create({
          data: {
            id: ulid(), issueId, actorKind: 'automation', actorLabel: label,
            field: 'comment', after: { commentId: c.id } as never, refRuleId: ruleId,
          },
        })
        // 본문은 이슈에 있다 — 기록은 어느 코멘트인지만 가리킨다(활동 이력과 같은 모양).
        await this.audit.record({
          action: 'rule.applied', actorKind: 'automation', actorId: null,
          targetKind: 'issue', targetId: issueId,
          detail: { ruleId, field: 'comment', before: null, after: { commentId: c.id } },
        }, tx)
        done.push('코멘트를 남겼습니다')
      }
      return done
    })
  }

  /**
   * `set_field` 값을 **실행하는 지금의 DB** 에 대어 본다. 모양은 저장할 때 이미 봤다
   * (`setFieldValueProblem`) — 여기서는 «그 에픽이 아직 있는가» 처럼 날마다 달라지는 것.
   * 쓸 값(날짜는 `Date`)을 돌려준다.
   */
  private async checkSetField(
    tx: Prisma.TransactionClient,
    issue: Issue,
    field: RuleSetField,
    value: string | number | null,
  ): Promise<string | number | Date | null> {
    switch (field) {
      case 'epicId': {
        // 계층 검증은 `canBeChildOf` 하나를 경유한다. 하위 이슈의 에픽은 부모가 정한다 —
        // 이미 같은 값이면 바꿀 것이 없으니 막지 않는다.
        if (value === issue.epicId) return value
        if (issue.level === 'subtask') throw new RuleActionError('하위 이슈의 에픽은 부모 이슈를 따릅니다.')
        if (value === null) return null
        if (!canBeChildOf(issue.typeKey as IssueType, 'epic')) {
          throw new RuleActionError('이 타입은 에픽 하위에 둘 수 없습니다.')
        }
        const epic = await tx.issue.findUnique({
          where: { id: String(value) },
          select: { level: true, projectId: true, archived: true },
        })
        if (!epic || epic.level !== 'epic' || epic.projectId !== issue.projectId || epic.archived) {
          throw new RuleActionError('에픽을 찾을 수 없습니다 — 없거나 보관됐거나 다른 프로젝트의 것입니다.')
        }
        return value
      }
      case 'sprintId': {
        if (value === null) return null
        const sprint = await tx.sprint.findUnique({
          where: { id: String(value) },
          select: { projectId: true, state: true },
        })
        if (!sprint || sprint.projectId !== issue.projectId) throw new RuleActionError('스프린트를 찾을 수 없습니다.')
        if (sprint.state === 'closed') throw new RuleActionError('닫힌 스프린트에는 이슈를 담을 수 없습니다.')
        return value
      }
      case 'assigneeId': {
        if (value === null) return null
        const user = await tx.user.findUnique({ where: { id: String(value) }, select: { active: true } })
        if (!user?.active) throw new RuleActionError('담당자로 둘 수 없는 사람입니다.')
        return value
      }
      case 'dueOn': {
        if (value === null) return null
        const due = new Date(String(value))
        if (issue.startsOn && due < issue.startsOn) {
          throw new RuleActionError('종료 예정일이 시작 예정일보다 앞설 수 없습니다.')
        }
        return due
      }
      case 'priority':
      case 'size':
        return value
    }
  }

  /** 이력 한 줄. **못 적어도 던지지 않는다** — 남은 규칙까지 멈추면 한 줄 대신 전부를 잃는다. */
  private async record(
    ruleId: string, event: RuleEvent, result: string, durationMs: number, detail: unknown,
  ): Promise<void> {
    try {
      await this.prisma.ruleExecution.create({
        data: {
          id: ulid(), ruleId, triggerIssueId: event.issueId, result, durationMs,
          detail: detail as never,
        },
      })
    } catch (e) {
      this.logger.warn(`규칙 실행 이력을 적지 못했습니다(${ruleId} · ${result}): ${String(e)}`)
    }
  }
}

/** 날짜는 날짜끼리(일 단위), 나머지는 그대로 비교한다. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Date || b instanceof Date) return shown(a) === shown(b)
  return (a ?? null) === (b ?? null)
}

/** 이력에 남길 모양 — 날짜는 `YYYY-MM-DD`. */
function shown(v: unknown): unknown {
  return v instanceof Date ? v.toISOString().slice(0, 10) : (v ?? null)
}

/**
 * 작성자 없이 저장된 옛 코멘트 액션이 단 코멘트의 작성자.
 *
 * 이제 코멘트 액션에는 그 문장을 적어 저장한 사람이 붙는다(`operation.service`).
 * 그 전에 저장된 규칙은 누가 적었는지 기록이 없어 빈 값으로 남는다 — 누군가 그 규칙을
 * 한 번 만지면(켜기·끄기 포함) 그 사람이 작성자로 채워진다. 출처는 본문 끝의
 * «자동화 규칙 «이름»» 한 줄과 활동 이력의 `automation` 이 진다.
 */
const LEGACY_AUTHOR = ''
