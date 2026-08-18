import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { ulid } from 'ulid'
import type {
  ActivityEntry,
  CreateCustomField,
  CreateIssueLink,
  CustomFieldDef,
  IssueLink,
  LinkType,
  Principal,
  Watch,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { ProjectService } from './project.service.js'

/** 트랜잭션 클라이언트 — activityLog 생성에 필요한 최소 인터페이스. */
type TxClient = Pick<PrismaService, 'activityLog'>

/**
 * 이슈 확장 기능 (FR-31) — 활동 이력·워치·투표·이슈 링크·커스텀 필드.
 *
 * FR-6 의 단순 blocks 링크를 넘어 relates/duplicates/clones 링크를 지원하고,
 * 이슈 변경 이력, 워치(알림 구독), 투표, 프로젝트 단위 커스텀 필드를 관리한다.
 * 감사 로그(FR-23)와 별개 표면 — 필드 변경 이력은 이슈 상세에서 보인다.
 */
@Injectable()
export class IssueExtensionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
  ) {}

  /* ── 활동 이력 ─────────────────────────────────────────── */

  /** 이슈의 활동 이력 조회. 최신순. */
  async listActivity(workItemId: string, viewer: Principal): Promise<ActivityEntry[]> {
    const item = await this.prisma.workItem.findUnique({ where: { id: workItemId } })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, viewer.id)
    const rows = await this.prisma.activityLog.findMany({
      where: { workItemId },
      orderBy: { createdAt: 'desc' },
    })
    return rows.map((r) => ({
      id: r.id,
      workItemId: r.workItemId,
      actorId: r.actorId,
      actorKind: r.actorKind as 'human' | 'agent',
      actorLabel: r.actorLabel,
      changes: r.changes as ActivityEntry['changes'],
      createdAt: r.createdAt.toISOString(),
    }))
  }

  /**
   * 활동 이력 기록 — 다른 서비스가 변이 트랜잭션 안에서 호출한다.
   * 감사 로그(AuditService)와는 별개 — 이슈 상세 화면의 활동 탭에 표시된다.
   */
  async recordActivity(
    tx: TxClient,
    workItemId: string,
    actor: Principal,
    changes: ActivityEntry['changes'],
  ): Promise<void> {
    await tx.activityLog.create({
      data: {
        id: ulid(),
        workItemId,
        actorId: actor.id,
        actorKind: 'human',
        actorLabel: actor.name,
        changes: changes as never,
      },
    })
  }

  /* ── 워치 ─────────────────────────────────────────────── */

  /** 워치 토글 — 이미 워치 중이면 해제, 아니면 워치. */
  async toggleWatch(workItemId: string, viewer: Principal): Promise<{ watching: boolean }> {
    const item = await this.prisma.workItem.findUnique({ where: { id: workItemId } })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, viewer.id)

    const existing = await this.prisma.watch.findUnique({
      where: { workItemId_userId: { workItemId, userId: viewer.id } },
    })
    if (existing) {
      await this.prisma.watch.delete({
        where: { workItemId_userId: { workItemId, userId: viewer.id } },
      })
      return { watching: false }
    }
    await this.prisma.watch.create({ data: { workItemId, userId: viewer.id } })
    return { watching: true }
  }

  /** 워처 목록 조회. */
  async listWatchers(workItemId: string, viewer: Principal): Promise<Watch[]> {
    const item = await this.prisma.workItem.findUnique({ where: { id: workItemId } })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, viewer.id)
    const rows = await this.prisma.watch.findMany({
      where: { workItemId },
      orderBy: { createdAt: 'asc' },
    })
    return rows.map((r) => ({
      workItemId: r.workItemId,
      userId: r.userId,
      createdAt: r.createdAt.toISOString(),
    }))
  }

  /* ── 투표 ─────────────────────────────────────────────── */

  /** 투표 토글 — 이미 투표했으면 취소, 아니면 투표. */
  async toggleVote(workItemId: string, viewer: Principal): Promise<{ voted: boolean; count: number }> {
    const item = await this.prisma.workItem.findUnique({ where: { id: workItemId } })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, viewer.id)

    const existing = await this.prisma.vote.findUnique({
      where: { workItemId_userId: { workItemId, userId: viewer.id } },
    })
    if (existing) {
      await this.prisma.vote.delete({
        where: { workItemId_userId: { workItemId, userId: viewer.id } },
      })
      const count = await this.prisma.vote.count({ where: { workItemId } })
      return { voted: false, count }
    }
    await this.prisma.vote.create({ data: { workItemId, userId: viewer.id } })
    const count = await this.prisma.vote.count({ where: { workItemId } })
    return { voted: true, count }
  }

  /** 투표수 조회. */
  async getVotes(workItemId: string, viewer: Principal): Promise<{ count: number }> {
    const item = await this.prisma.workItem.findUnique({ where: { id: workItemId } })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, viewer.id)
    const count = await this.prisma.vote.count({ where: { workItemId } })
    return { count }
  }

  /* ── 이슈 링크 ─────────────────────────────────────────── */

  /** 이슈 링크 생성 — blocks/relates/duplicates/clones (FR-31). */
  async createLink(
    workItemId: string,
    input: CreateIssueLink,
    actor: Principal,
  ): Promise<IssueLink> {
    if (workItemId === input.targetId) {
      throw new BadRequestException('자기 자신과 연결할 수 없습니다')
    }
    const [source, target] = await Promise.all([
      this.prisma.workItem.findUnique({ where: { id: workItemId } }),
      this.prisma.workItem.findUnique({ where: { id: input.targetId } }),
    ])
    if (!source || !target) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    if (source.projectId !== target.projectId) {
      throw new BadRequestException('다른 프로젝트의 항목과 연결할 수 없습니다')
    }
    await this.projects.assertMember(source.projectId, actor.id)

    const row = await this.prisma.issueLink.upsert({
      where: {
        sourceId_targetId_type: {
          sourceId: workItemId,
          targetId: input.targetId,
          type: input.type,
        },
      },
      create: {
        id: ulid(),
        sourceId: workItemId,
        targetId: input.targetId,
        type: input.type,
      },
      update: {},
    })
    return {
      id: row.id,
      sourceId: row.sourceId,
      targetId: row.targetId,
      type: row.type as LinkType,
      createdAt: row.createdAt.toISOString(),
    }
  }

  /** 이슈 링크 목록 — 양방향(source/target) 모두 조회. */
  async listLinks(workItemId: string, viewer: Principal): Promise<IssueLink[]> {
    const item = await this.prisma.workItem.findUnique({ where: { id: workItemId } })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, viewer.id)
    const rows = await this.prisma.issueLink.findMany({
      where: { OR: [{ sourceId: workItemId }, { targetId: workItemId }] },
      orderBy: { createdAt: 'desc' },
    })
    return rows.map((r) => ({
      id: r.id,
      sourceId: r.sourceId,
      targetId: r.targetId,
      type: r.type as LinkType,
      createdAt: r.createdAt.toISOString(),
    }))
  }

  /** 이슈 링크 삭제. */
  async deleteLink(workItemId: string, linkId: string, actor: Principal): Promise<void> {
    const link = await this.prisma.issueLink.findUnique({ where: { id: linkId } })
    if (!link) throw new NotFoundException('이슈 링크를 찾을 수 없습니다')
    if (link.sourceId !== workItemId && link.targetId !== workItemId) {
      throw new BadRequestException('이 링크는 해당 워크 아이템에 속하지 않습니다')
    }
    const item = await this.prisma.workItem.findUnique({ where: { id: workItemId } })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, actor.id)
    await this.prisma.issueLink.delete({ where: { id: linkId } })
  }

  /* ── 커스텀 필드 ─────────────────────────────────────── */

  /** 커스텀 필드 정의 목록. */
  async listCustomFields(projectId: string, viewer: Principal): Promise<CustomFieldDef[]> {
    await this.projects.assertMember(projectId, viewer.id)
    const rows = await this.prisma.customFieldDef.findMany({
      where: { projectId },
      orderBy: { createdAt: 'asc' },
    })
    return rows.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      name: r.name,
      type: r.type as CustomFieldDef['type'],
      options: r.options,
      applicableKinds: r.applicableKinds as CustomFieldDef['applicableKinds'],
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }))
  }

  /** 커스텀 필드 정의 생성. */
  async createCustomField(
    projectId: string,
    input: CreateCustomField,
    actor: Principal,
  ): Promise<CustomFieldDef> {
    await this.projects.assertMember(projectId, actor.id)
    const row = await this.prisma.customFieldDef.create({
      data: {
        id: ulid(),
        projectId,
        name: input.name,
        type: input.type,
        options: input.options,
        applicableKinds: input.applicableKinds,
      },
    })
    return {
      id: row.id,
      projectId: row.projectId,
      name: row.name,
      type: row.type as CustomFieldDef['type'],
      options: row.options,
      applicableKinds: row.applicableKinds as CustomFieldDef['applicableKinds'],
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }
  }

  /* ── 커스텀 필드 값 ───────────────────────────────────── */

  /** 이슈의 커스텀 필드 값 목록. */
  async listCustomFieldValues(workItemId: string, viewer: Principal) {
    const item = await this.prisma.workItem.findUnique({ where: { id: workItemId } })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, viewer.id)
    const rows = await this.prisma.customFieldValue.findMany({
      where: { workItemId },
      include: { field: true },
    })
    return rows.map((r) => ({
      id: r.id,
      fieldId: r.fieldId,
      workItemId: r.workItemId,
      value: r.value,
      fieldName: r.field.name,
      fieldType: r.field.type as CustomFieldDef['type'],
      options: r.field.options,
    }))
  }

  /** 커스텀 필드 값 upsert — 이슈별 커스텀 필드 값을 저장/갱신한다. */
  async upsertCustomFieldValue(
    workItemId: string,
    fieldId: string,
    value: unknown,
    actor: Principal,
  ) {
    const item = await this.prisma.workItem.findUnique({ where: { id: workItemId } })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, actor.id)

    const row = await this.prisma.customFieldValue.upsert({
      where: { fieldId_workItemId: { fieldId, workItemId } },
      create: { id: ulid(), fieldId, workItemId, value: value as never },
      update: { value: value as never },
    })
    return { id: row.id, fieldId: row.fieldId, workItemId: row.workItemId, value: row.value }
  }

  /** 커스텀 필드 값 삭제. */
  async deleteCustomFieldValue(
    workItemId: string,
    fieldId: string,
    actor: Principal,
  ): Promise<void> {
    const item = await this.prisma.workItem.findUnique({ where: { id: workItemId } })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, actor.id)
    await this.prisma.customFieldValue.deleteMany({
      where: { fieldId, workItemId },
    })
  }
}
