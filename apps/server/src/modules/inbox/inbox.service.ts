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
  async approve(userId: string, itemId: string, settle?: Settle) {
    const item = await this.prisma.inboxItem.findUnique({ where: { id: itemId } })
    if (!item) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (item.userId !== userId) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    // 대상을 먼저 처리한다 — 던지면 줄은 닫히지 않고 목록에 남는다.
    const outcome = await settle?.(item)
    return this.close(userId, itemId, outcome)
  }

  /**
   * 인라인 반려 — 사유 필수. 승인과 마찬가지로 **실제로 반려한다.**
   *
   * 사유를 받아 놓고 버리지 않는다 — 반려된 사람이 이유를 모르면 같은 문서를
   * 그대로 다시 올린다(F-10 ⑦: 사유가 이력에 남는다).
   */
  async reject(userId: string, itemId: string, reason: string, settle?: Settle) {
    if (!reason || reason.trim().length === 0) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        // 화면(`today` §7 «반려 사유 필수»)과 같은 문장 — 화면이 먼저 막지만, 주소로 부르면 여기서 막힌다.
        message: '반려 사유를 적어야 합니다.',
      })
    }

    const item = await this.prisma.inboxItem.findUnique({ where: { id: itemId } })
    if (!item) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (item.userId !== userId) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    const outcome = await settle?.(item)
    return this.close(userId, itemId, outcome)
  }

  /**
   * 줄을 닫는다. 대상이 **이미 처리돼 있었으면**(`stale`) 줄은 닫되 그렇다고 말한다.
   *
   * 다른 팀장이 먼저 승인·반려했거나 문서가 지워진 경우다. 줄을 남기면 영영 못 지우고,
   * 「처리했습니다」로 답하면 내가 승인한 것처럼 보인다 — 남이 반려한 문서였을 수도 있다.
   */
  private async close(userId: string, itemId: string, outcome: SettleOutcome) {
    const done = await this.prisma.inboxItem.update({
      where: { id: itemId },
      data: { resolvedAt: new Date() },
    })
    // 배지 숫자는 처리한 그 순간 줄어야 한다. 안 줄면 사람은 같은 것을 다시 누른다.
    await this.sse.emit(userId, 'inbox', { id: itemId, resolved: true })
    if (outcome === 'stale') {
      throw new UnprocessableEntityException({
        code: 'already_settled',
        message: '이미 처리된 요청입니다. 목록에서 정리했습니다.',
      })
    }
    return done
  }

  /**
   * 같은 대상을 가리키는 줄을 **모든 사람에게서** 닫는다.
   *
   * 승인 요청은 팀장·관리자 전원에게 간다(한 사람에게만 넣으면 그 사람이 없을 때 멈춘다).
   * 그런데 한 사람이 처리해도 나머지 사람의 줄은 열린 채 남았다. 그 줄에서 승인을 누르면
   * 「검토 대기 상태만 승인할 수 있습니다」로 실패하고, 실패하면 줄을 닫지 않으므로
   * **영영 지울 수 없는 줄**이 된다 — 문서가 많을수록 팀장 수신함이 그런 줄로 찬다.
   *
   * 처리한 쪽이 부른다(`DocService.approve`·`reject`·`remove`). 배지는 그 자리에서 줄어야
   * 하므로 닫은 사람마다 스트림을 보낸다.
   */
  async resolveByRef(ref: { kind: string; refKind: string; refId: string }): Promise<void> {
    const open = await this.prisma.inboxItem.findMany({
      where: { kind: ref.kind, refKind: ref.refKind, refId: ref.refId, resolvedAt: null },
      select: { id: true, userId: true },
    })
    if (open.length === 0) return
    await this.prisma.inboxItem.updateMany({
      where: { id: { in: open.map((o) => o.id) } },
      data: { resolvedAt: new Date() },
    })
    await Promise.all(open.map((o) => this.sse.emit(o.userId, 'inbox', { id: o.id, resolved: true })))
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
     *
     * 알림 적재가 실패해도 여기서 던지지 않는다(`emit` 이 기록하고 삼킨다). 줄은 이미
     * 생겼다 — 예전에는 그 뒤 알림 실패가 요청을 500 으로 만들어, 승인 요청이 들어갔는데
     * 올린 사람은 실패한 줄 알았다. 줄 자체를 못 쓴 것은 위에서 그대로 올라간다.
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

/** `stale` — 대상이 이미 처리돼 있었다(남이 먼저 처리했거나 지워졌다). 줄만 닫는다. */
export type SettleOutcome = void | 'stale'
export type Settle = (item: InboxRow) => Promise<SettleOutcome>
