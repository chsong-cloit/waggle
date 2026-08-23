import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'

/**
 * 저장 조건 서비스 — `issues` 화면(R-39).
 * 저장·공유·구독·복제·삭제.
 */
@Injectable()
export class SavedFilterService {
  constructor(private readonly prisma: PrismaService) {}

  /** `GET /api/saved-filters` — 내 필터 + 공유 필터 */
  async list(userId: string) {
    const filters = await this.prisma.savedQuery.findMany({
      where: { OR: [{ ownerId: userId }, { shared: true }] },
      include: { subs: { where: { userId } } },
    })
    return filters.map((f: any) => ({
      id: f.id,
      name: f.name,
      where: f.where,
      shared: f.shared,
      ownerId: f.ownerId,
      subscribed: f.subs.length > 0,
    }))
  }

  /** `POST /api/saved-filters` — 저장 */
  async create(userId: string, body: { name: string; where: Record<string, unknown>; shared?: boolean }) {
    const filter = await this.prisma.savedQuery.create({
      data: {
        id: ulid(),
        ownerId: userId,
        name: body.name,
        where: body.where as any,
        shared: body.shared ?? false,
      },
    })
    return { id: filter.id, name: filter.name, shared: filter.shared }
  }

  /** `PATCH /api/saved-filters/:id` — 수정 (본인만) */
  async update(filterId: string, userId: string, body: { name?: string; shared?: boolean }) {
    const filter = await this.prisma.savedQuery.findUnique({ where: { id: filterId } })
    if (!filter) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (filter.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '본인만 수정할 수 있습니다.' })
    }

    const updated = await this.prisma.savedQuery.update({
      where: { id: filterId },
      data: {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.shared !== undefined ? { shared: body.shared } : {}),
      },
    })
    return { id: updated.id, name: updated.name, shared: updated.shared }
  }

  /** `DELETE /api/saved-filters/:id` — 삭제 (본인만) */
  async remove(filterId: string, userId: string) {
    const filter = await this.prisma.savedQuery.findUnique({ where: { id: filterId } })
    if (!filter) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (filter.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '본인만 삭제할 수 있습니다.' })
    }
    await this.prisma.savedQuery.delete({ where: { id: filterId } })
  }

  /** `POST /api/saved-filters/:id/subscribe` — 구독 */
  async subscribe(filterId: string, userId: string) {
    const filter = await this.prisma.savedQuery.findUnique({ where: { id: filterId } })
    if (!filter) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    await this.prisma.savedQuerySubscription.upsert({
      where: { queryId_userId: { queryId: filterId, userId } },
      create: { queryId: filterId, userId },
      update: {},
    })
  }

  /** `DELETE /api/saved-filters/:id/subscribe` — 구독 해제 */
  async unsubscribe(filterId: string, userId: string) {
    const filter = await this.prisma.savedQuery.findUnique({ where: { id: filterId } })
    if (!filter) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    await this.prisma.savedQuerySubscription.deleteMany({
      where: { queryId: filterId, userId },
    })
  }

  /** `POST /api/saved-filters/:id/clone` — 복제 */
  async clone(filterId: string, userId: string) {
    const filter = await this.prisma.savedQuery.findUnique({ where: { id: filterId } })
    if (!filter) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    const cloned = await this.prisma.savedQuery.create({
      data: {
        id: ulid(),
        ownerId: userId,
        name: `${filter.name} (복제)`,
        where: filter.where as any,
        shared: false,
      },
    })
    return { id: cloned.id, name: cloned.name }
  }
}
