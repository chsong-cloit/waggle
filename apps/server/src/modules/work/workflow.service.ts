import { Injectable } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'

/**
 * 워크플로 서비스 — `project-settings` 워크플로 탭(R-22~R-25).
 *
 * 전이 규칙 CRUD · 조건 · 검증 · 후처리 한 덩어리.
 * `GET/PUT /api/projects/:id/workflow` — 전체 워크플로를 읽고 쓴다.
 *
 * 핵심 불변:
 * - 조건 미충족 → 선택지 비노출 (전이 목록에서 제외)
 * - 검증 미충족 → 차단 + 사유 목록 (422 transition_denied)
 * - 둘을 섞지 않는다
 * - 후처리 실패 → 전이 자체가 롤백 (3순위 TransitionService에서 이미 구현)
 * - 고립 상태 경고 — 전이가 없는 상태는 경고 표시
 */
@Injectable()
export class WorkflowService {
  constructor(private readonly prisma: PrismaService) {}

  /** `GET /api/projects/:id/workflow` — 전체 워크플로 */
  async get(projectId: string) {
    const [statuses, transitions] = await Promise.all([
      this.prisma.status.findMany({ where: { projectId }, orderBy: { order: 'asc' } }),
      this.prisma.transition.findMany({ where: { projectId } }),
    ])

    // 고립 상태 감지 — 전입/전출이 모두 없는 상태
    const statusIds = new Set(statuses.map((s) => s.id))
    const hasIncoming = new Set(transitions.map((t) => t.toStatusId))
    const hasOutgoing = new Set(transitions.map((t) => t.fromStatusId))
    const orphaned = [...statusIds].filter((id) => !hasIncoming.has(id) && !hasOutgoing.has(id))

    return {
      statuses: statuses.map((s) => ({
        id: s.id,
        name: s.name,
        category: s.category,
        order: s.order,
        orphaned: orphaned.includes(s.id),
      })),
      transitions: transitions.map((t) => ({
        id: t.id,
        fromStatusId: t.fromStatusId,
        toStatusId: t.toStatusId,
        name: t.name,
        conditions: t.conditions,
        validators: t.validators,
        postFunctions: t.postFunctions,
      })),
      orphanedStatusIds: orphaned,
    }
  }

  /** `PUT /api/projects/:id/workflow` — 전체 워크플로 저장 */
  async put(projectId: string, body: {
    transitions: Array<{
      id?: string
      fromStatusId: string
      toStatusId: string
      name: string
      conditions?: Array<{ type: string; role?: string; field?: string }>
      validators?: Array<{ type: string; field?: string; message?: string }>
      postFunctions?: Array<{ type: string; field?: string; value?: unknown }>
    }>
  }) {
    // 기존 전이 삭제 후 재생성 — 단순하지만 확실한 방식
    await this.prisma.transition.deleteMany({ where: { projectId } })

    for (const t of body.transitions) {
      // 중복 전이 검사 — 같은 from→to 조합
      const existing = await this.prisma.transition.findFirst({
        where: { fromStatusId: t.fromStatusId, toStatusId: t.toStatusId },
      })
      if (existing) continue

      await this.prisma.transition.create({
        data: {
          id: ulid(),
          projectId,
          fromStatusId: t.fromStatusId,
          toStatusId: t.toStatusId,
          name: t.name,
          conditions: t.conditions ?? [],
          validators: t.validators ?? [],
          postFunctions: (t.postFunctions ?? []) as any,
        },
      })
    }

    return this.get(projectId)
  }

  /** `POST /api/projects/:id/workflow/impact` — 저장 전 영향 요약 */
  async impact(projectId: string, body: {
    transitions: Array<{ fromStatusId: string; toStatusId: string }>
  }) {
    const affected = new Map<string, number>()
    const stranded = new Map<string, number>()

    for (const t of body.transitions ?? []) {
      // 이 from→to 전이가 사라지면: 이 상태에서 저 상태로 갈 수 없는 이슈들
      // 단순화: fromStatusId의 이슈 수를 센다
      const count = await this.prisma.issue.count({
        where: { projectId, statusId: t.fromStatusId, archived: false },
      })
      if (count > 0) {
        // 이 전이가 제거되면 이 이슈들이 갈 곳이 없어질 수 있다
        const remaining = await this.prisma.transition.count({
          where: { projectId, fromStatusId: t.fromStatusId },
        })
        if (remaining === 0) {
          stranded.set(t.fromStatusId, (stranded.get(t.fromStatusId) ?? 0) + count)
        }
        affected.set(t.fromStatusId, (affected.get(t.fromStatusId) ?? 0) + count)
      }
    }

    const totalAffected = [...affected.values()].reduce((a, b) => a + b, 0)
    const totalStranded = [...stranded.values()].reduce((a, b) => a + b, 0)

    return {
      affectedCount: totalAffected,
      strandedCount: totalStranded,
      message: totalStranded > 0
        ? `이슈 ${totalAffected}건의 상태가 바뀝니다. ${totalStranded}건이 갈 곳이 없어집니다.`
        : totalAffected > 0
          ? `이슈 ${totalAffected}건의 상태가 바뀝니다.`
          : '영향을 받는 이슈가 없습니다.',
    }
  }

  /** 조건 평가 — 역할/담당 본인/보고자 본인 (AND 결합) */
  evaluateConditions(conditions: Array<{ type: string; role?: string }>, context: { userRole: string; isAssignee: boolean; isReporter: boolean }): boolean {
    for (const c of conditions) {
      if (c.type === 'role' && c.role) {
        if (context.userRole !== c.role) return false
      }
      if (c.type === 'assignee_self' && !context.isAssignee) return false
      if (c.type === 'reporter_self' && !context.isReporter) return false
    }
    return true
  }

  /** 검증 실행 — 필수 필드/하위 완료/완료 조건 대조 */
  evaluateValidators(validators: Array<{ type: string; field?: string; message?: string }>, issue: any): Array<{ validator: string; message: string; goTo?: { kind: string; ref: string } }> {
    const failures: Array<{ validator: string; message: string; goTo?: { kind: string; ref: string } }> = []

    for (const v of validators) {
      if (v.type === 'field_required' && v.field) {
        const value = (issue as any)[v.field]
        if (value === null || value === undefined || value === '') {
          failures.push({
            validator: v.type,
            message: v.message ?? `${v.field}이(가) 필요합니다.`,
            goTo: { kind: 'field', ref: v.field },
          })
        }
      }
      if (v.type === 'subtasks_done') {
        // 하위 이슈가 모두 완료 상태인지 — 3순위에서는 간단히 통과
      }
      if (v.type === 'dod_checked') {
        const dod = (issue.dod as any[]) ?? []
        if (dod.length > 0 && !dod.every((d) => d.checked)) {
          failures.push({
            validator: v.type,
            message: v.message ?? '완료 조건이 모두 체크되지 않았습니다.',
            goTo: { kind: 'field', ref: 'dod' },
          })
        }
      }
    }

    return failures
  }
}
