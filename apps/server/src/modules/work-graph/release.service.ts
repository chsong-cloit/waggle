import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { ulid } from 'ulid'
import type {
  Component,
  CreateComponent,
  CreateRelease,
  Principal,
  Release,
  ReleaseState,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { EventBus } from '../../events/event-bus.js'
import { ProjectService } from './project.service.js'

/**
 * 릴리스와 컴포넌트 (FR-35) — Jira 버전·컴포넌트 패리티.
 *
 * 릴리스(버전)는 워크 아이템을 묶어 배포 단위로 관리하고,
 * 컴포넌트는 프로젝트 내 구획으로 기본 담당자를 지정할 수 있다.
 */
@Injectable()
export class ReleaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
    private readonly bus: EventBus,
  ) {}

  /* ── 릴리스 ───────────────────────────────────────────── */

  /** 릴리스 목록. */
  async listReleases(projectId: string, viewer: Principal): Promise<Release[]> {
    await this.projects.assertMember(projectId, viewer.id)
    const rows = await this.prisma.release.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
    })
    return rows.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      name: r.name,
      description: r.description,
      state: r.state as ReleaseState,
      releaseDate: r.releaseDate ? r.releaseDate.toISOString().slice(0, 10) : null,
      itemIds: r.itemIds,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }))
  }

  /** 릴리스 생성. */
  async createRelease(
    projectId: string,
    input: CreateRelease,
    actor: Principal,
  ): Promise<Release> {
    await this.projects.assertPermission(projectId, actor.id, 'release_manage')
    const row = await this.prisma.release.create({
      data: {
        id: ulid(),
        projectId,
        name: input.name,
        description: input.description,
        releaseDate: input.releaseDate ? new Date(input.releaseDate) : null,
      },
    })
    await this.bus.emit({
      name: 'release.created',
      at: new Date(),
      projectId,
      payload: { releaseId: row.id, actorId: actor.id, name: row.name },
    })
    return this.toReleaseDto(row)
  }

  /**
   * 릴리스에 아이템 배정 (FR-35).
   *
   * 아이템은 반드시 같은 프로젝트여야 한다 — 다른 프로젝트의 이슈를 배포 단위에 섞으면
   * 릴리스 노트·범위 집계가 어긋난다. 이미 들어 있으면 조용히 넘어간다(멱등).
   */
  async addItem(
    projectId: string,
    releaseId: string,
    itemId: string,
    actor: Principal,
  ): Promise<Release> {
    await this.projects.assertPermission(projectId, actor.id, 'release_manage')
    const release = await this.prisma.release.findUnique({ where: { id: releaseId } })
    if (!release || release.projectId !== projectId) {
      throw new NotFoundException('릴리스를 찾을 수 없습니다')
    }
    const item = await this.prisma.workItem.findUnique({
      where: { id: itemId },
      select: { id: true, projectId: true },
    })
    if (!item || item.projectId !== projectId) {
      throw new BadRequestException('다른 프로젝트의 아이템은 릴리스에 넣을 수 없습니다')
    }
    const itemIds = release.itemIds.includes(itemId)
      ? release.itemIds
      : [...release.itemIds, itemId]
    const row = await this.prisma.release.update({ where: { id: releaseId }, data: { itemIds } })
    return this.toReleaseDto(row)
  }

  /** 릴리스에서 아이템 해제 (FR-35). 없던 아이템이면 조용히 넘어간다. */
  async removeItem(
    projectId: string,
    releaseId: string,
    itemId: string,
    actor: Principal,
  ): Promise<Release> {
    await this.projects.assertPermission(projectId, actor.id, 'release_manage')
    const release = await this.prisma.release.findUnique({ where: { id: releaseId } })
    if (!release || release.projectId !== projectId) {
      throw new NotFoundException('릴리스를 찾을 수 없습니다')
    }
    const itemIds = release.itemIds.filter((id) => id !== itemId)
    const row = await this.prisma.release.update({ where: { id: releaseId }, data: { itemIds } })
    return this.toReleaseDto(row)
  }

  private toReleaseDto(row: {
    id: string
    projectId: string
    name: string
    description: string
    state: string
    releaseDate: Date | null
    itemIds: string[]
    createdAt: Date
    updatedAt: Date
  }): Release {
    return {
      id: row.id,
      projectId: row.projectId,
      name: row.name,
      description: row.description,
      state: row.state as ReleaseState,
      releaseDate: row.releaseDate ? row.releaseDate.toISOString().slice(0, 10) : null,
      itemIds: row.itemIds,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }
  }

  /* ── 컴포넌트 ─────────────────────────────────────────── */

  /** 컴포넌트 목록. */
  async listComponents(projectId: string, viewer: Principal): Promise<Component[]> {
    await this.projects.assertMember(projectId, viewer.id)
    const rows = await this.prisma.component.findMany({
      where: { projectId },
      orderBy: { createdAt: 'asc' },
    })
    return rows.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      name: r.name,
      description: r.description,
      leadId: r.leadId,
      leadName: r.leadName,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }))
  }

  /** 컴포넌트 생성. */
  async createComponent(
    projectId: string,
    input: CreateComponent,
    actor: Principal,
  ): Promise<Component> {
    await this.projects.assertPermission(projectId, actor.id, 'release_manage')
    const row = await this.prisma.component.create({
      data: {
        id: ulid(),
        projectId,
        name: input.name,
        description: input.description,
        leadId: input.leadId ?? null,
        leadName: input.leadName ?? null,
      },
    })
    return {
      id: row.id,
      projectId: row.projectId,
      name: row.name,
      description: row.description,
      leadId: row.leadId,
      leadName: row.leadName,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }
  }
}
