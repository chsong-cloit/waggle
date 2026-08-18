import { Injectable } from '@nestjs/common'
import {
  DEFAULT_NOTIFICATION_RULES,
  DEFAULT_ROLE_PERMISSIONS,
  type NotificationRule,
  type NotificationScheme,
  type PermissionScheme,
  type Principal,
  type UpdateNotificationScheme,
  type UpdatePermissionScheme,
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

  /**
   * 권한 스킴 기본값 — 설정 행이 없을 때 돌린다.
   *
   * 역할→권한 표는 **컨트랙트의 `DEFAULT_ROLE_PERMISSIONS` 단일 출처**를 쓴다. 이전에는
   * 여기와 UI(`use-schemes.ts`)가 각자 표를 들고 있었고 admin 의 `workflow_edit` 에서 이미
   * 어긋나 있었다 — 실제 권한 판정(`ProjectService.effectivePermissions`)도 같은 표를 읽으므로
   * 조회 화면과 판정이 갈리지 않는다.
   */
  private defaultPermissionScheme(projectId: string): PermissionScheme {
    return {
      projectId,
      rolePermissions: DEFAULT_ROLE_PERMISSIONS,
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
    // 권한 스킴 편집은 관리 권한이다 — 스스로 권한을 넓히는 경로를 막는다.
    await this.projects.assertPermission(projectId, actor.id, 'project_admin')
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

  /**
   * 알림 스킴 기본값 — 설정 행이 없을 때 돌린다.
   *
   * 규칙 표는 **컨트랙트의 `DEFAULT_NOTIFICATION_RULES` 단일 출처**를 쓴다 — 실제 발송
   * (`notify.service.ts`)도 같은 표를 폴백으로 읽으므로 관리 화면과 발송이 갈리지 않는다.
   */
  private defaultNotificationScheme(projectId: string): NotificationScheme {
    return {
      projectId,
      rules: DEFAULT_NOTIFICATION_RULES,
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
    await this.projects.assertPermission(projectId, actor.id, 'project_admin')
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
