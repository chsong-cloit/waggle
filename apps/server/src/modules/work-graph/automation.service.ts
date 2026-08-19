import { Injectable, Logger, type OnModuleInit } from '@nestjs/common'
import { ulid } from 'ulid'
import { AutomationActionType, QueryCondition, TriggerType } from '@waggle/contracts'
import type {
  AutomationExecution,
  AutomationRule,
  AutomationRuleDraft,
  DomainEventName,
  DraftAutomationRule,
  CreateAutomationRule,
  Principal,
  QueryOperator,
  UpdateAutomationRule,
  WorkItemStatus,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { EventBus, type DomainEventEnvelope } from '../../events/event-bus.js'
import { LlmGateway } from '../llm-gateway/llm-gateway.module.js'
import { ProjectService } from './project.service.js'
import { WorkflowService } from './workflow.service.js'

/** 자연어 → 규칙 초안 시스템 프롬프트 — 닫힌 어휘를 모델에 명시해 파싱 가능한 JSON 을 받는다. */
const NL_RULE_SYSTEM_PROMPT = [
  '너는 프로젝트 자동화 규칙 설계기다. 사용자의 자연어 설명을 자동화 규칙 JSON 하나로 옮긴다.',
  '아래 형태의 JSON 객체 하나만 출력한다 — 설명·코드펜스 없이.',
  '{ "name": string, "trigger": TRIGGER, "conditions": [{ "field": FIELD, "operator": OP, "value": string|number }], "action": ACTION, "actionParams": { ... } }',
  'TRIGGER 는 다음 중 하나: item_created | item_status_changed | item_assigned | sprint_started | sprint_closed',
  'ACTION 은 다음 중 하나: transition | assign | add_label | set_points | send_notification',
  'actionParams 는 액션별로: transition→{"status":"..."}, assign→{"assigneeId":"..."}, add_label→{"label":"..."}, set_points→{"points":"..."}, send_notification→{"message":"..."}',
  'FIELD 는: status | priority | assignee | kind | label | sprint | points',
  'OP 는: eq | neq | in | not_in | contains | gt | lt | gte | lte | is_null | is_not_null',
  '조건이 없으면 conditions 는 빈 배열로 둔다. name 은 규칙을 짧게 요약한 한국어 제목이다.',
].join('\n')

/** 트리거를 발화시키는 워크 그래프 이벤트 → 트리거 종류 매핑 (FR-34). */
const TRIGGER_FOR_EVENT: Partial<Record<DomainEventName, TriggerType>> = {
  'work_item.created': 'item_created',
  'work_item.status_changed': 'item_status_changed',
  'work_item.assigned': 'item_assigned',
  'sprint.started': 'sprint_started',
  'sprint.closed': 'sprint_closed',
}

/** applyAction 이 다루는 워크 아이템의 최소 형태. */
type FiringItem = {
  id: string
  projectId: string
  title: string
  status: string
  kind: string
  priority: string
  assigneeId: string | null
  assignee: string | null
  reporterId: string | null
  points: number | null
  labels: string[]
  sprintId: string | null
  parentId: string | null
  epicId: string | null
}

/**
 * 자동화 규칙 (FR-34) — 트리거·조건·액션.
 *
 * 규칙은 프로젝트 단위로 관리된다. 워크 그래프가 커밋 이후 발행하는 도메인 이벤트를 구독해
 * 트리거를 발화시키고, 규칙 조건(AND)을 워크 아이템에 대조한 뒤 매칭되면 액션을 실행한다.
 *
 * **루프 방지**: 자동화가 일으킨 변경은 도메인 이벤트에 `automationRuleId` 를 실어 발행하고,
 * 이 구독은 그 표식이 있는 이벤트를 무시한다 — 자동화 액션은 다른 규칙을 다시 발화시키지
 * 않는다(사람의 행동만 자동화의 시작점이다). 이것이 규칙 간 핑퐁을 원천에서 막는다.
 *
 * 다루는 액션은 전부 **우회 불가 액션이 아니다**(전이·배정·라벨·포인트·노티) — 확정
 * 부작용이 없으므로 승인 게이트(AD-13) 없이 바로 실행한다. send_notification 은 notify 로의
 * 직접 쓰기를 피해(AD-1) 이벤트를 발행하고 notify 가 노티를 만든다.
 */
@Injectable()
export class AutomationService implements OnModuleInit {
  private readonly logger = new Logger(AutomationService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
    private readonly bus: EventBus,
    private readonly workflow: WorkflowService,
    private readonly llm: LlmGateway,
  ) {}

  onModuleInit(): void {
    for (const name of Object.keys(TRIGGER_FOR_EVENT) as DomainEventName[]) {
      this.bus.on(name, (event) => this.onDomainEvent(event))
    }
  }

  /** 도메인 이벤트 → 트리거 발화. 자동화가 일으킨 이벤트는 무시한다(루프 방지). */
  private async onDomainEvent(event: DomainEventEnvelope): Promise<void> {
    if (event.payload.automationRuleId) return
    if (!event.projectId) return
    const trigger = TRIGGER_FOR_EVENT[event.name]
    if (!trigger) return
    const workItemId = typeof event.payload.workItemId === 'string' ? event.payload.workItemId : null
    await this.fireTrigger(event.projectId, trigger, workItemId)
  }

  /* ── 규칙 CRUD ─────────────────────────────────────────── */

  /** 프로젝트의 자동화 규칙 목록. */
  async list(projectId: string, viewer: Principal): Promise<AutomationRule[]> {
    await this.projects.assertMember(projectId, viewer.id)
    const rows = await this.prisma.automationRule.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
    })
    return rows.map((r) => this.toRuleDto(r))
  }

  /** 자동화 규칙 생성. */
  async create(
    projectId: string,
    input: CreateAutomationRule,
    actor: Principal,
  ): Promise<AutomationRule> {
    await this.projects.assertPermission(projectId, actor.id, 'automation_manage')
    const row = await this.prisma.automationRule.create({
      data: {
        id: ulid(),
        projectId,
        name: input.name,
        trigger: input.trigger,
        conditions: input.conditions as never,
        action: input.action,
        actionParams: input.actionParams as never,
        enabled: input.enabled,
        draft: false,
        createdBy: actor.id,
      },
    })
    return this.toRuleDto(row)
  }

  /**
   * 자연어 → 규칙 초안 (FR-34, AI 제안).
   *
   * 초안은 **저장하지 않는다** — 사용자가 폼에서 검토·확정해야 규칙이 된다(근거 없는 AI
   * 산출물이 정본에 바로 들어가지 않는다, AD-14 정신). 모델 출력을 규칙으로 파싱하지 못하면
   * `rule` 을 null 로 두고 원문(`raw`)을 함께 돌려준다.
   */
  async draftFromNL(
    projectId: string,
    input: DraftAutomationRule,
    actor: Principal,
  ): Promise<{ rule: AutomationRuleDraft | null; raw: string }> {
    await this.projects.assertPermission(projectId, actor.id, 'automation_manage')
    const result = await this.llm.chat({
      priorityClass: 'interactive',
      projectId,
      messages: [
        { role: 'system', content: NL_RULE_SYSTEM_PROMPT },
        { role: 'user', content: input.description },
      ],
    })
    const raw = result.content?.trim() ?? ''
    return { rule: this.parseRuleDraft(raw), raw }
  }

  /** 모델 출력에서 첫 JSON 객체를 뽑아 닫힌 어휘로 검증한다. 어긋나면 null. */
  private parseRuleDraft(raw: string): AutomationRuleDraft | null {
    const match = raw.match(/\{[\s\S]*\}/)
    if (!match) return null
    let parsed: unknown
    try {
      parsed = JSON.parse(match[0])
    } catch {
      return null
    }
    if (!parsed || typeof parsed !== 'object') return null
    const o = parsed as Record<string, unknown>
    const trigger = TriggerType.safeParse(o.trigger)
    const action = AutomationActionType.safeParse(o.action)
    if (!trigger.success || !action.success) return null
    const conditions = Array.isArray(o.conditions)
      ? o.conditions
          .map((c) => QueryCondition.safeParse(c))
          .filter((r): r is { success: true; data: QueryCondition } => r.success)
          .map((r) => r.data)
      : []
    const actionParams =
      o.actionParams && typeof o.actionParams === 'object' && !Array.isArray(o.actionParams)
        ? Object.fromEntries(
            Object.entries(o.actionParams as Record<string, unknown>)
              .filter(([, v]) => typeof v === 'string')
              .map(([k, v]) => [k, v as string]),
          )
        : {}
    const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim() : '자동화 규칙'
    return { name, trigger: trigger.data, conditions, action: action.data, actionParams }
  }

  /** 자동화 규칙 갱신 — 부분 갱신. 활성화 토글 포함. */
  async update(
    ruleId: string,
    input: UpdateAutomationRule,
    actor: Principal,
  ): Promise<AutomationRule> {
    const row = await this.prisma.automationRule.findUniqueOrThrow({
      where: { id: ruleId },
    })
    await this.projects.assertPermission(row.projectId, actor.id, 'automation_manage')

    const updated = await this.prisma.automationRule.update({
      where: { id: ruleId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.trigger !== undefined ? { trigger: input.trigger } : {}),
        ...(input.conditions !== undefined ? { conditions: input.conditions as never } : {}),
        ...(input.action !== undefined ? { action: input.action } : {}),
        ...(input.actionParams !== undefined ? { actionParams: input.actionParams as never } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.draft !== undefined ? { draft: input.draft } : {}),
      },
    })
    return this.toRuleDto(updated)
  }

  /* ── 실행 이력 ──────────────────────────────────────────── */

  /** 규칙별 실행 이력 조회. */
  async listExecutions(
    ruleId: string,
    viewer: Principal,
  ): Promise<AutomationExecution[]> {
    const rule = await this.prisma.automationRule.findUniqueOrThrow({
      where: { id: ruleId },
    })
    await this.projects.assertMember(rule.projectId, viewer.id)

    const rows = await this.prisma.automationExecution.findMany({
      where: { ruleId },
      orderBy: { createdAt: 'desc' },
    })
    return rows.map((r) => this.toExecutionDto(r))
  }

  /* ── 트리거 발화 ───────────────────────────────────────── */

  /**
   * 트리거 발화 — 트리거에 매칭되는 활성 규칙을 찾아 조건을 대조하고 액션을 실행한다.
   *
   * 매칭된 규칙마다 실행 레코드를 남긴다(done/failed + 결과). 조건이 안 맞으면 실행 자체를
   * 만들지 않는다 — 실행 이력은 "실제로 무언가 한" 기록이어야 한다.
   */
  async fireTrigger(
    projectId: string,
    trigger: TriggerType,
    workItemId: string | null,
  ): Promise<void> {
    const rules = await this.prisma.automationRule.findMany({
      where: { projectId, trigger, enabled: true, draft: false },
    })
    if (rules.length === 0) return

    const item = workItemId ? await this.loadItem(workItemId) : null

    for (const rule of rules) {
      const conditions = (rule.conditions as QueryCondition[]) ?? []
      // 아이템 없는 트리거(스프린트)에 아이템 조건이 걸려 있으면 매칭 실패로 본다.
      const matched = item ? this.matchesConditions(item, conditions) : conditions.length === 0
      if (!matched) continue

      const exec = await this.prisma.automationExecution.create({
        data: { id: ulid(), ruleId: rule.id, projectId, workItemId, state: 'running', gatePassed: true },
      })
      try {
        const outcome = item
          ? await this.applyAction(rule, item)
          : { ok: true, result: '아이템 없는 트리거 — 액션 생략' }
        await this.prisma.automationExecution.update({
          where: { id: exec.id },
          data: {
            state: outcome.ok ? 'done' : 'failed',
            result: outcome.result,
            completedAt: new Date(),
          },
        })
      } catch (e) {
        this.logger.error({ err: e, ruleId: rule.id }, '자동화 액션 실패')
        await this.prisma.automationExecution.update({
          where: { id: exec.id },
          data: { state: 'failed', result: String((e as Error).message ?? e), completedAt: new Date() },
        })
      }
    }
  }

  private async loadItem(id: string): Promise<FiringItem | null> {
    return this.prisma.workItem.findUnique({
      where: { id },
      select: {
        id: true,
        projectId: true,
        title: true,
        status: true,
        kind: true,
        priority: true,
        assigneeId: true,
        assignee: true,
        reporterId: true,
        points: true,
        labels: true,
        sprintId: true,
        parentId: true,
        epicId: true,
      },
    })
  }

  /** 조건(AND) 전부 만족하는가. */
  private matchesConditions(item: FiringItem, conditions: QueryCondition[]): boolean {
    return conditions.every((c) => this.evalCondition(this.fieldValue(item, c.field), c.operator, c.value))
  }

  private fieldValue(item: FiringItem, field: string): unknown {
    switch (field) {
      case 'status':
        return item.status
      case 'priority':
        return item.priority
      case 'assignee':
        return item.assigneeId
      case 'kind':
        return item.kind
      case 'label':
        return item.labels
      case 'sprint':
        return item.sprintId
      case 'points':
        return item.points
      case 'parentId':
        return item.parentId
      case 'epicId':
        return item.epicId
      default:
        // createdAt/updatedAt 는 트리거 시점 조건으로 의미가 옅어 지원하지 않는다.
        return null
    }
  }

  private evalCondition(actual: unknown, op: QueryOperator, value: unknown): boolean {
    const arr = Array.isArray(value) ? value : null
    const empty = actual === null || actual === undefined || (Array.isArray(actual) && actual.length === 0)
    switch (op) {
      case 'eq':
        return Array.isArray(actual) ? actual.includes(value) : actual === value
      case 'neq':
        return Array.isArray(actual) ? !actual.includes(value) : actual !== value
      case 'in':
        return arr ? (Array.isArray(actual) ? actual.some((a) => arr.includes(a)) : arr.includes(actual as string)) : false
      case 'not_in':
        return arr ? !(Array.isArray(actual) ? actual.some((a) => arr.includes(a)) : arr.includes(actual as string)) : true
      case 'contains':
        if (Array.isArray(actual)) return actual.includes(value)
        return typeof actual === 'string' && typeof value === 'string' && actual.includes(value)
      case 'gt':
        return typeof actual === 'number' && typeof value === 'number' && actual > value
      case 'lt':
        return typeof actual === 'number' && typeof value === 'number' && actual < value
      case 'gte':
        return typeof actual === 'number' && typeof value === 'number' && actual >= value
      case 'lte':
        return typeof actual === 'number' && typeof value === 'number' && actual <= value
      case 'is_null':
        return empty
      case 'is_not_null':
        return !empty
      default:
        return false
    }
  }

  /**
   * 액션 실행 — 전부 우회 불가 액션이 아니라 바로 수행한다. 변경 후 도메인 이벤트를
   * `automationRuleId` 표식과 함께 발행한다(notify 는 처리하고 자동화는 무시 → 루프 방지).
   */
  private async applyAction(
    rule: { id: string; action: string; actionParams: unknown },
    item: FiringItem,
  ): Promise<{ ok: boolean; result: string }> {
    const params = (rule.actionParams as Record<string, string>) ?? {}
    const action = rule.action as AutomationActionType
    switch (action) {
      case 'transition': {
        const status = params.status
        if (!status) return { ok: false, result: 'status 파라미터가 없습니다' }
        if (status === item.status) return { ok: true, result: `이미 ${status}` }
        try {
          await this.workflow.validateTransition(
            item.projectId,
            item.status as WorkItemStatus,
            status as WorkItemStatus,
            item,
          )
        } catch (e) {
          return { ok: false, result: `전이 불가: ${(e as Error).message}` }
        }
        await this.prisma.workItem.update({ where: { id: item.id }, data: { status } })
        await this.emitItem('work_item.status_changed', item, rule.id, { status })
        return { ok: true, result: `상태 → ${status}` }
      }
      case 'assign': {
        const assigneeId = params.assigneeId
        if (!assigneeId) return { ok: false, result: 'assigneeId 파라미터가 없습니다' }
        await this.prisma.workItem.update({
          where: { id: item.id },
          data: { assigneeId, assignee: params.assignee ?? item.assignee },
        })
        await this.emitItem('work_item.assigned', { ...item, assigneeId }, rule.id, {})
        return { ok: true, result: `담당자 → ${assigneeId}` }
      }
      case 'add_label': {
        const label = params.label
        if (!label) return { ok: false, result: 'label 파라미터가 없습니다' }
        if (item.labels.includes(label)) return { ok: true, result: `이미 라벨 ${label}` }
        await this.prisma.workItem.update({
          where: { id: item.id },
          data: { labels: [...item.labels, label] },
        })
        await this.emitItem('work_item.updated', item, rule.id, {})
        return { ok: true, result: `라벨 +${label}` }
      }
      case 'set_points': {
        const points = Number(params.points)
        if (!Number.isInteger(points) || points < 0) {
          return { ok: false, result: 'points 파라미터가 올바르지 않습니다' }
        }
        await this.prisma.workItem.update({ where: { id: item.id }, data: { points } })
        await this.emitItem('work_item.updated', item, rule.id, {})
        return { ok: true, result: `포인트 → ${points}` }
      }
      case 'send_notification': {
        await this.bus.emit({
          name: 'automation.notify',
          at: new Date(),
          projectId: item.projectId,
          payload: {
            workItemId: item.id,
            title: item.title,
            assigneeId: item.assigneeId,
            message: params.message ?? '',
            automationRuleId: rule.id,
          },
        })
        return { ok: true, result: '노티 발송' }
      }
      default:
        return { ok: false, result: `알 수 없는 액션: ${action}` }
    }
  }

  /** 자동화 변경 이벤트 발행 — actorId 없음(사람 행위자 없음), automationRuleId 표식으로 재발화 차단. */
  private async emitItem(
    name: DomainEventName,
    item: FiringItem,
    ruleId: string,
    extra: Record<string, unknown>,
  ): Promise<void> {
    await this.bus.emit({
      name,
      at: new Date(),
      projectId: item.projectId,
      payload: {
        workItemId: item.id,
        title: item.title,
        assigneeId: item.assigneeId,
        reporterId: item.reporterId,
        automationRuleId: ruleId,
        ...extra,
      },
    })
  }

  /* ── 매핑 ──────────────────────────────────────────────── */

  /** Prisma 행 → AutomationRule 타입 변환. */
  private toRuleDto(row: {
    id: string
    projectId: string
    name: string
    trigger: string
    conditions: unknown
    action: string
    actionParams: unknown
    enabled: boolean
    draft: boolean
    createdBy: string
    createdAt: Date
    updatedAt: Date
  }): AutomationRule {
    return {
      id: row.id,
      projectId: row.projectId,
      name: row.name,
      trigger: row.trigger as TriggerType,
      conditions: row.conditions as QueryCondition[],
      action: row.action as AutomationActionType,
      actionParams: row.actionParams as Record<string, string>,
      enabled: row.enabled,
      draft: row.draft,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }
  }

  /** Prisma 행 → AutomationExecution 타입 변환. */
  private toExecutionDto(row: {
    id: string
    ruleId: string
    projectId: string
    workItemId: string | null
    state: string
    result: string | null
    gatePassed: boolean
    createdAt: Date
    completedAt: Date | null
  }): AutomationExecution {
    return {
      id: row.id,
      ruleId: row.ruleId,
      projectId: row.projectId,
      workItemId: row.workItemId,
      state: row.state as AutomationExecution['state'],
      result: row.result,
      gatePassed: row.gatePassed,
      createdAt: row.createdAt.toISOString(),
      completedAt: row.completedAt?.toISOString() ?? null,
    }
  }
}
