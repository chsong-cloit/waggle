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

  /** `GET /api/runs/:id` — 실행 상세 (5요소: run·steps·artifacts·skill·input) */
  async getDetail(runId: string) {
    const run = await this.prisma.run.findUnique({
      where: { id: runId },
      include: {
        steps: { orderBy: { seq: 'asc' } },
        artifacts: true,
      },
    })
    if (!run) throw new NotFoundException({ code: 'target_gone', message: '실행 이력을 찾을 수 없습니다.' })

    // 스킬 버전 정보 (있으면)
    let skillVersion = null
    if (run.skillVersionId) {
      skillVersion = await this.prisma.skillVersion.findUnique({
        where: { id: run.skillVersionId },
        select: { id: true, seq: true, steps: true, skill: { select: { name: true } } },
      })
    }

    return {
      run: {
        id: run.id, kind: run.kind, state: run.state,
        terminalReason: run.terminalReason,
        actorId: run.actorId,
        startedAt: run.startedAt, endedAt: run.endedAt,
        input: run.input,
      },
      steps: run.steps.map((s) => ({
        id: s.id, seq: s.seq, kind: s.kind, state: s.state, label: s.label, detail: s.detail,
      })),
      artifacts: run.artifacts.map((a) => ({
        id: a.id, kind: a.kind, payload: a.payload, accepted: a.accepted,
      })),
      skillVersion,
    }
  }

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

  /** `GET /api/runs?actorId=&kind=&from=&to=` — 전체 조회 (팀장) */
  async list(params: { actorId?: string; kind?: string; from?: string; to?: string }) {
    const where: any = {}
    if (params.actorId) where.actorId = params.actorId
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
