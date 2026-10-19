import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import type { StatusCategory } from '@waggle/contracts'
import { AuditService } from '../safety/audit.service.js'
import { planStatusSave } from './work-rules.js'
import { rejectInvalid } from './guards.js'

/**
 * 상태·워크플로 서비스 — `project-settings` 상태 탭(R-7 · R-83).
 *
 * A-13: 상태는 폐쇄 enum이 아니다. 프로젝트가 소유한다.
 * 완료 범주 0개면 저장 거부(422). 이슈 남은 상태 삭제 시 이동 대상 필수(`moveTo`, 없으면 422).
 * 상태 추가 → 보드 열이 늘어난다.
 */
@Injectable()
export class StatusService {
  constructor(
    private readonly prisma: PrismaService,
    /** 상태 저장은 같은 트랜잭션에 기록한다(A-7) — 상태를 지우면 그 상태의 전이도 사라지는 무거운 저장이다. */
    private readonly audit: AuditService,
  ) {}

  /** `GET /api/projects/:id/statuses` — 상태 목록(순서대로) */
  async list(projectId: string) {
    const statuses = await this.prisma.status.findMany({
      where: { projectId },
      orderBy: { order: 'asc' },
    })
    return statuses.map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category as StatusCategory,
      order: s.order,
    }))
  }

  /**
   * `PUT /api/projects/:id/statuses` — 상태 일괄 저장(명시적 저장).
   *
   * **지우고 다시 만들지 않는다.** 예전에는 상태를 전부 지운 뒤 새로 만들었다. 전이는
   * 상태를 가리키고 상태가 지워지면 따라 지워지므로(FK CASCADE), 이름 하나만 고쳐 저장해도
   * 워크플로의 전이가 **전멸했다** — 보드에서 카드를 한 칸도 못 옮기게 되고, 화면은
   * 「저장했습니다」라고 말했다. 사라진 상태에 있던 이슈는 없는 상태를 가리킨 채 남았다.
   *
   * 그래서 바뀐 것만 고친다:
   * - 남는 상태(id 가 있는 줄) → 이름·범주·순서만 고친다. 전이는 그대로 산다
   * - 빠진 상태 → 그 상태만 지운다(그 상태의 전이도 함께 — 갈 수 없는 길이 된다)
   * - 새 상태(id 가 없는 줄) → 만든다
   *
   * **이슈가 남은 상태는 옮겨 갈 곳을 받아야 지운다**(R-7). `moveTo` 에 «지우는 상태 → 남는
   * 상태»를 적어 보내면 이슈를 그리로 옮기고 지운다. 없으면 거절한다 — 갈 곳 없는 이슈를
   * 만들어 놓고 저장됐다고 하지 않는다.
   */
  async replace(projectId: string, body: {
    statuses: Array<{ id?: string; name: string; category: StatusCategory; order: number }>
    version: number
    moveTo?: Record<string, string>
  }, actorId?: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId } })
    if (!project) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    if (project.version !== body.version) {
      throw new UnprocessableEntityException({
        code: 'conflict',
        message: '다른 사람이 먼저 수정했습니다. 최신 내용을 불러옵니다.',
      })
    }

    const existing = await this.prisma.status.findMany({ where: { projectId } })
    // 무엇이 남고·사라지고·새로 생기고, 이슈가 어디로 가나 — 판정은 순수 함수 한 곳에 있다.
    const { rows, removed, moveTo, renamed } = rejectInvalid(() => planStatusSave(existing, body.statuses, body.moveTo))
    const removedIds = removed.map((s) => s.id)

    // 이슈가 남은 상태를 이동 대상 없이 지우려 하면 거절한다 — `impact` 가 세는 것과 같은 기준.
    const stranded: string[] = []
    for (const s of removed) {
      if (moveTo[s.id]) continue
      const n = await this.prisma.issue.count({ where: { projectId, statusId: s.id, archived: false } })
      if (n > 0) stranded.push(`«${s.name}» ${n}건`)
    }
    if (stranded.length > 0) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: `이슈가 남은 상태는 옮겨 갈 상태를 정해야 지울 수 있습니다 — ${stranded.join(' · ')}`,
      })
    }

    const categoryOf = new Map(rows.filter((r) => r.id).map((r) => [r.id!, r.category]))

    await this.prisma.$transaction(async (tx) => {
      // ① 옮길 이슈부터 옮긴다 — 상태를 먼저 지우면 이슈가 없는 상태를 가리키는 순간이 생긴다.
      for (const [from, to] of Object.entries(moveTo)) {
        const moving = await tx.issue.findMany({ where: { projectId, statusId: from }, select: { id: true, archived: true } })
        if (moving.length === 0) continue
        const ids = moving.map((i) => i.id)
        const toDone = categoryOf.get(to) === 'done'
        // 완료 일시는 전이와 같은 규칙 — 완료 범주로 들어가면 찍고, 나오면 지운다.
        // 이미 완료였던 것의 일시는 덮지 않는다(언제 끝났는지가 사라진다).
        await tx.issue.updateMany({
          where: { id: { in: ids } },
          data: { statusId: to, version: { increment: 1 }, ...(toDone ? {} : { doneAt: null }) },
        })
        if (toDone) {
          await tx.issue.updateMany({ where: { id: { in: ids }, doneAt: null }, data: { doneAt: new Date() } })
        }
        await tx.activity.createMany({
          data: moving.filter((i) => !i.archived).map((i) => ({
            id: ulid(), issueId: i.id, actorKind: 'human', actorId: actorId ?? null,
            field: 'status', before: from, after: to,
          })),
        })
      }

      // ② 빠진 상태만 지운다. 그 상태를 잇던 전이는 FK 로 함께 사라진다 — 갈 수 없는 길이다.
      if (removed.length > 0) {
        await tx.status.deleteMany({ where: { projectId, id: { in: removedIds } } })
      }

      // ③ 남는 상태는 고친다. 이름을 서로 맞바꾸는 저장(«A»↔«B»)이 유일 제약에 걸리지 않게
      // 바뀌는 이름은 잠깐 겹치지 않는 이름으로 비켜 둔 뒤 제 이름을 준다.
      for (const id of renamed) {
        await tx.status.update({ where: { id }, data: { name: `__저장중__${id}` } })
      }
      for (const r of rows) {
        if (!r.id) continue
        await tx.status.update({
          where: { id: r.id },
          data: { name: r.name, category: r.category, order: r.order },
        })
      }

      // ④ 새 상태
      for (const r of rows) {
        if (r.id) continue
        await tx.status.create({
          data: { id: ulid(), projectId, name: r.name, category: r.category, order: r.order },
        })
      }

      // 프로젝트 버전 증가 — 읽은 버전일 때만. 그 사이 먼저 저장한 사람이 있으면 통째로 되돌린다.
      const bumped = await tx.project.updateMany({
        where: { id: projectId, version: body.version },
        data: { version: { increment: 1 } },
      })
      if (bumped.count === 0) {
        throw new UnprocessableEntityException({
          code: 'conflict',
          message: '다른 사람이 먼저 수정했습니다. 최신 내용을 불러옵니다.',
        })
      }

      await this.audit.record({
        action: 'statuses.saved', actorKind: 'human', ...(actorId ? { actorId } : {}),
        targetKind: 'project', targetId: projectId,
        detail: {
          version: body.version + 1,
          statuses: rows.map((r) => ({ ...(r.id ? { id: r.id } : {}), name: r.name, category: r.category })),
          removed: removed.map((s) => ({ id: s.id, name: s.name })),
          moveTo,
        },
      }, tx)
    })

    return this.list(projectId)
  }

  /** `POST /api/projects/:id/statuses/impact` — 저장 전 영향 요약 */
  async impact(projectId: string, body: {
    statuses: Array<{ id?: string; name: string; category: StatusCategory; order: number }>
  }) {
    const existing = await this.prisma.status.findMany({ where: { projectId } })
    const existingIds = new Set(existing.map((s) => s.id))
    const newIds = new Set((body.statuses ?? []).map((s) => s.id).filter(Boolean) as string[])

    // 사라지는 상태 — 이슈가 있는지 확인
    const removedIds = [...existingIds].filter((id) => !newIds.has(id))
    const strandedIssues: Array<{ id: string; key: string; statusId: string }> = []

    for (const statusId of removedIds) {
      const issues = await this.prisma.issue.findMany({
        where: { statusId, archived: false },
        select: { id: true, key: true, statusId: true },
      })
      strandedIssues.push(...issues.map((i) => ({ id: i.id, key: i.key, statusId: i.statusId ?? '' })))
    }

    // 고립 상태 — 어느 상태로도 갈 수 없게 되는 상태
    // (전이가 정의되지 않은 상태는 allowAnyTransition=true이면 고립 아님)
    const isolatedStatuses: string[] = []

    return {
      columnsBefore: existing.length,
      columnsAfter: body.statuses.length,
      strandedIssues,
      isolatedStatuses,
    }
  }
}
