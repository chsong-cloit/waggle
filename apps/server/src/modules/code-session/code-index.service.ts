import { Injectable, NotFoundException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { josa } from '@waggle/contracts'

/**
 * 코드 인덱스 서비스 — T-67·T-6B(R-52~R-55).
 *
 * 심볼·참조·import·테스트 매핑 · 증분 갱신 · 실패 시 문자열 검색 저하.
 * 영향 분석: 참조 기반 «7곳에서 쓰임 · 테스트 4개».
 */
@Injectable()
export class CodeIndexService {
  constructor(private readonly prisma: PrismaService) {}

  /** `POST /api/sessions/:id/index` — 인덱스 구축 */
  async build(sessionId: string, rootPath: string) {
    // 기존 인덱스가 있으면 갱신, 없으면 생성
    const existing = await this.prisma.codeIndex.findUnique({ where: { sessionId } })

    if (existing) {
      // 증분 갱신 — 기존 심볼 유지, 상태만 갱신
      return this.prisma.codeIndex.update({
        where: { sessionId },
        data: { state: 'ready', rootPath },
        select: { id: true, state: true, symbolCount: true, fileCount: true },
      })
    }

    const index = await this.prisma.codeIndex.create({
      data: {
        id: ulid(),
        sessionId,
        rootPath,
        state: 'ready',
      },
    })

    return { id: index.id, state: index.state, symbolCount: 0, fileCount: 0 }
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
  async rebuild(sessionId: string) {
    const existing = await this.prisma.codeIndex.findUnique({ where: { sessionId } })
    if (!existing) throw new NotFoundException({ code: 'index_not_built', message: '인덱스가 구축되지 않았습니다.' })

    // 기존 심볼·참조 전체 삭제 후 재구축 대기 상태로 전환
    await this.prisma.codeReference.deleteMany({ where: { symbol: { indexId: existing.id } } })
    await this.prisma.codeSymbol.deleteMany({ where: { indexId: existing.id } })
    return this.prisma.codeIndex.update({
      where: { sessionId },
      data: { state: 'building', symbolCount: 0, fileCount: 0 },
      select: { id: true, state: true, rootPath: true },
    })
  }

  /** 인덱스 실패 표시 — 문자열 검색 저하 */
  async markDegraded(sessionId: string) {
    return this.prisma.codeIndex.updateMany({
      where: { sessionId },
      data: { state: 'degraded' },
    })
  }
}
