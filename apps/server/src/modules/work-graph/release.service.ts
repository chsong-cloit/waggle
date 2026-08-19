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
import { LlmGateway } from '../llm-gateway/llm-gateway.module.js'
import { ProjectService } from './project.service.js'

/** 릴리스 노트 작성 시스템 프롬프트 — 포함된 항목만 근거로 쓰게 못박는다(지어내기 금지). */
const RELEASE_NOTES_SYSTEM_PROMPT = [
  '너는 릴리스 노트 작성기다. 아래 릴리스에 **포함된 작업 항목만** 근거로 사용자용 릴리스 노트를',
  '마크다운으로 작성한다. 목록에 없는 기능을 지어내지 말 것.',
  '「## 새로운 기능」 「## 개선」 「## 버그 수정」 정도의 소제목으로 묶고, 각 항목을 한 줄로 요약한다.',
  '한국어 존댓말. 항목이 없으면 "이번 릴리스에 포함된 변경이 없습니다"라고만 쓴다.',
].join('\n')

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
    private readonly llm: LlmGateway,
  ) {}

  /**
   * 릴리스 노트 AI 초안 (FR-35).
   *
   * 초안은 저장하지 않는다 — 화면이 보여주고 사람이 편집한다. 포함된 항목 제목만 프롬프트에
   * 실으므로 근거가 있는 산출이다(없는 기능을 지어내지 않게 시스템 프롬프트로 못박는다).
   */
  async draftNotes(
    projectId: string,
    releaseId: string,
    actor: Principal,
  ): Promise<{ notes: string; itemCount: number }> {
    await this.projects.assertMember(projectId, actor.id)
    const release = await this.prisma.release.findUnique({ where: { id: releaseId } })
    if (!release || release.projectId !== projectId) {
      throw new NotFoundException('릴리스를 찾을 수 없습니다')
    }
    const items = release.itemIds.length
      ? await this.prisma.workItem.findMany({
          where: { id: { in: release.itemIds } },
          select: { kind: true, title: true, status: true },
        })
      : []
    const lines = items.length
      ? items.map((i) => `- [${i.kind}] ${i.title} (${i.status})`).join('\n')
      : '(포함된 항목 없음)'
    const result = await this.llm.chat({
      priorityClass: 'interactive',
      projectId,
      messages: [
        { role: 'system', content: RELEASE_NOTES_SYSTEM_PROMPT },
        { role: 'user', content: `릴리스: ${release.name}\n\n포함 항목:\n${lines}` },
      ],
    })
    return { notes: result.content?.trim() ?? '', itemCount: items.length }
  }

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
