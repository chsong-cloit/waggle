import { Injectable, NotFoundException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { josa } from '@waggle/contracts'
import { BrokerClient } from './broker.client.js'
import { extractSymbols, extractUsages, isTestPath, rankFiles, skipPath } from './symbols.js'

/**
 * 코드 인덱스 서비스 — T-67·T-6B(R-52~R-55).
 *
 * 심볼·참조·import·테스트 매핑 · 증분 갱신 · 실패 시 문자열 검색 저하.
 * 영향 분석: 참조 기반 «7곳에서 쓰임 · 테스트 4개».
 */
/** 한 번에 색인할 파일 수 상한 — 이걸 넘으면 잘렸다고 밝힌다. */
const INDEX_FILE_CAP = 4_000
/** 이보다 큰 파일은 건너뛴다 — 미니파이·생성 파일이다. */
const INDEX_BYTE_CAP = 400_000
/** 순위표에 담아 둘 파일 수. */
const RANK_KEEP = 200

@Injectable()
export class CodeIndexService {
  /** 세션별 순위 — 매번 다시 계산하면 느리다. 언급이 있으면 그때만 다시 낸다. */
  private readonly ranks = new Map<string, Array<{ path: string; score: number }>>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly broker: BrokerClient,
  ) {}

  /**
   * `POST /api/sessions/:id/index` — **실제로 파일을 읽어 색인한다.**
   *
   * 전에는 행 하나 만들고 `state: 'ready'` 를 썼다. 파일은 한 개도 열지 않았고
   * 심볼은 0개인데 화면은 「색인 완료」라고 말했다. 「아직 안 됨」보다 나쁘다 —
   * 사람이 심볼 질의를 믿고 쓰기 시작하기 때문이다.
   *
   * 두 번 훑는다. 먼저 정의를 모두 모아 **이름표**를 만들고, 그 다음 각 파일이
   * 쓰는 이름을 그 표와 맞춰 참조를 잇는다. 한 번에 하려면 아직 안 읽은 파일의
   * 심볼을 알 수 없어 앞쪽 파일의 참조가 통째로 빠진다.
   */
  async build(sessionId: string, rootPath: string) {
    const index = await this.prisma.codeIndex.upsert({
      where: { sessionId },
      create: { id: ulid(), sessionId, rootPath, state: 'building' },
      update: { rootPath, state: 'building' },
    })

    try {
      if (!(await this.broker.available())) throw new Error('브로커 연결 없음')

      const tree = await this.broker.tree()
      // **폴더는 읽지 않는다.** 예전에 이걸 빠뜨려 브로커가 EISDIR 로 죽었다.
      const candidates = tree.tree.filter((t) => t.path && t.kind !== 'dir' && !skipPath(t.path))
      const files = candidates.map((t) => t.path).slice(0, INDEX_FILE_CAP)

      // ① 정의 모으기
      const contents = new Map<string, string>()
      const defs = new Map<string, Array<{ path: string; kind: string; line: number }>>()
      for (const path of files) {
        let content: string
        try {
          content = (await this.broker.read(path)).content
        } catch {
          continue // 못 읽는 파일은 건너뛴다 — 바이너리거나 권한 밖이다
        }
        if (content.length > INDEX_BYTE_CAP) continue
        contents.set(path, content)
        for (const sym of extractSymbols(path, content)) {
          const list = defs.get(sym.name) ?? []
          list.push({ path, kind: sym.kind, line: sym.line })
          defs.set(sym.name, list)
        }
      }

      // ② 참조 잇기 — 정의된 이름만 본다
      const refs: Array<{ name: string; defPath: string; path: string; line: number }> = []
      const edges = new Map<string, Set<string>>()
      for (const [path, content] of contents) {
        const used = extractUsages(content)
        for (const [name, line] of used) {
          const targets = defs.get(name)
          if (!targets) continue
          for (const t of targets) {
            if (t.path === path) continue // 자기 파일 안은 참조로 세지 않는다
            refs.push({ name, defPath: t.path, path, line })
            const to = edges.get(path) ?? new Set<string>()
            to.add(t.path)
            edges.set(path, to)
          }
        }
      }

      // ③ 저장 — 갈아 끼운다
      await this.prisma.codeReference.deleteMany({ where: { symbol: { indexId: index.id } } })
      await this.prisma.codeSymbol.deleteMany({ where: { indexId: index.id } })

      const symbolId = new Map<string, string>()
      const symbolRows = []
      for (const [name, list] of defs) {
        for (const d of list) {
          const id = ulid()
          symbolId.set(`${name}\u0000${d.path}`, id)
          symbolRows.push({ id, indexId: index.id, name, kind: d.kind, path: d.path, line: d.line })
        }
      }
      if (symbolRows.length > 0) await this.prisma.codeSymbol.createMany({ data: symbolRows })

      const refRows = refs
        .map((r) => {
          const sid = symbolId.get(`${r.name}\u0000${r.defPath}`)
          return sid ? { id: ulid(), symbolId: sid, path: r.path, line: r.line, isTest: isTestPath(r.path) } : null
        })
        .filter((r): r is NonNullable<typeof r> => r !== null)
      if (refRows.length > 0) await this.prisma.codeReference.createMany({ data: refRows })

      // ④ 구조적 중심 — 「무엇부터 보여 줄까」의 답
      const ranked = rankFiles(edges).slice(0, RANK_KEEP)

      // **한 개도 못 읽었으면 «완료»가 아니다.** 파일이 있는데 전부 실패했다면
      // 무언가 잘못된 것이고, 그걸 ready 라고 부르면 사람이 빈 색인을 믿게 된다.
      if (contents.size === 0 && files.length > 0) {
        await this.prisma.codeIndex.update({
          where: { sessionId },
          data: { state: 'degraded', symbolCount: 0, fileCount: 0 },
        })
        return {
          id: index.id, state: 'degraded', symbolCount: 0, fileCount: 0,
          error: `${files.length}개 후보 파일을 한 개도 읽지 못했습니다.`,
        }
      }

      const updated = await this.prisma.codeIndex.update({
        where: { sessionId },
        data: {
          state: 'ready',
          symbolCount: symbolRows.length,
          fileCount: contents.size,
          rootPath,
        },
        select: { id: true, state: true, symbolCount: true, fileCount: true },
      })
      this.ranks.set(sessionId, ranked)
      return { ...updated, truncated: candidates.length > INDEX_FILE_CAP }
    } catch (e) {
      // **실패를 성공처럼 보이게 하지 않는다.** degraded 면 화면이 문자열 검색을 안내한다.
      await this.prisma.codeIndex.update({
        where: { sessionId },
        data: { state: 'degraded', symbolCount: 0, fileCount: 0 },
      })
      return {
        id: index.id, state: 'degraded', symbolCount: 0, fileCount: 0,
        error: e instanceof Error ? e.message : String(e),
      }
    }
  }

  /**
   * 저장소의 **뼈대** — 중심부터 몇 개.
   *
   * 파일을 전부 읽을 수는 없고, 알파벳순 목록은 어디부터 볼지 말해 주지 않는다.
   * 많이 불리는 파일과 그 안의 심볼을 먼저 보여 주면 모델이 스스로 길을 찾는다.
   *
   * @param mentioned 대화에 나온 파일·이름 — 그쪽으로 순위를 기울인다
   */
  async repoMap(sessionId: string, mentioned: string[] = [], limit = 30) {
    const index = await this.prisma.codeIndex.findUnique({ where: { sessionId } })
    if (!index || index.state !== 'ready') {
      return { ready: false, note: '색인이 아직 없습니다. search_code 로 찾으세요.', files: [] }
    }

    const symbols = await this.prisma.codeSymbol.findMany({
      where: { indexId: index.id },
      select: { name: true, kind: true, path: true, line: true, _count: { select: { refs: true } } },
    })

    const boost = new Map<string, number>()
    for (const m of mentioned) {
      for (const s of symbols) {
        if (s.path === m || s.path.endsWith(`/${m}`) || s.name === m) boost.set(s.path, (boost.get(s.path) ?? 1) + 10)
      }
    }

    let ranked = this.ranks.get(sessionId)
    if (!ranked || boost.size > 0) {
      // 순위를 다시 낸다 — 언급이 있으면 그쪽으로 기울여야 한다
      const edges = new Map<string, Set<string>>()
      const refs = await this.prisma.codeReference.findMany({
        where: { symbol: { indexId: index.id } },
        select: { path: true, symbol: { select: { path: true } } },
      })
      for (const r of refs) {
        if (r.path === r.symbol.path) continue
        const to = edges.get(r.path) ?? new Set<string>()
        to.add(r.symbol.path)
        edges.set(r.path, to)
      }
      ranked = rankFiles(edges, boost).slice(0, RANK_KEEP)
      if (boost.size === 0) this.ranks.set(sessionId, ranked)
    }

    const byPath = new Map<string, typeof symbols>()
    for (const s of symbols) {
      const list = byPath.get(s.path) ?? []
      list.push(s)
      byPath.set(s.path, list)
    }

    return {
      ready: true,
      note: '구조적으로 중심인 파일부터입니다. 여기 없는 것은 search_code 로 찾으세요.',
      files: ranked.slice(0, limit).map((r) => ({
        path: r.path,
        // 그 파일 안에서도 많이 불리는 심볼이 먼저다
        symbols: (byPath.get(r.path) ?? [])
          .sort((a, b) => b._count.refs - a._count.refs)
          .slice(0, 8)
          .map((s) => ({ name: s.name, kind: s.kind, line: s.line, usedBy: s._count.refs })),
      })).filter((f) => f.symbols.length > 0),
    }
  }

  /** `GET /api/sessions/:id/index` — 인덱스 상태 */
  async status(sessionId: string) {
    const index = await this.prisma.codeIndex.findUnique({ where: { sessionId } })
    if (!index) return { state: 'none', symbolCount: 0, fileCount: 0 }
    return { id: index.id, state: index.state, symbolCount: index.symbolCount, fileCount: index.fileCount, rootPath: index.rootPath }
  }

  /** `POST /api/sessions/:id/index/symbols` — 심볼 등록 (브로커가 호출) */
  async addSymbol(sessionId: string, body: { name: string; kind: string; path: string; line: number }) {
    const index = await this.prisma.codeIndex.findUnique({ where: { sessionId } })
    if (!index) throw new NotFoundException({ code: 'index_not_built', message: '인덱스가 구축되지 않았습니다.' })

    const symbol = await this.prisma.codeSymbol.create({
      data: {
        id: ulid(),
        indexId: index.id,
        name: body.name,
        kind: body.kind,
        path: body.path,
        line: body.line,
      },
    })

    // 심볼 카운트 갱신
    await this.prisma.codeIndex.update({
      where: { id: index.id },
      data: { symbolCount: { increment: 1 } },
    })

    return { id: symbol.id, name: symbol.name, kind: symbol.kind }
  }

  /** `GET /api/sessions/:id/index/symbols?name=` — 심볼 검색 */
  async findSymbols(sessionId: string, name?: string) {
    const index = await this.prisma.codeIndex.findUnique({ where: { sessionId } })
    if (!index) return []

    const where: any = { indexId: index.id }
    if (name) where.name = { contains: name }

    return this.prisma.codeSymbol.findMany({
      where,
      take: 50,
      select: { id: true, name: true, kind: true, path: true, line: true },
    })
  }

  /** `POST /api/sessions/:id/index/refs` — 참조 등록 */
  async addRef(sessionId: string, body: { symbolName: string; path: string; line: number; isTest?: boolean }) {
    const index = await this.prisma.codeIndex.findUnique({ where: { sessionId } })
    if (!index) throw new NotFoundException({ code: 'index_not_built', message: '인덱스가 구축되지 않았습니다.' })

    // 심볼 이름으로 찾기
    const symbol = await this.prisma.codeSymbol.findFirst({
      where: { indexId: index.id, name: body.symbolName },
    })
    if (!symbol) throw new NotFoundException({ code: 'symbol_not_found', message: `심볼 '${body.symbolName}'을(를) 찾을 수 없습니다.` })

    return this.prisma.codeReference.create({
      data: {
        id: ulid(),
        symbolId: symbol.id,
        path: body.path,
        line: body.line,
        isTest: body.isTest ?? false,
      },
      select: { id: true, path: true, line: true, isTest: true },
    })
  }

  /** `GET /api/sessions/:id/index/impact?symbolName=` — 영향 분석 (T-6B) */
  async impactAnalysis(sessionId: string, symbolName: string) {
    const index = await this.prisma.codeIndex.findUnique({ where: { sessionId } })
    if (!index) {
      return {
        indexReady: false,
        message: '코드 인덱스가 구축되지 않았습니다. 문자열 검색을 사용하세요.',
        references: [],
        testCount: 0,
      }
    }

    const symbols = await this.prisma.codeSymbol.findMany({
      where: { indexId: index.id, name: symbolName },
      include: {
        refs: true,
      },
    })

    if (symbols.length === 0) {
      return {
        indexReady: true,
        message: `«${symbolName}»${josa(symbolName, '이/가')} 색인에 없습니다.`,
        references: [],
        testCount: 0,
      }
    }

    const allRefs = symbols.flatMap((s) => s.refs)
    const testRefs = allRefs.filter((r) => r.isTest)
    const nonTestRefs = allRefs.filter((r) => !r.isTest)

    return {
      indexReady: true,
      symbolCount: symbols.length,
      referenceCount: nonTestRefs.length,
      testCount: testRefs.length,
      references: nonTestRefs.map((r) => ({ path: r.path, line: r.line })),
      tests: testRefs.map((r) => ({ path: r.path, line: r.line })),
      message: `${nonTestRefs.length}곳에서 사용 · 테스트 ${testRefs.length}개`,
    }
  }

  /** `POST /api/sessions/:id/index/rebuild` — 인덱스 재색인 */
  /**
   * `POST /api/sessions/:id/index/rebuild` — **다시 색인한다.**
   *
   * 전에는 심볼을 지우고 `state: 'building'` 으로 두고 끝났다. 아무도 그 다음을
   * 하지 않아서, 화면의 「다시 색인」을 누르면 **영영 building 인 채로 남았다.**
   *
   * 첫 색인도 여기로 들어온다 — 사람은 「인덱스를 만들라」와 「다시 만들라」를
   * 구분해서 누르지 않는다. 아직 없으면 승인된 작업 폴더를 찾아 만든다.
   */
  async rebuild(sessionId: string) {
    const existing = await this.prisma.codeIndex.findUnique({ where: { sessionId } })
    const rootPath = existing?.rootPath ?? (await this.workPath(sessionId))
    if (!rootPath) {
      throw new NotFoundException({
        code: 'index_not_built',
        message: '인덱스를 만들 수 없습니다.',
        detail: '승인된 작업 폴더가 없습니다. «로컬 접근»에서 폴더를 먼저 승인하세요.',
      })
    }
    this.ranks.delete(sessionId)
    return this.build(sessionId, rootPath)
  }

  /** 이 세션이 승인받은 작업 폴더 — 색인의 뿌리다. */
  private async workPath(sessionId: string): Promise<string | null> {
    const grant = await this.prisma.localGrant.findFirst({
      where: { sessionId, tier: 'work', revokedAt: null },
      select: { path: true },
    })
    return grant?.path ?? null
  }

  /** 인덱스 실패 표시 — 문자열 검색 저하 */
  async markDegraded(sessionId: string) {
    return this.prisma.codeIndex.updateMany({
      where: { sessionId },
      data: { state: 'degraded' },
    })
  }
}
