import { Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../../prisma.service.js'
import { resolveGround } from '../llm/grounding.js'

/**
 * 실행 이력 서비스 — T-91~T-93(R-63~R-65).
 * 실행 상세(5요소) · 그때 것 보기 · 전체 조회(팀장).
 * 기록은 1순위부터 Run·RunStep·Artifact에 쌓여 있다.
 */
@Injectable()
export class ExecutionHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  // 실행 상세(`GET /api/runs/:id`)는 RunService.getRun 이 단일 출처다.
  // 여기 있던 두 번째 구현은 라우트가 붙지 않은 채 남아 있었고, 붙어 있는 쪽과
  // 돌려주는 것이 서로 달랐다 — 두 벌은 반드시 갈라진다.

  /** `GET /api/runs/:id/grounds/:artifactId` — 그때 것 보기 (산출물의 근거 원문) */
  async getArtifactGrounds(runId: string, artifactId: string) {
    const artifact = await this.prisma.artifact.findFirst({
      where: { id: artifactId, runId },
    })
    if (!artifact) throw new NotFoundException({ code: 'target_gone', message: '산출물을 찾을 수 없습니다.' })

    const grounds = await this.prisma.provenance.findMany({ where: { artifactId: artifactId } })
    const resolved = await Promise.all(grounds.map((g) => resolveGround(this.prisma, g)))
    return { artifactId: artifact.id, kind: artifact.kind, grounds: resolved }
  }

  /**
   * `GET /api/runs?actorId=&kind=&from=&to=` — 목록.
   *
   * 누구의 실행까지 보이는지(`scope`)는 부르는 쪽이 `runListScope` 로 정해 넘긴다 —
   * 여기서 따로 정하면 판정이 두 벌이 된다.
   */
  async list(scope: Record<string, unknown>, params: { kind?: string; from?: string; to?: string }) {
    const where: any = { ...scope }
    if (params.kind) where.kind = params.kind
    if (params.from || params.to) {
      where.startedAt = {}
      if (params.from) where.startedAt.gte = new Date(params.from)
      if (params.to) where.startedAt.lte = new Date(params.to)
    }

    return this.prisma.run.findMany({
      where,
      orderBy: { startedAt: 'desc' },
      take: 100,
      select: {
        id: true, kind: true, state: true, actorId: true,
        startedAt: true, endedAt: true, terminalReason: true,
      },
    })
  }
}
