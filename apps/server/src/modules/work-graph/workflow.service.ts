import { BadRequestException, Injectable } from '@nestjs/common'
import type {
  Principal,
  TransitionRule,
  WorkflowConfig,
  WorkItemStatus,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { ProjectService } from './project.service.js'

/**
 * 워크플로 설정 (FR-30) — 상태 전이 규칙.
 *
 * 프로젝트당 1개. 전이 규칙이 비어 있으면 모든 전이 허용(기본). 규칙이 있으면
 * 허용된 전이만 가능하며, 전이 조건(담당자 있어야 함 등)을 검증한다.
 * WorkItemService.update 가 상태를 바꾸기 전 이 서비스의 validateTransition 을
 * 호출한다.
 */
@Injectable()
export class WorkflowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
  ) {}

  /** 기본값 — 설정 행이 없으면 모든 전이 허용. */
  private default(projectId: string): WorkflowConfig {
    return {
      projectId,
      transitions: [],
      updatedAt: new Date().toISOString(),
    }
  }

  /** Prisma 행 → WorkflowConfig 타입 변환. */
  private toDto(row: {
    projectId: string
    transitions: unknown
    updatedAt: Date
  }): WorkflowConfig {
    return {
      projectId: row.projectId,
      transitions: row.transitions as TransitionRule[],
      updatedAt: row.updatedAt.toISOString(),
    }
  }

  /** 워크플로 설정 조회. */
  async get(projectId: string, viewer: Principal): Promise<WorkflowConfig> {
    await this.projects.assertMember(projectId, viewer.id)
    const row = await this.prisma.workflowConfig.findUnique({ where: { projectId } })
    return row ? this.toDto(row) : this.default(projectId)
  }

  /** 워크플로 설정 갱신 — upsert 로 없으면 만들고, 있으면 갱신한다. */
  async update(
    projectId: string,
    input: { transitions: TransitionRule[] },
    actor: Principal,
  ): Promise<WorkflowConfig> {
    await this.projects.assertMember(projectId, actor.id)
    const row = await this.prisma.workflowConfig.upsert({
      where: { projectId },
      create: { projectId, transitions: input.transitions as never },
      update: { transitions: input.transitions as never },
    })
    return this.toDto(row)
  }

  /**
   * 전이 검증 — from → to 전이가 허용되는지 확인한다.
   * 규칙이 없으면 모든 전이 허용. 규칙이 있으면 허용 목록에 있어야 한다.
   *
   * @param item 워크 아이템 행 — 조건 검증에 사용
   */
  async validateTransition(
    projectId: string,
    from: WorkItemStatus,
    to: WorkItemStatus,
    item: Record<string, unknown>,
  ): Promise<void> {
    const config = await this.prisma.workflowConfig.findUnique({ where: { projectId } })
    if (!config) return // 규칙 없음 — 모든 전이 허용
    const transitions = config.transitions as TransitionRule[]
    if (transitions.length === 0) return // 빈 배열 — 모든 전이 허용

    const rule = transitions.find((t) => t.from === from && t.to === to)
    if (!rule) {
      throw new BadRequestException(`허용되지 않은 전이: ${from} → ${to}`)
    }

    // 전이 조건 검증 — 담당자 있어야 함 등
    for (const cond of rule.conditions) {
      const itemValue = item[cond.field]
      switch (cond.operator) {
        case 'is_null':
          if (itemValue !== null && itemValue !== undefined) {
            throw new BadRequestException(
              `전이 조건 위반: ${cond.field} 이(가) null 이어야 합니다`,
            )
          }
          break
        case 'is_not_null':
          if (itemValue === null || itemValue === undefined) {
            throw new BadRequestException(
              `전이 조건 위반: ${cond.field} 이(가) null 이 아니어야 합니다`,
            )
          }
          break
        case 'eq':
          if (String(itemValue) !== String(cond.value)) {
            throw new BadRequestException(
              `전이 조건 위반: ${cond.field} === ${cond.value}`,
            )
          }
          break
        case 'neq':
          if (String(itemValue) === String(cond.value)) {
            throw new BadRequestException(
              `전이 조건 위반: ${cond.field} !== ${cond.value}`,
            )
          }
          break
      }
    }
  }
}
