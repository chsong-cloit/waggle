import { Injectable } from '@nestjs/common'
import type { BoardConfig, Principal, SwimlaneField, UpdateBoardConfig } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { ProjectService } from './project.service.js'

/**
 * 보드 설정 (FR-32) — Jira 보드 패리티.
 *
 * 프로젝트당 1개. 스윔레인 기준, 열별 WIP 제한, 퀵필터를 관리한다.
 * 설정이 없으면 기본값(스윔레인 없음, WIP 제한 없음, 퀵필터 없음)을 돌린다.
 */
@Injectable()
export class BoardConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
  ) {}

  /** 기본값 — 설정 행이 없을 때 돌린다. */
  private default(projectId: string): BoardConfig {
    return {
      projectId,
      swimlaneField: null,
      wipLimits: { backlog: null, in_progress: null, review: null, done: null },
      quickFilters: [],
      updatedAt: new Date().toISOString(),
    }
  }

  /** Prisma 행 → BoardConfig 타입 변환. */
  private toDto(row: { projectId: string; swimlaneField: string | null; wipLimits: unknown; quickFilters: unknown; updatedAt: Date }): BoardConfig {
    return {
      projectId: row.projectId,
      swimlaneField: row.swimlaneField as SwimlaneField | null,
      wipLimits: row.wipLimits as BoardConfig['wipLimits'],
      quickFilters: row.quickFilters as BoardConfig['quickFilters'],
      updatedAt: row.updatedAt.toISOString(),
    }
  }

  async get(projectId: string, viewer: Principal): Promise<BoardConfig> {
    await this.projects.assertMember(projectId, viewer.id)
    const row = await this.prisma.boardConfig.findUnique({ where: { projectId } })
    return row ? this.toDto(row) : this.default(projectId)
  }

  async update(projectId: string, input: UpdateBoardConfig, actor: Principal): Promise<BoardConfig> {
    await this.projects.assertPermission(projectId, actor.id, 'board_edit')

    // upsert — 설정 행이 없으면 만들고, 있으면 갱신한다.
    const row = await this.prisma.boardConfig.upsert({
      where: { projectId },
      create: {
        projectId,
        swimlaneField: input.swimlaneField ?? null,
        wipLimits: input.wipLimits ?? {},
        quickFilters: input.quickFilters ?? [],
      },
      update: {
        ...(input.swimlaneField !== undefined ? { swimlaneField: input.swimlaneField } : {}),
        ...(input.wipLimits !== undefined ? { wipLimits: input.wipLimits } : {}),
        ...(input.quickFilters !== undefined ? { quickFilters: input.quickFilters } : {}),
      },
    })
    return this.toDto(row)
  }
}
