import { Injectable, Logger } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { searchDocs } from '../knowledge/doc-search.js'
import { wordsOf } from '../llm/doc-context.js'
import { rank, titleSimilarity, type Field, type Query } from './rank.js'

/** 한 번에 줄 세울 후보 수 — 낱말 하나라도 맞은 것을 최근 순으로 이만큼 읽고, 그 안에서 점수로 다시 세운다. */
const CANDIDATES = 300
/** 검색어에서 쓰는 낱말 수 — 문장을 통째로 붙여 넣어도 조건이 수십 개가 되지 않게. */
const MAX_WORDS = 6
/** «비슷한 이슈» 로 보는 선 — 짧은 쪽 제목의 낱말 절반 넘게 겹칠 때. */
const SIMILAR_AT = 0.6

/** 검색어 → 통째와 낱말(조사를 떼고 겹친 것을 걷어 낸 것). */
export function toQuery(raw: string): Query {
  const phrase = raw.trim()
  return { phrase, words: wordsOf(phrase, MAX_WORDS) }
}

/**
 * 검색 서비스 — §2-1 통합 검색.
 *
 * 에픽·이슈·문서·스킬 4유형 동시 검색. **대소문자를 가리지 않는다** — 「API」로 찾으면
 * 「api 키」도 나와야 한다(예전에는 갈랐다).
 * 권한 필터 — 남의 세션·남의 개인 문서 제외.
 * 이슈 키 형식(WGL-142)이면 redirect 반환.
 *
 * **낱말로 나눠 찾고, 얼마나 맞았는지로 줄 세운다**(2026-11-11 · `rank.ts`). 예전에는 검색어를 통째로만 찾았고
 * (「로그인 오류」 는 「오류가 나는 로그인」 을 못 찾았다), 이슈·에픽은 제목만 봤고, 줄은 최근 순이었다 —
 * 딱 맞는 옛 이슈가 스무 줄 밖으로 밀렸다. 이제 이슈는 설명까지, 에픽은 목표·범위까지 본다.
 * 낱말이 전부 맞은 줄이 없으면 일부라도 맞은 줄을 내고 `partial` 로 그렇다고 말한다. 같은 점수면 최근에 바뀐 것부터다.
 *
 * 임베딩이 아니다 — 뜻이 같고 낱말이 다른 것은 못 찾는다(모델 없이 먼저 — `rank.ts` 머리말).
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

    const groups: Array<{ type: string; items: any[]; nextCursor: string | null; partial?: boolean }> = []
    const query = toQuery(q)
    // 통째로든 낱말 하나로든 맞을 수 있는 것 — 후보를 넉넉히 읽고 점수로 다시 세운다
    const needles = [...new Set([query.phrase, ...query.words])]
    const anyOf = (columns: string[]) => needles.flatMap((n) => columns.map((c) => ({ [c]: { contains: n, mode: 'insensitive' as const } })))

    if (searchTypes.includes('epic')) {
      const rows = await this.prisma.issue.findMany({
        where: { level: 'epic', archived: false, OR: anyOf(['title', 'goal', 'scope']) },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: CANDIDATES,
        select: { id: true, key: true, title: true, level: true, goal: true, scope: true, updatedAt: true },
      })
      const { items, partial } = rank(rows, (r): Field[] => [
        { name: 'title', text: r.title, weight: 3 },
        { name: 'description', text: `${r.goal}\n${r.scope}`, weight: 1 },
      ], query, 20)
      groups.push({
        type: 'epic', nextCursor: null, partial,
        items: items.map((r) => ({ id: r.id, key: r.key, title: r.title, level: r.level, match: r.match })),
      })
    }

    if (searchTypes.includes('issue')) {
      const rows = await this.prisma.issue.findMany({
        where: { archived: false, level: { not: 'epic' }, OR: anyOf(['title', 'descript']) },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: CANDIDATES,
        select: { id: true, key: true, title: true, typeKey: true, level: true, descript: true, updatedAt: true },
      })
      const { items, partial } = rank(rows, (r): Field[] => [
        { name: 'title', text: r.title, weight: 3 },
        { name: 'description', text: r.descript, weight: 1 },
      ], query, 20)
      groups.push({
        type: 'issue', nextCursor: null, partial,
        items: items.map((r) => ({ id: r.id, key: r.key, title: r.title, typeKey: r.typeKey, level: r.level, match: r.match })),
      })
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
      const rows = await this.prisma.skill.findMany({
        where: { AND: [{ OR: [{ published: true }, { ownerId: userId }] }, { OR: anyOf(['name', 'descript']) }] },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: CANDIDATES,
        select: { id: true, name: true, published: true, descript: true, createdAt: true },
      })
      // 스킬은 고친 시각이 없어 만든 시각으로 센다
      const { items, partial } = rank(rows.map((r) => ({ ...r, updatedAt: r.createdAt })), (r): Field[] => [
        { name: 'title', text: r.name, weight: 3 },
        { name: 'description', text: r.descript, weight: 1 },
      ], query, 20)
      groups.push({
        type: 'skill', nextCursor: null, partial,
        items: items.map((r) => ({ id: r.id, name: r.name, published: r.published, match: r.match })),
      })
    }

    await this.remember(userId, q, searchTypes)
    return { redirect: null, groups }
  }

  /**
   * `GET /api/search/similar-issues?title=&exceptId=` — **비슷한 이슈** (R-142).
   *
   * 이슈를 쓰는 동안 부른다: 같은 일이 이미 서 있거나(중복), 앞서 끝낸 적이 있으면(«그때 고친 자리») 만들기 전에 보인다.
   * 판정은 제목의 낱말이 겹치는 정도다(`titleSimilarity`) — 모델을 부르지 않는다. 타자를 칠 때마다 오는 호출이다.
   * 끝난 이슈도 낸다: 「이 버그는 전에 고쳤다」 가 중복만큼 쓸모 있다. 열린 것이 먼저, 그 안에서는 더 비슷한 것부터.
   */
  async similarIssues(rawTitle: string, exceptId?: string) {
    const words = wordsOf(rawTitle.trim(), MAX_WORDS)
    // 낱말이 하나뿐이면 모든 이슈가 비슷해진다 — 둘은 쳐야 찾는다
    if (words.length < 2) return []
    const rows = await this.prisma.issue.findMany({
      where: {
        archived: false, level: { not: 'epic' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
        OR: words.map((w) => ({ title: { contains: w, mode: 'insensitive' as const } })),
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: CANDIDATES,
      select: { id: true, key: true, title: true, statusId: true, updatedAt: true },
    })
    const scored = rows
      .map((r) => ({ r, sim: titleSimilarity(words, wordsOf(r.title, 40)) }))
      .filter((x) => x.sim >= SIMILAR_AT)
    if (scored.length === 0) return []
    const statuses = await this.prisma.status.findMany({
      where: { id: { in: [...new Set(scored.map((x) => x.r.statusId).filter((x): x is string => !!x))] } },
      select: { id: true, name: true, category: true },
    })
    const statusOf = new Map(statuses.map((st) => [st.id, st]))
    return scored
      .map(({ r, sim }) => {
        const st = r.statusId ? statusOf.get(r.statusId) : undefined
        return { id: r.id, key: r.key, title: r.title, status: st?.name ?? null, done: st?.category === 'done', sim, at: r.updatedAt }
      })
      .sort((a, b) => Number(a.done) - Number(b.done) || b.sim - a.sim || b.at.getTime() - a.at.getTime())
      .slice(0, 5)
      .map(({ sim: _sim, at: _at, ...rest }) => rest)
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
