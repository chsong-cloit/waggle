import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { ulid } from 'ulid'
import type { AddProjectMember, CreateProject, Principal, UpdateProjectCodingConfig } from '@waggle/contracts'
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
          // 만든 사람이 첫 구성원이 된다 — 소속 없는 프로젝트를 만들지 않는다.
          members: {
            create: {
              userId: actor.id,
              username: actor.username,
              name: actor.name,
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
    await this.assertMember(projectId, actor.id)
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.projectMember.upsert({
        where: { projectId_userId: { projectId, userId: member.userId } },
        create: {
          projectId,
          userId: member.userId,
          username: member.username,
          name: member.name,
        },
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
