import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import {
  INVOLVEMENT_CATALOG,
  type InvolvementLevel,
  type InvolvementMatrix,
  type InvolvementRow,
  type InvolvementStage,
  type InvolvementState,
  type ItemInvolvement,
  type ItemInvolvementRow,
  type Principal,
  type UpdateInvolvementPolicy,
  type WorkItemStatus,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { ProjectService } from './project.service.js'
import { WorkflowService } from './workflow.service.js'

/**
 * AI 관여 매트릭스 (FR-37, Epic 16).
 *
 * "이 이슈에 AI가 무엇을 해주는가"를 단계별로 노출한다. **새 실행 경로가 없다** — 카탈로그는
 * 기존 레일의 재노출이고, 이 서비스는 수준(정책)과 상태(이슈 신호)를 얹어 계약으로 만든다.
 * 우회 불가 액션은 어떤 수준에서도 auto 가 될 수 없다(FR-22 정합) — updatePolicy 가 강제한다.
 */
@Injectable()
export class InvolvementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
    private readonly workflow: WorkflowService,
  ) {}

  /** 저장된 수준 오버라이드 — 없는 역량은 카탈로그 기본값. */
  private async levels(projectId: string): Promise<Record<string, InvolvementLevel>> {
    const row = await this.prisma.involvementPolicy.findUnique({ where: { projectId } })
    return (row?.levels as Record<string, InvolvementLevel> | undefined) ?? {}
  }

  private levelFor(capId: string, defaultLevel: InvolvementLevel, overrides: Record<string, InvolvementLevel>): InvolvementLevel {
    return overrides[capId] ?? defaultLevel
  }

  /** 프로젝트 관여 매트릭스 — 카탈로그에 적용된 수준. */
  async getMatrix(projectId: string, viewer: Principal): Promise<InvolvementMatrix> {
    await this.projects.assertMember(projectId, viewer.id)
    const overrides = await this.levels(projectId)
    const row = await this.prisma.involvementPolicy.findUnique({ where: { projectId } })
    const rows: InvolvementRow[] = INVOLVEMENT_CATALOG.map((c) => ({
      id: c.id,
      stage: c.stage,
      label: c.label,
      fr: c.fr,
      gated: c.gated,
      level: this.levelFor(c.id, c.defaultLevel, overrides),
    }))
    return {
      projectId,
      rows,
      updatedAt: row?.updatedAt.toISOString() ?? new Date().toISOString(),
    }
  }

  /** 관여 수준 갱신 — project_admin. 우회 불가 액션에는 auto 를 허용하지 않는다. */
  async updatePolicy(
    projectId: string,
    input: UpdateInvolvementPolicy,
    actor: Principal,
  ): Promise<InvolvementMatrix> {
    await this.projects.assertPermission(projectId, actor.id, 'project_admin')
    const gated = new Set(INVOLVEMENT_CATALOG.filter((c) => c.gated).map((c) => c.id))
    const known = new Set(INVOLVEMENT_CATALOG.map((c) => c.id))
    for (const [id, level] of Object.entries(input.levels)) {
      if (!known.has(id)) throw new BadRequestException(`알 수 없는 역량: ${id}`)
      if (level === 'auto' && gated.has(id)) {
        throw new BadRequestException(`${id} 는 우회 불가 액션이라 자동으로 둘 수 없습니다`)
      }
    }
    await this.prisma.involvementPolicy.upsert({
      where: { projectId },
      create: { projectId, levels: input.levels as never },
      update: { levels: input.levels as never },
    })
    return this.getMatrix(projectId, actor)
  }

  /** 이 이슈의 관여 뷰 — 현재 단계 + 역량별 수준·상태. */
  async itemInvolvement(workItemId: string, viewer: Principal): Promise<ItemInvolvement> {
    const item = await this.prisma.workItem.findUnique({
      where: { id: workItemId },
      select: { id: true, projectId: true, status: true, draft: true, points: true, proposedPoints: true },
    })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, viewer.id)

    const overrides = await this.levels(item.projectId)
    const categories = await this.workflow.categoryOf(item.projectId)
    const currentStage = this.stageOf(item, categories)

    // 상태 파생용 신호 — 이슈 신호에서 4상태를 유추한다(가능/실행중/확정대기/했음).
    const [childCount, bundleCount, sessionCount] = await Promise.all([
      this.prisma.workItem.count({ where: { parentId: workItemId, draft: false } }),
      this.prisma.bundle.count({ where: { workItemId } }),
      this.prisma.sessionMapping.count({ where: { workItemId } }),
    ])

    const rows: ItemInvolvementRow[] = INVOLVEMENT_CATALOG.map((c) => ({
      id: c.id,
      stage: c.stage,
      label: c.label,
      fr: c.fr,
      level: this.levelFor(c.id, c.defaultLevel, overrides),
      state: this.stateFor(c.id, {
        proposedPoints: item.proposedPoints,
        points: item.points,
        childCount,
        bundleCount,
        sessionCount,
      }),
    }))
    return { workItemId, currentStage, rows }
  }

  private stageOf(
    item: { draft: boolean; status: string },
    categories: Map<WorkItemStatus, 'todo' | 'in_progress' | 'done'>,
  ): InvolvementStage {
    if (item.draft) return 'create'
    const cat = categories.get(item.status as WorkItemStatus)
    if (cat === 'done') return 'done'
    if (cat === 'in_progress') return 'progress'
    return 'backlog'
  }

  private stateFor(
    id: string,
    ctx: {
      proposedPoints: number | null
      points: number | null
      childCount: number
      bundleCount: number
      sessionCount: number
    },
  ): InvolvementState {
    switch (id) {
      case 'decompose':
        return ctx.childCount > 0 ? 'done' : 'available'
      case 'estimate':
        // AI 추정이 대기 중이면 '확정 대기', 이미 포인트가 있으면 '했음'.
        return ctx.proposedPoints != null ? 'pending' : ctx.points != null ? 'done' : 'available'
      case 'bundle':
        return ctx.bundleCount > 0 ? 'done' : 'available'
      case 'session_map':
        return ctx.sessionCount > 0 ? 'done' : 'available'
      default:
        return 'available'
    }
  }
}
