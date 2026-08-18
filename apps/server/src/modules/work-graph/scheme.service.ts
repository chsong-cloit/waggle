import { Injectable } from '@nestjs/common'
import type {
  NotificationRule,
  NotificationScheme,
  Permission,
  PermissionScheme,
  Principal,
  UpdateNotificationScheme,
  UpdatePermissionScheme,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { ProjectService } from './project.service.js'

/**
 * 권한·알림 스킴 (FR-36) — 프로젝트별 역할→권한 매핑과 이벤트→수신자 매핑.
 *
 * 권한 스킴은 역할(owner/admin/member/viewer)별 허용 권한을 정의한다.
 * 알림 스킴은 도메인 이벤트 발생 시 누가 노티를 받을지 규칙으로 정의한다.
 * 두 스킴 모두 프로젝트당 1개이며, 설정 행이 없으면 기본값을 돌린다.
 */
@Injectable()
export class SchemeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
  ) {}

  /* ── 권한 스킴 ─────────────────────────────────────────── */

  /** 권한 스킴 기본값 — 설정 행이 없을 때 돌린다. */
  private defaultPermissionScheme(projectId: string): PermissionScheme {
    return {
      projectId,
      rolePermissions: {
        owner: [
          'project_admin',
          'project_write',
          'board_edit',
          'item_create',
          'item_edit',
          'item_delete',
          'item_transition',
          'sprint_manage',
          'release_manage',
          'automation_manage',
          'workflow_edit',
          'report_view',
        ] as Permission[],
        admin: [
          'project_write',
          'board_edit',
          'item_create',
          'item_edit',
          'item_delete',
          'item_transition',
          'sprint_manage',
          'release_manage',
          'automation_manage',
          'report_view',
        ] as Permission[],
        member: [
          'item_create',
          'item_edit',
          'item_transition',
          'report_view',
        ] as Permission[],
        viewer: ['report_view'] as Permission[],
      },
      updatedAt: new Date().toISOString(),
    }
  }

  /** 권한 스킴 조회. */
  async getPermissionScheme(projectId: string, viewer: Principal): Promise<PermissionScheme> {
    await this.projects.assertMember(projectId, viewer.id)
    const row = await this.prisma.permissionScheme.findUnique({ where: { projectId } })
    return row ? this.toPermissionDto(row) : this.defaultPermissionScheme(projectId)
  }

  /** 권한 스킴 갱신 — upsert. */
  async updatePermissionScheme(
    projectId: string,
    input: UpdatePermissionScheme,
    actor: Principal,
  ): Promise<PermissionScheme> {
    await this.projects.assertMember(projectId, actor.id)
    const row = await this.prisma.permissionScheme.upsert({
      where: { projectId },
      create: {
        projectId,
        rolePermissions: input.rolePermissions as never,
      },
      update: {
        rolePermissions: input.rolePermissions as never,
      },
    })
    return this.toPermissionDto(row)
  }

  /* ── 알림 스킴 ─────────────────────────────────────────── */

  /** 알림 스킴 기본값 — 설정 행이 없을 때 돌린다. */
  private defaultNotificationScheme(projectId: string): NotificationScheme {
    return {
      projectId,
      rules: [
        { event: 'item_assigned', recipientType: 'assignee', recipientId: null },
        { event: 'item_mentioned', recipientType: 'custom', recipientId: null },
        { event: 'item_commented', recipientType: 'watchers', recipientId: null },
        { event: 'approval_requested', recipientType: 'custom', recipientId: null },
      ] as NotificationRule[],
      updatedAt: new Date().toISOString(),
    }
  }

  /** 알림 스킴 조회. */
  async getNotificationScheme(projectId: string, viewer: Principal): Promise<NotificationScheme> {
    await this.projects.assertMember(projectId, viewer.id)
    const row = await this.prisma.notificationScheme.findUnique({ where: { projectId } })
    return row ? this.toNotificationDto(row) : this.defaultNotificationScheme(projectId)
  }

  /** 알림 스킴 갱신 — upsert. */
  async updateNotificationScheme(
    projectId: string,
    input: UpdateNotificationScheme,
    actor: Principal,
  ): Promise<NotificationScheme> {
    await this.projects.assertMember(projectId, actor.id)
    const row = await this.prisma.notificationScheme.upsert({
      where: { projectId },
      create: {
        projectId,
        rules: input.rules as never,
      },
      update: {
        rules: input.rules as never,
      },
    })
    return this.toNotificationDto(row)
  }

  /* ── 매핑 ──────────────────────────────────────────────── */

  /** Prisma 행 → PermissionScheme 타입 변환. */
  private toPermissionDto(row: {
    projectId: string
    rolePermissions: unknown
    updatedAt: Date
  }): PermissionScheme {
    return {
      projectId: row.projectId,
      rolePermissions: row.rolePermissions as PermissionScheme['rolePermissions'],
      updatedAt: row.updatedAt.toISOString(),
    }
  }

  /** Prisma 행 → NotificationScheme 타입 변환. */
  private toNotificationDto(row: {
    projectId: string
    rules: unknown
    updatedAt: Date
  }): NotificationScheme {
    return {
      projectId: row.projectId,
      rules: row.rules as NotificationRule[],
      updatedAt: row.updatedAt.toISOString(),
    }
  }
}
