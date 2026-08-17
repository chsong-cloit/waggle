import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { ulid } from 'ulid'
import type { AddProjectMember, CreateProject, Principal } from '@waggle/contracts'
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
}
