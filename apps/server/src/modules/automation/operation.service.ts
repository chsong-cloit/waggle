import { ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import {
  DEFAULT_NOTIFICATION_ROUTES,
  RULE_CONDITION_FIELDS,
  StoredRule,
  describeRuleIssues,
  normalizeNotificationRoutes,
  normalizePermissionGrants,
  ruleConditionsHold,
  sameNotificationRoutes,
  type PermissionGrants,
  type RuleInput,
  type RulePatch,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { AuditService } from '../safety/audit.service.js'

/**
 * 운영 스킴·자동화 서비스 — T-B1~T-B4(R-73~R-80).
 * 권한 스킴 · 알림 스킴 · 자동화(루프 차단·시험) · 실행 이력.
 *
 * **바꾸는 것은 팀장·관리자만.** 역할은 컨트롤러가 매 요청 DB 에서 읽어 넘긴다.
 */
@Injectable()
export class OperationService {
  constructor(
    private readonly prisma: PrismaService,
    /**
     * 스킴 저장·규칙 만들기·고치기·지우기는 같은 트랜잭션에 기록한다(A-7). 컨트롤러가 역할만 넘기는
     * 자리(스킴 저장·규칙 삭제)의 행위자는 기록부가 요청의 로그인 사용자로 채운다.
     */
    private readonly audit: AuditService,
  ) {}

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
    return this.prisma.$transaction(async (tx) => {
      const saved = await tx.permissionScheme.upsert({
        where: { projectId },
        create: { id: ulid(), projectId, grants: grants as never },
        update: { grants: grants as never, version: { increment: 1 } },
      })
      // 보낸 행위만 남긴다 — «누가 무엇을 누구에게 열었나» 가 요점이고, 표 전체는 스킴 행에 있다.
      await this.audit.record({
        action: 'permission_scheme.saved', actorKind: 'human',
        targetKind: 'project', targetId: projectId,
        detail: { rules, version: saved.version },
      }, tx)
      return saved
    })
  }

  // ===== 알림 스킴 (T-B2) =====

  /**
   * `GET /api/projects/:id/notification-scheme` — 알림 스킴.
   *
   * 이벤트 이름은 contracts 한 벌(`NOTIFICATION_EVENTS`)이다. 옛 이름(`assigned` · `comment_added` …)으로
   * 저장된 행은 **읽는 김에 고쳐 적는다** — 권한 스킴과 같은 방식이다. 고쳐 적지 않으면 표는 맞게 보여도
   * 같은 행을 읽는 다른 자리(`/me/notifications`)가 옛 이름을 계속 본다.
   * 스킴이 없으면 «새 프로젝트» 와 같은 기본 표(`DEFAULT_NOTIFICATION_ROUTES`)로 만든다.
   */
  async getNotificationScheme(projectId: string) {
    await this.mustHaveProject(projectId)
    let scheme = await this.prisma.notificationScheme.findUnique({ where: { projectId } })
    if (!scheme) {
      scheme = await this.prisma.notificationScheme.create({
        data: { id: ulid(), projectId, routes: normalizeNotificationRoutes(DEFAULT_NOTIFICATION_ROUTES) as never },
      })
    }
    const routes = normalizeNotificationRoutes(scheme.routes)
    if (sameNotificationRoutes(routes, scheme.routes)) return scheme
    return this.prisma.notificationScheme.update({ where: { projectId }, data: { routes: routes as never } })
  }

  /**
   * `POST /api/projects/:id/notification-scheme` — 알림 스킴 저장.
   *
   * 받은 표를 **같은 함수로 접어서** 적는다 — 모르는 이벤트·모르는 받는 사람은 남지 않고, 옛 이름은
   * 지금 이름으로 옮겨진다. 읽는 쪽과 적는 쪽이 다른 기준이면 그 차이는 화면에서 안 보인다.
   */
  async putNotificationScheme(projectId: string, role: string, rules: Record<string, string[]>) {
    this.guard(role)
    await this.mustHaveProject(projectId)
    const routes = normalizeNotificationRoutes(rules)
    const existing = await this.prisma.notificationScheme.findUnique({ where: { projectId } })
    return this.prisma.$transaction(async (tx) => {
      const saved = existing
        ? await tx.notificationScheme.update({ where: { projectId }, data: { routes: routes as never } })
        : await tx.notificationScheme.create({ data: { id: ulid(), projectId, routes: routes as never } })
      await this.audit.record({
        action: 'notification_scheme.saved', actorKind: 'human',
        targetKind: 'project', targetId: projectId,
        detail: { routes },
      }, tx)
      return saved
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
    return this.prisma.$transaction(async (tx) => {
      const rule = await tx.rule.create({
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
      await this.audit.record({
        action: 'rule.created', actorKind: 'human', actorId: userId,
        targetKind: 'rule', targetId: rule.id,
        detail: { projectId, ...ruleShape(rule), ...(body.draftRunId ? { draftRunId: body.draftRunId } : {}) },
      }, tx)
      return rule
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

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.rule.update({ where: { id: rule.id }, data: data as never })
      // 켜고 끈 것이 제일 무겁다 — 켜는 순간부터 이 규칙이 남의 이슈를 바꾼다.
      await this.audit.record({
        action: 'rule.updated', actorKind: 'human', actorId: userId,
        targetKind: 'rule', targetId: rule.id,
        detail: { projectId, changed: Object.keys(body).filter((k) => body[k as keyof RulePatch] !== undefined), ...ruleShape(updated) },
      }, tx)
      return updated
    })
  }

  /** `DELETE /api/projects/:id/rules/:ruleId` — 자동화 규칙 삭제 */
  async removeRule(projectId: string, ruleId: string, role: string) {
    this.guard(role)
    // 다른 프로젝트의 규칙 id 로는 지우지 못한다 — 경로의 프로젝트가 범위다.
    const rule = await this.prisma.rule.findFirst({ where: { id: ruleId, projectId } })
    if (!rule) throw new NotFoundException({ code: 'target_gone', message: '규칙을 찾을 수 없습니다.' })
    await this.prisma.$transaction(async (tx) => {
      await tx.rule.delete({ where: { id: rule.id } })
      await this.audit.record({
        action: 'rule.deleted', actorKind: 'human',
        targetKind: 'rule', targetId: rule.id, detail: { projectId, ...ruleShape(rule) },
      }, tx)
    })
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

/** 감사 기록에 남길 규칙의 모양 — 무엇에 반응해 무엇을 하는 규칙이었나. */
function ruleShape(r: { name: string; enabled: boolean; trigger: unknown; actions: unknown }): Record<string, unknown> {
  return {
    name: r.name,
    enabled: r.enabled,
    trigger: (r.trigger as { kind?: unknown } | null)?.kind ?? null,
    actions: Array.isArray(r.actions) ? r.actions.map((a) => (a as { kind?: unknown } | null)?.kind ?? null) : [],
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
