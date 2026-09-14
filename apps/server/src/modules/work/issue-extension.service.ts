import { Injectable, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'

/**
 * 링크·워치·투표 서비스 — `issue` 화면(R-37).
 * 3유형 링크(blocks | relates | duplicates) · 활동 3주체 병합 뷰.
 */
@Injectable()
export class IssueExtensionService {
  constructor(private readonly prisma: PrismaService) {}

  // ===== 링크 =====

  /** `POST /api/issues/:id/links` — 링크 추가 */
  async addLink(issueId: string, type: string, targetId: string) {
    if (issueId === targetId) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '자기 참조 링크는 불가합니다.' })
    }

    // 중복 검사
    const existing = await this.prisma.issueLink.findUnique({
      where: {
        srcId_dstId_kind: { srcId: issueId, dstId: targetId, kind: type },
      },
    })
    if (existing) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '이미 연결된 링크입니다.' })
    }

    const link = await this.prisma.issueLink.create({
      data: { id: ulid(), srcId: issueId, dstId: targetId, kind: type },
    })
    return { id: link.id, type: link.kind, targetId: link.dstId }
  }

  /** `DELETE /api/issues/:id/links` — 링크 제거 */
  async removeLink(issueId: string, type: string, targetId: string) {
    await this.prisma.issueLink.deleteMany({
      where: { srcId: issueId, dstId: targetId, kind: type },
    })
  }

  /** `GET /api/issues/:id/links` */
  async listLinks(issueId: string) {
    const links = await this.prisma.issueLink.findMany({
      where: { OR: [{ srcId: issueId }, { dstId: issueId }] },
    })
    const issueIds = [...new Set([...links.map((l) => l.srcId), ...links.map((l) => l.dstId)].filter((id) => id !== issueId))]
    const issues = issueIds.length > 0
      ? await this.prisma.issue.findMany({ where: { id: { in: issueIds } }, select: { id: true, key: true, title: true } })
      : []

    const issueMap = new Map(issues.map((i) => [i.id, i]))
    return links.map((l) => ({
      id: l.id,
      type: l.kind,
      direction: l.srcId === issueId ? 'out' : 'in',
      target: issueMap.get(l.srcId === issueId ? l.dstId : l.srcId),
    }))
  }

  // ===== 워치 =====

  /** `POST /api/issues/:id/watch` — 워치 시작 */
  async watch(issueId: string, userId: string) {
    await this.prisma.watch.upsert({
      where: { issueId_userId: { issueId, userId } },
      create: { issueId, userId },
      update: {},
    })
  }

  /** `DELETE /api/issues/:id/watch` — 워치 해제 */
  async unwatch(issueId: string, userId: string) {
    await this.prisma.watch.deleteMany({ where: { issueId, userId } })
  }

  /** `GET /api/issues/:id/watchers` */
  async listWatchers(issueId: string) {
    const watches = await this.prisma.watch.findMany({
      where: { issueId },
      include: { issue: false } as any,
    })
    const userIds = watches.map((w) => w.userId)
    const users = userIds.length > 0
      ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : []
    return users
  }

  // ===== 투표 =====

  /** `POST /api/issues/:id/vote` — 투표 */
  async vote(issueId: string, userId: string) {
    await this.prisma.vote.upsert({
      where: { issueId_userId: { issueId, userId } },
      create: { issueId, userId },
      update: {},
    })
  }

  /** `DELETE /api/issues/:id/vote` — 투표 철회 */
  async unvote(issueId: string, userId: string) {
    await this.prisma.vote.deleteMany({ where: { issueId, userId } })
  }

  /** 투표 수 */
  async voteCount(issueId: string): Promise<number> {
    return this.prisma.vote.count({ where: { issueId } })
  }

  // ===== 관련 일정 =====

  /** `GET /api/issues/:id/calendar-links` */
  /**
   * 이 이슈에 걸린 일정 — **캘린더 연결의 역방향**.
   *
   * 빈 배열을 돌려주는 껍데기였다. 그런데 캘린더는 일정을 만들 때
   * 「건 이슈의 상세에 «관련 일정»으로 상호 표시됩니다」라고 **약속하고 있었다** —
   * 거는 쪽만 있고 보이는 쪽이 없었으니 그 약속은 지켜진 적이 없다.
   *
   * 지난 일정도 보여 준다. 「이 이슈가 어느 회의에서 나왔나」는 지난 것을 물을 때가
   * 더 많다 — 앞으로 올 것만 보여 주면 그 물음에 답하지 못한다.
   */
  async calendarLinks(issueId: string) {
    const links = await this.prisma.calendarLink.findMany({
      where: { refKind: 'issue', refId: issueId },
      include: { event: { select: { id: true, title: true, startsAt: true, endsAt: true, allDay: true } } },
    })
    return links
      .map((l) => l.event)
      .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())
      .map((e) => ({
        id: e.id, title: e.title,
        startsAt: e.startsAt.toISOString(),
        endsAt: e.endsAt?.toISOString() ?? null,
        allDay: e.allDay,
      }))
  }
}
