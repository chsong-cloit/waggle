import { Injectable } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { searchDocs } from '../knowledge/doc-search.js'

/**
 * 검색 서비스 — §2-1 통합 검색.
 *
 * 에픽·이슈·문서·스킬 4유형 동시 검색. **대소문자를 가리지 않는다** — 「API」로 찾으면
 * 「api 키」도 나와야 한다(예전에는 갈랐다).
 * 권한 필터 — 남의 세션·남의 개인 문서 제외.
 * 이슈 키 형식(WGL-142)이면 redirect 반환.
 */
@Injectable()
export class SearchService {
  constructor(private readonly prisma: PrismaService) {}

  /** `GET /api/search?q=&types=&cursor=` — 통합 검색 */
  async search(userId: string, q: string, types?: string[], _cursor?: string) {
    // 이슈 키 형식 판정 — WGL-142
    const keyMatch = q.match(/^([A-Z]+)-(\d+)$/)
    if (keyMatch) {
      const issue = await this.prisma.issue.findFirst({
        where: { key: q, archived: false },
        select: { id: true },
      })
      if (issue) {
        return { redirect: { type: 'issue', id: issue.id }, groups: [] }
      }
    }

    const searchTypes = types ?? ['epic', 'issue', 'doc', 'skill']
    const groups: Array<{ type: string; items: any[]; nextCursor: string | null }> = []

    if (searchTypes.includes('epic')) {
      const epics = await this.prisma.issue.findMany({
        where: { level: 'epic', archived: false, title: { contains: q, mode: 'insensitive' } },
        take: 20,
        select: { id: true, key: true, title: true, level: true },
      })
      groups.push({ type: 'epic', items: epics, nextCursor: null })
    }

    if (searchTypes.includes('issue')) {
      const issues = await this.prisma.issue.findMany({
        where: { archived: false, title: { contains: q, mode: 'insensitive' }, level: { not: 'epic' } },
        take: 20,
        select: { id: true, key: true, title: true, typeKey: true, level: true },
      })
      groups.push({ type: 'issue', items: issues, nextCursor: null })
    }

    if (searchTypes.includes('doc')) {
      // 제목만 보지 않는다 — 본문과 승인할 때 적어 둔 요약·핵심어·절 제목까지. 개인 문서는
      // 소유자만, 검토 중(`review`)은 팀에 내놓은 문서라 누구에게나. 규칙은 `searchDocs` 한 곳에.
      const docs = await searchDocs(this.prisma, userId, q, { take: 20 })
      groups.push({
        type: 'doc',
        items: docs.map((d) => ({ id: d.id, title: d.title, state: d.state, match: d.match })),
        nextCursor: null,
      })
    }

    if (searchTypes.includes('skill')) {
      const skills = await this.prisma.skill.findMany({
        where: { OR: [{ published: true }, { ownerId: userId }], name: { contains: q, mode: 'insensitive' } },
        take: 20,
        select: { id: true, name: true, published: true },
      })
      groups.push({ type: 'skill', items: skills, nextCursor: null })
    }

    // 검색 이력 저장
    await this.prisma.searchHistory.create({
        data: { id: ulid(), userId, query: q, types: searchTypes.join(',') },
      })
    

    return { redirect: null, groups }
  }

  /** `GET /api/search/recent` — 최근 검색 N건 */
  async recent(userId: string) {
    return this.prisma.searchHistory.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { id: true, query: true, createdAt: true },
    })
  }
}
