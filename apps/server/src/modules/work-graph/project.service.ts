import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { ulid } from 'ulid'
import {
  DEFAULT_ROLE_PERMISSIONS,
  ProjectRole,
  type AddProjectMember,
  type CreateProject,
  type Permission,
  type Principal,
  type ProjectPermissions,
  type UpdateProjectCodingConfig,
  type UpdateProjectMemberRole,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { AuditService } from '../safety/audit.service.js'

/**
 * 프로젝트 — work-graph 소유 (결정 D-1).
 *
 * Epic 1 에서는 `PROJECT` 부분만 선다. `WORK_ITEM`·`SPRINT` 는 Epic 3 이 이 위에 얹는다.
 * 다른 모듈은 `projectId` 를 ULID soft reference 로 들고 존재·소속 검증은 이 서비스의
 * query port(`assertMember`)로 한다 — 모듈 경계를 넘는 FK 는 걸지 않는다.
 */
@Injectable()
export class ProjectService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(input: CreateProject, actor: Principal) {
    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.create({
        data: {
          id: ulid(),
          key: input.key,
          name: input.name,
          description: input.description ?? '',
          // 만든 사람의 기록. 현재 소유자가 아니라 생성 사실이다 — 소유권은 member.role 이 정한다.
          createdBy: actor.id,
          // 만든 사람이 첫 구성원이자 소유자가 된다 — 소속 없는 프로젝트를 만들지 않는다.
          // owner 로 박지 않으면 생성자가 기본값 'member' 를 받아 자기 프로젝트를 관리하지 못한다.
          members: {
            create: {
              userId: actor.id,
              username: actor.username,
              name: actor.name,
              role: 'owner',
            },
          },
        },
        include: { members: true },
      })

      await this.audit.record(tx, {
        projectId: project.id,
        actorKind: 'human',
        actorUserId: actor.id,
        actorLabel: actor.name,
        action: `프로젝트 생성 — ${project.key} ${project.name}`,
        subjectType: 'project',
        subjectId: project.id,
      })

      return project
    })
  }

  /** 본인이 속한 프로젝트만 보인다 — 권한 없음은 항목 자체를 숨기는 것이 기본이다. */
  async listForUser(userId: string) {
    return this.prisma.project.findMany({
      where: { members: { some: { userId } } },
      orderBy: { createdAt: 'desc' },
      include: { members: true },
    })
  }

  async get(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: { members: true },
    })
    if (!project) throw new NotFoundException('프로젝트를 찾을 수 없습니다')
    return project
  }

  /** query port 구현 — 부작용이 없다(감사 기록을 남기지 않는다). */
  async isMember(projectId: string, userId: string): Promise<boolean> {
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
    })
    return member !== null
  }

  /**
   * **query port** — 다른 모듈이 projectId 의 존재와 소속을 검증할 때 쓴다.
   * 부작용이 없다(감사 기록을 남기지 않는다) — 그래야 읽기로 취급된다(AD-1).
   */
  async assertMember(projectId: string, userId: string): Promise<void> {
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
    })
    if (!member) {
      // 존재하지 않는 프로젝트와 권한 없는 프로젝트를 구분해 알려주지 않는다.
      throw new ForbiddenException('프로젝트에 접근할 수 없습니다')
    }
  }

  async addMember(projectId: string, member: AddProjectMember, actor: Principal) {
    // 구성원 추가는 관리 권한이다 — 아무 구성원이나 남을 들일 수 있으면 역할 모델이 무의미해진다.
    await this.assertPermission(projectId, actor.id, 'project_admin')
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.projectMember.upsert({
        where: { projectId_userId: { projectId, userId: member.userId } },
        create: {
          projectId,
          userId: member.userId,
          username: member.username,
          name: member.name,
          // 초대 기본값은 가장 좁은 역할이 아니라 'member' 다 — admin 기본이면 역할 모델이 무의미해진다.
          role: member.role ?? 'member',
        },
        // 재초대는 표시 정보만 갱신하고 역할은 건드리지 않는다 — 역할 변경은 전용 경로(updateMemberRole)로만.
        update: { username: member.username, name: member.name },
      })
      await this.audit.record(tx, {
        projectId,
        actorKind: 'human',
        actorUserId: actor.id,
        actorLabel: actor.name,
        action: `구성원 추가 — ${member.name}`,
        subjectType: 'project',
        subjectId: projectId,
      })
      return row
    })
  }

  /* ── 권한 스킴 적용 (FR-36) ────────────────────────────── */

  /**
   * 구성원의 유효 권한 — **역할×권한 매트릭스를 실제 권한 집합으로 푼다.**
   *
   * 저장된 권한 스킴 행이 있으면 그 매핑을, 없으면 `DEFAULT_ROLE_PERMISSIONS`(컨트랙트 단일
   * 출처)를 쓴다. 스킴이 특정 역할을 비워두면(부분 저장) 그 역할만 기본값으로 메운다 —
   * 관리 화면이 항상 4역할을 보내므로 실전에선 드물지만, 조용히 권한을 0으로 만들지 않는다.
   *
   * 구성원이 아니면 던진다 — `assertMember` 와 같은 판정을 포함하므로 이 위에 멤버십을 또
   * 확인할 필요가 없다.
   */
  async effectivePermissions(
    projectId: string,
    userId: string,
  ): Promise<{ role: ProjectRole; permissions: Permission[] }> {
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
    })
    if (!member) throw new ForbiddenException('프로젝트에 접근할 수 없습니다')
    // DB 의 role 은 VARCHAR 라 이론상 4역할을 벗어날 수 있다 — 그럴 땐 가장 좁은 viewer 로 떨어뜨린다.
    const role = ProjectRole.catch('viewer').parse(member.role)
    const scheme = await this.prisma.permissionScheme.findUnique({ where: { projectId } })
    const map = (scheme?.rolePermissions as Record<ProjectRole, Permission[]> | undefined) ?? DEFAULT_ROLE_PERMISSIONS
    const permissions = map[role] ?? DEFAULT_ROLE_PERMISSIONS[role]
    return { role, permissions }
  }

  /**
   * 권한 게이트 — 변이 서비스가 이 위로 지나간다. 구성원이 아니거나 역할에 권한이 없으면 던진다.
   *
   * `assertMember` 를 대체한다(멤버십 검사를 포함한다). 읽기 경로는 여전히 `assertMember` 를 쓴다 —
   * 조회는 구성원이면 되고 세분 권한을 요구하지 않는다.
   */
  async assertPermission(projectId: string, userId: string, permission: Permission): Promise<void> {
    const { permissions } = await this.effectivePermissions(projectId, userId)
    if (!permissions.includes(permission)) {
      throw new ForbiddenException(`이 작업을 수행할 권한이 없습니다 (${permission})`)
    }
  }

  /**
   * 내 권한 조회 — 화면이 서버와 같은 근거로 렌더를 정하게 하는 DTO(FR-36).
   * UI 가 역할·스킴을 각자 해석하면 화면 허용과 서버 허용이 갈린다.
   */
  async resolveProjectPermissions(projectId: string, userId: string): Promise<ProjectPermissions> {
    const { role, permissions } = await this.effectivePermissions(projectId, userId)
    return { projectId, userId, role, permissions }
  }

  /**
   * 구성원 역할 변경 — `project_admin` 권한이 필요하다.
   *
   * 마지막 소유자는 강등하지 않는다 — 소유자가 0명이면 프로젝트가 관리 불능(권한 스킴·역할을
   * 아무도 못 바꿈)이 된다.
   */
  async updateMemberRole(
    projectId: string,
    targetUserId: string,
    input: UpdateProjectMemberRole,
    actor: Principal,
  ) {
    await this.assertPermission(projectId, actor.id, 'project_admin')
    const target = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: targetUserId } },
    })
    if (!target) throw new NotFoundException('구성원을 찾을 수 없습니다')
    if (target.role === 'owner' && input.role !== 'owner') {
      const owners = await this.prisma.projectMember.count({ where: { projectId, role: 'owner' } })
      if (owners <= 1) throw new BadRequestException('마지막 소유자의 역할은 바꿀 수 없습니다')
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.projectMember.update({
        where: { projectId_userId: { projectId, userId: targetUserId } },
        data: { role: input.role },
      })
      await this.audit.record(tx, {
        projectId,
        actorKind: 'human',
        actorUserId: actor.id,
        actorLabel: actor.name,
        action: `구성원 역할 변경 — ${target.name} → ${input.role}`,
        subjectType: 'project',
        subjectId: projectId,
      })
      return row
    })
  }

  /* ── 코딩 설정 (AD-21) ─────────────────────────────────── */

  /** 프로젝트 코딩 설정 조회 — 없으면 기본값으로 생성한다. */
  async getCodingConfig(projectId: string, actor: Principal) {
    await this.assertMember(projectId, actor.id)
    const config = await this.prisma.projectCodingConfig.findUnique({
      where: { projectId },
    })
    if (config) return config
    // 기본값으로 생성
    return this.prisma.projectCodingConfig.create({
      data: { projectId },
    })
  }

  /** 프로젝트 코딩 설정 갱신 — upsert 로 없으면 만든다. */
  async updateCodingConfig(projectId: string, input: UpdateProjectCodingConfig, actor: Principal) {
    await this.assertMember(projectId, actor.id)
    return this.prisma.$transaction(async (tx) => {
      const config = await tx.projectCodingConfig.upsert({
        where: { projectId },
        create: {
          projectId,
          ...(input.localWorkdir !== undefined ? { localWorkdir: input.localWorkdir } : {}),
          ...(input.autoApproved !== undefined ? { autoApproved: input.autoApproved } : {}),
          ...(input.approvalMode !== undefined ? { approvalMode: input.approvalMode } : {}),
          ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
          ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
          ...(input.topP !== undefined ? { topP: input.topP } : {}),
          ...(input.topK !== undefined ? { topK: input.topK } : {}),
          ...(input.repetitionPenalty !== undefined ? { repetitionPenalty: input.repetitionPenalty } : {}),
          ...(input.effort !== undefined ? { effort: input.effort } : {}),
          ...(input.autoContext !== undefined ? { autoContext: input.autoContext } : {}),
          ...(input.systemPrompt !== undefined ? { systemPrompt: input.systemPrompt } : {}),
          ...(input.brokerUrl !== undefined ? { brokerUrl: input.brokerUrl } : {}),
          ...(input.brokerApiKey !== undefined ? { brokerApiKey: input.brokerApiKey } : {}),
          ...(input.commandAllowlist !== undefined ? { commandAllowlist: input.commandAllowlist } : {}),
          ...(input.mcpServers !== undefined ? { mcpServers: input.mcpServers as object } : {}),
        },
        update: {
          ...(input.localWorkdir !== undefined ? { localWorkdir: input.localWorkdir } : {}),
          ...(input.autoApproved !== undefined ? { autoApproved: input.autoApproved } : {}),
          ...(input.approvalMode !== undefined ? { approvalMode: input.approvalMode } : {}),
          ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
          ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
          ...(input.topP !== undefined ? { topP: input.topP } : {}),
          ...(input.topK !== undefined ? { topK: input.topK } : {}),
          ...(input.repetitionPenalty !== undefined ? { repetitionPenalty: input.repetitionPenalty } : {}),
          ...(input.effort !== undefined ? { effort: input.effort } : {}),
          ...(input.autoContext !== undefined ? { autoContext: input.autoContext } : {}),
          ...(input.systemPrompt !== undefined ? { systemPrompt: input.systemPrompt } : {}),
          ...(input.brokerUrl !== undefined ? { brokerUrl: input.brokerUrl } : {}),
          ...(input.brokerApiKey !== undefined ? { brokerApiKey: input.brokerApiKey } : {}),
          ...(input.commandAllowlist !== undefined ? { commandAllowlist: input.commandAllowlist } : {}),
          ...(input.mcpServers !== undefined ? { mcpServers: input.mcpServers as object } : {}),
        },
      })
      return config
    })
  }

  /** 세션 시작 시 자동으로 읽는 설정 — 부작용 없는 query port. */
  async getCodingConfigForSession(projectId: string): Promise<{
    localWorkdir: string | null
    brokerUrl: string | null
    brokerApiKey: string | null
    autoApproved: boolean
    approvalMode: string
    commandAllowlist: string[]
    temperature: number | null
    maxTokens: number | null
    topP: number | null
    topK: number | null
    repetitionPenalty: number | null
    effort: 'low' | 'medium' | 'high'
    autoContext: boolean
    systemPrompt: string
    mcpServers: Array<{ url: string; name: string; apiKey?: string }>
  }> {
    const config = await this.prisma.projectCodingConfig.findUnique({
      where: { projectId },
    })
    if (!config) {
      // 설정 행이 없는 프로젝트의 기본값은 **스키마 기본값과 같아야 한다**
      // (`auto_approved=false`, `approval_mode='smart'`).
      //
      // 여기서 true/off 를 돌려주면, 코딩 설정을 한 번도 연 적 없는 프로젝트에서
      // `code.edit_file`·`code.run_command` 가 승인 없이 나간다. 이 둘은 우회 불가
      // 액션이라(FR-22·AD-13) 자동 허용은 정책으로도 불가능한데, 기본값이 그 금지를
      // 조용히 뚫는다. 게이트는 opt-out 이지 opt-in 이 아니다.
      return {
        localWorkdir: null,
        brokerUrl: null,
        brokerApiKey: null,
        autoApproved: false,
        approvalMode: 'smart',
        commandAllowlist: [],
        temperature: null,
        maxTokens: null,
        topP: null,
        topK: null,
        repetitionPenalty: null,
        effort: 'medium',
        autoContext: true,
        systemPrompt: '',
        mcpServers: [],
      }
    }
    return {
      ...config,
      effort: (config.effort as 'low' | 'medium' | 'high' | null) ?? 'medium',
      mcpServers: (config.mcpServers as Array<{ url: string; name: string; apiKey?: string }>) ?? [],
    }
  }
}
