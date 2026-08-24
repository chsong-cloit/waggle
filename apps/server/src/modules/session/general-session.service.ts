import { Injectable, NotFoundException, ForbiddenException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { RunService } from '../llm/run.service.js'

/**
 * 일반 세션 서비스 — T-71~T-72(R-59).
 * 폴더 안 물음 · 격리 실행(코드 함께 표시) · 6순위와 같은 엔진.
 */
@Injectable()
export class GeneralSessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: RunService,
  ) {}

  async create(ownerId: string, body: { epicId: string; title?: string }) {
    const session = await this.prisma.workSession.create({
      data: { id: ulid(), kind: 'general', ownerId, epicId: body.epicId, title: body.title || '일반 세션' },
    })
    return { id: session.id, title: session.title, kind: session.kind }
  }

  /**
   * `GET /api/general-sessions` — 목록.
   *
   * **일반 세션만 돌려준다.** 기본값이 «전부»였던 탓에 이 목록에 코딩 세션이
   * 섞여 나왔다 — 로컬 폴더를 묻지 않는 화면에 폴더를 쓰는 세션이 뜬다.
   */
  async list(ownerId: string, kind?: string) {
    const where: any = { ownerId, kind: kind ?? 'general' }
    return this.prisma.workSession.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: { id: true, title: true, kind: true, closedAt: true, createdAt: true, _count: { select: { turns: true } } },
    })
  }

  async get(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({
      where: { id },
      include: { turns: { orderBy: { seq: 'desc' }, take: 20 } },
    })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 접근할 수 있습니다.' })
    return session
  }

  async createTurn(id: string, userId: string, input: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 입력할 수 있습니다.' })
    if (session.closedAt) throw new UnprocessableEntityException({ code: 'session_closed', message: '닫힌 세션입니다.' })

    const seq = (await this.prisma.sessionTurn.count({ where: { sessionId: id } })) + 1
    const turn = await this.prisma.sessionTurn.create({
      data: { id: ulid(), sessionId: id, seq, input },
    })

    const runId = await this.runs.createRun({
      kind: 'session_turn',
      originKind: 'session_turn',
      originId: turn.id,
      actorId: userId,
      input: { prompt: input, kind: 'general' },
    })
    await this.prisma.sessionTurn.update({ where: { id: turn.id }, data: { runId } })
    return { turnId: turn.id, seq, runId }
  }

  async close(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 닫을 수 있습니다.' })
    return this.prisma.workSession.update({ where: { id }, data: { closedAt: new Date() }, select: { id: true, closedAt: true } })
  }
}
