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

  /**
   * 인라인 승인 — **실제로 승인한다.**
   *
   * 예전에는 수신함 줄만 «처리됨»으로 바꿨다. 화면은 「처리했습니다」라고 답했고,
   * 문서는 `review` 에 그대로 남았다 — 팀장은 승인한 줄 알고 넘어가고, 그 문서는
   * 아무의 AI 에도 안 실렸다. 홈의 «나를 기다리는 것»은 이 제품에서 사람이 매일
   * 가장 먼저 보는 자리인데, 거기 버튼이 아무것도 안 하고 있었다.
   *
   * 대상 처리를 먼저 하고, **성공했을 때만** 줄을 닫는다. 순서가 반대면 승인에
   * 실패한 항목이 목록에서 사라져 다시 손댈 길이 없어진다.
   */
  async approve(userId: string, itemId: string, settle?: (item: InboxRow) => Promise<void>) {
    const item = await this.prisma.inboxItem.findUnique({ where: { id: itemId } })
    if (!item) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (item.userId !== userId) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    // 대상을 먼저 처리한다 — 던지면 줄은 닫히지 않고 목록에 남는다.
    await settle?.(item)

    const done = await this.prisma.inboxItem.update({
      where: { id: itemId },
      data: { resolvedAt: new Date() },
    })
    // 배지 숫자는 처리한 그 순간 줄어야 한다. 안 줄면 사람은 같은 것을 다시 누른다.
    await this.sse.emit(userId, 'inbox', { id: itemId, resolved: true })
    return done
  }

  /**
   * 인라인 반려 — 사유 필수. 승인과 마찬가지로 **실제로 반려한다.**
   *
   * 사유를 받아 놓고 버리지 않는다 — 반려된 사람이 이유를 모르면 같은 문서를
   * 그대로 다시 올린다(F-10 ⑦: 사유가 이력에 남는다).
   */
  async reject(userId: string, itemId: string, reason: string, settle?: (item: InboxRow) => Promise<void>) {
    if (!reason || reason.trim().length === 0) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '반려 사유를 입력해 주세요.',
      })
    }

    const item = await this.prisma.inboxItem.findUnique({ where: { id: itemId } })
    if (!item) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (item.userId !== userId) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    await settle?.(item)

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

/**
 * 처리할 대상을 가리키는 수신함 한 줄.
 *
 * 실제 처리(팀 문서 승인 등)는 `settle` 로 **부르는 쪽이** 넣는다. 여기서 직접
 * 부르지 않는 이유: 팀 문서 쪽이 이 서비스를 쓰므로(승인 요청 넣기) 반대로
 * 이 서비스가 그쪽을 import 하면 두 파일이 서로를 불러 초기화 전에 닿는다.
 */
export interface InboxRow {
  id: string
  kind: string
  refKind: string | null
  refId: string | null
}
