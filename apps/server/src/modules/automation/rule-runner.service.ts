import { Injectable, Logger } from '@nestjs/common'
import { AsyncLocalStorage } from 'node:async_hooks'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'

/** 규칙이 반응하는 순간. 지금 실제로 발화하는 두 곳만 받는다. */
export type RuleEvent =
  | { kind: 'issue.created'; issueId: string; projectId: string }
  | { kind: 'issue.transitioned'; issueId: string; projectId: string; from: string | null; to: string }

/** 조건 한 줄 — 이슈의 어떤 칸이 어떤 값인가. */
interface Cond { field: string; op?: 'eq' | 'ne'; value: unknown }

/** 액션 한 줄. */
interface Action { kind: string; [k: string]: unknown }

/**
 * 자동화 규칙을 **실제로 돌린다** (R-24).
 *
 * 여기가 없었다. 규칙을 저장하고 시험 실행하고 켜는 것까지 다 있었는데, 이벤트가
 * 났을 때 규칙을 집어 드는 곳이 저장소 어디에도 없었다 — `RuleExecution` 테이블을
 * 쓰는 코드가 읽기 말고는 하나도 없었던 것이 그 증거다. 사람은 규칙을 켜 두고
 * 며칠 뒤에야 「왜 안 돌지」를 발견하고, 그때 제품이 아니라 자기 규칙을 의심한다.
 *
 * ## 세 가지를 지킨다
 *
 * **① 루프는 끊는다.** 규칙의 액션이 다시 트리거를 발화시키면 무한히 돈다.
 * 자기 액션으로 생긴 이벤트인지는 «지금 자동화 안에서 도는 중인가» 하나로 안다 —
 * `AsyncLocalStorage` 가 그 한 겹을 들고 다닌다. 끊을 때는 조용히 넘기지 않고
 * `loop_blocked` 로 남긴다(R-24 수용 기준).
 *
 * **② 주체를 속이지 않는다.** 규칙이 바꾼 것은 활동 이력에 `automation` 으로,
 * 규칙 이름과 함께 남는다. 사람이 한 것처럼 남으면 나중에 「내가 왜 이걸 바꿨지」가 된다.
 *
 * **③ 한 규칙이 실패해도 나머지는 돈다.** 그리고 **부르는 쪽을 실패시키지 않는다** —
 * 자동화가 깨졌다고 이슈 생성이 롤백되면, 사람은 이슈가 안 만들어진 이유를 영영 모른다.
 */
@Injectable()
export class RuleRunnerService {
  private readonly logger = new Logger('automation')

  /** 「지금 자동화가 일으킨 변경 안에 있는가」. 있으면 그 안의 이벤트는 발화하지 않는다. */
  private static readonly inside = new AsyncLocalStorage<{ ruleId: string }>()

  constructor(private readonly prisma: PrismaService) {}

  /**
   * 이벤트 하나를 규칙들에 물린다.
   *
   * **기다리지 않는다.** 이슈 생성 응답이 규칙 세 개가 도는 동안 멈춰 있으면,
   * 사람은 제품이 느려진 줄 안다. 뒤에서 돌고 결과는 이력에 남는다.
   */
  fire(event: RuleEvent): void {
    void this.run(event).catch((e) => this.logger.warn(`규칙 실행 실패: ${String(e)}`))
  }

  private async run(event: RuleEvent): Promise<void> {
    const outer = RuleRunnerService.inside.getStore()

    const rules = await this.prisma.rule.findMany({
      where: { projectId: event.projectId, enabled: true },
    })
    const matching = rules.filter((r) => (r.trigger as any)?.kind === event.kind)
    if (matching.length === 0) return

    for (const rule of matching) {
      // ① 자기가 일으킨 변경이 다시 자기를 부르는 자리 — 끊고 남긴다.
      if (outer) {
        await this.record(rule.id, event, 'loop_blocked', 0, {
          blockedBy: outer.ruleId,
          note: '자동화가 일으킨 변경이라 규칙을 다시 돌리지 않았습니다.',
        })
        continue
      }

      const began = Date.now()
      try {
        const issue = await this.prisma.issue.findUnique({ where: { id: event.issueId } })
        if (!issue || issue.archived) continue

        if (!this.matches(rule.condition as unknown as Cond[], issue)) {
          await this.record(rule.id, event, 'ok', Date.now() - began, { skipped: '조건 불일치' })
          continue
        }

        const applied = await RuleRunnerService.inside.run({ ruleId: rule.id }, () =>
          this.apply(rule.id, rule.name, (rule.actions ?? []) as unknown as Action[], event.issueId),
        )
        await this.record(rule.id, event, 'ok', Date.now() - began, { applied })
      } catch (e) {
        await this.record(rule.id, event, 'failed', Date.now() - began, { error: String(e) })
        this.logger.warn(`규칙 «${rule.name}» 실패: ${String(e)}`)
      }
    }
  }

  /** 조건 전부를 만족해야 돈다. 조건이 없으면 늘 돈다 — 트리거만으로 거는 규칙이 있다. */
  private matches(conds: Cond[], issue: Record<string, unknown>): boolean {
    if (!Array.isArray(conds) || conds.length === 0) return true
    return conds.every((c) => {
      if (!c || typeof c.field !== 'string') return true
      const actual = issue[c.field] ?? null
      const want = c.value ?? null
      return (c.op ?? 'eq') === 'ne' ? actual !== want : actual === want
    })
  }

  /**
   * 액션을 수행한다.
   *
   * **이슈의 칸을 바꾸는 것과 코멘트를 다는 것까지만** 한다. 상태 전이는 전이 검증·
   * 후처리를 지나야 하는데 그건 `transition.service` 의 일이고, 여기서 흉내 내면
   * 검증을 건너뛴 이동이 생긴다 — 그런 이동은 보드를 못 믿게 만든다. 전이 액션은
   * 실행기가 생길 때까지 «아직 못 함» 으로 남긴다.
   */
  private async apply(ruleId: string, ruleName: string, actions: Action[], issueId: string): Promise<string[]> {
    const done: string[] = []
    const label = `자동화 규칙 «${ruleName}»`

    for (const a of actions) {
      if (!a || typeof a.kind !== 'string') continue

      if (a.kind === 'set_field') {
        const field = String(a.field ?? '')
        if (!ALLOWED_FIELDS.has(field)) { done.push(`건너뜀 — 못 바꾸는 칸: ${field}`); continue }
        const before = await this.prisma.issue.findUnique({ where: { id: issueId } })
        await this.prisma.issue.update({
          where: { id: issueId },
          data: { [field]: a.value ?? null, version: { increment: 1 } } as never,
        })
        await this.prisma.activity.create({
          data: {
            id: ulid(), issueId, actorKind: 'automation', actorLabel: label,
            field, before: (before as never)?.[field] ?? null, after: (a.value ?? null) as never,
            refRuleId: ruleId,
          },
        })
        done.push(`${field} 를 바꿨습니다`)
        continue
      }

      if (a.kind === 'comment') {
        const body = String(a.body ?? '').trim()
        if (!body) { done.push('건너뜀 — 코멘트 본문이 비었습니다'); continue }
        const c = await this.prisma.comment.create({
          data: { id: ulid(), issueId, authorId: SYSTEM_AUTHOR, body: `${body}\n\n— ${label}` },
        })
        await this.prisma.activity.create({
          data: {
            id: ulid(), issueId, actorKind: 'automation', actorLabel: label,
            field: 'comment', after: { commentId: c.id } as never, refRuleId: ruleId,
          },
        })
        done.push('코멘트를 남겼습니다')
        continue
      }

      done.push(`건너뜀 — 아직 못 하는 액션: ${a.kind}`)
    }
    return done
  }

  private async record(
    ruleId: string, event: RuleEvent, result: string, durationMs: number, detail: unknown,
  ): Promise<void> {
    await this.prisma.ruleExecution.create({
      data: {
        id: ulid(), ruleId, triggerIssueId: event.issueId, result, durationMs,
        detail: detail as never,
      },
    })
  }
}

/** 규칙이 바꿔도 되는 칸. 목록에 없는 것은 안 바꾼다 — `id`·`key`·`version` 을 여는 순간 끝난다. */
const ALLOWED_FIELDS = new Set(['assigneeId', 'priority', 'size', 'epicId', 'sprintId', 'dueOn'])

/**
 * 규칙이 단 코멘트의 작성자.
 *
 * 사람 계정으로 달면 그 사람이 쓴 글이 된다. 규칙에는 계정이 없으므로 빈 문자열을
 * 쓰고, **본문 끝의 «자동화 규칙 «이름»» 한 줄이 출처를 진다** — 활동 이력에도
 * `automation` 으로 따로 남는다.
 */
const SYSTEM_AUTHOR = ''
