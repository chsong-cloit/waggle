import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { ulid } from 'ulid'
import type {
  CreateSavedFilter,
  Principal,
  QueryCondition,
  SavedFilter,
  StructuredQuery,
  UpdateSavedFilter,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { ProjectService } from './project.service.js'

/**
 * 저장 필터와 구조화 질의 (FR-29) — JQL 상당.
 *
 * 구조화 질의는 AND 조건 목록으로 표현된다. 저장 필터는 이 질의를 프로젝트 단위로
 * 보관하며, 보드·리포트·자동화의 입력으로 재사용된다. 공유 필터는 구성원 전체가,
 * 비공유 필터는 작성자만 볼 수 있다.
 */
@Injectable()
export class SavedFilterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
  ) {}

  /* ── 저장 필터 ─────────────────────────────────────────── */

  /** 프로젝트의 저장 필터 목록. 공유 필터는 모두가, 비공유는 작성자만. */
  async list(projectId: string, viewer: Principal): Promise<SavedFilter[]> {
    await this.projects.assertMember(projectId, viewer.id)
    const rows = await this.prisma.savedFilter.findMany({
      where: {
        projectId,
        OR: [{ shared: true }, { createdBy: viewer.id }],
      },
      orderBy: { createdAt: 'desc' },
    })
    return rows.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      name: r.name,
      conditions: r.conditions as QueryCondition[],
      shared: r.shared,
      createdBy: r.createdBy,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }))
  }

  /** 저장 필터 생성. */
  async create(projectId: string, input: CreateSavedFilter, actor: Principal): Promise<SavedFilter> {
    await this.projects.assertMember(projectId, actor.id)
    const row = await this.prisma.savedFilter.create({
      data: {
        id: ulid(),
        projectId,
        name: input.name,
        conditions: input.conditions as never,
        shared: input.shared,
        createdBy: actor.id,
      },
    })
    return {
      id: row.id,
      projectId: row.projectId,
      name: row.name,
      conditions: row.conditions as QueryCondition[],
      shared: row.shared,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }
  }

  /**
   * 저장 필터 삭제 (FR-29).
   *
   * 작성자는 자기 필터를 지운다. 남의(공유) 필터를 지우려면 `project_admin` 이어야 한다 —
   * 공유 필터는 팀 자산이라 아무나 지우면 안 되지만, 작성자가 떠난 뒤 정리할 길은 있어야 한다.
   */
  async remove(projectId: string, filterId: string, actor: Principal): Promise<{ ok: boolean }> {
    await this.projects.assertMember(projectId, actor.id)
    const filter = await this.prisma.savedFilter.findUnique({ where: { id: filterId } })
    if (!filter || filter.projectId !== projectId) {
      throw new NotFoundException('저장 필터를 찾을 수 없습니다')
    }
    if (filter.createdBy !== actor.id) {
      await this.projects.assertPermission(projectId, actor.id, 'project_admin')
    }
    await this.prisma.savedFilter.delete({ where: { id: filterId } })
    return { ok: true }
  }

  /**
   * 저장 필터 공유 여부 변경 (FR-29).
   *
   * 작성자만 바꿀 수 있다 — 남이 만든 필터의 공유 범위를 임의로 넓히거나 좁히면
   * 그 필터를 쓰던 사람들의 화면이 말없이 달라진다.
   */
  async setShared(
    projectId: string,
    filterId: string,
    input: UpdateSavedFilter,
    actor: Principal,
  ): Promise<SavedFilter> {
    await this.projects.assertMember(projectId, actor.id)
    const filter = await this.prisma.savedFilter.findUnique({ where: { id: filterId } })
    if (!filter || filter.projectId !== projectId) {
      throw new NotFoundException('저장 필터를 찾을 수 없습니다')
    }
    if (filter.createdBy !== actor.id) {
      throw new ForbiddenException('저장 필터의 공유 설정은 작성자만 바꿀 수 있습니다')
    }
    const row = await this.prisma.savedFilter.update({
      where: { id: filterId },
      data: { shared: input.shared },
    })
    return {
      id: row.id,
      projectId: row.projectId,
      name: row.name,
      conditions: row.conditions as QueryCondition[],
      shared: row.shared,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }
  }

  /* ── 구조화 질의 실행 ──────────────────────────────────── */

  /**
   * 구조화 질의 실행 — 조건을 Prisma where 로 번역하여 워크 아이템을 조회한다.
   *
   * AND 조건만 지원한다 — OR 은 명시적으로 별도 질의로 표현해야 한다.
   * 초안(draft)은 질의 결과에 포함하지 않는다.
   */
  async executeQuery(query: StructuredQuery, viewer: Principal) {
    await this.projects.assertMember(query.projectId, viewer.id)
    const where = this.buildWhere(query.conditions)
    const orderByField = query.orderBy ?? 'updatedAt'
    const items = await this.prisma.workItem.findMany({
      where: { projectId: query.projectId, draft: false, ...where },
      orderBy: { [orderByField]: query.orderDir } as never,
    })
    const project = await this.projects.get(query.projectId)
    return items.map((i) => ({
      ...i,
      displayId: `${project.key}-${i.number}`,
    }))
  }

  /** QueryCondition 배열을 Prisma where 로 번역. */
  private buildWhere(conditions: QueryCondition[]): Record<string, unknown> {
    const where: Record<string, unknown> = {}
    for (const cond of conditions) {
      const fieldKey = this.fieldMapping(cond.field)
      switch (cond.operator) {
        case 'eq':
          where[fieldKey] = cond.value
          break
        case 'neq':
          where[fieldKey] = { not: cond.value }
          break
        case 'in':
          where[fieldKey] = {
            in: Array.isArray(cond.value) ? cond.value : [cond.value],
          }
          break
        case 'not_in':
          where[fieldKey] = {
            notIn: Array.isArray(cond.value) ? cond.value : [cond.value],
          }
          break
        case 'contains':
          where[fieldKey] = {
            contains: String(cond.value),
            mode: 'insensitive' as const,
          }
          break
        case 'gt':
          where[fieldKey] = { gt: cond.value }
          break
        case 'lt':
          where[fieldKey] = { lt: cond.value }
          break
        case 'gte':
          where[fieldKey] = { gte: cond.value }
          break
        case 'lte':
          where[fieldKey] = { lte: cond.value }
          break
        case 'is_null':
          where[fieldKey] = null
          break
        case 'is_not_null':
          where[fieldKey] = { not: null }
          break
      }
    }
    return where
  }

  /** 질의 필드명 → Prisma 필드명 매핑. */
  private fieldMapping(field: string): string {
    switch (field) {
      case 'assignee':
        return 'assigneeId'
      case 'sprint':
        return 'sprintId'
      default:
        return field
    }
  }
}
