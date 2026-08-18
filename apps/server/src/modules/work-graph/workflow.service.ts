import { BadRequestException, Injectable } from '@nestjs/common'
import {
  DEFAULT_WORKFLOW_STATES,
  validateTransitions,
  validateWorkflowStates,
  type Principal,
  type StatusCategory,
  type TransitionRule,
  type UpdateWorkflowConfig,
  type WorkflowConfig,
  type WorkflowState,
  type WorkItemStatus,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { ProjectService } from './project.service.js'

/**
 * 워크플로 (FR-30) — **상태 집합과 전이 규칙 둘 다** 프로젝트가 소유한다.
 *
 * 이전 판은 전이 규칙만 저장하고 상태는 코드에 박힌 4종이었다. 그래서 "영역 추가"가
 * 어디로도 불가능했다. 이제 상태는 데이터이고, 보드 열·번다운·완료 판정은 전부 이
 * 서비스가 돌려주는 집합을 경유한다.
 *
 * 상태 **이름**이 아니라 `category`(todo/in_progress/done)가 의미 축이다 — 팀이 열을
 * `QA 대기` 로 바꿔도 "완료로 친다"는 판단이 깨지지 않아야 하기 때문이다.
 */
@Injectable()
export class WorkflowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
  ) {}

  /** 설정 행이 없거나 비어 있으면 기본 워크플로. */
  private defaults(): WorkflowState[] {
    return DEFAULT_WORKFLOW_STATES.map((s) => ({ ...s }))
  }

  private toDto(row: {
    projectId: string
    states: unknown
    transitions: unknown
    updatedAt: Date
  }): WorkflowConfig {
    const states = (row.states as WorkflowState[]) ?? []
    return {
      projectId: row.projectId,
      states: states.length > 0 ? [...states].sort((a, b) => a.order - b.order) : this.defaults(),
      transitions: (row.transitions as TransitionRule[]) ?? [],
      updatedAt: row.updatedAt.toISOString(),
    }
  }

  /** 워크플로 조회. 설정이 없는 프로젝트도 기본 워크플로를 받는다. */
  async get(projectId: string, viewer: Principal): Promise<WorkflowConfig> {
    await this.projects.assertMember(projectId, viewer.id)
    return this.read(projectId)
  }

  /**
   * 권한 검사 없는 내부 조회 — 같은 모듈의 서비스가 상태 집합을 물을 때 쓴다.
   * 호출부가 이미 프로젝트 접근을 확인한 뒤라야 한다(AD-1: 모듈 내부 협력).
   */
  async read(projectId: string): Promise<WorkflowConfig> {
    const row = await this.prisma.workflowConfig.findUnique({ where: { projectId } })
    return row
      ? this.toDto(row)
      : {
          projectId,
          states: this.defaults(),
          transitions: [],
          updatedAt: new Date().toISOString(),
        }
  }

  /** 상태 집합만. 보드 열·리포트 축이 이걸 쓴다. */
  async states(projectId: string): Promise<WorkflowState[]> {
    return (await this.read(projectId)).states
  }

  /** 새 이슈가 들어갈 상태 — 첫 `todo` 열. 없으면 첫 열. */
  async initialStatus(projectId: string): Promise<WorkItemStatus> {
    const states = await this.states(projectId)
    return (states.find((s) => s.category === 'todo') ?? states[0]).id
  }

  /** 상태 ID → 범주. 정의에 없는 상태는 `todo` 로 본다(삭제된 열에 남은 이슈). */
  async categoryOf(projectId: string): Promise<Map<WorkItemStatus, StatusCategory>> {
    const states = await this.states(projectId)
    return new Map(states.map((s) => [s.id, s.category]))
  }

  /**
   * 워크플로 갱신.
   *
   * 상태를 지우면 그 열에 있던 이슈가 갈 곳을 잃고, 전이가 없는 상태를 남기면 보드에서
   * 영영 움직일 수 없는 이슈가 생긴다 — 둘 다 저장 시점에 막는다.
   */
  async update(
    projectId: string,
    input: UpdateWorkflowConfig,
    actor: Principal,
  ): Promise<WorkflowConfig> {
    await this.projects.assertPermission(projectId, actor.id, 'workflow_edit')
    const current = await this.read(projectId)
    const states = input.states ?? current.states
    const transitions = input.transitions ?? current.transitions

    const reasons = [
      ...validateWorkflowStates(states),
      ...validateTransitions(states, transitions),
    ]

    // 사라지는 상태에 이슈가 남아 있으면 거부한다 — 옮길 곳을 사람이 정해야 한다.
    if (input.states) {
      const keep = new Set(states.map((s) => s.id))
      const gone = current.states.filter((s) => !keep.has(s.id)).map((s) => s.id)
      if (gone.length > 0) {
        const stranded = await this.prisma.workItem.groupBy({
          by: ['status'],
          where: { projectId, status: { in: gone } },
          _count: { _all: true },
        })
        for (const row of stranded) {
          const name = current.states.find((s) => s.id === row.status)?.name ?? row.status
          reasons.push(
            `'${name}' 상태에 이슈 ${row._count._all}건이 남아 있어 지울 수 없습니다 — 먼저 옮겨 주세요`,
          )
        }
      }
    }

    if (reasons.length > 0) throw new BadRequestException(reasons.join('\n'))

    const normalized = [...states]
      .sort((a, b) => a.order - b.order)
      .map((s, i) => ({ ...s, order: i }))

    const row = await this.prisma.workflowConfig.upsert({
      where: { projectId },
      create: {
        projectId,
        states: normalized as never,
        transitions: transitions as never,
      },
      update: { states: normalized as never, transitions: transitions as never },
    })
    return this.toDto(row)
  }

  /**
   * 전이 검증 — 정의되지 않은 상태로의 이동과 규칙 위반을 막는다.
   *
   * 전이 규칙이 비어 있으면 상태 집합 안에서 자유롭게 움직인다(기본). 규칙이 하나라도
   * 있으면 그때부터는 **허용 목록**으로 동작한다.
   */
  async validateTransition(
    projectId: string,
    from: WorkItemStatus,
    to: WorkItemStatus,
    item: Record<string, unknown>,
  ): Promise<void> {
    const config = await this.read(projectId)

    // 정의에 없는 상태로는 못 간다 — 상태가 데이터가 된 이상 이 검사가 열의 무결성이다.
    if (!config.states.some((s) => s.id === to)) {
      throw new BadRequestException(
        `정의되지 않은 상태입니다: ${to} (사용 가능: ${config.states.map((s) => s.id).join(', ')})`,
      )
    }

    if (config.transitions.length === 0) return

    const rule = config.transitions.find((t) => t.from === from && t.to === to)
    if (!rule) {
      const fromName = config.states.find((s) => s.id === from)?.name ?? from
      const toName = config.states.find((s) => s.id === to)?.name ?? to
      throw new BadRequestException(`허용되지 않은 전이: ${fromName} → ${toName}`)
    }

    for (const cond of rule.conditions) {
      const itemValue = item[cond.field]
      switch (cond.operator) {
        case 'is_null':
          if (itemValue !== null && itemValue !== undefined) {
            throw new BadRequestException(`전이 조건 위반: ${cond.field} 이(가) 비어 있어야 합니다`)
          }
          break
        case 'is_not_null':
          if (itemValue === null || itemValue === undefined || itemValue === '') {
            throw new BadRequestException(`전이 조건 위반: ${cond.field} 이(가) 필요합니다`)
          }
          break
        case 'eq':
          if (String(itemValue) !== String(cond.value)) {
            throw new BadRequestException(`전이 조건 위반: ${cond.field} === ${cond.value}`)
          }
          break
        case 'neq':
          if (String(itemValue) === String(cond.value)) {
            throw new BadRequestException(`전이 조건 위반: ${cond.field} !== ${cond.value}`)
          }
          break
      }
    }
  }
}
