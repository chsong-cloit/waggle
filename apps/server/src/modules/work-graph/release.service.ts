import { Injectable } from '@nestjs/common'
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
