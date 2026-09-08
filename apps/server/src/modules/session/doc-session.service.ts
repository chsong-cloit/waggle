import { Injectable, NotFoundException, ForbiddenException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { RunService } from '../llm/run.service.js'
import { expandSkillCommand } from '../skill/skill-command.js'
import { loadConfig } from '../../config.js'
import { SseService } from '../inbox/sse.service.js'
import type { VisionImage } from '../llm/vision.js'
import {
  CITE_RULE,
  dedupeSections,
  loadDocSections,
  renderSections,
  toGrounds,
  userInstructionSection,
  type Section,
} from '../llm/grounding.js'

/** 앞 턴을 몇 개까지 기억하나. 전부 실으면 세션이 길어질수록 창이 먼저 찬다. */
const HISTORY_TURNS = 6
/** 앞 턴 답 하나를 몇 글자까지 싣나. */
const HISTORY_BUDGET = 800

/**
 * 문서 세션 서비스 — T-71~T-72(R-59).
 * 폴더 안 물음 · 격리 실행(코드 함께 표시) · 6순위와 같은 엔진.
 */
@Injectable()
export class DocSessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: RunService,
    private readonly sse: SseService,
  ) {}

  async create(ownerId: string, body: { epicId: string; title?: string }) {
    const session = await this.prisma.workSession.create({
      data: { id: ulid(), kind: 'doc', ownerId, epicId: body.epicId, title: body.title || '문서 세션' },
    })
    return { id: session.id, title: session.title, kind: session.kind }
  }

  /**
   * `GET /api/doc-sessions` — 목록.
   *
   * **문서 세션만 돌려준다.** 기본값이 «전부»였던 탓에 이 목록에 코딩 세션이
   * 섞여 나왔다 — 로컬 폴더를 묻지 않는 화면에 폴더를 쓰는 세션이 뜬다.
   */
  async list(ownerId: string, kind?: string) {
    const where: any = { ownerId, kind: kind ?? 'doc' }
    const sessions = await this.prisma.workSession.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: { id: true, title: true, kind: true, closedAt: true, createdAt: true, _count: { select: { turns: true } } },
    })

    // 지금 도는 세션이 어느 것인지 목록이 말한다 — 하나씩 열어 보게 하지 않는다.
    // 세션마다 세지 않고 한 번에 모아 온다.
    if (sessions.length === 0) return []
    const running = await this.prisma.sessionTurn.findMany({
      where: { sessionId: { in: sessions.map((s) => s.id) }, state: 'running' },
      select: { sessionId: true },
      distinct: ['sessionId'],
    })
    const hot = new Set(running.map((r) => r.sessionId))
    return sessions.map((s) => ({ ...s, running: hot.has(s.id) }))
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

  /**
   * `POST /api/doc-sessions/:id/turns/:turnId/cancel` — **도는 턴을 멈춘다.**
   *
   * 없던 기능이다. 그래서 턴 하나가 죽으면 그 세션은 영원히 「도는 중」으로 남았고
   * (실제로 6일짜리가 있었다), 화면에서 빠져나올 길은 **세션을 통째로 닫는 것**뿐이었다.
   * 그때까지의 대화가 같이 사라진다.
   *
   * 코딩 세션은 이걸 이미 갖고 있다(`code-session.service.cancelTurn`). 같은 자리에
   * 같은 이름으로 둔다 — 두 세션의 «멈춤»이 다른 모양이면 사람이 둘을 따로 외워야 한다.
   */
  async cancelTurn(id: string, turnId: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 중단할 수 있습니다.' })

    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId } })
    if (!turn || turn.sessionId !== id) throw new NotFoundException({ code: 'target_gone', message: '턴을 찾을 수 없습니다.' })
    if (turn.state !== 'running') {
      throw new UnprocessableEntityException({ code: 'turn_not_running', message: '실행 중인 턴만 중단할 수 있습니다.' })
    }

    if (turn.runId) await this.runs.failRun(turn.runId, 'cancelled')

    return this.prisma.sessionTurn.update({
      where: { id: turnId }, data: { state: 'cancelled' }, select: { id: true, state: true },
    })
  }

  async createTurn(id: string, userId: string, input: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 입력할 수 있습니다.' })
    if (session.closedAt) throw new UnprocessableEntityException({ code: 'session_closed', message: '닫힌 세션입니다.' })

    // `/스킬이름 …` 이면 모델이 받을 말만 부풀린다. 화면에 남는 `input` 은 친 그대로다.
    const { prompt, skillId } = await expandSkillCommand(this.prisma, userId, input)

    const seq = (await this.prisma.sessionTurn.count({ where: { sessionId: id } })) + 1
    const turn = await this.prisma.sessionTurn.create({
      data: { id: ulid(), sessionId: id, seq, input },
    })

    const runId = await this.runs.createRun({
      kind: 'session_turn',
      originKind: 'session_turn',
      originId: turn.id,
      actorId: userId,
      input: { prompt, skillId, kind: 'doc' },
    })
    await this.prisma.sessionTurn.update({ where: { id: turn.id }, data: { runId } })

    /**
     * **턴을 실제로 돌린다.**
     *
     * 예전에는 여기까지가 전부였다 — 턴과 실행 행만 만들고 아무도 돌리지 않아서,
     * 문서 세션에 무엇을 입력하든 「도는 중」에서 영영 멈췄다. 화면은 4초마다 다시
     * 물었고 답은 오지 않았다.
     *
     * 코딩 세션과 같이 **기다리지 않고 띄운다** — 사람이 입력하자마자 화면이 돌아가고,
     * 결과는 스트림으로 따라온다.
     */
    void this.runTurn(turn.id, runId, id, userId, prompt).catch(() => undefined)

    return { turnId: turn.id, seq, runId }
  }

  /**
   * 한 턴을 끝까지 돈다 — 맥락을 싣고, 부르고, 산출물로 남긴다.
   *
   * 코딩 세션과 다른 점은 **도구가 없다는 것** 하나다. 여기서는 파일을 고치지 않고
   * 글을 만든다. 그래서 루프도 승인도 없고, 한 번 부르고 끝난다.
   */
  private async runTurn(turnId: string, runId: string, sessionId: string, userId: string, prompt: string): Promise<void> {
    try {
      const session = await this.prisma.workSession.findUnique({ where: { id: sessionId } })
      if (!session) throw new Error('세션이 사라졌습니다.')

      const sections = await this.buildSections(session.epicId, prompt)
      const history = await this.recentTurns(sessionId, turnId)

      /**
       * **자기가 만든 그래프를 본다.**
       *
       * 격리 실행은 표와 그래프를 png 로 돌려주고 화면은 그것을 그렸다. 그런데 정작
       * 그것을 만든 AI 는 자기 그래프를 못 봤다 — 축이 잘려도, 범례가 겹쳐도 몰랐다.
       * 앞 턴의 그림을 실어 주면 다음 턴에서 스스로 고칠 수 있다.
       */
      const images = await this.previousImages(sessionId, turnId)

      const answer = await this.runs.callLlm(
        userId,
        [
          history ? `지금까지 오간 것:\n${history}\n` : '',
          `${CITE_RULE}\n`,
          `요청:\n"""${prompt}"""\n`,
          `근거 목록:\n${renderSections(sections)}`,
          '',
          '요청에 답하는 글을 마크다운으로 쓰세요. 근거에 없는 사실은 지어내지 마세요.',
          images.length > 0
            ? '함께 실린 그림이 있으면 **그림에서 실제로 보이는 것만** 말하고, 고칠 곳이 있으면 짚어 주세요.'
            : '',
        ].filter(Boolean).join('\n'),
        undefined,
        images,
      )

      const text = answer.trim()
      if (!text) {
        await this.prisma.sessionTurn.update({ where: { id: turnId }, data: { state: 'failed' } })
        await this.runs.failRun(runId, 'no_output')
      } else {
        // 그림을 못 실었으면 **그 사실을 결과에 남긴다.** 사람이 답을 어디까지
        // 믿을지 정하려면 모델이 무엇을 봤는지 알아야 한다.
        const note = this.runs.lastVisionNote
        await this.runs.createArtifact(
          runId,
          'note',
          { title: '답', text: note ? `${text}\n\n---\n\n_${note}_` : text } as any,
          toGrounds(dedupeSections(sections)),
        )
        await this.prisma.sessionTurn.update({ where: { id: turnId }, data: { state: 'done' } })
        await this.runs.completeRun(runId)
      }
    } catch (err) {
      // **세션을 닫지 않는다.** 만들어내는 턴만 실패로 두고 나머지는 그대로 산다(NFR-4).
      await this.prisma.sessionTurn.update({ where: { id: turnId }, data: { state: 'failed' } }).catch(() => undefined)
      await this.runs.failRun(runId, String(err instanceof Error ? err.message : err)).catch(() => undefined)
    } finally {
      // 화면이 4초 폴링을 기다리지 않고 바로 따라오게.
      await this.sse.emit(userId, 'session', { sessionId, turnId }).catch(() => undefined)
    }
  }

  /** 근거 목록 — 사용자가 적은 것 + 이 에픽의 팀 문서 승인본. */
  private async buildSections(epicId: string | null, prompt: string): Promise<Section[]> {
    const out: Section[] = [userInstructionSection(epicId ?? 'session', prompt)]
    out.push(...(await loadDocSections(this.prisma, epicId)))
    return out
  }

  /**
   * 앞 턴 몇 개를 글로 요약해 싣는다.
   *
   * 전부 실으면 세션이 길어질수록 창이 먼저 찬다. 최근 것만 싣고, **자른 사실은
   * 자르지 않는다** — 어디까지 기억하는지 모델이 알아야 「아까 말한 것」을 안 지어낸다.
   */
  private async recentTurns(sessionId: string, exceptTurnId: string): Promise<string> {
    const turns = await this.prisma.sessionTurn.findMany({
      where: { sessionId, id: { not: exceptTurnId }, state: 'done' },
      orderBy: { seq: 'desc' },
      take: HISTORY_TURNS,
      select: { seq: true, input: true, runId: true },
    })
    if (turns.length === 0) return ''

    const runIds = turns.map((t) => t.runId).filter((r): r is string => !!r)
    const artifacts = await this.prisma.artifact.findMany({
      where: { runId: { in: runIds }, kind: 'note' },
      select: { runId: true, payload: true },
    })
    const answerOf = new Map(artifacts.map((a) => [a.runId, String((a.payload as { text?: string })?.text ?? '')]))

    return turns
      .reverse()
      .map((t) => {
        const said = answerOf.get(t.runId ?? '') ?? ''
        return `사람: ${t.input}\n답: ${said.slice(0, HISTORY_BUDGET)}`
      })
      .join('\n\n')
  }

  /** 앞 턴이 만든 그래프. 최근 것 하나만 본다 — 여러 장이면 창이 먼저 찬다. */
  private async previousImages(sessionId: string, exceptTurnId: string): Promise<VisionImage[]> {
    const prev = await this.prisma.sessionTurn.findFirst({
      where: { sessionId, id: { not: exceptTurnId }, state: 'done', NOT: { runId: null } },
      orderBy: { seq: 'desc' },
      select: { runId: true },
    })
    if (!prev?.runId) return []
    return this.runs.runImages(prev.runId, loadConfig().LLM_VISION_MAX_IMAGES)
  }

  async close(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 닫을 수 있습니다.' })
    return this.prisma.workSession.update({ where: { id }, data: { closedAt: new Date() }, select: { id: true, closedAt: true } })
  }
}
