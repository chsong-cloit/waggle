import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { SseService } from './sse.service.js'

/**
 * 수신함 서비스 — 「홈」의 «나를 기다리는 것» 라우팅.
 *
 * 인라인 승인/반려(사유 필수)를 지원한다.
 */
@Injectable()
export class InboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sse: SseService,
  ) {}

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

    const done = await this.prisma.inboxItem.update({
      where: { id: itemId },
      data: { resolvedAt: new Date() },
    })
    // 배지 숫자는 처리한 그 순간 줄어야 한다. 안 줄면 사람은 같은 것을 다시 누른다.
    await this.sse.emit(userId, 'inbox', { id: itemId, resolved: true })
    return done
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

    const done = await this.prisma.inboxItem.update({
      where: { id: itemId },
      data: { resolvedAt: new Date() },
    })
    // 배지 숫자는 처리한 그 순간 줄어야 한다. 안 줄면 사람은 같은 것을 다시 누른다.
    await this.sse.emit(userId, 'inbox', { id: itemId, resolved: true })
    return done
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
    const item = await this.prisma.inboxItem.create({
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

    /**
     * **온 것을 그 자리에서 알린다.**
     *
     * 없으면 받는 사람은 화면을 새로 고쳐야 알고, 새로 고칠 이유를 모르니 안 고친다.
     * 승인 요청이 그렇게 며칠 멈춘다 — 팀 문서 유통망의 입구가 여기다.
     */
    await this.sse.emit(data.userId, data.kind, { id: item.id, kind: data.kind, title: data.title })
    return item
  }
}
