import { BadRequestException, Injectable, Logger, NotFoundException, ForbiddenException, UnprocessableEntityException, ConflictException, type OnModuleInit } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { RunService } from '../llm/run.service.js'
import { expandSkillCommand } from '../skill/skill-command.js'
import { loadConfig } from '../../config.js'
import { SseService } from '../inbox/sse.service.js'
import { JobsService, type SweepContext } from '../jobs/jobs.service.js'
import { AttachmentStoreService } from '../storage/attachment-store.service.js'
import { AttachmentDigestService } from '../attachment/attachment-digest.service.js'
import { DIGEST_LIST_LIMIT } from '../attachment/digest.js'
import { guessMime } from '../attachment/mime.js'
import type { VisionImage } from '../llm/vision.js'
import {
  CITE_RULE,
  DOC_SUMMARY_KIND,
  dedupeSections,
  renderSections,
  toGrounds,
  userInstructionSection,
  type Section,
} from '../llm/grounding.js'
import {
  docBudget,
  docPicks,
  docsInScope,
  expandDocs,
  pinnedDocIds,
  selectDocContext,
  setPinnedDocs,
} from '../llm/doc-selector.js'
import { reportLabel } from '../llm/doc-context.js'
import { DraftWriter } from './draft.js'
import { sessionTitle } from './session-title.js'
import { currentProjectId } from '../../current-project.js'
import { codeReportLabel, RepoCodeService } from '../repo/repo-code.service.js'

/** 앞 턴을 몇 개까지 기억하나. 전부 실으면 세션이 길어질수록 창이 먼저 찬다. */
const HISTORY_TURNS = 6
/** 앞 턴 답 하나를 몇 글자까지 싣나. */
const HISTORY_BUDGET = 800
/**
 * 앞 턴에서 펼친 스킬을 다음 턴에 몇 글자까지 다시 싣나.
 *
 * 스킬은 그 턴의 모델 입력에만 펼쳐진다(화면에 남는 것은 `/이름` 한 줄). 그래서 다음 턴에
 * 「다음 단계 해 줘」라고 하면 모델은 절차를 이미 잊었다. 본문·단계가 앞에 오고 딸린 파일이
 * 뒤에 오므로(`expandSkillCommand`), 머리부터 이만큼이면 절차는 남는다.
 */
const SKILL_CARRY_BUDGET = 8_000
/** 같은 세션에서 턴을 만드는 일을 한 줄로 세우는 자문 잠금의 이름 칸. 다른 곳에서 같은 수를 쓰지 않는다. */
const TURN_LOCK = 72_840_119

/**
 * 문서 세션 서비스 — T-71~T-72(R-59).
 * 폴더 안 물음 · 격리 실행(코드 함께 표시) · 6순위와 같은 엔진.
 *
 * **턴은 worker 에서 돈다**(A-2). api 는 턴·실행 행과 그 턴의 잡(`doc-session.turn`)을 한
 * 트랜잭션으로 만들고 바로 돌려준다. 화면은 예전처럼 턴 상태를 다시 묻고, 끝나면 스트림으로 안다.
 * 멈춤(`cancelTurn`)은 DB 의 턴 상태라 어느 프로세스에서 눌러도 도는 쪽이 본다.
 */
@Injectable()
export class DocSessionService implements OnModuleInit {
  private readonly logger = new Logger('doc-session')

  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: RunService,
    private readonly sse: SseService,
    private readonly store: AttachmentStoreService,
    private readonly digests: AttachmentDigestService,
    private readonly jobs: JobsService,
    /** 코드 저장소 — «코드 저장소도 읽기» 를 켠 세션의 턴에 물음과 맞는 코드를 근거로 내준다(R-140). */
    private readonly code: RepoCodeService,
  ) {}

  onModuleInit(): void {
    this.jobs.handle('doc-session.turn', ({ turnId }) => this.startTurn(turnId))
    this.jobs.sweep('doc-session.turn', (ctx) => this.recoverTurns(ctx))
  }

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
      select: {
        id: true, title: true, kind: true, epicId: true, closedAt: true, createdAt: true,
        _count: { select: { turns: true } },
      },
    })

    // 지금 도는 세션이 어느 것인지 · 어느 에픽의 것인지 목록이 말한다 — 하나씩 열어 보게 하지 않는다.
    // 세션마다 묻지 않고 한 번에 모아 온다.
    if (sessions.length === 0) return []
    const epicIds = [...new Set(sessions.map((s) => s.epicId).filter((x): x is string => !!x))]
    const [running, epics] = await Promise.all([
      this.prisma.sessionTurn.findMany({
        where: { sessionId: { in: sessions.map((s) => s.id) }, state: 'running' },
        select: { sessionId: true },
        distinct: ['sessionId'],
      }),
      epicIds.length > 0
        ? this.prisma.issue.findMany({ where: { id: { in: epicIds } }, select: { id: true, title: true } })
        : Promise.resolve([]),
    ])
    const hot = new Set(running.map((r) => r.sessionId))
    const epicTitle = new Map(epics.map((e) => [e.id, e.title]))
    return sessions.map((s) => ({
      ...s,
      running: hot.has(s.id),
      // 에픽이 없거나(옛 세션) 사라졌으면 비운다 — 지어낸 이름을 채우지 않는다.
      epicTitle: s.epicId ? (epicTitle.get(s.epicId) ?? null) : null,
    }))
  }

  /**
   * `PATCH /api/doc-sessions/:id` — **이름 바꾸기.** 코딩 세션과 같은 규칙(`sessionTitle`).
   *
   * 닫힌 세션도 이름은 바꾼다 — 닫힘은 «더 시키지 않는다» 이지 «목록에서 고칠 수 없다» 가 아니다.
   * 다 끝난 세션일수록 나중에 찾으려고 이름을 고친다.
   */
  async rename(id: string, userId: string, raw: unknown) {
    const title = sessionTitle(raw)
    const session = await this.prisma.workSession.findUnique({ where: { id }, select: { ownerId: true } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 이름을 바꿀 수 있습니다.' })
    return this.prisma.workSession.update({ where: { id }, data: { title }, select: { id: true, title: true } })
  }

  async get(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({
      where: { id },
      include: { turns: { orderBy: { seq: 'desc' }, take: 20 } },
    })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 접근할 수 있습니다.' })
    // 연결된 코드 저장소 — 있으면 화면이 «코드 저장소도 읽기» 를 그린다. 없으면 그 자리 자체가 없다(A-17)
    return { ...session, codeRepos: await this.code.reposOf(await this.projectOf(session.epicId)) }
  }

  /**
   * `PUT /api/doc-sessions/:id/read-code` — **코드 저장소도 읽기**를 켜고 끈다(R-140).
   *
   * 켜면 그 뒤의 턴마다 물음과 맞는 저장소의 코드(기본 브랜치)가 근거 목록에 실린다. 턴마다 호스트를 부르는 일이라
   * 사람이 켠다 — 코드를 묻지 않는 세션이 저장소를 두드리지 않게.
   */
  async setReadCode(id: string, userId: string, on: unknown): Promise<{ id: string; readCode: boolean }> {
    const session = await this.prisma.workSession.findUnique({ where: { id }, select: { ownerId: true, kind: true, epicId: true } })
    if (!session || session.kind !== 'doc') throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 접근할 수 있습니다.' })
    if (typeof on !== 'boolean') throw new BadRequestException({ code: 'validation_failed', message: '켤지 끌지를 주세요.' })
    if (on && (await this.code.reposOf(await this.projectOf(session.epicId))).length === 0) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '연결된 코드 저장소가 없습니다 — 프로젝트 설정 «코드 저장소» 에서 연결합니다.' })
    }
    await this.prisma.workSession.update({ where: { id }, data: { readCode: on } })
    return { id, readCode: on }
  }

  /** 이 세션의 프로젝트 — 에픽이 있으면 그 에픽의 것, 없으면 기본 프로젝트. */
  private async projectOf(epicId: string | null): Promise<string | null> {
    const epic = epicId ? await this.prisma.issue.findUnique({ where: { id: epicId }, select: { projectId: true } }) : null
    return epic?.projectId ?? ((await currentProjectId(this.prisma)) || null)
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

    /*
      **턴을 먼저, 조건을 걸어** 멈춘다. 읽고 나서 쓰면 그 사이에 끝난 턴(`done`)을
      `cancelled` 로 덮는다. 턴이 멈춰진 뒤에는 도는 쪽(`runTurn`)이 턴도 실행도 끝내지
      않는다 — 실행의 끝은 여기서 `cancelled` 로 적는다.
    */
    // 쓰이던 답(`draft`)도 함께 비운다 — 멈춘 턴 아래 반쯤 쓴 글이 답처럼 남지 않게. 도는 쪽은
    // 다음에 적으려다 턴이 멈춘 것을 알고 모델 호출을 끊는다(`DraftWriter`).
    const moved = await this.prisma.sessionTurn.updateMany({
      where: { id: turnId, sessionId: id, state: 'running' }, data: { state: 'cancelled', draft: null },
    })
    if (moved.count === 0) {
      throw new UnprocessableEntityException({ code: 'turn_not_running', message: '실행 중인 턴만 중단할 수 있습니다.' })
    }
    if (turn.runId) await this.runs.failRun(turn.runId, 'cancelled')

    return { id: turnId, state: 'cancelled' }
  }

  /** 한 파일의 상한 — 맥락에 싣는 것은 요약뿐이지만, 격리 실행은 전문을 읽는다. */
  private static readonly DATA_MAX_BYTES = 5 * 1024 * 1024

  /**
   * `POST /api/doc-sessions/:id/data` — **데이터 파일을 올린다** (F-08 ⑤).
   *
   * 격리 실행기도 실행 라우트도 이미 있었는데 **파일을 올릴 자리가 없어서** 「데이터
   * 올리고 정리해 줘」가 통째로 안 됐다. 비개발 직군이 이 제품을 쓰는 이유가 그건데.
   */
  async addData(id: string, userId: string, file: { filename: string; mimeType?: string; contentBase64: string }) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 올릴 수 있습니다.' })

    const data = Buffer.from(file.contentBase64 ?? '', 'base64')
    if (data.length === 0) throw new UnprocessableEntityException({ code: 'validation_failed', message: '빈 파일입니다.' })
    if (data.length > DocSessionService.DATA_MAX_BYTES) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '5MB 를 넘는 파일은 올릴 수 없습니다.' })
    }

    const row = await this.prisma.attachment.create({
      data: {
        id: ulid(), sessionId: id, uploaderId: userId,
        // 형식은 **이름으로 짐작한다.** 예전 기본값 `text/plain` 은 xlsx 를 글로 읽게 했다 —
        // 첨부 요약이 글로 읽으려다 실패하고, 열면 글이 나오는 파일을 「읽을 수 없음」으로 남겼다.
        filename: file.filename, mimeType: pickMime(file.mimeType, file.filename),
        // 내용은 파일 보관소로. 예전에는 여기만 DB 안에 바이트를 넣고 있었다 —
        // 「첨부를 DB 밖으로」(T6)가 이슈 첨부에만 적용돼 있었다.
        bytes: data.length, sha256: await this.store.put(data),
        summaryState: 'pending',
      },
      select: { id: true, filename: true, bytes: true, summary: true, summaryState: true, createdAt: true },
    })

    /**
     * **붙는 순간 한 번 읽는다** — 기다리지는 않는다.
     *
     * 예전에는 올린 파일을 **매 턴** `toString('utf8')` 해서 앞 2000자를 프롬프트에
     * 실었다. png 를 올리면 깨진 글자 2000자가 맥락에 들어갔고, csv 가 커도 모델은 늘
     * 앞 2000자만 봤다. 한 번 읽어 요약을 적어 두면 맥락에는 그 요약이 실리고,
     * 원문은 모델이 「필요하다」고 말한 턴에서만 실린다.
     */
    this.digests.schedule(row.id, userId)
    return row
  }

  /** `GET /api/doc-sessions/:id/data` — 올린 데이터 파일 목록. 요약을 함께 준다. */
  async listData(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session || session.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '소유자만 볼 수 있습니다.' })
    }
    return this.prisma.attachment.findMany({
      where: { sessionId: id },
      select: {
        id: true, filename: true, mimeType: true, bytes: true, createdAt: true,
        // 화면이 「AI 가 이 파일을 무엇으로 알고 있나」를 그대로 보여 준다 —
        // 요약이 틀렸으면 사람이 그 자리에서 다시 읽힐 수 있어야 한다.
        summary: true, summaryState: true, summaryBy: true,
      },
      orderBy: { createdAt: 'asc' },
    })
  }

  /**
   * `DELETE /api/doc-sessions/:id/data/:fileId` — 올린 것을 뺀다.
   *
   * 행만 지우면 **파일이 남는다.** 내용이 DB 안에 있던 시절에는 행을 지우는 것이 곧
   * 내용을 지우는 것이었는데, 보관소로 나간 뒤로는 아니다 — 지우는 판정은 한 곳에 있다.
   */
  async removeData(id: string, userId: string, fileId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session || session.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '소유자만 지울 수 있습니다.' })
    }
    const row = await this.prisma.attachment.findFirst({ where: { id: fileId, sessionId: id }, select: { sha256: true } })
    await this.prisma.attachment.deleteMany({ where: { id: fileId, sessionId: id } })
    if (row) await this.store.releaseIfUnused(row.sha256)
    return { id: fileId }
  }

  async createTurn(id: string, userId: string, input: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 입력할 수 있습니다.' })
    if (session.closedAt) throw new UnprocessableEntityException({ code: 'session_closed', message: '닫힌 세션입니다.' })
    if (typeof input !== 'string' || !input.trim()) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '입력을 확인해 주세요.' })
    }

    // `/스킬이름 …` 이면 모델이 받을 말만 부풀린다. 화면에 남는 `input` 은 친 그대로다.
    const { prompt, skillId, skillName, skillVersionId } = await expandSkillCommand(this.prisma, userId, input)

    /**
     * **턴과 실행은 한 트랜잭션으로, 세션마다 한 줄로 선다.**
     *
     * - 번호(`seq`)를 «센 수 + 1» 로 정하던 시절에는 두 요청이 같은 번호를 집어
     *   `(sessionId, seq)` 유일 제약에 걸려 500 이 났다.
     * - 도는 턴이 있는데 또 보내면 두 턴이 같은 앞 대화를 읽고 따로 답한다 — 서로를 모른다.
     *   그래서 도는 턴이 있으면 받지 않는다(멈춤은 그 턴의 «멈춤» 으로).
     * - 턴을 만든 뒤 실행 행에서 실패하면, 실행 없는 턴이 «도는 중» 으로 영영 남아
     *   위 규칙 때문에 세션 전체가 막힌다. 둘을 함께 만들고 함께 버린다.
     */
    let created: { turnId: string; seq: number; runId: string }
    try {
      created = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${TURN_LOCK}::int4, hashtext(${id}))`
        const running = await tx.sessionTurn.findFirst({ where: { sessionId: id, state: 'running' }, select: { id: true } })
        if (running) {
          throw new ConflictException({ code: 'conflict', message: '도는 턴이 끝나거나 멈춘 뒤에 보낼 수 있습니다.' })
        }
        const last = await tx.sessionTurn.findFirst({ where: { sessionId: id }, orderBy: { seq: 'desc' }, select: { seq: true } })
        const seq = (last?.seq ?? 0) + 1
        const turnId = ulid()
        const runId = await this.runs.createRun({
          kind: 'session_turn',
          originKind: 'session_turn',
          originId: turnId,
          actorId: userId,
          // 스킬 이름까지 적어 둔다 — 다음 턴이 「앞에서 쓰던 스킬」을 다시 실을 때 쓴다(`carriedSkill`).
          input: { prompt, skillId, skillName, kind: 'doc' },
          skillVersionId,
        }, tx)
        await tx.sessionTurn.create({ data: { id: turnId, sessionId: id, seq, input, runId } })
        /*
          **도는 것은 worker 다** — 잡도 같은 트랜잭션으로 넣는다. 따로 넣으면 그 사이에 api 가
          죽었을 때 아무도 돌리지 않는 «도는 턴» 이 남고, 위의 규칙 때문에 세션째 막힌다.
          못 넣으면 턴·실행까지 함께 없던 일이 되고 사람은 503 을 받아 다시 보낸다.
        */
        await this.jobs.send('doc-session.turn', { turnId }, { key: turnId, tx })
        return { turnId, seq, runId }
      })
    } catch (e) {
      // 잠금을 지나 온 뒤에도 유일 제약에 걸리는 길(다른 경로가 같은 세션에 턴을 쓴 경우)은 409 로.
      if ((e as { code?: string })?.code === 'P2002') {
        throw new ConflictException({ code: 'conflict', message: '도는 턴이 끝나거나 멈춘 뒤에 보낼 수 있습니다.' })
      }
      throw e
    }

    /*
      **턴은 이미 줄에 섰다**(위 트랜잭션). 기다리지 않는다 — 사람이 입력하자마자 화면이
      돌아가고, 결과는 스트림으로 따라온다. 예전에는 여기서 이 프로세스 안에 띄웠다.
    */
    return created
  }

  /**
   * worker 의 처리기 — 줄에서 꺼낸 턴을 돌린다.
   *
   * **그 사이 멈췄으면 돌리지 않는다.** 줄에서 기다리는 동안 사람이 «멈춤» 을 누를 수 있다 —
   * 그런 턴을 돌리면 모델을 한 번 헛부르고 답을 버린다. 모델이 받는 말(스킬 전개본)은 실행 행에
   * 적혀 있다 — 잡에는 턴 id 만 싣는다.
   */
  private async startTurn(turnId: string): Promise<void> {
    const turn = await this.prisma.sessionTurn.findUnique({
      where: { id: turnId },
      select: { state: true, input: true, sessionId: true, runId: true, session: { select: { ownerId: true } } },
    })
    if (!turn || turn.state !== 'running' || !turn.runId) return
    const run = await this.prisma.run.findUnique({ where: { id: turn.runId }, select: { input: true } })
    const given = (run?.input ?? {}) as { prompt?: unknown; skillId?: unknown }
    const prompt = typeof given.prompt === 'string' ? given.prompt : turn.input
    // 세션 주인만 턴을 만들 수 있으므로(`createTurn`) 주인이 곧 그 턴을 보낸 사람이다.
    await this.runTurn(turnId, turn.runId, turn.sessionId, turn.session.ownerId, prompt, !!given.skillId)
  }

  /**
   * 복구 — 「도는 중」인데 **아무도 돌리지 않는** 문서 세션 턴을 실패로 닫는다.
   *
   * 예전에는 api 가 도는 도중에 다시 뜨면 그 턴은 영영 「도는 중」이었고(6일짜리가 있었다),
   * «도는 턴이 있으면 새 턴을 받지 않는다» 때문에 세션째 막혔다. 다시 돌리지는 않는다 —
   * 반쯤 된 답을 덮어쓸 수 있다. 실패로 닫고 이유를 남기면 사람이 다시 보낸다.
   */
  private async recoverTurns(ctx: SweepContext): Promise<void> {
    const rows = await this.prisma.sessionTurn.findMany({
      where: { state: 'running', session: { kind: 'doc' } },
      select: { id: true, createdAt: true },
    })
    if (rows.length === 0) return
    await ctx.turns('doc-session.turn', rows.map((r) => ({ turnId: r.id, createdAt: r.createdAt })), async (turnId, reason) => {
      const turn = await this.prisma.sessionTurn.findUnique({
        where: { id: turnId },
        select: { sessionId: true, runId: true, session: { select: { ownerId: true } } },
      })
      if (!turn) return
      // 턴이 먼저 — 그 사이 끝난 턴(`done`)·멈춘 턴(`cancelled`)은 건드리지 않는다.
      if (!(await this.finishTurn(turnId, 'failed'))) return
      if (turn.runId) await this.runs.failRun(turn.runId, reason)
      // 화면이 4초 폴링을 기다리지 않고 바로 따라오게.
      await this.sse.emit(turn.session.ownerId, 'session', { sessionId: turn.sessionId, turnId }).catch(() => undefined)
    })
  }

  /**
   * 한 턴을 끝까지 돈다 — 맥락을 싣고, 부르고, 산출물로 남긴다.
   *
   * 코딩 세션과 다른 점은 **도구가 없다는 것** 하나다. 여기서는 파일을 고치지 않고
   * 글을 만든다. 그래서 루프도 승인도 없고, 한 번 부르고 끝난다.
   */
  private async runTurn(
    turnId: string, runId: string, sessionId: string, userId: string, prompt: string,
    /** 이번 요청이 스킬로 풀렸나 — 그러면 앞에서 쓰던 스킬은 다시 싣지 않는다. */
    isSkill: boolean,
  ): Promise<void> {
    /**
     * **답은 쓰이는 대로 DB 에 적는다**(`session_turn.draft`) — 이 턴은 worker 에서 돌고, 화면은 api 를
     * 묻는다. 적으려는데 턴이 더는 도는 중이 아니면(사람이 «멈춤») 모델 호출을 끊는다.
     */
    const stop = new AbortController()
    const draft = new DraftWriter((text) => this.writeDraft(turnId, text), { onStopped: () => stop.abort() })
    const onText = (text: string) => draft.push(text)
    try {
      const session = await this.prisma.workSession.findUnique({ where: { id: sessionId } })
      if (!session) throw new Error('세션이 사라졌습니다.')

      const history = await this.recentTurns(sessionId, turnId)
      const skill = isSkill ? '' : await this.carriedSkill(sessionId, turnId)

      /**
       * **팀 문서는 고른다** — 범위 안의 승인본을 전부 싣지 않는다(`doc-context.ts`).
       *
       * 고르는 기준 글은 이번 요청 + 바로 앞 요청 둘이다. 「그거 더 자세히」 같은 이어 묻기는
       * 그 말만으로는 무엇에 대한 것인지 알 수 없다.
       */
      const docs = await selectDocContext(this.prisma, {
        epicId: session.epicId,
        query: [prompt, ...(await this.recentInputs(sessionId, turnId))].join('\n'),
        pinned: await pinnedDocIds(this.prisma, sessionId),
        budgetTokens: docBudget(await this.runs.inputRoom()),
        expandable: true,
        expandMax: loadConfig().DOC_EXPAND_MAX,
      })
      await this.runs.recordStep(runId, reportLabel(docs.report), docs.report)
      /*
        **이슈도 무엇을 실었는지 남긴다** — 팀 문서와 같은 자리(실행 단계)·같은 말투로. 남기지 않으면
        진행 판에는 팀 문서만 보이고, 「WGL-4 는 왜 몰랐지」를 사람이 확인할 곳이 없다(A-9).
        `loaded` 칸은 쓰지 않는다 — 화면의 팀 문서 보고(`DocReport`)가 그 칸을 문서로 읽는다.
      */
      const issues = await this.issueContext(session.epicId, sessionId)
      if (issues.label) await this.runs.recordStep(runId, issues.label, issues.detail)
      const base = this.buildSections(session.epicId, prompt, docs.sections, issues.sections)

      /*
        **코드 저장소도 읽기**(R-140) — 켠 세션만. 물음과 맞는 코드(기본 브랜치)를 근거로 싣고, 무엇으로 찾아
        무엇을 실었는지를 팀 문서·이슈와 같은 자리에 남긴다. 못 찾아도 턴은 간다 — 코드 없이 답하고, 왜 없는지가 남는다.
      */
      const code = session.readCode ? await this.code.contextFor(await this.projectOf(session.epicId), prompt) : null
      if (code) await this.runs.recordStep(runId, codeReportLabel(code.report), { code: code.report })

      /**
       * **자기가 만든 그래프를 본다.**
       *
       * 격리 실행은 표와 그래프를 png 로 돌려주고 화면은 그것을 그렸다. 그런데 정작
       * 그것을 만든 AI 는 자기 그래프를 못 봤다 — 축이 잘려도, 범례가 겹쳐도 몰랐다.
       * 앞 턴의 그림을 실어 주면 다음 턴에서 스스로 고칠 수 있다.
       */
      const images = await this.previousImages(sessionId, turnId)

      /**
       * 첨부 — **요약만 싣는다.**
       *
       * 이 세션에 올린 데이터 파일과, 이 줄기가 읽는 팀 문서에 붙은 첨부를 함께 본다.
       * 둘을 한 목록으로 세는 이유: 번호(`A1`)가 두 벌 생기면 모델이 가리킨 파일과
       * 우리가 펼치는 파일이 어긋난다.
       *
       * 원문은 여기 없다. 모델이 「요약만으로는 모르겠다」고 말하면 그때 싣는다(아래).
       */
      const catalog = await this.digests.catalogFor({ sessionId, epicId: session.epicId }, DIGEST_LIST_LIMIT)
      if (catalog.rows.length > 0) {
        await this.runs.recordStep(runId, `첨부 ${catalog.rows.length}건 — 요약만 실림`, {
          attachments: catalog.rows.map((r) => ({ id: r.id, summaryState: r.summaryState })),
        })
      }
      /** 격리 실행기에 실려 가는 것은 **이 세션에 올린 파일**뿐이다 — 문서 첨부는 가지 않는다. */
      const dataCount = await this.prisma.attachment.count({ where: { sessionId } })

      // 문서 목록 줄(`D1`…)은 **맨 뒤**다 — 본문이 실린 절과 첨부가 앞 번호를 받는다.
      let sections = [...base, ...(code?.sections ?? []), ...catalog.sections, ...docs.catalog]
      const rule = [docs.rule, catalog.rule].filter(Boolean).join('\n\n')
      // 그림에 무슨 일이 있었는지는 **이 호출의 답과 함께** 받는다. 서비스에 남겨 두면
      // 겹친 남의 턴 주석이 내 답 아래 붙는다.
      let { text: answer, visionNote } = await this.runs.streamLlmWithNote(
        userId,
        this.composePrompt({ history, skill, sections, prompt, rule, expanded: '', dataCount, images: images.length }),
        { images, onText, signal: stop.signal },
      )

      /**
       * **펼치기** — 요약만으로 모자랄 때만 원문을 싣고 한 번 더 부른다.
       *
       * 왜 두 번 부르나: 첨부를 늘 싣는 쪽은 맥락을 태우고, 안 싣는 쪽은 「파일은 있는데
       * AI 만 못 보는」 상태다. 둘 다 피하려면 **필요 여부를 모델이 말하게** 하는 수밖에
       * 없다. 그 말이 오는 턴에만 두 번째 호출이 붙는다 — 대부분의 턴은 한 번으로 끝난다.
       *
       * 두 번째 호출에는 펼치기 규칙을 주지 않는다. 다시 펼쳐 달라고 하면 끝나지 않는다.
       */
      let expandNote = ''
      let failReason = 'no_output'
      const picks = this.digests.picksFrom(answer, catalog.rows)
      const docWant = docPicks(answer, docs, loadConfig().DOC_EXPAND_MAX)
      if (picks.length > 0 || docWant.length > 0) {
        const opened = picks.length > 0
          ? await this.digests.expand(catalog.rows, picks)
          : { images: [], text: '', note: '', sections: [] as Section[] }
        // 펼친 첨부의 근거 절을 «원문도 봤다» 로 갈아 끼운다 — 절이 거짓말을 하지 않게.
        sections = sections.map((sec) => opened.sections.find((o) => o.snapshotId === sec.snapshotId) ?? sec)
        // 펼친 문서는 **본문 절**을 더한다. 목록 줄은 그대로 둔다 — 번호가 밀리면 모델이 헷갈린다.
        const docOpened = expandDocs(docs, docWant, loadConfig().DOC_EXPAND_CHARS)
        sections = [...sections, ...docOpened.sections]
        if (docOpened.sections.length > 0) {
          await this.runs.recordStep(runId, `팀 문서 펼침 — ${docOpened.note}`, { loaded: docs.report.loaded.filter((l) => l.reason === 'expand') })
        }
        const withOpened = [...images, ...opened.images]
        const nothing = !opened.text && docOpened.sections.length === 0
        // 같은 자리에 이어 적는다 — 첫 호출의 답은 펼치기 요청이라 적힌 것이 없다(`draftToShow`).
        ;({ text: answer, visionNote } = await this.runs.streamLlmWithNote(
          userId,
          this.composePrompt({
            history, skill, sections, prompt, rule: '',
            expanded: opened.text || (nothing ? '(요청한 원문을 싣지 못했습니다 — 요약만으로 답하세요.)' : ''),
            dataCount, images: withOpened.length,
          }),
          { images: withOpened, onText, signal: stop.signal },
        ))
        expandNote = [opened.note, docOpened.note].filter(Boolean).join(' ')

        /**
         * 두 번째 답도 «펼쳐 달라» 면 **그것은 답이 아니다.**
         *
         * 그대로 내보이면 사람은 화면에서 `펼치기: A2` 라는 글을 답으로 읽는다. 무슨 말인지
         * 알 수 없고, 무엇을 잘못했는지도 알 수 없다. 여기서 답 없음으로 떨어뜨리고
         * 이유를 남기면 적어도 「모델이 답을 안 줬다」는 것은 보인다.
         */
        if (this.digests.picksFrom(answer, catalog.rows).length > 0 || docPicks(answer, docs, loadConfig().DOC_EXPAND_MAX).length > 0) {
          answer = ''
          failReason = 'expand_again'
        }
      }

      const text = answer.trim()
      if (!text) {
        if (await this.finishTurn(turnId, 'failed')) await this.runs.failRun(runId, failReason)
      } else {
        // 그 사이 사람이 «멈춤»을 눌렀으면 **답을 붙이지 않는다** — 멈춘 턴 아래 답이 뜨면
        // 멈춤이 아무 일도 안 한 것으로 보인다.
        if (!(await this.stillRunning(turnId))) return
        // 그림을 못 실었으면, 첨부를 펼쳤으면 — **그 사실을 결과에 남긴다.** 사람이 답을
        // 어디까지 믿을지 정하려면 모델이 무엇을 봤는지 알아야 한다.
        const note = [visionNote, expandNote].filter(Boolean).join(' ')
        /*
          근거는 **본문을 실은 것**이다 — 문서 목록 줄(요약 한 줄)은 근거 행으로 남기지 않는다.
          목록이 백 줄이면 근거 칩이 백 개가 되고, 그건 아무것도 가리키지 않는 것과 같다.
          목록에 무엇이 있었는지는 실행 단계(「팀 문서 N건 중 …」)에 개수와 함께 남아 있다.
        */
        await this.runs.createArtifact(
          runId,
          'note',
          { title: '답', text: note ? `${text}\n\n---\n\n_${note}_` : text } as any,
          toGrounds(dedupeSections(sections.filter((x) => x.kind !== DOC_SUMMARY_KIND))),
        )
        // 턴이 먼저, 실행은 턴을 끝냈을 때만 — 멈춘 턴의 실행을 `done` 으로 덮지 않는다.
        if (await this.finishTurn(turnId, 'done')) await this.runs.completeRun(runId)
      }
    } catch (err) {
      // **세션을 닫지 않는다.** 만들어내는 턴만 실패로 두고 나머지는 그대로 산다(NFR-4).
      const reason = String(err instanceof Error ? err.message : err)
      // 사람이 멈춰서 우리가 끊은 호출이면 실패가 아니다 — 턴은 이미 `cancelled` 다(아래 `finishTurn` 은 아무것도 안 바꾼다).
      if (!stop.signal.aborted) this.logger.warn(`턴 ${turnId} 실패: ${reason}`)
      // 기록 쓰기마저 실패하면(DB 가 내려갔다) 턴은 «도는 중»으로 남는다 — 적어도 로그에는 남긴다.
      try {
        if (await this.finishTurn(turnId, 'failed')) await this.runs.failRun(runId, reason)
      } catch (e) {
        this.logger.error(`턴 ${turnId} 의 실패를 기록하지 못했습니다: ${String(e)}`)
      }
    } finally {
      /*
        쓰이던 답은 턴이 끝나면 **비어 있어야 한다.** 끝내는 쓰기(`finishTurn`·멈춤)가 함께 비우지만,
        그 쓰기를 못 한 길(위에서 기록마저 실패)도 있다 — 적은 적이 있으면 한 번 더 비운다.
        도는 중인 턴은 건드리지 않는다: 그 턴의 상태는 복구(`recoverTurns`)가 닫으며 비운다.
      */
      if (draft.wrote) {
        await this.prisma.sessionTurn.updateMany({
          where: { id: turnId, state: { not: 'running' }, NOT: { draft: null } }, data: { draft: null },
        }).catch(() => undefined)
      }
      // 화면이 4초 폴링을 기다리지 않고 바로 따라오게.
      await this.sse.emit(userId, 'session', { sessionId, turnId }).catch(() => undefined)
    }
  }

  /**
   * 도는 턴을 끝낸다 — **아직 `running` 일 때만.** 바꿨으면 `true`.
   *
   * 멈춘 턴(`cancelled`)을 뒤늦게 돌아온 답이 `done`·`failed` 로 덮지 않게 한다.
   * 쓰이던 답(`draft`)도 같은 쓰기로 비운다 — 최종 답은 이미 산출물로 남았거나(완료) 없다(실패).
   */
  private async finishTurn(turnId: string, state: 'done' | 'failed'): Promise<boolean> {
    const r = await this.prisma.sessionTurn.updateMany({ where: { id: turnId, state: 'running' }, data: { state, draft: null } })
    return r.count > 0
  }

  /**
   * 쓰이는 중인 답을 적는다 — **도는 턴에만.** 적었으면 `true`.
   *
   * 멈춘 턴에는 적지 않는다. 확인과 쓰기 사이에 멈춤이 끼어들 틈이 없게 조건을 건 쓰기 하나로 한다.
   *
   * **못 적어도 턴을 죽이지 않는다.** 쓰이는 중인 글은 보여 주는 편의이고, 답은 끝에 산출물로 남는다 —
   * DB 가 한 번 늦게 답한 것으로 모델 호출을 끊으면 사람은 다 된 답을 잃는다. 다음 조각에서 다시 적는다.
   */
  private async writeDraft(turnId: string, text: string): Promise<boolean> {
    try {
      const r = await this.prisma.sessionTurn.updateMany({ where: { id: turnId, state: 'running' }, data: { draft: text } })
      return r.count > 0
    } catch (e) {
      this.logger.warn(`턴 ${turnId} 의 쓰이는 중인 답을 적지 못했습니다: ${String(e)}`)
      return true
    }
  }

  private async stillRunning(turnId: string): Promise<boolean> {
    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId }, select: { state: true } })
    return turn?.state === 'running'
  }

  /**
   * 한 번의 호출에 실을 말을 짜 맞춘다.
   *
   * **두 호출이 같은 함수를 쓴다.** 펼치기 전후로 프롬프트를 따로 짜면 두 번째 호출에서만
   * 규칙 한 줄이 빠지는 식으로 갈라지고, 그 차이는 답이 이상해진 뒤에야 보인다.
   */
  private composePrompt(p: {
    history: string
    /** 앞 턴에서 펼친 스킬(`carriedSkill`). 이번 요청이 스킬이면 비어 있다. */
    skill: string
    sections: Section[]
    prompt: string
    /** 펼치기 규칙. 두 번째 호출에는 주지 않는다 — 다시 펼쳐 달라고 하면 끝나지 않는다. */
    rule: string
    /** 펼친 원문. 첫 호출에는 없다. */
    expanded: string
    dataCount: number
    images: number
  }): string {
    return [
      p.history ? `지금까지 오간 것:\n${p.history}\n` : '',
      p.skill ? `앞에서 쓰던 스킬 — 이어지는 요청이면 이 절차를 따른다:\n"""${p.skill}"""\n` : '',
      `${CITE_RULE}\n`,
      `요청:\n"""${p.prompt}"""\n`,
      `근거 목록:\n${renderSections(p.sections)}`,
      p.expanded ? `\n펼친 첨부 원문:\n${p.expanded}` : '',
      '',
      '요청에 답하는 글을 마크다운으로 쓰세요. 근거에 없는 사실은 지어내지 마세요.',
      /**
       * 올린 데이터 파일이 있으면 «코드를 쓰게» 한다(F-08 ⑤).
       *
       * 실행은 **사람이 누른다** — 코드가 나왔다고 저절로 돌면 그건 격리의 뜻이 아니다.
       * 요약만 보고 합계를 말하지 못하게 막는 문장이 마지막 줄이다.
       */
      p.dataCount > 0
        ? [
            '데이터를 다뤄야 하면 **파이썬 코드 블록**(```python)을 하나 쓰세요.',
            '사람이 «격리 실행»을 누르면 바깥과 끊긴 곳에서 그 코드가 돕니다 — 여기서 직접 돌지 않습니다.',
            '올라온 파일은 현재 폴더에 같은 이름으로 있습니다. 그림은 `plt.savefig` 로 저장하세요.',
            '**숫자를 지어내지 마세요** — 요약만 보고 결론을 내리지 말고, 계산은 코드가 하게 하세요.',
          ].join(' ')
        : '',
      p.images > 0
        ? '함께 실린 그림이 있으면 **그림에서 실제로 보이는 것만** 말하고, 고칠 곳이 있으면 짚어 주세요.'
        : '',
      // 펼치기 규칙은 **맨 뒤**다 — 위의 「답을 쓰세요」를 덮어쓰는 예외라, 앞에 두면 묻힌다.
      p.rule ? `\n${p.rule}` : '',
    ].filter(Boolean).join('\n')
  }

  /** 근거 목록 — 사용자가 적은 것 + 고른 팀 문서 절(`selectDocContext`) + 에픽 하위 이슈(`issueContext`). */
  private buildSections(epicId: string | null, prompt: string, docSections: Section[], issueSections: Section[]): Section[] {
    return [userInstructionSection(epicId ?? 'session', prompt), ...docSections, ...issueSections]
  }

  /** 바로 앞 요청 둘 — 이어 묻기(「그거 더 자세히」)가 무엇에 대한 것인지 문서를 고를 때 쓴다. */
  private async recentInputs(sessionId: string, exceptTurnId: string): Promise<string[]> {
    const rows = await this.prisma.sessionTurn.findMany({
      where: { sessionId, id: { not: exceptTurnId } },
      orderBy: { seq: 'desc' },
      take: 2,
      select: { input: true },
    })
    return rows.map((r) => r.input)
  }

  /** `GET /api/doc-sessions/:id/docs` — 고를 수 있는 팀 문서(이 에픽 + 전체 공통)와 지금 고정한 것 */
  async refDocs(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session || session.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '소유자만 볼 수 있습니다.' })
    }
    const [candidates, picked] = await Promise.all([
      docsInScope(this.prisma, session.epicId),
      pinnedDocIds(this.prisma, id),
    ])
    return { candidates, picked }
  }

  /**
   * `PUT /api/doc-sessions/:id/docs` — 꼭 볼 팀 문서를 **고정**한다.
   *
   * 고정한 문서는 요청과 맞든 안 맞든 본문을 싣는다. 빈 목록은 «고정 없음» — 요청에 맞춰
   * 고르는 기본으로 돌아간다. 범위 밖 문서는 받지 않는다(A-9).
   */
  async setRefDocs(id: string, userId: string, docIds: string[]) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session || session.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '소유자만 바꿀 수 있습니다.' })
    }
    return { picked: await setPinnedDocs(this.prisma, id, session.epicId, docIds) }
  }

  /**
   * 줄기의 **하위 작업**을 근거로 싣는다 (F-08 ①).
   *
   * 안 싣고 있었다. 흐름은 「줄기의 팀 지식 **+ 줄기 하위 작업 전부**」를 적재한다고
   * 했는데 문서만 실었다 — 그래서 「WGL-4 를 추정해 줘」에 「WGL-4 가 무엇인지 알 수
   * 없다」가 돌아왔다. 이슈 번호를 아는 사람에게 그 답은 제품이 고장 난 것으로 읽힌다.
   *
   * **고른 것이 있으면 그것만** 싣는다(F-08 ②). 줄기에 이슈가 서른 개면 전부 싣는
   * 것이 오히려 맥락을 흐린다 — 좁히는 것은 사람이 정한다.
   *
   * 무엇을 실었는지도 함께 돌려준다 — 실행 단계 한 줄(`label`)과 그 아래 목록(`detail`).
   * 말투는 팀 문서 보고(`reportLabel` — 「팀 문서 12건 중 실린 3건」)를 따른다. 에픽 없는 세션은
   * 이슈를 싣지 않으므로 남길 줄도 없다(`label: null`).
   */
  private async issueContext(epicId: string | null, sessionId: string): Promise<{
    sections: Section[]
    label: string | null
    detail: { total: number; picked: boolean; issues: Array<{ id: string; key: string }> } | null
  }> {
    if (!epicId) return { sections: [], label: null, detail: null }
    // 고른 것도 **이 에픽 안에서만** 싣는다 — 고른 뒤에 다른 에픽으로 옮겨 간 이슈는 범위 밖이다(A-9).
    const inScope = { epicId, archived: false, level: { not: 'epic' } }
    const [picked, total] = await Promise.all([
      this.prisma.contextItem.findMany({ where: { sessionId, kind: 'issue', excluded: false }, select: { refId: true } }),
      this.prisma.issue.count({ where: inScope }),
    ])
    const issues = await this.prisma.issue.findMany({
      where: picked.length > 0 ? { id: { in: picked.map((p) => p.refId) }, ...inScope } : inScope,
      select: { id: true, key: true, title: true, descript: true, dod: true },
      orderBy: { key: 'asc' },
      take: 30,
    })
    return {
      sections: this.issueSections(issues),
      label: total === 0 ? '이슈 — 범위 안에 이슈가 없습니다' : `이슈 ${total}건 중 실린 ${issues.length}건`,
      detail: { total, picked: picked.length > 0, issues: issues.map((i) => ({ id: i.id, key: i.key })) },
    }
  }

  /** 이슈 한 건 = 근거 절 하나. 설명과 완료 조건을 싣는다. */
  private issueSections(issues: Array<{ id: string; key: string; title: string; descript: string | null; dod: unknown }>): Section[] {
    return issues.map((i) => {
      const dod = (Array.isArray(i.dod) ? i.dod : []) as Array<{ text?: string; checked?: boolean }>
      const lines = [i.descript?.trim() || '(설명 없음)']
      if (dod.length > 0) {
        lines.push('', '완료 조건:', ...dod.map((d) => `- [${d.checked ? 'x' : ' '}] ${String(d.text ?? '')}`))
      }
      return {
        kind: 'issue',
        docId: i.id, docTitle: `${i.key} ${i.title}`,
        snapshotId: i.id, anchor: i.key,
        heading: `${i.key} ${i.title}`,
        body: lines.join('\n').slice(0, 2_000),
      }
    })
  }

  /** `GET /api/doc-sessions/:id/issues` — 좁힐 수 있는 이슈 후보와 지금 고른 것 */
  async refIssues(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session || session.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '소유자만 볼 수 있습니다.' })
    }
    if (!session.epicId) return { candidates: [], picked: [] }
    const [candidates, picked] = await Promise.all([
      this.prisma.issue.findMany({
        where: { epicId: session.epicId, archived: false, level: { not: 'epic' } },
        select: { id: true, key: true, title: true }, orderBy: { key: 'asc' },
      }),
      this.prisma.contextItem.findMany({ where: { sessionId: id, kind: 'issue', excluded: false }, select: { refId: true } }),
    ])
    return { candidates, picked: picked.map((p) => p.refId) }
  }

  /**
   * `PUT /api/doc-sessions/:id/issues` — 참조할 이슈를 좁힌다 (F-08 ②).
   *
   * 빈 목록은 «좁히지 않음» 이다 — 줄기의 이슈 전부가 실린다. 「하나도 안 봄」이
   * 아니다. 아무것도 안 보고 싶으면 줄기 없는 세션을 열면 된다.
   *
   * **범위 밖 이슈는 받지 않는다**(A-9) — 고를 수 있는 후보(`refIssues`)와 같은 집합만.
   * 예전에는 받은 id 를 그대로 적어서, 다른 에픽의 이슈(다른 팀 일)를 내 세션에 실을 수 있었다.
   * 팀 문서 고정(`setPinnedDocs`)과 같은 규칙이다 — 받은 것 중 범위 안의 것만 돌려준다.
   */
  async setRefIssues(id: string, userId: string, issueIds: string[]) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session || session.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '소유자만 바꿀 수 있습니다.' })
    }
    const wanted = [...new Set((Array.isArray(issueIds) ? issueIds : []).filter((x): x is string => typeof x === 'string'))]
    const allowed = session.epicId && wanted.length > 0
      ? (await this.prisma.issue.findMany({
          where: { id: { in: wanted }, epicId: session.epicId, archived: false, level: { not: 'epic' } },
          select: { id: true },
        })).map((i) => i.id)
      : []
    const picked = wanted.filter((x) => allowed.includes(x))
    await this.prisma.$transaction([
      this.prisma.contextItem.deleteMany({ where: { sessionId: id, kind: 'issue' } }),
      this.prisma.contextItem.createMany({
        data: picked.map((refId) => ({ id: ulid(), sessionId: id, kind: 'issue', refId })),
      }),
    ])
    return { picked }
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

  /**
   * 앞 턴에서 **펼친 스킬** — 이번 요청이 스킬이 아니면 다시 싣는다.
   *
   * 스킬 본문은 그 턴의 모델 입력(`Run.input.prompt`)에만 있고 화면·앞 대화에는 `/이름` 한 줄만
   * 남는다. 그래서 「/주간 보고 정리해 줘」 다음 턴의 「표로 바꿔 줘」에서 모델은 절차를 잊었다.
   * 앞 대화가 기억하는 창(`HISTORY_TURNS`) 안에서 **가장 최근의 스킬 하나**만, 분량 안에서 싣는다.
   */
  private async carriedSkill(sessionId: string, exceptTurnId: string): Promise<string> {
    const turns = await this.prisma.sessionTurn.findMany({
      where: { sessionId, id: { not: exceptTurnId }, state: 'done', NOT: { runId: null } },
      orderBy: { seq: 'desc' },
      take: HISTORY_TURNS,
      select: { runId: true },
    })
    if (turns.length === 0) return ''
    const runs = await this.prisma.run.findMany({
      where: { id: { in: turns.map((t) => t.runId as string) } },
      select: { id: true, input: true },
    })
    const inputOf = new Map(runs.map((r) => [r.id, (r.input ?? {}) as { prompt?: unknown; skillId?: unknown }]))
    for (const t of turns) {
      const input = inputOf.get(t.runId as string)
      if (!input?.skillId || typeof input.prompt !== 'string') continue
      return input.prompt.length > SKILL_CARRY_BUDGET
        ? `${input.prompt.slice(0, SKILL_CARRY_BUDGET)}\n…(분량 때문에 스킬의 뒷부분은 싣지 않았습니다 — 그 대목이 필요하면 지어내지 말고 그렇다고 말한다.)`
        : input.prompt
    }
    return ''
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

/**
 * 올린 파일의 형식 — 화면이 준 것이 쓸모없으면 **이름으로 짐작한다**(`attachment/mime.ts`).
 *
 * 화면은 브라우저가 모르는 형식을 `text/plain` 으로 채워 보냈다(지금은 비워 보낸다). 그대로
 * 믿으면 xlsx·docx·pdf 가 글로 분류돼(`digestKind`) 요약이 「읽을 수 없음」으로 끝난다.
 * 그래서 비었거나 `octet-stream` 이면 짐작하고, `text/plain` 인데 이름이 글이 아닌 형식을
 * 말하면 이름을 믿는다 — 옛 화면이 아직 기본값을 채워 보내도 같은 결과가 나오게.
 */
function pickMime(declared: string | undefined, filename: string): string {
  const given = (declared ?? '').trim()
  const guessed = guessMime(filename)
  if (!given || given === 'application/octet-stream') return guessed
  if (/^text\/plain\b/i.test(given) && guessed !== 'application/octet-stream' && !guessed.startsWith('text/')) return guessed
  return given
}
