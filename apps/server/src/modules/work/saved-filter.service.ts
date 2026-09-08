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

  /**
   * 화면에 돌려주는 **한 가지 모양.**
   *
   * 예전에는 `list` 만 온전했고 `create`·`update`·`clone` 은 `{id,name,shared}` 만
   * 돌려줬다. 화면은 그 응답을 그대로 목록에 얹으므로 `ownerId` 가 빠진 행이 하나
   * 생기고, 그러면 **방금 저장한 조건이 「남의 것」으로 보인다** — 이름 바꾸기·삭제·
   * 팀 공유가 사라지고 구독 버튼이 뜬다. 새로고침해야 고쳐지는 종류의 버그라
   * 「내가 뭘 잘못 눌렀나」로 읽힌다.
   *
   * 쓰기 응답이 읽기 응답과 다른 모양이면 언제든 다시 어긋난다. 한 군데서 만든다.
   */
  private shape(f: { id: string; name: string; where: unknown; shared: boolean; ownerId: string }, subscribed: boolean) {
    return { id: f.id, name: f.name, where: f.where, shared: f.shared, ownerId: f.ownerId, subscribed }
  }

  /** `GET /api/saved-filters` — 내 필터 + 공유 필터 */
  async list(userId: string) {
    const filters = await this.prisma.savedQuery.findMany({
      where: { OR: [{ ownerId: userId }, { shared: true }] },
      include: { subs: { where: { userId } } },
    })
    return filters.map((f: any) => this.shape(f, f.subs.length > 0))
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
    return this.shape(filter, false)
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
    const subscribed = await this.prisma.savedQuerySubscription.count({
      where: { queryId: filterId, userId },
    })
    return this.shape(updated, subscribed > 0)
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
    return this.shape(cloned, false)
  }
}
