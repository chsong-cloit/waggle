import { Injectable } from '@nestjs/common'
import { ulid } from 'ulid'
import type {
  AutomationActionType,
  AutomationExecution,
  AutomationRule,
  CreateAutomationRule,
  Principal,
  QueryCondition,
  TriggerType,
  UpdateAutomationRule,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { ProjectService } from './project.service.js'

/**
 * 자동화 규칙 (FR-34) — 트리거·조건·액션.
 *
 * 규칙은 프로젝트 단위로 관리되며, 트리거 이벤트가 발화하면 잡 레일(FR-16)을 타고
 * 실행된다. 권한 게이트(FR-22)를 통과한 액션만 수행한다.
 * 현재 트리거 발화는 이벤트 수신 시 실행 이력(pending)을 큐에 적재하는 임시 구현이다.
 */
@Injectable()
export class AutomationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
  ) {}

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

  /* ── 트리거 발화 (임시: 큐 적재) ───────────────────────── */

  /**
   * 트리거 발화 — 지정한 트리거 타입에 매칭되는 활성 규칙을 찾아
   * 실행 이력(pending)을 큐에 적재한다.
   *
   * 임시 구현: 실제 액션 실행은 잡 레일(FR-16) 워커가 담당한다.
   * 여기서는 매칭되는 규칙을 찾아 pending 상태의 실행 레코드만 만든다.
   *
   * @param projectId  프로젝트 ID
   * @param trigger    트리거 종류
   * @param workItemId 트리거된 워크 아이템 ID (없으면 null)
   */
  async fireTrigger(
    projectId: string,
    trigger: TriggerType,
    workItemId: string | null,
  ): Promise<void> {
    const rules = await this.prisma.automationRule.findMany({
      where: { projectId, trigger, enabled: true },
    })

    for (const rule of rules) {
      await this.prisma.automationExecution.create({
        data: {
          id: ulid(),
          ruleId: rule.id,
          projectId,
          workItemId,
          state: 'pending',
          gatePassed: false,
        },
      })
    }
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
