import { Injectable, NotFoundException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'

/**
 * 운영 스킴·자동화 서비스 — T-B1~T-B4(R-73~R-80).
 * 권한 스킴 · 알림 스킴 · 자동화(루프 차단·시험) · 실행 이력.
 */
@Injectable()
export class OperationService {
  constructor(private readonly prisma: PrismaService) {}

  // ===== 권한 스킴 (T-B1) =====

  /** `GET /api/projects/:id/permission-scheme` — 권한 스킴 */
  async getPermissionScheme(projectId: string) {
    let scheme = await this.prisma.permissionScheme.findUnique({ where: { projectId } })
    if (!scheme) {
      // 기본값 생성
      scheme = await this.prisma.permissionScheme.create({
        data: {
          id: ulid(),
          projectId,
          grants: {
            admin: ['*'],
            lead: ['issue.create', 'issue.edit', 'issue.transition', 'issue.delete', 'doc.approve', 'workflow.edit', 'release.manage'],
            member: ['issue.create', 'issue.edit', 'issue.transition', 'comment.create'],
          } as any,
        },
      })
    }
    return scheme
  }

  /** `PUT /api/projects/:id/permission-scheme` — 권한 스킴 저장 */
  async putPermissionScheme(projectId: string, rules: Record<string, string[]>) {
    const existing = await this.prisma.permissionScheme.findUnique({ where: { projectId } })
    if (existing) {
      return this.prisma.permissionScheme.update({ where: { projectId }, data: { grants: rules as any } })
    }
    return this.prisma.permissionScheme.create({
      data: { id: ulid(), projectId, grants: rules as any },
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
  async putNotificationScheme(projectId: string, rules: Record<string, string[]>) {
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

  /** `POST /api/projects/:id/rules` — 자동화 규칙 생성 (AI 초안은 enabled=false) */
  async createRule(projectId: string, body: { name: string; trigger: unknown; condition?: unknown[]; actions?: unknown[]; enabled?: boolean; draftRunId?: string }) {
    return this.prisma.rule.create({
      data: {
        id: ulid(),
        projectId,
        name: body.name,
        trigger: body.trigger as any,
        condition: (body.condition ?? []) as any,
        actions: (body.actions ?? []) as any,
        enabled: body.enabled ?? false, // AI 초안은 비활성
        draftRunId: body.draftRunId,
      },
    })
  }

  /** `PATCH /api/projects/:id/rules/:ruleId` — 자동화 규칙 수정 */
  async updateRule(_projectId: string, ruleId: string, body: { name?: string; enabled?: boolean; trigger?: unknown; condition?: unknown[]; actions?: unknown[] }) {
    const data: any = {}
    if (body.name !== undefined) data.name = body.name
    if (body.enabled !== undefined) data.enabled = body.enabled
    if (body.trigger !== undefined) data.trigger = body.trigger
    if (body.condition !== undefined) data.condition = body.condition
    if (body.actions !== undefined) data.actions = body.actions
    return this.prisma.rule.update({ where: { id: ruleId }, data })
  }

  /** `DELETE /api/projects/:id/rules/:ruleId` — 자동화 규칙 삭제 */
  async removeRule(_projectId: string, ruleId: string) {
    await this.prisma.rule.delete({ where: { id: ruleId } })
    return { id: ruleId }
  }

  /** `POST /api/rules/:id/dry-run` — 자동화 시험 (영향만 반환, 실행 안 함) */
  async dryRunRule(ruleId: string) {
    const rule = await this.prisma.rule.findUnique({ where: { id: ruleId } })
    if (!rule) throw new NotFoundException({ code: 'target_gone', message: '규칙을 찾을 수 없습니다.' })

    // 시험 실행 — **실제로 바꾸지 않는다.** 영향만 계산한다.
    // 건수만 주면 「7건」이 무엇인지 알 수 없어 켜기가 무섭다. 어느 이슈인지 보여 준다.
    const trigger = rule.trigger as any
    const where = { projectId: rule.projectId, archived: false, ...(trigger.filter ?? {}) }
    const [affectedCount, sample] = await Promise.all([
      this.prisma.issue.count({ where: where as any }),
      this.prisma.issue.findMany({
        where: where as any,
        select: { id: true, key: true, title: true },
        orderBy: { key: 'asc' },
        take: 5,
      }),
    ])

    return {
      dryRun: true,
      affectedCount,
      sample,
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
