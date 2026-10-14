import { ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import {
  RULE_CONDITION_FIELDS,
  StoredRule,
  describeRuleIssues,
  normalizePermissionGrants,
  ruleConditionsHold,
  type PermissionGrants,
  type RuleInput,
  type RulePatch,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'

/**
 * 운영 스킴·자동화 서비스 — T-B1~T-B4(R-73~R-80).
 * 권한 스킴 · 알림 스킴 · 자동화(루프 차단·시험) · 실행 이력.
 *
 * **바꾸는 것은 팀장·관리자만.** 역할은 컨트롤러가 매 요청 DB 에서 읽어 넘긴다.
 */
@Injectable()
export class OperationService {
  constructor(private readonly prisma: PrismaService) {}

  /** 설정을 바꾸는 쓰기의 문지기 — 팀원은 읽기만 한다. */
  private guard(role: string): void {
    if (role !== 'admin' && role !== 'lead') {
      throw new ForbiddenException({ code: 'forbidden', message: '팀장 또는 관리자만 바꿀 수 있습니다.' })
    }
  }

  private async mustHaveProject(projectId: string): Promise<void> {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true } })
    if (!project) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
  }

  // ===== 권한 스킴 (T-B1) =====

  /**
   * `GET /api/projects/:id/permission-scheme` — 권한 스킴.
   *
   * 표는 **행위 → 역할** 한 모양으로 내려간다(`normalizePermissionGrants`). 옛 모양
   * (역할 → 행위)으로 저장된 행은 읽는 김에 고쳐 적는다 — `/me` 투영이 같은 행을 읽는다.
   */
  async getPermissionScheme(projectId: string) {
    await this.mustHaveProject(projectId)
    const scheme = await this.prisma.permissionScheme.upsert({
      where: { projectId },
      create: { id: ulid(), projectId, grants: normalizePermissionGrants({}) as never },
      update: {},
    })
    const grants = normalizePermissionGrants(scheme.grants)
    if (sameGrants(grants, scheme.grants)) return scheme
    return this.prisma.permissionScheme.update({ where: { projectId }, data: { grants: grants as never } })
  }

  /**
   * `POST /api/projects/:id/permission-scheme` — 권한 스킴 저장.
   *
   * 보낸 행위만 바꾸고 안 보낸 행위는 그대로 둔다. 관리자는 늘 전 행위를 갖는다.
   */
  async putPermissionScheme(projectId: string, role: string, rules: PermissionGrants) {
    this.guard(role)
    await this.mustHaveProject(projectId)
    const existing = await this.prisma.permissionScheme.findUnique({ where: { projectId } })
    const grants = normalizePermissionGrants({ ...normalizePermissionGrants(existing?.grants ?? {}), ...rules })
    return this.prisma.permissionScheme.upsert({
      where: { projectId },
      create: { id: ulid(), projectId, grants: grants as never },
      update: { grants: grants as never, version: { increment: 1 } },
    })
  }

  // ===== 알림 스킴 (T-B2) =====

  /** `GET /api/projects/:id/notification-scheme` — 알림 스킴 */
  async getNotificationScheme(projectId: string) {
    let scheme = await this.prisma.notificationScheme.findUnique({ where: { projectId } })
    if (!scheme) {
      scheme = await this.prisma.notificationScheme.create({
        data: {
          id: ulid(),
          projectId,
          routes: {
            'issue.assigned': ['assignee'],
            'issue.transitioned': ['assignee', 'reporter', 'watchers'],
            'issue.commented': ['assignee', 'reporter', 'watchers'],
            'doc.promoted': ['lead', 'admin'],
          } as any,
        },
      })
    }
    return scheme
  }

  /** `PUT /api/projects/:id/notification-scheme` — 알림 스킴 저장 */
  async putNotificationScheme(projectId: string, role: string, rules: Record<string, string[]>) {
    this.guard(role)
    const existing = await this.prisma.notificationScheme.findUnique({ where: { projectId } })
    if (existing) {
      return this.prisma.notificationScheme.update({ where: { projectId }, data: { routes: rules as any } })
    }
    return this.prisma.notificationScheme.create({
      data: { id: ulid(), projectId, routes: rules as any },
    })
  }

  // ===== 자동화 (T-B3) =====

  /** `GET /api/projects/:id/rules` — 자동화 규칙 목록 */
  async listRules(projectId: string) {
    return this.prisma.rule.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { executions: true } } },
    })
  }

  /**
   * `POST /api/projects/:id/rules` — 자동화 규칙 생성 (AI 초안은 enabled=false).
   *
   * 모양 검사는 컨트롤러의 `RuleInput` 이 끝냈다 — 못 하는 액션·모르는 칸·틀린 값은
   * 여기까지 오지 않는다. 코멘트 액션에는 **그 문장을 적어 저장한 사람**을 작성자로 붙인다.
   */
  async createRule(projectId: string, userId: string, role: string, body: RuleInput) {
    this.guard(role)
    await this.mustHaveProject(projectId)
    return this.prisma.rule.create({
      data: {
        id: ulid(),
        projectId,
        name: body.name,
        trigger: body.trigger as never,
        condition: body.condition as never,
        actions: withCommentAuthor(body.actions, userId) as never,
        enabled: body.enabled ?? false, // AI 초안은 비활성
        draftRunId: body.draftRunId,
      },
    })
  }

  /**
   * `PATCH /api/projects/:id/rules/:ruleId` — 자동화 규칙 수정.
   *
   * **켜는 순간에 저장된 규칙 전체를 다시 본다.** 저장 검사가 생기기 전에 들어간 규칙은
   * 못 하는 액션을 품고 있을 수 있고, 그걸 켜면 매번 「실패」만 쌓인다. 끄기·삭제는
   * 막지 않는다 — 고장 난 규칙을 치울 길까지 닫으면 안 된다.
   */
  async updateRule(projectId: string, ruleId: string, userId: string, role: string, body: RulePatch) {
    this.guard(role)
    const rule = await this.prisma.rule.findFirst({ where: { id: ruleId, projectId } })
    if (!rule) throw new NotFoundException({ code: 'target_gone', message: '규칙을 찾을 수 없습니다.' })

    const data: Record<string, unknown> = { version: { increment: 1 } }
    if (body.name !== undefined) data.name = body.name
    if (body.enabled !== undefined) data.enabled = body.enabled
    if (body.trigger !== undefined) data.trigger = body.trigger
    if (body.condition !== undefined) data.condition = body.condition
    if (body.actions !== undefined) {
      data.actions = withCommentAuthor(body.actions, userId)
    } else if (hasAuthorlessComment(rule.actions)) {
      // 작성자 없이 저장된 옛 코멘트 액션 — 지금 이 규칙을 만지는 사람이 그 코멘트의 주인이 된다.
      data.actions = withCommentAuthor(rule.actions as Array<Record<string, unknown>>, userId)
    }

    const enabled = body.enabled ?? rule.enabled
    if (enabled) {
      const shape = StoredRule.safeParse({
        trigger: data.trigger ?? rule.trigger,
        condition: data.condition ?? rule.condition,
        actions: data.actions ?? rule.actions,
      })
      if (!shape.success) {
        throw new UnprocessableEntityException({
          code: 'validation_failed',
          message: `이 규칙은 켤 수 없습니다 — ${describeRuleIssues(shape.error)}`,
        })
      }
    }

    return this.prisma.rule.update({ where: { id: rule.id }, data: data as never })
  }

  /** `DELETE /api/projects/:id/rules/:ruleId` — 자동화 규칙 삭제 */
  async removeRule(projectId: string, ruleId: string, role: string) {
    this.guard(role)
    // 다른 프로젝트의 규칙 id 로는 지우지 못한다 — 경로의 프로젝트가 범위다.
    const rule = await this.prisma.rule.findFirst({ where: { id: ruleId, projectId }, select: { id: true } })
    if (!rule) throw new NotFoundException({ code: 'target_gone', message: '규칙을 찾을 수 없습니다.' })
    await this.prisma.rule.delete({ where: { id: rule.id } })
    return { id: ruleId }
  }

  /**
   * `POST /api/rules/:id/dry-run` — 자동화 시험 (영향만 반환, 실행 안 함).
   *
   * **실행기와 같은 판정을 쓴다**(`ruleConditionsHold`). 예전에는 시험만 `trigger.filter`
   * 를 Prisma 조건으로 펼쳤고 실제 실행은 `condition` 을 봤다 — 시험에서 «7건»을 보고
   * 켰는데 실제로는 전혀 다른 이슈가 바뀌었다.
   */
  async dryRunRule(ruleId: string) {
    const rule = await this.prisma.rule.findUnique({ where: { id: ruleId } })
    if (!rule) throw new NotFoundException({ code: 'target_gone', message: '규칙을 찾을 수 없습니다.' })

    const shape = StoredRule.safeParse({ trigger: rule.trigger, condition: rule.condition, actions: rule.actions })
    if (!shape.success) {
      // 켜도 «실패»만 남을 규칙이다 — 영향 건수보다 그 사실이 먼저다.
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: `이 규칙은 돌 수 없습니다 — ${describeRuleIssues(shape.error)}`,
      })
    }

    // 시험 실행 — **실제로 바꾸지 않는다.** 영향만 계산한다.
    // 건수만 주면 「7건」이 무엇인지 알 수 없어 켜기가 무섭다. 어느 이슈인지 보여 준다.
    // 에픽은 세지 않는다 — 생성·전이 트리거가 에픽에서는 발화하지 않는다(에픽은 상태가 없다).
    const issues = await this.prisma.issue.findMany({
      where: { projectId: rule.projectId, archived: false, level: { not: 'epic' } },
      select: {
        id: true, key: true, title: true,
        ...Object.fromEntries(RULE_CONDITION_FIELDS.map((f) => [f, true])),
      },
      orderBy: { key: 'asc' },
    })
    const hit = issues.filter((i) => ruleConditionsHold(shape.data.condition, i as Record<string, unknown>))

    return {
      dryRun: true,
      affectedCount: hit.length,
      sample: hit.slice(0, 5).map((i) => ({ id: i.id, key: i.key, title: i.title })),
      trigger: rule.trigger,
      actions: rule.actions,
    }
  }

  /** `GET /api/rules/:id/executions` — 자동화 실행 이력 */
  async listExecutions(ruleId: string) {
    return this.prisma.ruleExecution.findMany({
      where: { ruleId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    })
  }
}

/** 코멘트 액션에 작성자를 붙인다 — 규칙이 단 코멘트가 «알 수 없음»으로 뜨지 않게. */
function withCommentAuthor<T extends { kind?: unknown }>(actions: readonly T[], userId: string): T[] {
  return actions.map((a) => (a?.kind === 'comment' ? { ...a, authorId: userId } : a))
}

/**
 * 저장된 표가 이미 접힌 모양인가. **키 순서는 보지 않는다** — jsonb 는 키를 제 순서로
 * 다시 늘어놓으므로, 문자열로 비교하면 읽을 때마다 같은 표를 고쳐 쓴다.
 */
function sameGrants(normalized: Record<string, string[]>, stored: unknown): boolean {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return false
  const s = stored as Record<string, unknown>
  const keys = Object.keys(normalized)
  if (Object.keys(s).length !== keys.length) return false
  return keys.every((k) => {
    const v = s[k]
    return Array.isArray(v) && v.length === normalized[k]!.length && v.every((r, i) => r === normalized[k]![i])
  })
}

function hasAuthorlessComment(actions: unknown): boolean {
  return Array.isArray(actions) && actions.some((a) => a?.kind === 'comment' && !a.authorId)
}
