import { Injectable, Logger } from '@nestjs/common'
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
 *
 * **대상마다 같은 기준으로 줄 세운다 — 최근에 바뀐 것부터.** 예전에는 문서만 최근 순이고
 * 나머지는 DB 가 꺼내 준 순서였다. 20건으로 자르기 때문에, 순서가 없으면 「어떤 20건」인지가
 * 그날그날 달라진다. 스킬은 고친 시각이 없어 만든 시각으로 센다.
 */
@Injectable()
export class SearchService {
  private readonly logger = new Logger('search')

  constructor(private readonly prisma: PrismaService) {}

  /** `GET /api/search?q=&types=&cursor=` — 통합 검색 */
  async search(userId: string, rawQ: string, types?: string[], _cursor?: string) {
    const q = rawQ.trim()
    const searchTypes = types ?? ['epic', 'issue', 'doc', 'skill']

    /*
      **빈 검색어는 아무것도 찾지 않는다.** 예전에는 `contains: ''` 가 전부에 맞아 대상마다 20건을
      그대로 내려줬고, 그 빈 검색이 「최근 검색」에 한 줄씩 쌓였다.
    */
    if (!q) return { redirect: null, groups: [] }

    // 이슈 키 형식 판정 — WGL-142
    const keyMatch = q.match(/^([A-Z]+)-(\d+)$/)
    if (keyMatch) {
      const issue = await this.prisma.issue.findFirst({
        where: { key: q, archived: false },
        select: { id: true },
      })
      if (issue) {
        // 키로 바로 간 것도 «최근 검색» 이다 — 다음에 같은 키를 다시 치지 않게.
        await this.remember(userId, q, searchTypes)
        return { redirect: { type: 'issue', id: issue.id }, groups: [] }
      }
    }

    const groups: Array<{ type: string; items: any[]; nextCursor: string | null }> = []

    if (searchTypes.includes('epic')) {
      const epics = await this.prisma.issue.findMany({
        where: { level: 'epic', archived: false, title: { contains: q, mode: 'insensitive' } },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: 20,
        select: { id: true, key: true, title: true, level: true },
      })
      groups.push({ type: 'epic', items: epics, nextCursor: null })
    }

    if (searchTypes.includes('issue')) {
      const issues = await this.prisma.issue.findMany({
        where: { archived: false, title: { contains: q, mode: 'insensitive' }, level: { not: 'epic' } },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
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
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 20,
        select: { id: true, name: true, published: true },
      })
      groups.push({ type: 'skill', items: skills, nextCursor: null })
    }

    await this.remember(userId, q, searchTypes)
    return { redirect: null, groups }
  }

  /**
   * 검색 이력 저장 — **검색을 실패시키지 않는다.**
   *
   * 이력은 «다음에 다시 치지 않게» 하는 편의다. 예전에는 이 한 줄이 실패하면(이력 표 권한이
   * 빠진 마이그레이션 같은 것) 결과를 다 찾아 놓고도 검색 전체가 500 이었다.
   */
  private async remember(userId: string, query: string, types: string[]): Promise<void> {
    try {
      await this.prisma.searchHistory.create({
        data: { id: ulid(), userId, query, types: types.join(',') },
      })
    } catch (err) {
      this.logger.warn(`검색 이력을 남기지 못했습니다: ${String(err)}`)
    }
  }

  /**
   * `GET /api/search/recent` — 최근 검색 N건.
   *
   * **같은 말은 한 번만** — 가장 최근에 친 자리에. 같은 검색어를 세 번 쳤으면 목록 열 줄 가운데
   * 세 줄이 같은 말이 된다. 겹친 것을 걷어 내고도 열 줄을 채우려고 넉넉히 읽는다.
   */
  async recent(userId: string) {
    const rows = await this.prisma.searchHistory.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { id: true, query: true, createdAt: true },
    })
    const seen = new Set<string>()
    const out: typeof rows = []
    for (const r of rows) {
      const key = r.query.trim().toLowerCase()
      if (!key || seen.has(key)) continue
      seen.add(key)
      out.push(r)
      if (out.length >= 10) break
    }
    return out
  }
}
