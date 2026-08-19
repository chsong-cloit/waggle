import { Injectable, NotFoundException } from '@nestjs/common'
import { ulid } from 'ulid'
import type { MapSession, Principal, SessionMapping } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { AuditService } from '../safety/audit.service.js'
import { ProjectService } from './project.service.js'

/**
 * 세션↔워크 아이템 매핑 (FR-38, Epic 15).
 *
 * Claude Desktop 등 MCP 클라이언트가 스토리 컨텍스트로 세션을 시작하면 그 사실만 기록한다.
 * **대화 내용은 저장하지 않는다** — 귀속 메타(누가·어느 클라이언트·어느 스토리)뿐이다.
 * MCP 의 `map_session` 도구와 REST 세션 이력이 이 서비스를 공유한다.
 */
@Injectable()
export class SessionMappingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
    private readonly audit: AuditService,
  ) {}

  /** 매핑 시작 — 워크 아이템에서 프로젝트를 유도해 소속을 검증하고 기록한다. */
  async map(input: MapSession, actor: Principal): Promise<SessionMapping> {
    const item = await this.prisma.workItem.findUnique({
      where: { id: input.workItemId },
      select: { id: true, projectId: true, title: true },
    })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, actor.id)

    const sessionKey = input.sessionKey ?? ulid()
    const row = await this.prisma.sessionMapping.create({
      data: {
        id: ulid(),
        projectId: item.projectId,
        workItemId: item.id,
        userId: actor.id,
        client: input.client,
        sessionKey,
        note: input.note ?? '',
      },
    })

    // 매핑 사실은 감사에 남긴다(FR-23 접합) — 대화 내용이 아니라 귀속 메타뿐이다.
    await this.audit.recordStandalone({
      projectId: item.projectId,
      actorKind: 'human',
      actorUserId: actor.id,
      actorLabel: actor.name,
      action: `세션 매핑 — ${item.title} (${input.client})`,
      subjectType: 'work_item',
      subjectId: item.id,
      evidence: { via: 'session.map', client: input.client, sessionKey },
    })

    return this.toDto(row)
  }

  /** 스토리 상세의 연결 세션 이력 — 최근 순. */
  async listForItem(workItemId: string, viewer: Principal): Promise<SessionMapping[]> {
    const item = await this.prisma.workItem.findUnique({
      where: { id: workItemId },
      select: { projectId: true },
    })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, viewer.id)
    const rows = await this.prisma.sessionMapping.findMany({
      where: { workItemId },
      orderBy: { createdAt: 'desc' },
    })
    return rows.map((r) => this.toDto(r))
  }

  private toDto(row: {
    id: string
    projectId: string
    workItemId: string
    userId: string
    client: string
    sessionKey: string
    note: string
    createdAt: Date
  }): SessionMapping {
    return {
      id: row.id,
      projectId: row.projectId,
      workItemId: row.workItemId,
      userId: row.userId,
      client: row.client,
      sessionKey: row.sessionKey,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
    }
  }
}
