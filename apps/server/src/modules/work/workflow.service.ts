import { Injectable, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { AuditService } from '../safety/audit.service.js'
import { checkTransitionRules } from './work-rules.js'
import { rejectInvalid } from './guards.js'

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
  constructor(
    private readonly prisma: PrismaService,
    /** 워크플로 저장은 같은 트랜잭션에 기록한다(A-7). 행위자는 기록부가 요청의 로그인 사용자로 채운다. */
    private readonly audit: AuditService,
  ) {}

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

  /**
   * `PUT /api/projects/:id/workflow` — 전체 워크플로 저장.
   *
   * **한 덩어리로 바꾼다.** 예전에는 전이를 다 지운 뒤 하나씩 만들었는데 트랜잭션이 없어서,
   * 중간에 한 줄이 실패하면 지운 것만 남았다 — 보드에서 카드를 한 칸도 못 옮기는 프로젝트가
   * 「저장 실패」 한 줄과 함께 생겼다.
   *
   * 들어온 줄은 먼저 다 본다:
   * - 시작·도착이 **이 프로젝트의 상태**인가 — 남의 상태 id 로 만든 전이는 이 보드 어디서도
   *   탈 수 없고, 예전 중복 검사는 프로젝트를 안 봐서 남의 전이를 «이미 있음»으로 셌다
   * - 조건·검사·후처리가 **실행기가 아는 종류**인가(`work-rules.ts` 의 목록) — 모르는 것을
   *   저장해 두면 실행 때 조용히 통과하거나 아무 일도 안 했다
   */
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
    if (!Array.isArray(body?.transitions)) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '전이 목록이 없습니다.' })
    }

    const statuses = await this.prisma.status.findMany({ where: { projectId }, select: { id: true, name: true } })
    const statusIds = new Set(statuses.map((s) => s.id))

    const rows: Array<{
      fromStatusId: string; toStatusId: string; name: string
      conditions: unknown[]; validators: unknown[]; postFunctions: unknown[]
    }> = []
    // 같은 시작→도착은 한 줄뿐이다(DB 유일 제약도 프로젝트 단위). 먼저 온 줄을 쓴다.
    const seen = new Set<string>()
    for (const t of body.transitions) {
      if (!statusIds.has(t?.fromStatusId) || !statusIds.has(t?.toStatusId)) {
        throw new UnprocessableEntityException({ code: 'validation_failed', message: '이 프로젝트에 없는 상태를 잇는 전이가 있습니다.' })
      }
      const name = typeof t.name === 'string' ? t.name.trim() : ''
      if (!name) {
        throw new UnprocessableEntityException({ code: 'validation_failed', message: '이름이 빈 전이가 있습니다.' })
      }
      const { conditions, validators, postFunctions } = rejectInvalid(() => checkTransitionRules(name, t))

      const pair = `${t.fromStatusId}>${t.toStatusId}`
      if (seen.has(pair)) continue
      seen.add(pair)
      rows.push({ fromStatusId: t.fromStatusId, toStatusId: t.toStatusId, name, conditions, validators, postFunctions })
    }

    await this.prisma.$transaction(async (tx) => {
      const before = await tx.transition.count({ where: { projectId } })
      await tx.transition.deleteMany({ where: { projectId } })
      if (rows.length > 0) {
        await tx.transition.createMany({
          data: rows.map((r) => ({
            id: ulid(),
            projectId,
            fromStatusId: r.fromStatusId,
            toStatusId: r.toStatusId,
            name: r.name,
            conditions: r.conditions as any,
            validators: r.validators as any,
            postFunctions: r.postFunctions as any,
          })),
        })
      }
      // 전이는 통째로 갈린다 — 무엇이 남았는지를 «시작 → 도착» 으로 적는다(이름·규칙 종류까지).
      await this.audit.record({
        action: 'workflow.saved', actorKind: 'human',
        targetKind: 'project', targetId: projectId,
        detail: {
          before,
          transitions: rows.map((r) => ({
            from: r.fromStatusId, to: r.toStatusId, name: r.name,
            validators: r.validators.map((v) => (v as { type?: unknown }).type ?? null),
          })),
        },
      }, tx)
    })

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
}
