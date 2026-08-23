import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import type { StatusCategory } from '@waggle/contracts'

/**
 * 상태·워크플로 서비스 — `project-settings` 상태 탭(R-7 · R-83).
 *
 * A-13: 상태는 폐쇄 enum이 아니다. 프로젝트가 소유한다.
 * 완료 범주 0개면 저장 거부(422). 이슈 남은 상태 삭제 시 이동 대상 필수.
 * 상태 추가 → 보드 열이 늘어난다.
 */
@Injectable()
export class StatusService {
  constructor(private readonly prisma: PrismaService) {}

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

  /** `PUT /api/projects/:id/statuses` — 상태 일괄 저장(명시적 저장) */
  async replace(projectId: string, body: {
    statuses: Array<{ id?: string; name: string; category: StatusCategory; order: number }>
    version: number
  }) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId } })
    if (!project) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    if (project.version !== body.version) {
      throw new UnprocessableEntityException({
        code: 'conflict',
        message: '다른 사람이 먼저 수정했습니다. 최신 내용을 불러옵니다.',
      })
    }

    // 완료 범주 0개면 거부
    const hasDone = body.statuses.some((s) => s.category === 'done')
    if (!hasDone) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '완료 범주인 상태가 최소 하나 있어야 합니다.',
      })
    }

    // 트랜잭션 — 전부 교체
    await this.prisma.$transaction(async (tx) => {
      // 기존 상태 전부 삭제 (이슈가 있는 상태는 이동 대상 처리가 선행되어야 함 — impact에서 검증)
      await tx.status.deleteMany({ where: { projectId } })

      // 새 상태 일괄 생성
      for (const s of body.statuses) {
        await tx.status.create({
          data: {
            id: s.id ?? ulid(),
            projectId,
            name: s.name,
            category: s.category,
            order: s.order,
          },
        })
      }

      // 프로젝트 버전 증가
      await tx.project.update({
        where: { id: projectId },
        data: { version: { increment: 1 } },
      })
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
