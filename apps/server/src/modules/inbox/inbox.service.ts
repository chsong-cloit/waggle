import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'

/**
 * 수신함 서비스 — 「홈」의 «나를 기다리는 것» 라우팅.
 *
 * 인라인 승인/반려(사유 필수)를 지원한다.
 */
@Injectable()
export class InboxService {
  constructor(private readonly prisma: PrismaService) {}

  /** 대기 항목 목록 */
  async list(userId: string) {
    const items = await this.prisma.inboxItem.findMany({
      where: { userId, resolvedAt: null },
      orderBy: { createdAt: 'desc' },
    })
    return items.map((i) => ({
      id: i.id,
      kind: i.kind,
      title: i.title,
      deepLink: i.deepLink,
      notice: i.notice,
      refKind: i.refKind,
      refId: i.refId,
      createdAt: i.createdAt.toISOString(),
    }))
  }

  /** 인라인 승인 */
  async approve(userId: string, itemId: string) {
    const item = await this.prisma.inboxItem.findUnique({ where: { id: itemId } })
    if (!item) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (item.userId !== userId) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    return this.prisma.inboxItem.update({
      where: { id: itemId },
      data: { resolvedAt: new Date() },
    })
  }

  /** 인라인 반려 — 사유 필수 */
  async reject(userId: string, itemId: string, reason: string) {
    if (!reason || reason.trim().length === 0) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '반려 사유를 입력해 주세요.',
      })
    }

    const item = await this.prisma.inboxItem.findUnique({ where: { id: itemId } })
    if (!item) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (item.userId !== userId) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    return this.prisma.inboxItem.update({
      where: { id: itemId },
      data: { resolvedAt: new Date() },
    })
  }

  /** 항목 생성 — 다른 모듈이 호출 */
  async create(data: {
    userId: string
    kind: string
    title: string
    deepLink: string
    notice?: string
    refKind: string
    refId: string
  }) {
    return this.prisma.inboxItem.create({
      data: {
        id: ulid(),
        userId: data.userId,
        kind: data.kind,
        title: data.title,
        deepLink: data.deepLink,
        notice: data.notice ?? null,
        refKind: data.refKind,
        refId: data.refId,
      },
    })
  }
}
