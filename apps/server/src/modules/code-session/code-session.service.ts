import { Injectable, NotFoundException, ForbiddenException, UnprocessableEntityException, BadRequestException, HttpException, type OnModuleInit } from '@nestjs/common'
import { looksLikeWorkspace, workspaceIdOf } from '../workspace/paths.js'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { AuditService } from '../safety/audit.service.js'
import { sessionTitle } from '../session/session-title.js'
import { CARD_KINDS, LOCAL_CARD_KINDS, STATE_ONLY_KINDS, awaitsHuman } from './pending.js'
import { handoffDraft, hasHandoff, type HandoffCard } from './handoff.js'
import { auditCommand, commandDetail, editDetail, mcpDetail } from './audit-detail.js'
import { RunService } from '../llm/run.service.js'
import { AgentService } from './agent.service.js'
import { normalizeCommand } from './command.js'
import { BrokerHub } from '../broker/broker.hub.js'
import { McpClient } from '../mcp/mcp.client.js'
import { McpServerService } from '../mcp/mcp-server.service.js'
import { loadConfig } from '../../config.js'
import { FALLBACK_CONTEXT_TOKENS } from './context.js'
import { expandSkillCommand } from '../skill/skill-command.js'
import { TransitionService } from '../work/transition.service.js'
import { WorkAutoService } from './work-auto.service.js'
import { CommentService } from '../work/comment.service.js'
import { assertLeadOrAdmin } from '../work/guards.js'
import { codeDocBudget, docsInScope, pinnedDocIds, setPinnedDocs } from '../llm/doc-selector.js'
import { JobsService, type SweepContext } from '../jobs/jobs.service.js'
import { ConventionService } from '../convention/convention.service.js'
import { currentProjectId } from '../../current-project.js'

/**
 * 코딩 세션 서비스 — `code-session` 화면(R-43~R-58).
 *
 * T-61: 세션 수명 — 열기(에픽 단위)·목록(소유자 서버 강제)·이름 자동·닫기·이어가기
 * T-62: 컨텍스트 적재 — 4종 자동(스냅샷·이슈·코멘트·개인 문서) + 코드 인덱스 + 컨벤션
 * T-63: 한도 초과 규칙 — 상한 도달 시 실행 거부 + 사유
 * T-64: 에이전트 루프 — 압축→호출→도구→주입 · 도구 등급 4종 · 유효 집합 축소
 * T-69: 계획 모드 — 쓰기 봉인 · 계획 카드 · 부분 승인 · 면역
 * T-6E: 체크포인트 — 턴 단위 스냅샷·되돌리기
 * T-6F: 장기 프로세스 — 시작·출력·중지
 *
 * ## `this.brokerFor(세션, 사람)` 이 메서드마다 반복되는 이유
 *
 * 로컬 파일에 닿는 손잡이는 **사람마다 다르고, 세션마다 다르다.** 이 서비스는
 * 싱글턴이라 `this` 에 들고 있을 수 없다 — 두 사람이 동시에 쓰면 뒤에 온 쪽이
 * 앞의 것을 덮고, 그 순간부터 남의 컴퓨터 파일을 만지게 된다(오류 없이).
 * 그래서 요청자를 아는 자리에서 그때그때 얻는다.
 *
 * **세션까지 묶는 이유**는 한 사람이 에픽마다 세션을 열기 때문이다. 세션 A 는
 * 저장소 X 를, 세션 B 는 Y 를 승인해 둔다 — 사람만 알고 폴더를 모르는 손잡이는
 * 「앱이 가장 최근에 연 폴더」로 가므로, 옆 세션을 한 번 열어 본 것만으로 이
 * 세션의 파일 목록이 남의 저장소로 바뀐다.
 */
@Injectable()
export class CodeSessionService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: RunService,
    private readonly agent: AgentService,
    private readonly hub: BrokerHub,
    /** 이슈 쪽 쓰기 경로. **세션이 직접 UPDATE 하지 않는다** — 전이 검증과 활동 기록이 거기 있다. */
    private readonly transitions: TransitionService,
    private readonly comments: CommentService,
    /** 첫 말에서 이슈·에픽을 세우고, 코딩을 시작하면 이슈를 «진행 중» 으로 — 바깥 도구(MCP)와 같은 길이다. */
    private readonly auto: WorkAutoService,
    /** MCP — 승인된 호출을 실제로 내보내는 쪽. */
    private readonly mcp: McpClient,
    private readonly mcpServers: McpServerService,
    /** 턴은 잡 큐로 간다 — api 는 넣고 worker 가 돌린다(A-2). */
    private readonly jobs: JobsService,
    /**
     * 사람이 누른 승인 카드·폴더 승인은 **기록부에 남는다**(A-7). 바깥 일(브로커 쓰기·명령·MCP 호출·
     * 프로세스)은 행위 **전**에, DB 쓰기는 같은 트랜잭션에 적는다 — 적지 못하면 행위도 없다.
     * 명령 원문·인자 값·파일 본문은 싣지 않는다(`auditCommand` · 경로·해시·길이·개수만).
     */
    private readonly audit: AuditService,
    /** 팀 컨벤션 — 턴을 보낼 때 되풀이한 정정을 관찰하고, 정보 판에 지금 따르는 규칙을 보인다(R-144). */
    private readonly conventions: ConventionService,
  ) {}

  /** 세션에서 일어난 일을 듣는 쪽 — 「AI에게 맡기기」 가 붙는다(A-1 핸들러 역전). */
  private readonly listeners: Array<(event: SessionEvent) => Promise<void>> = []

  /**
   * 턴이 돌기 시작하고 · 끝나고 · 세션이 닫히는 순간을 **다른 모듈도 듣는다.**
   * `turn_start` · `turn_end` 는 worker 에서, `closed` 는 api 에서 난다. 듣는 쪽이 던져도 턴과 닫기는 그대로 간다.
   */
  subscribe(listener: (event: SessionEvent) => Promise<void>): void {
    this.listeners.push(listener)
  }

  private async tell(event: SessionEvent): Promise<void> {
    for (const listener of this.listeners) await listener(event).catch(() => undefined)
  }

  /** 턴의 처리기와 복구를 잡 큐에 건다 — 도는 것은 worker 뿐이다(`JobsService.consume`). */
  onModuleInit(): void {
    this.jobs.handle('code-session.turn', ({ turnId }) => this.startTurn(turnId))
    this.jobs.sweep('code-session.turn', (ctx) => this.recoverTurns(ctx))
  }

  /**
   * 이 세션의 **승인 폴더로 묶인** 손잡이.
   *
   * 승인이 없으면 폴더를 모르는 손잡이가 나간다 — 그 경우는 어차피 부르는 쪽이
   * 「승인된 폴더가 없습니다」로 끊는다. 여기서 던지지 않는 이유는, 승인 전에도
   * 도는 조회(`getContext` · `tree`)가 승인 여부를 **자기 말로** 설명하기 때문이다.
   */
  private async brokerFor(sessionId: string, userId: string) {
    const work = await this.prisma.localGrant.findFirst({
      where: { sessionId, tier: 'work', revokedAt: null },
      select: { path: true },
    })
    return this.hub.for(userId, work?.path ?? null)
  }

  /**
   * `POST /api/sessions` — 세션 열기.
   *
   * 두 입구가 있다. **에픽에서** 열면 그 에픽이 맥락 경계가 되고, **이슈에서** 열면
   * 그 이슈가 «지금 하는 것»이 되며 에픽은 이슈에서 따라온다.
   *
   * 이슈가 에픽에 안 묶여 있어도 연다. 기획서 §10 은 «버튼 비활성 + 에픽에 넣기»였지만,
   * 그러면 급히 들어온 버그 하나를 고치려고 먼저 에픽부터 만들어야 한다.
   * 대신 그 세션은 **그 이슈 하나만 보고 간다** — 옆 이슈에서 정한 것을 모르는 것은 감수한다.
   */
  async create(
    ownerId: string,
    given: {
      epicId?: string; issueId?: string; title?: string; input?: string; folder?: string
      /**
       * **서버 작업 공간에서 도는 세션**(T-20) — 이 경로가 작업 폴더로 걸리고, 앞 세션의 폴더를 물려받지 않으며,
       * 묻지 않고 돈다(권한 무시). 화면에서 오는 요청에는 이 칸이 없다 — 「AI에게 맡기기」 만 준다.
       */
      workspace?: string
    },
  ) {
    /*
      **에픽도 이슈도 고르지 않았다 — 첫 말에서 자리를 정한다**(`WorkAutoService.place`). 코딩이 먼저고 이슈·에픽은 따라온다.
      정해진 뒤로는 «이슈에서 연 세션» 과 같은 길이다: 그 이슈가 «지금 하는 것» 이 되고 에픽은 이슈에서 따라온다.
    */
    const placed = !given.epicId && !given.issueId && given.input?.trim()
      ? await this.auto.place(ownerId, given.input, given.folder ?? null)
      : null
    const body = placed ? { ...given, issueId: placed.issue.id, epicId: placed.epic.id } : given

    const issue = body.issueId
      ? await this.prisma.issue.findFirst({
          where: { id: body.issueId, archived: false },
          select: { id: true, key: true, title: true, epicId: true, level: true },
        })
      : null
    if (body.issueId && !issue) throw new NotFoundException({ code: 'target_gone', message: '이슈를 찾을 수 없습니다.' })

    const epicId = body.epicId ?? issue?.epicId ?? null
    if (!epicId && !issue) {
      throw new BadRequestException({ code: 'validation_failed', message: '에픽이나 이슈 중 하나는 있어야 합니다.' })
    }

    let epicTitle = ''
    if (epicId) {
      const epic = await this.prisma.issue.findFirst({ where: { id: epicId, level: 'epic' }, select: { title: true } })
      if (!epic) throw new NotFoundException({ code: 'target_gone', message: '에픽을 찾을 수 없습니다.' })
      epicTitle = epic.title
    }

    // 이름 자동 — 이슈에서 열었으면 그 이슈가 곧 이름이다. 「WGL-142 #3」보다 훨씬 잘 읽힌다.
    const existingCount = await this.prisma.workSession.count({ where: { ownerId, epicId } })
    const title = body.title
      || (issue ? `${issue.key} ${issue.title}` : `${epicTitle} #${existingCount + 1}`)

    const session = await this.prisma.$transaction(async (tx) => {
      const made = await tx.workSession.create({
        data: {
          id: ulid(),
          kind: 'code',
          ownerId,
          epicId,
          currentIssueId: issue?.id ?? null,
          title,
          // 서버 작업 공간에는 앞에 앉은 사람이 없다 — 승인 카드를 세우면 그 턴은 영영 기다린다.
          ...(body.workspace ? { bypassPermissions: true } : {}),
        },
      })
      if (body.workspace) {
        const grantId = ulid()
        await tx.localGrant.create({
          data: { id: grantId, sessionId: made.id, path: body.workspace, mode: 'write', tier: 'work', grantedBy: ownerId },
        })
        // 이 세션의 AI 가 어디에 닿고, 무엇을 묻지 않고 하게 되는지 — 세션과 같은 트랜잭션으로 남긴다(A-7).
        await this.audit.record({
          action: 'grant.created', actorKind: 'human', actorId: ownerId,
          targetKind: 'grant', targetId: grantId,
          detail: { sessionId: made.id, path: body.workspace, mode: 'write', tier: 'work', via: 'delegation' },
        }, tx)
        await this.audit.record({
          action: 'coding.bypass_changed', actorKind: 'human', actorId: ownerId,
          targetKind: 'session', targetId: made.id, detail: { on: true, via: 'delegation' },
        }, tx)
      }
      return made
    })

    // T-62: 컨텍스트 4종 자동 적재
    await this.autoLoadContext(session.id, epicId, ownerId, issue?.id ?? null)

    // 서버 작업 공간의 세션은 폴더를 물려받지 않는다 — 사람 컴퓨터의 폴더가 걸리면 명령이 그 사람의 앱으로 간다.
    const inherited = body.workspace ? [] : await this.inheritGrants(session.id, ownerId, epicId, issue?.id ?? null)

    return {
      id: session.id, title: session.title, kind: session.kind,
      epicId: session.epicId, currentIssueId: session.currentIssueId,
      /** 이전 세션에서 물려받은 폴더 수. 0이면 새로 승인해야 한다. */
      inheritedGrants: inherited.length,
      inheritedPaths: inherited,
      /** 첫 말에서 정한 자리 — 무엇을 새로 세웠고 무엇에 붙였나. 화면이 그대로 말한다(조용히 묶지 않는다). */
      ...(placed ? { placed } : {}),
    }
  }

  /**
   * 앞 세션이 승인해 둔 폴더를 새 세션에 **그대로 물려준다.**
   *
   * 묶음 단위가 에픽이다. 같은 에픽에서 세션을 새로 열 때마다 폴더를 다시 고르게 하면,
   * 사람은 매번 같은 경로를 찾아 들어가야 한다 — 에픽이 묶음이라고 말해 놓고 묶어 주지
   * 않는 셈이다. 앞 세션에서 정한 것을 그대로 이어 간다.
   *
   * ## 경계
   *
   * **주인이 같을 때만** 물려준다. 경로는 그 사람의 컴퓨터에 있는 것이고, 남이 승인한
   * 경로를 내 세션이 물려받으면 그건 승인이 아니라 도용이다.
   *
   * **복사한다. 가리키지 않는다.** 세션은 자기가 무엇을 승인받았는지 스스로 들고 있어야
   * 뒤에 「이 세션이 무엇에 닿을 수 있었나」를 답할 수 있다. 앞 세션의 승인을 나중에
   * 거둬도 이 세션의 기록은 흔들리지 않는다.
   *
   * 여러 경로를 함께 가져간다 — 고칠 폴더 하나와 참고 폴더 여럿을 같이 쓰는 형태가 흔하다.
   */
  private async inheritGrants(
    sessionId: string,
    ownerId: string,
    epicId: string | null,
    issueId: string | null,
  ): Promise<Array<{ path: string; mode: string; tier: string }>> {
    // 에픽이 묶음이다. 에픽에 안 묶인 세션은 그 이슈에서 앞 세션을 찾는다 —
    // 급한 버그 하나를 고치려고 다시 여는 경우가 그 자리다.
    const scope = epicId ? { epicId } : issueId ? { currentIssueId: issueId } : null
    if (!scope) return []

    const prev = await this.prisma.workSession.findFirst({
      where: { ownerId, id: { not: sessionId }, ...scope, grants: { some: { revokedAt: null } } },
      orderBy: { createdAt: 'desc' },
      include: { grants: { where: { revokedAt: null }, orderBy: { grantedAt: 'asc' } } },
    })
    // 서버 작업 공간은 그 세션의 것이다(T-20) — 물려주면 다른 세션이 맡긴 일의 폴더를 고치게 된다.
    const grants = prev?.grants.filter((g) => !looksLikeWorkspace(g.path)) ?? []
    if (!prev || grants.length === 0) return []

    // 물려받은 것도 **새 승인**이다 — 이 세션의 AI 가 그 폴더에 닿게 된다. 한 줄씩 같은 트랜잭션으로 남긴다.
    const rows = grants.map((g) => ({
      id: ulid(),
      sessionId,
      path: g.path,
      mode: g.mode,
      tier: g.tier,
      grantedBy: ownerId,
    }))
    await this.prisma.$transaction(async (tx) => {
      await tx.localGrant.createMany({ data: rows })
      for (const r of rows) {
        await this.audit.record({
          action: 'grant.created', actorKind: 'human', actorId: ownerId,
          targetKind: 'grant', targetId: r.id,
          detail: { sessionId, path: r.path, mode: r.mode, tier: r.tier, inheritedFrom: prev.id },
        }, tx)
      }
    })
    return grants.map((g) => ({ path: g.path, mode: g.mode, tier: g.tier }))
  }

  /** `GET /api/sessions?epicId=` — 목록 (소유자 서버 강제) */
  async list(ownerId: string, epicId?: string) {
    const where: any = { ownerId } // 남의 세션이 목록에 없다
    if (epicId) where.epicId = epicId

    const sessions = await this.prisma.workSession.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, title: true, kind: true, epicId: true,
        planMode: true, autoApprove: true, bypassPermissions: true,
        closedAt: true, createdAt: true,
        _count: { select: { turns: true } },
      },
    })

    /**
     * **지금 도는 세션이 어느 것인지 목록이 말한다.**
     *
     * 세션은 한 사람이 여러 개를 열어 두고, 턴 하나가 몇십 초씩 돈다. 그동안 다른
     * 세션으로 옮겨 갔다가 «아까 그거 끝났나» 를 확인하려면 하나씩 열어 봐야 했다.
     *
     * 목록마다 턴을 세지 않고 **한 번에 모아 온다** — 세션 스무 개면 질의도 스무 번이 된다.
     */
    if (sessions.length === 0) return []
    const epicIds = [...new Set(sessions.map((s) => s.epicId).filter((x): x is string => !!x))]
    const [running, epics, pending] = await Promise.all([
      this.prisma.sessionTurn.findMany({
        where: { sessionId: { in: sessions.map((s) => s.id) }, state: 'running' },
        select: { sessionId: true },
        distinct: ['sessionId'],
      }),
      epicIds.length > 0
        ? this.prisma.issue.findMany({ where: { id: { in: epicIds } }, select: { id: true, title: true } })
        : Promise.resolve([]),
      // 닫힌 세션의 카드는 누를 수 없다(`proposalOf` — 「닫힌 세션입니다」) — 열린 세션만 센다.
      this.pendingCounts(sessions.filter((s) => !s.closedAt).map((s) => s.id)),
    ])
    const hot = new Set(running.map((r) => r.sessionId))
    const epicTitle = new Map(epics.map((e) => [e.id, e.title]))
    return sessions.map((s) => ({
      ...s,
      running: hot.has(s.id),
      /** 사람이 눌러야 하는 승인 카드 수 — 판정은 `pending.ts` 하나다. */
      pendingCount: pending.get(s.id) ?? 0,
      // 이슈 하나로 연 세션(에픽 없음)·사라진 에픽은 비운다 — 지어낸 이름을 채우지 않는다.
      epicTitle: s.epicId ? (epicTitle.get(s.epicId) ?? null) : null,
    }))
  }

  /**
   * 세션마다 **사람이 눌러야 하는 카드** 수 — 목록 전체를 한 번에 모아 센다(세션마다 묻지 않는다).
   *
   * 카드는 턴의 실행에 매달린 산출물이다(`artifact.run_id = session_turn.run_id`). 아직 반영되지 않은
   * 것(`accepted = false`)만 읽고, «건너뛰기» 같은 내용 판정이 필요한 종류만 내용을 함께 읽는다 —
   * 편집 제안은 파일 전문을 싣고 있어 목록 한 번에 끌어오면 무겁다(`STATE_ONLY_KINDS`).
   */
  private async pendingCounts(sessionIds: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>()
    if (sessionIds.length === 0) return out
    const turns = await this.prisma.sessionTurn.findMany({
      where: { sessionId: { in: sessionIds }, NOT: { runId: null } },
      select: { sessionId: true, runId: true },
    })
    if (turns.length === 0) return out
    const sessionOf = new Map(turns.map((t) => [t.runId as string, t.sessionId]))
    const runIds = [...sessionOf.keys()]
    const stateOnly = CARD_KINDS.filter((k) => STATE_ONLY_KINDS.has(k))
    const withPayload = CARD_KINDS.filter((k) => !STATE_ONLY_KINDS.has(k))
    const [bare, skipped, full] = await Promise.all([
      this.prisma.artifact.findMany({
        where: { runId: { in: runIds }, accepted: false, kind: { in: stateOnly } },
        select: { id: true, runId: true, kind: true, accepted: true },
      }),
      // «건너뛰기» 한 편집·프로세스 — 내용(파일 전문)을 끌어오지 않고 **표시만** DB 에서 가린다.
      this.prisma.artifact.findMany({
        where: { runId: { in: runIds }, accepted: false, kind: { in: stateOnly }, payload: { path: ['declined'], equals: true } },
        select: { id: true },
      }),
      this.prisma.artifact.findMany({
        where: { runId: { in: runIds }, accepted: false, kind: { in: withPayload } },
        select: { runId: true, kind: true, accepted: true, payload: true },
      }),
    ])
    const gone = new Set(skipped.map((c) => c.id))
    for (const card of [...bare.filter((c) => !gone.has(c.id)).map((c) => ({ ...c, payload: null })), ...full]) {
      if (!awaitsHuman(card)) continue
      const sessionId = sessionOf.get(card.runId)
      if (sessionId) out.set(sessionId, (out.get(sessionId) ?? 0) + 1)
    }
    return out
  }

  /** `GET /api/sessions/:id` — 세션 상세 */
  async get(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({
      where: { id },
      include: {
        turns: { orderBy: { seq: 'desc' }, take: 20 },
        contextItems: { where: { excluded: false }, orderBy: { includedAt: 'desc' } },
        grants: { where: { revokedAt: null } },
      },
    })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 접근할 수 있습니다.' })

    // 화면이 «지금 이 이슈»를 그리려면 키·제목·완료 조건이 있어야 한다.
    // id 만 주면 화면이 다시 한 번 이슈를 부르게 되고, 그 왕복은 매 폴링마다 늘어난다.
    const currentIssue = session.currentIssueId
      ? await this.prisma.issue.findUnique({
          where: { id: session.currentIssueId },
          select: { id: true, key: true, title: true, dod: true, statusId: true, epicId: true },
        })
      : null

    return {
      ...session,
      currentIssue,
      isClosed: session.closedAt !== null,
      /** 작업 폴더가 사람의 컴퓨터인가 서버 작업 공간인가(T-20) — 화면이 폴더 자리에 무엇을 적을지 정한다 */
      workspace: session.grants.some((g) => g.tier === 'work' && workspaceIdOf(g.path) !== null) ? 'server' as const : 'local' as const,
    }
  }

  /**
   * `GET /api/sessions/:id/issues` — «지금 이 이슈»로 고를 수 있는 것들.
   *
   * 에픽 세션이면 그 에픽의 이슈, 이슈 하나로 연 세션이면 그 이슈뿐이다.
   * 화면이 이슈 질의 API 를 직접 부르게 두면 세션의 경계를 화면이 다시 계산하게 된다 —
   * 경계는 서버가 안다.
   */
  async listCandidateIssues(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 조회할 수 있습니다.' })

    if (!session.epicId) {
      if (!session.currentIssueId) return []
      const one = await this.prisma.issue.findUnique({
        where: { id: session.currentIssueId },
        select: { id: true, key: true, title: true, statusId: true },
      })
      return one ? [one] : []
    }

    return this.prisma.issue.findMany({
      where: { epicId: session.epicId, archived: false, level: { not: 'epic' } },
      orderBy: { rank: 'asc' },
      select: { id: true, key: true, title: true, statusId: true },
    })
  }

  /**
   * `PATCH /api/sessions/:id` — 세션 설정 (이름·planMode·autoApprove·resumeNote·지금 이 이슈)
   *
   * 이름(`title`)은 앞뒤 공백을 지우고 저장한다 — 빈 값·200자 넘는 값은 400(`sessionTitle`, 문서 세션과 같은 규칙).
   */
  async updateSettings(
    id: string,
    userId: string,
    body: { title?: unknown; planMode?: boolean; autoApprove?: boolean; bypassPermissions?: boolean; resumeNote?: string; currentIssueId?: string | null },
  ) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 변경할 수 있습니다.' })

    const data: any = {}
    if (body.title !== undefined) data.title = sessionTitle(body.title)
    if (body.planMode !== undefined) data.planMode = body.planMode
    if (body.autoApprove !== undefined) data.autoApprove = body.autoApprove
    // 권한 무시 모드 — 켜고 끄는 순간을 기록에 남긴다(아래). 무엇이 승인 없이 나갔는지의 «시작점» 이다.
    const bypassTo = typeof body.bypassPermissions === 'boolean' && body.bypassPermissions !== session.bypassPermissions
      ? body.bypassPermissions
      : null
    if (bypassTo !== null) data.bypassPermissions = bypassTo
    if (body.resumeNote !== undefined) data.resumeNote = body.resumeNote
    if (body.currentIssueId !== undefined) {
      // 지우는 것(null)은 언제나 되고, 가리키는 것은 **있는 이슈여야 한다** —
      // 없는 이슈를 가리키면 화면이 빈 칸을 그리고 아무도 이유를 모른다.
      if (body.currentIssueId) {
        const issue = await this.prisma.issue.findFirst({
          where: { id: body.currentIssueId, archived: false }, select: { id: true },
        })
        if (!issue) throw new NotFoundException({ code: 'target_gone', message: '이슈를 찾을 수 없습니다.' })
      }
      data.currentIssueId = body.currentIssueId
      // 새로 가리킨 이슈는 맥락에 있어야 한다. 다른 에픽의 이슈를 가리켰을 때 특히 —
      // 그러지 않으면 «지금 이 이슈»라고 써 놓고 모델은 그 이슈를 못 읽는다.
      if (body.currentIssueId) await this.ensureIssueContext(id, body.currentIssueId)
    }

    const select = { id: true, title: true, planMode: true, autoApprove: true, bypassPermissions: true, resumeNote: true, currentIssueId: true } as const
    if (bypassTo === null) return this.prisma.workSession.update({ where: { id }, data, select })
    // 같은 트랜잭션으로 적는다(A-7) — 적지 못하면 모드도 바뀌지 않는다.
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.workSession.update({ where: { id }, data, select })
      await this.audit.record({
        action: 'coding.bypass_changed', actorKind: 'human', actorId: userId,
        targetKind: 'session', targetId: id, detail: { on: bypassTo },
      }, tx)
      return updated
    })
  }

  /** `POST /api/sessions/:id/close` — 세션 닫기 */
  /**
   * `POST /api/sessions/:id/worktree/exit` — 격리 트리에서 나온다.
   *
   * 세 갈래다 — **가져오기**(변경을 사람의 트리로 옮긴다) · **버리기**(전부 없앤다) ·
   * **남겨두기**(트리를 그대로 두고 세션만 나온다). AI 가 정하지 않는다.
   */
  async exitWorktree(id: string, userId: string, action: 'apply' | 'discard' | 'keep') {
    const broker = await this.brokerFor(id, userId)
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 나올 수 있습니다.' })
    if (!session.worktreePath || !session.worktreeBranch) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '격리 트리가 없습니다.',
        detail: '격리 트리가 없습니다.',
      })
    }
    const dir = session.worktreePath
    const branch = session.worktreeBranch
    const done: string[] = []

    /*
      **가져오기·버리기는 사람의 컴퓨터에서 되돌릴 수 없는 일**이다(트리에 패치를 얹고, 격리 트리와
      브랜치를 지운다). 브로커에 시키기 **전**에 적는다 — 적지 못하면 하지 않는다(A-7).
      남겨두기는 세션의 칸만 비운다 — 파일에 닿지 않으므로 남기지 않는다.
    */
    if (action === 'apply' || action === 'discard') {
      await this.audit.record({
        action: action === 'apply' ? 'coding.worktree_applied' : 'coding.worktree_discarded',
        actorKind: 'human', actorId: userId,
        targetKind: 'session', targetId: id,
        detail: { branch, path: dir },
      })
    }

    if (action === 'apply') {
      // 워크트리의 변경을 패치로 뽑아 사람의 트리에 얹는다.
      // 커밋을 만들지 않는 이유: 커밋 메시지는 사람이 쓴다.
      await broker.exec('git', ['-C', dir, 'add', '-A'])
      const diff = await broker.exec('git', ['-C', dir, 'diff', '--cached'])
      if (diff.stdout.trim()) {
        await broker.write('.waggle/apply.patch', diff.stdout)
        const applied = await broker.exec('git', ['apply', '.waggle/apply.patch'])
        if (applied.exitCode !== 0) {
          throw new UnprocessableEntityException({
            code: 'validation_failed',
            message: '변경을 옮기지 못했습니다.',
            detail: `변경을 옮기지 못했습니다. ${applied.stderr.slice(0, 300)}`,
          })
        }
        done.push('변경을 작업 트리로 옮겼습니다')
      } else {
        done.push('옮길 변경이 없었습니다')
      }
    }

    if (action === 'apply' || action === 'discard') {
      await broker.exec('git', ['worktree', 'remove', '--force', dir])
      await broker.exec('git', ['branch', '-D', branch])
      done.push('격리 트리를 정리했습니다')
    } else {
      done.push(`격리 트리는 '${branch}'로 남겨 두었습니다`)
    }

    await this.prisma.workSession.update({
      where: { id },
      data: { worktreeBranch: null, worktreePath: null },
    })
    return { action, branch, done }
  }

  /**
   * `GET /api/sessions/:id/progress` — 이어갈 것이 있는가.
   *
   * 세션을 넘어 일이 이어지는 유일한 장치다. 사람이 손으로 적는 메모와 다르게,
   * 이건 **지난 세션이 스스로 남긴 것**이다.
   */
  /**
   * `GET /api/sessions/:id/git` — **지금 어느 브랜치 위에서 도는가.**
   *
   * 에이전트는 이미 git 을 읽는다(`git_status` · `git_diff` · `enter_worktree`).
   * 그런데 **사람은 못 봤다** — 세션이 격리 트리(`agent/*`)로 옮겨 갔는지, 내 브랜치를
   * 직접 고치고 있는지 화면 어디에도 없었다. 「어디에 쓰고 있는가」를 모르는 채로
   * 「반영」을 누르는 상태였다.
   *
   * 커밋 메시지 초안도 같이 준다. GitLab 연동은 범위 밖이지만, 그 경계에서 사람이
   * 하는 일은 **이슈 키를 복사해 커밋 메시지에 붙이는 것**이다 — 이 제품이 없애려던
   * 복붙이 마지막 한 걸음에서 되살아난다. 초안을 만들어 두면 복사 한 번으로 끝난다.
   */
  async git(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 조회할 수 있습니다.' })

    // 세션이 지금 가리키는 이슈 — 커밋 메시지의 키가 여기서 온다. 옮겨 다니는 포인터다.
    const issue = session.currentIssueId
      ? await this.prisma.issue.findUnique({
          where: { id: session.currentIssueId },
          select: { key: true, title: true },
        })
      : null

    const broker = await this.brokerFor(id, userId)
    let branch: string | null = null
    let changed = 0
    let reachable = true
    try {
      // `--short --branch` 의 첫 줄은 `## main...origin/main` 이고 나머지가 변경 파일이다.
      const r = await broker.exec('git', ['status', '--short', '--branch'])
      const lines = r.stdout.split('\n').filter((l) => l.trim().length > 0)
      const head = lines.find((l) => l.startsWith('##'))
      branch = head ? (head.replace(/^##\s*/, '').split(/\.{3}|\s/)[0] || null) : null
      changed = lines.filter((l) => !l.startsWith('##')).length
    } catch {
      // 앱이 안 붙어 있거나 git 저장소가 아니다. **없는 값을 지어내지 않는다.**
      reachable = false
    }

    const key = issue?.key
    const title = issue?.title ?? ''
    return {
      reachable,
      branch,
      changed,
      issueKey: key ?? null,
      // 이슈가 안 걸린 세션에서는 키 없이 만든다 — 지어낸 키를 넣는 것보다 낫다.
      commitMessage: key ? `${key} ${title}`.trim() : title || null,
    }
  }

  async progress(id: string, userId: string) {
    const broker = await this.brokerFor(id, userId)
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 조회할 수 있습니다.' })
    try {
      const f = await broker.read('progress.md')
      return { path: 'progress.md', content: f.content, hasProgress: f.content.trim().length > 0 }
    } catch {
      return { path: 'progress.md', content: '', hasProgress: false }
    }
  }

  /**
   * `GET /api/sessions/:id/handoff` — **인계 글의 초안** (R-143).
   *
   * 세션은 개인 소유다(A-10) — 남은 볼 수 없다. 인계는 주인이 눌러서, 그 세션에서 있었던 일을 이슈의 코멘트로 내놓는 길이다.
   * 초안은 **기록에서만** 짓는다(`handoff.ts` — 요청한 말 · 반영한 파일 · 돌린 명령 · 아직 누르지 않은 제안). 모델을 부르지 않는다.
   * 여기서는 아무것도 쓰지 않는다 — 사람이 읽고 고친 뒤 `postHandoff` 로 남긴다.
   */
  async handoffDraft(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 인계를 남길 수 있습니다.' })

    const turns = await this.prisma.sessionTurn.findMany({
      where: { sessionId: id }, orderBy: { seq: 'asc' }, select: { seq: true, input: true, state: true, runId: true },
    })
    const runIds = turns.map((t) => t.runId).filter((x): x is string => !!x)
    // 가장 최근 것부터 넉넉히 — 편집 제안은 파일 전문을 싣고 있어 세션이 길면 통째로 읽기에 무겁다
    const rows = runIds.length > 0
      ? (await this.prisma.artifact.findMany({
          where: { runId: { in: runIds }, kind: { in: [...LOCAL_CARD_KINDS] } },
          orderBy: { createdAt: 'desc' }, take: 300,
          select: { kind: true, accepted: true, payload: true },
        })).reverse()
      : []
    const cards: HandoffCard[] = rows.map((r) => {
      const p = (r.payload && typeof r.payload === 'object' ? r.payload : {}) as Record<string, any>
      return {
        kind: r.kind, accepted: r.accepted, declined: p.declined === true, waiting: awaitsHuman(r),
        ...(typeof p.path === 'string' ? { path: p.path } : {}),
        ...(typeof p.command === 'string' ? { command: p.command } : {}),
        ...(typeof p.result?.exitCode === 'number' ? { exitCode: p.result.exitCode } : {}),
      }
    })
    const issue = session.currentIssueId
      ? await this.prisma.issue.findFirst({ where: { id: session.currentIssueId, archived: false }, select: { id: true, key: true, title: true } })
      : null
    const input = { title: session.title, turns, cards, resumeNote: session.resumeNote, branch: session.worktreeBranch }
    return { text: hasHandoff(input) ? handoffDraft(input) : '', issue }
  }

  /**
   * `POST /api/sessions/:id/handoff` `{ text }` — 인계 글을 **이 세션이 가리키는 이슈의 코멘트**로 남긴다.
   *
   * 나가는 것은 사람이 읽고 고친 그 글뿐이다 — 세션의 대화는 여전히 주인만 본다. 코멘트는 주인의 이름으로 달린다
   * (AI 가 쓴 것이 아니다). 다음 사람이 그 이슈에서 세션을 열면 AI 도 이 코멘트를 읽는다(이슈 맥락에 코멘트가 실린다).
   */
  async postHandoff(id: string, userId: string, raw: unknown) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 인계를 남길 수 있습니다.' })
    const text = typeof raw === 'string' ? raw.trim() : ''
    if (!text) throw new UnprocessableEntityException({ code: 'validation_failed', message: '남길 글이 비어 있습니다.' })
    if (text.length > 20_000) throw new UnprocessableEntityException({ code: 'validation_failed', message: '인계 글이 너무 깁니다(20,000자까지).' })
    const issue = session.currentIssueId
      ? await this.prisma.issue.findFirst({ where: { id: session.currentIssueId, archived: false }, select: { id: true, key: true } })
      : null
    if (!issue) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: `이 세션이 가리키는 이슈가 없습니다. '지금 이 이슈'를 고른 뒤 남기세요.` })
    }
    // 코멘트 쓰기는 `CommentService` 의 트랜잭션이라 같이 묶지 못한다 — 쓰기 **전에** 적는다(A-7). 본문은 싣지 않는다
    await this.audit.record({
      action: 'coding.handoff_posted', actorKind: 'human', actorId: userId,
      targetKind: 'issue', targetId: issue.id, detail: { sessionId: id, issueKey: issue.key, chars: text.length },
    })
    const comment = await this.comments.create(issue.id, userId, `${text}\n\n코딩 세션 '${session.title}'의 인계입니다.`)
    return { issueKey: issue.key, commentId: comment.id }
  }

  /**
   * 세션을 닫으면 진행 상황을 파일로 남긴다.
   *
   * 다음 세션이 이걸 읽고 「이전 세션에서 진행 중인 작업이 있습니다」라고 말한다.
   * 남기지 못해도 닫는 일은 막지 않는다 — 메모 때문에 세션이 안 닫히면 곤란하다.
   */
  private async saveProgress(id: string, userId: string): Promise<void> {
    const broker = await this.brokerFor(id, userId)
    // 서버 작업 공간은 세션을 닫으면 지워진다 — 거기 남긴 메모는 읽을 사람이 없고, 남기면 올릴 변경에 섞인다.
    if (workspaceIdOf(broker.workdir())) return
    try {
      const turns = await this.prisma.sessionTurn.findMany({
        where: { sessionId: id }, orderBy: { seq: 'asc' }, select: { seq: true, input: true },
      })
      if (turns.length === 0) return
      const session = await this.prisma.workSession.findUnique({ where: { id } })
      const lines = [
        `# 진행 상황: ${session?.title ?? '코딩 세션'}`,
        '',
        `마지막 갱신: ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
        '',
        '## 이 세션에서 요청한 것',
        ...turns.map((t) => `${t.seq}. ${t.input.replace(/\n/g, ' ').slice(0, 200)}`),
        '',
        ...(session?.resumeNote ? ['## 이어가기 메모', session.resumeNote, ''] : []),
      ]
      await broker.write('progress.md', lines.join('\n'))
    } catch { /* 브로커가 없으면 남기지 못한다 — 닫는 것을 막지는 않는다 */ }
  }

  async close(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 닫을 수 있습니다.' })

    // 장기 프로세스 정리 확인
    const running = await this.prisma.longProcess.count({
      where: { sessionId: id, state: 'running' },
    })
    if (running > 0) {
      throw new UnprocessableEntityException({ code: 'processes_running', message: `${running}개의 실행 중인 프로세스가 있습니다. 먼저 중지하세요.` })
    }

    // 닫기 전에 남긴다 — 닫고 나서는 브로커가 꺼져 쓸 수 없다
    await this.saveProgress(id, userId)

    const closed = await this.prisma.workSession.update({
      where: { id },
      data: { closedAt: new Date() },
      select: { id: true, closedAt: true },
    })
    // 이 세션이 들고 있던 MCP 도구 목록을 버린다 — 닫힌 세션의 목록이 서버가 사는 동안 남지 않게
    this.mcp.forget(id)
    await this.tell({ kind: 'closed', sessionId: id })
    return closed
  }

  /** 기록의 행위자 — 사람이 눌렀으면 사람, 턴이 끝나며 저절로 반영했으면 AI(`actorId` 는 세션 주인). */
  private actorOf(userId: string, auto: boolean) {
    return { audit: { actorKind: auto ? 'ai' : 'human', actorId: userId } as const }
  }

  /**
   * **코딩을 시작하면 이슈가 «진행 중» 이 된다** — 담당·스프린트·상태를 맞춘다(`WorkAutoService.begin`).
   * 못 해도 턴은 돈다 — 보드를 맞추는 일이 코딩을 막지 않는다(부르는 쪽이 실패를 삼킨다).
   */
  private async beginIssue(turnId: string): Promise<void> {
    const turn = await this.prisma.sessionTurn.findUnique({
      where: { id: turnId }, select: { issueId: true, session: { select: { ownerId: true } } },
    })
    if (!turn?.issueId) return
    await this.auto.begin(turn.issueId, turn.session.ownerId)
  }

  /**
   * **턴이 끝나면 이슈에 남길 것을 저절로 반영한다** — 완료 조건 체크 · 코멘트 · 상태 이동.
   *
   * 전에는 셋 다 카드로 서서 사람이 하나씩 눌렀다(「체크 n개 켜기」·「이슈에 남기기」·「«리뷰» 로 옮기기」).
   * 코딩만 해도 스프린트가 움직이려면 이 자리가 사람 손을 기다리면 안 된다. 사람이 누를 때와 **같은 길**
   * (`applyDodCheck` 등)로 반영한다 — 전이 검증 · 활동 기록 · 알림이 그대로 돌고, 기록의 행위자만 AI 다.
   *
   * 순서가 뜻을 갖는다: 완료 조건을 먼저 켜야 「완료 조건이 다 켜져야 넘어간다」는 전이가 통과한다.
   * **규칙이 막으면 넘지 않는다** — 그 카드는 그대로 남아 사람이 본다(왜 막혔는지는 이슈 화면이 말한다).
   */
  private async settleShared(turnId: string): Promise<void> {
    const turn = await this.prisma.sessionTurn.findUnique({
      where: { id: turnId }, select: { runId: true, state: true, session: { select: { ownerId: true, closedAt: true } } },
    })
    // 멈춘 턴·실패한 턴의 제안은 반영하지 않는다 — 끝까지 가지 못한 일의 «완료» 를 보드에 올리지 않는다.
    if (!turn?.runId || turn.state !== 'done' || turn.session.closedAt) return
    const ownerId = turn.session.ownerId
    const cards = await this.prisma.artifact.findMany({
      where: { runId: turn.runId, accepted: false, kind: { in: ['dod_check', 'issue_comment', 'issue_transition'] } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, kind: true, accepted: true, payload: true },
    })
    const order = ['dod_check', 'issue_comment', 'issue_transition']
    for (const card of [...cards].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))) {
      if (!awaitsHuman(card)) continue
      try {
        if (card.kind === 'dod_check') {
          const met = (((card.payload as any)?.items ?? []) as Array<{ id: string; verdict: string }>)
            .filter((i) => i.verdict === 'met').map((i) => i.id)
          await this.applyDodCheck(turnId, ownerId, card.id, met, true)
        } else if (card.kind === 'issue_comment') {
          await this.applyIssueComment(turnId, ownerId, card.id, true)
        } else {
          await this.applyIssueTransition(turnId, ownerId, card.id, true)
        }
      } catch {
        // 규칙이 막았거나(전이 검증) 그사이 이슈가 바뀌었다 — 카드를 남겨 사람이 보게 한다.
      }
    }
  }

  /** `POST /api/sessions/:id/turns` — 턴 입력 (에이전트 루프) */
  async createTurn(id: string, userId: string, input: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 입력할 수 있습니다.' })
    if (session.closedAt) throw new UnprocessableEntityException({ code: 'session_closed', message: '닫힌 세션입니다.' })

    // `/스킬이름 …` 이면 모델이 받을 말만 부풀린다. 화면에 남는 `input` 은 친 그대로다.
    // 코딩 세션은 파일을 읽는 도구가 있다 — 딸린 파일은 목록만 싣고 필요할 때 읽게 한다
    const { prompt, skillId, skillVersionId } = await expandSkillCommand(this.prisma, userId, input, 'tool')

    // **도는 중이면 새 턴을 열지 않고 끼어든다.**
    //
    // 전에는 그냥 두 번째 턴을 만들었다 — 같은 세션에 에이전트 루프 둘이 동시에
    // 돌면서 서로의 기록을 덮어썼다. 그렇다고 「끝날 때까지 기다리세요」로 막으면
    // 사람은 잘못 가는 걸 보면서도 멈췄다 처음부터 하는 수밖에 없다.
    //
    // 진행 중인 동작은 끊지 않고, **다음 도구 호출 경계에서** 말이 닿게 한다.
    const running = await this.prisma.sessionTurn.findFirst({
      where: { sessionId: id, state: 'running' },
      orderBy: { seq: 'desc' },
      select: { id: true, seq: true, steer: true },
    })
    if (running) {
      const queue = (Array.isArray(running.steer) ? running.steer : []) as Array<Record<string, unknown>>
      await this.prisma.sessionTurn.update({
        where: { id: running.id },
        // 모델에게는 전개본(`text`)이, 기록에는 사람이 친 그대로(`raw`)가 남는다 — 스킬 본문이 앞 대화에 쌓이지 않게
        data: { steer: [...queue, { text: prompt, ...(prompt !== input ? { raw: input } : {}), at: new Date().toISOString() }] as any },
      })
      // 끼어든 말이 정정일 때가 가장 많다 — 되풀이인지 본다(기다리지 않는다 · 실패해도 말은 닿는다)
      void this.conventions.observe(userId)
      return {
        steered: true,
        turnId: running.id,
        seq: running.seq,
        note: '지금 하던 일은 그대로 두고, 다음 판단부터 이 말이 반영됩니다.',
      }
    }

    // T-63: 한도 초과 검사
    const turnCount = await this.prisma.sessionTurn.count({ where: { sessionId: id } })
    if (turnCount >= 200) {
      throw new UnprocessableEntityException({ code: 'limit_exceeded', message: '턴 한도(200)에 도달했습니다. 새 세션을 여세요.' })
    }

    // 턴 생성
    const seq = turnCount + 1
    const turnId = ulid()

    // T-64: 에이전트 루프 — Run 생성
    // 계획 모드면 쓰기 도구 제외 (유효 집합 축소)
    const planMode = session.planMode
    const runInput: any = {
      prompt,
      skillId, // 무엇으로 풀렸는지 — 실행 이력에서 되짚을 수 있게
      context: await this.buildContext(id),
      tools: planMode ? 'read_only' : 'full', // 계획 모드: 읽기 도구만
      planMode,
    }

    /**
     * **턴·실행·잡을 한 트랜잭션으로 세운다.** 도는 것은 worker 다(A-2) — 응답은 기다리지 않는다.
     * 턴은 몇십 초가 걸리고, 화면은 단계가 쌓이는 것을 본다.
     *
     * 예전에는 Run 행만 만들고 아무도 실행하지 않아 화면이 영원히 「도는 중」이었고, 그다음에는
     * 이 프로세스 안에서 `void` 로 띄웠다 — api 가 다시 뜨면 그 턴은 또 영원히 「도는 중」이었다.
     * 잡을 같은 트랜잭션으로 넣으면 «잡 없는 도는 턴» 이 생길 틈이 없다. 못 넣으면 턴째 없던 일이
     * 되고 사람은 503 을 받아 다시 보낸다.
     *
     * 모델이 받는 것은 **전개본**(`prompt`, 실행 행의 `input`)이고, 턴에 남는 것은 사람이 친
     * 그대로(`input`)다 — worker 가 실행 행에서 전개본을 꺼내 쓴다(`startTurn`).
     */
    const runId = await this.prisma.$transaction(async (tx) => {
      await tx.sessionTurn.create({
        // 그때 무엇을 하고 있었는지를 턴에 새긴다 — 포인터가 옮겨 가도 이 기록은 안 흔들린다
        data: { id: turnId, sessionId: id, seq, input, issueId: session.currentIssueId },
      })
      const runId = await this.runs.createRun({
        kind: 'session_turn',
        originKind: 'session_turn',
        originId: turnId,
        actorId: userId,
        input: runInput,
        // 스킬은 계속 바뀐다 — 이 턴이 «그때의 어느 판» 으로 풀렸는지 실행에 남긴다
        skillVersionId,
      }, tx)
      // 턴에 run 연결
      await tx.sessionTurn.update({ where: { id: turnId }, data: { runId } })
      await this.jobs.send('code-session.turn', { turnId }, { key: turnId, tx })
      return runId
    })

    // 여러 세션에서 같은 정정을 되풀이했나 — 그러면 «컨벤션 후보» 가 선다(기다리지 않는다 · 실패해도 턴은 간다)
    void this.conventions.observe(userId)
    return { turnId, seq, runId }
  }

  /**
   * worker 의 처리기 — 줄에서 꺼낸 턴을 에이전트 루프에 넘긴다.
   *
   * **그 사이 멈췄으면 돌리지 않는다.** 줄에서 기다리는 동안 사람이 «중단» 을 누를 수 있다 —
   * 루프는 첫 도구 경계에서야 그걸 보므로, 그 전에 맥락을 싣고 모델을 한 번 헛부른다.
   * 잡에는 턴 id 만 싣는다. 친 말은 턴에, 전개본과 스킬 여부는 실행 행에 있다.
   */
  private async startTurn(turnId: string): Promise<void> {
    const turn = await this.prisma.sessionTurn.findUnique({
      where: { id: turnId },
      select: { state: true, input: true, sessionId: true, runId: true },
    })
    if (!turn || turn.state !== 'running' || !turn.runId) return
    const run = await this.prisma.run.findUnique({ where: { id: turn.runId }, select: { input: true } })
    const given = (run?.input ?? {}) as { prompt?: unknown; skillId?: unknown }
    const prompt = typeof given.prompt === 'string' ? given.prompt : turn.input
    // 코딩을 시작하는 순간 이슈가 «진행 중» 이 된다 — 못 옮겨도 턴은 돈다.
    await this.beginIssue(turnId).catch(() => undefined)
    await this.tell({ kind: 'turn_start', sessionId: turn.sessionId, turnId })
    // runTurn 이 스스로 실패를 기록한다 — 여기서 던지는 것은 그 기록마저 못 한 경우뿐이다(복구가 닫는다).
    await this.agent.runTurn(turnId, turn.runId, turn.sessionId, turn.input, { prompt, skill: !!given.skillId })
    // 맡긴 일이면 여기서 바뀐 것을 가지에 올린다 — 이슈를 옮기기 전에(옮길 때 PR 이 이미 있도록).
    await this.tell({ kind: 'turn_end', sessionId: turn.sessionId, turnId })
    // 턴이 끝났다 — 이슈에 남길 것(완료 조건 · 코멘트 · 상태 이동)을 사람 손을 기다리지 않고 반영한다.
    await this.settleShared(turnId).catch(() => undefined)
  }

  /**
   * 복구 — 「도는 중」인데 **아무도 돌리지 않는** 코딩 세션 턴을 실패로 닫는다.
   *
   * **다시 돌리지 않는다.** 반쯤 돈 턴을 처음부터 다시 돌리면 이미 세운 편집·명령 제안과 이미
   * 나간 읽기가 한 번 더 나간다. 닫을 때 기록 끝에 왜 멈췄는지 한 줄을 붙인다 — 다음 턴의
   * 모델이 이 요청을 «끝냈다» 로 읽지 않게(`AgentService.history` 가 이걸 싣는다).
   */
  private async recoverTurns(ctx: SweepContext): Promise<void> {
    const rows = await this.prisma.sessionTurn.findMany({
      where: { state: 'running', session: { kind: 'code' } },
      select: { id: true, createdAt: true },
    })
    if (rows.length === 0) return
    await ctx.turns('code-session.turn', rows.map((r) => ({ turnId: r.id, createdAt: r.createdAt })), async (turnId, reason) => {
      const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId }, select: { input: true, runId: true } })
      if (!turn) return
      // 도는 중일 때만 — 그 사이 끝난 턴(`done`)·사람이 멈춘 턴(`cancelled`)은 덮지 않는다.
      const moved = await this.prisma.sessionTurn.updateMany({
        where: { id: turnId, state: 'running' },
        data: {
          state: 'failed',
          messages: [
            { role: 'user', content: turn.input },
            { role: 'user', content: `[이 턴은 끝나지 못했습니다 — ${reason}]` },
          ] as any,
        },
      })
      if (moved.count > 0 && turn.runId) await this.runs.failRun(turn.runId, reason)
    })
  }

  /** `GET /api/sessions/:id/turns` — 턴 목록 */
  async listTurns(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 조회할 수 있습니다.' })

    return this.prisma.sessionTurn.findMany({
      where: { sessionId: id },
      orderBy: { seq: 'desc' },
      take: 50,
      select: { id: true, seq: true, input: true, runId: true, state: true, createdAt: true },
    })
  }

  /** `POST /api/sessions/:id/grants` — 폴더 승인 (T-65) */
  async grantAccess(id: string, userId: string, body: { path: string; mode: 'read' | 'write'; tier?: 'work' | 'reference' }) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 승인할 수 있습니다.' })

    // 정규화 — 심링크·상대 경로 처리 (단순화: 절대 경로로 정규화)
    const normalizedPath = body.path.replace(/\/+$/, '') // trailing slash 제거
    // 서버 작업 공간의 경로는 「AI에게 맡기기」 가 건다(T-20) — 사람이 걸 수 있으면 남의 작업 공간을 자기 세션에 붙이는 길이 된다.
    if (looksLikeWorkspace(normalizedPath)) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '이 경로는 승인할 수 없습니다. 서버 작업 공간의 자리입니다.' })
    }
    // 서버 작업 공간에서 도는 세션에 고칠 폴더를 하나 더 걸면 명령이 어느 쪽으로 갈지 모른다 — 작업 폴더는 하나다.
    const tier = body.tier ?? (body.mode === 'read' ? 'reference' : 'work')
    if (tier === 'work' && await this.onWorkspace(id)) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: WORKSPACE_FOLDER_FIXED })
    }

    // 폴더 승인은 «AI 가 내 컴퓨터의 어디에 닿는가» 를 정한다 — 같은 트랜잭션으로 남긴다(A-7).
    return this.prisma.$transaction(async (tx) => {
      const made = await tx.localGrant.create({
        data: {
          id: ulid(),
          sessionId: id,
          path: normalizedPath,
          mode: body.mode,
          // 권한과 등급은 하나다 — 쓰기면 고칠 폴더, 읽기면 참고
          tier: body.tier ?? (body.mode === 'read' ? 'reference' : 'work'),
          grantedBy: userId,
        },
        select: { id: true, path: true, mode: true, tier: true },
      })
      await this.audit.record({
        action: 'grant.created', actorKind: 'human', actorId: userId,
        targetKind: 'grant', targetId: made.id,
        detail: { sessionId: id, path: made.path, mode: made.mode, tier: made.tier },
      }, tx)
      return made
    })
  }

  /** 이 세션의 작업 폴더가 서버 작업 공간인가(T-20). */
  private async onWorkspace(sessionId: string): Promise<boolean> {
    const work = await this.prisma.localGrant.findMany({ where: { sessionId, tier: 'work', revokedAt: null }, select: { path: true } })
    return work.some((g) => workspaceIdOf(g.path) !== null)
  }

  /** `GET /api/sessions/:id/grants` — 승인 목록 */
  async listGrants(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 조회할 수 있습니다.' })

    return this.prisma.localGrant.findMany({
      where: { sessionId: id, revokedAt: null },
      orderBy: { grantedAt: 'desc' },
    })
  }


  /** `POST /api/sessions/:id/checkpoints` — 체크포인트 생성 (T-6E) */
  async checkpoint(id: string, turnId: string, userId: string) {
    const broker = await this.brokerFor(id, userId)
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 체크포인트를 만들 수 있습니다.' })
    // 체크포인트는 **이 세션의 턴**에 묶인다 — 남의 턴 id 로 만들면 그 턴의 «돌아갈 자리» 가 내 파일로 채워진다
    const owner = turnId ? await this.prisma.sessionTurn.findUnique({ where: { id: turnId }, select: { sessionId: true } }) : null
    if (!owner || owner.sessionId !== id) throw new NotFoundException({ code: 'target_gone', message: '턴을 찾을 수 없습니다.' })

    // **빈 체크포인트는 만들지 않는다.**
    //
    // 전에는 `files: []` 를 저장했다. 사람은 「여기로 돌아올 수 있다」고 믿고 눌렀는데
    // 돌아올 내용이 아무것도 없었다. 지금은 **이 세션이 건드린 파일들의 지금 내용**을
    // 담는다 — 되돌리기가 무엇을 되돌리는지 말할 수 있는 범위가 딱 그만큼이다.
    const paths = await this.sessionTouchedPaths(id)
    const files: Array<{ path: string; before: string | null }> = []
    const missed: string[] = []
    if (paths.length > 0 && broker.available()) {
      // **한 번에 읽는다.** 파일마다 왕복하면 그동안 이 사람의 브로커 줄은
      // 체크포인트 차지가 되고, 같은 시간에 도는 턴의 도구 호출이 전부 굶는다.
      let got = new Map<string, string>()
      try {
        got = await broker.readAll(paths)
      } catch {
        // 브로커가 통째로 끊겼다. 아래에서 전부 `missed` 로 떨어진다 —
        // 「담았다」고 말해 놓고 빈 체크포인트를 남기는 것보다 낫다.
      }
      for (const path of paths) {
        const before = got.get(path)
        if (before === undefined) missed.push(path)
        else files.push({ path, before })
      }
    }

    const cp = await this.prisma.checkpoint.create({
      data: { id: ulid(), sessionId: id, turnId, files: files as any },
      select: { id: true, turnId: true, createdAt: true },
    })
    return {
      ...cp,
      files: files.map((f) => f.path),
      missed,
      note: files.length === 0
        ? '아직 이 세션이 반영한 파일이 없어 되돌릴 내용이 담기지 않았습니다.'
        : `${files.length}개 파일의 지금 내용을 담았습니다.`,
    }
  }

  /** 이 세션이 **실제로 반영한** 파일들 — 되돌리기가 책임지는 범위다. */
  private async sessionTouchedPaths(sessionId: string): Promise<string[]> {
    const turns = await this.prisma.sessionTurn.findMany({ where: { sessionId }, select: { id: true } })
    if (turns.length === 0) return []
    const runs = await this.prisma.run.findMany({
      where: { originKind: 'session_turn', originId: { in: turns.map((t) => t.id) } },
      select: { id: true },
    })
    if (runs.length === 0) return []
    const edits = await this.prisma.artifact.findMany({
      where: { runId: { in: runs.map((r) => r.id) }, kind: 'edit', accepted: true },
      select: { payload: true },
    })
    const seen = new Set<string>()
    for (const e of edits) {
      const path = (e.payload as { path?: string })?.path
      if (path) seen.add(path)
    }
    return [...seen]
  }

  /** `POST /api/sessions/:id/checkpoints/:cpId/revert` — 되돌리기 */
  /**
   * `GET /api/sessions/:id/checkpoints` — 돌아갈 수 있는 자리들.
   *
   * 목록이 없으면 되돌리기는 있으나 마나다. 사람이 어떤 자리가 있는지 볼 수
   * 없으면 되돌릴 자리를 고를 수도 없다.
   */
  async checkpoints(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 볼 수 있습니다.' })

    const rows = await this.prisma.checkpoint.findMany({
      where: { sessionId: id },
      orderBy: { createdAt: 'desc' },
      select: { id: true, turnId: true, files: true, revertedAt: true, createdAt: true },
    })
    return rows.map((r) => {
      const files = (Array.isArray(r.files) ? r.files : []) as Array<{ path: string }>
      return {
        id: r.id, turnId: r.turnId, revertedAt: r.revertedAt, createdAt: r.createdAt,
        files: files.map((f) => f.path),
        // 되돌릴 내용이 있는가 — 없으면 화면이 버튼을 열어 두면 안 된다
        restorable: files.length > 0,
      }
    })
  }

  async revertCheckpoint(id: string, cpId: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 되돌릴 수 있습니다.' })
    // **그 체크포인트가 이 세션의 것이어야 한다.** 세션만 보고 체크포인트 id 를 믿으면, 내 세션 경로로
    // 남의 세션의 파일 내용(체크포인트에 담긴 원문)을 내 컴퓨터에 써 볼 수 있다(A-10).
    const cp = await this.prisma.checkpoint.findUnique({ where: { id: cpId }, select: { sessionId: true } })
    if (!cp || cp.sessionId !== id) throw new NotFoundException({ code: 'target_gone', message: '체크포인트를 찾을 수 없습니다.' })
    return this.doRevert(cpId, userId)
  }

  /**
   * 체크포인트로 **실제로 되돌린다** — 파일을 그때 내용으로 다시 쓴다.
   *
   * 전에는 `revertedAt` 시각만 찍고 파일은 그대로 뒀다. 화면은 되돌아갔다고
   * 말하는데 디스크는 그대로였다 — **조용히 거짓말하는 쪽이 못 하는 쪽보다 나쁘다.**
   *
   * ## 되돌리기도 되돌릴 수 있어야 한다
   *
   * 되돌리기 직전 상태를 새 체크포인트로 남긴다. 잘못 되돌렸을 때 돌아올 자리가
   * 없으면, 되돌리기 버튼은 누르기 무서운 버튼이 된다.
   *
   * ## 명령이 만든 변화는 되돌아가지 않는다
   *
   * 우리가 기록하는 건 **우리가 쓴 파일**뿐이다. 승인된 명령이 바꾼 것, 빌드가
   * 만든 산출물은 여기 없다. 그래서 그 사실을 결과에 담아 화면이 말하게 한다 —
   * 「전부 원래대로」라고 믿게 두면 안 된다.
   */
  private async doRevert(cpId: string, userId: string) {
    const cp = await this.prisma.checkpoint.findUnique({ where: { id: cpId } })
    if (!cp) throw new NotFoundException({ code: 'target_gone', message: '체크포인트를 찾을 수 없습니다.' })
    // 되돌릴 파일은 **그 체크포인트를 만든 세션의 폴더**에 있다.
    const broker = await this.brokerFor(cp.sessionId, userId)

    const files = (Array.isArray(cp.files) ? cp.files : []) as Array<{ path: string; before: string | null }>
    if (files.length === 0) {
      throw new BadRequestException({
        code: 'validation_failed',
        message: '입력을 확인해 주세요.',
        detail: '복원할 파일 내용이 없는 체크포인트입니다. 변경을 반영한 뒤 생성된 체크포인트만 복원할 수 있습니다.',
      })
    }
    if (!broker.available()) {
      throw new BadRequestException({
        code: 'validation_failed',
        message: '입력을 확인해 주세요.',
        detail: '로컬 브로커에 연결할 수 없습니다. 데스크탑 앱에서 폴더를 승인하면 실행됩니다.',
      })
    }

    // 사람의 파일을 그때 내용으로 **다시 쓴다** — 쓰기 전에 적는다(A-7). 경로만, 내용은 싣지 않는다.
    await this.audit.record({
      action: 'coding.checkpoint_reverted', actorKind: 'human', actorId: userId,
      targetKind: 'session', targetId: cp.sessionId,
      detail: {
        checkpointId: cpId, turnId: cp.turnId,
        fileCount: files.length, paths: files.slice(0, 50).map((f) => f.path),
      },
    })

    const restored: Array<{ path: string; unchanged: boolean }> = []
    const failed: Array<{ path: string; error: string }> = []
    const undo: Array<{ path: string; before: string | null }> = []

    for (const f of files) {
      // 삭제로 되돌리는 건 지원하지 않는다 — 파일을 지우는 건 복구가 아니라 파괴다
      if (f.before === null) {
        failed.push({ path: f.path, error: '이 파일은 새로 만들어진 것이라 되돌리면 지워야 합니다. 직접 지워 주세요.' })
        continue
      }
      try {
        const w = await broker.write(f.path, f.before)
        undo.push({ path: f.path, before: w.before })
        restored.push({ path: f.path, unchanged: w.before === f.before })
      } catch (e) {
        failed.push({ path: f.path, error: e instanceof Error ? e.message : String(e) })
      }
    }

    // 되돌리기 직전 상태를 남긴다 — 되돌리기도 되돌릴 수 있어야 한다
    let undoId: string | null = null
    if (undo.length > 0) {
      undoId = ulid()
      await this.prisma.checkpoint.create({
        data: { id: undoId, sessionId: cp.sessionId, turnId: cp.turnId, files: undo as any },
      })
    }

    if (restored.length > 0) {
      await this.prisma.checkpoint.update({ where: { id: cpId }, data: { revertedAt: new Date() } })
    }

    return {
      id: cpId,
      revertedAt: restored.length > 0 ? new Date() : null,
      restored: restored.map((r) => r.path),
      /** 이미 그 내용이던 파일 — 되돌릴 게 없었다는 뜻이다. */
      alreadyMatched: restored.filter((r) => r.unchanged).map((r) => r.path),
      failed,
      /** 이 되돌리기를 다시 되돌릴 체크포인트. */
      undoCheckpointId: undoId,
      note: '승인된 명령이 바꾼 것과 빌드 산출물은 되돌아가지 않습니다. 반영된 파일만 복구합니다.',
    }
  }

  /**
   * `POST /api/sessions/:id/processes` — 장기 프로세스 시작 (T-6F)
   *
   * `proposal` — 제안 카드(`approveProcess`)에서 왔으면 그 카드. 기록이 «어느 제안을 띄웠나» 를 가리킨다.
   */
  async startProcess(id: string, userId: string, command: string, proposal?: { artifactId: string; runId: string | null }) {
    const broker = await this.brokerFor(id, userId)
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 프로세스를 시작할 수 있습니다.' })
    if (session.closedAt) throw new UnprocessableEntityException({ code: 'session_closed', message: '닫힌 세션입니다.' })

    // **실제로 띄운다.** 전에는 `state: 'running'` 인 행만 만들고 아무것도 돌지
    // 않았다. 화면은 「돌고 있는 것 1개」라고 말하는데 아무것도 안 돌았다.
    const norm = normalizeCommand(command, [])
    if (norm.shellSyntax) {
      throw new BadRequestException({
        code: 'validation_failed', message: '입력을 확인해 주세요.',
        detail: '셸 연산자(&&, |, ; 등)는 사용할 수 없습니다. 단일 명령만 실행됩니다.',
      })
    }
    if (!broker.available()) {
      throw new BadRequestException({
        code: 'validation_failed', message: '입력을 확인해 주세요.',
        detail: '로컬 브로커에 연결할 수 없습니다. 데스크탑 앱에서 폴더를 승인하면 켜집니다.',
      })
    }

    /*
      **띄우기 전에 적는다**(A-7) — 사람의 컴퓨터에서 끝나지 않고 도는 일이라 되돌릴 수 없다.
      행 id 를 먼저 정해 기록이 그 행을 가리키게 한다(띄우지 못하면 행은 생기지 않는다 — 기록은
      «띄우려 했다» 로 남는다). 기록 실패가 «띄우지 못했습니다» 로 바뀌어 보이지 않게 `try` 밖에 둔다.
    */
    const procId = ulid()
    await this.audit.record({
      action: 'coding.process_started', actorKind: 'human', actorId: userId,
      targetKind: 'session', targetId: id,
      ...(proposal?.runId ? { runId: proposal.runId } : {}),
      detail: { processId: procId, ...auditCommand(command, norm.args), ...(proposal ? { artifactId: proposal.artifactId } : {}) },
    })

    let pid: number
    try {
      pid = (await broker.spawn(norm.command, norm.args)).pid
    } catch (e) {
      throw new BadRequestException({
        code: 'validation_failed', message: '입력을 확인해 주세요.',
        detail: `띄우지 못했습니다. ${e instanceof Error ? e.message : String(e)}`,
      })
    }

    return this.prisma.longProcess.create({
      data: { id: procId, sessionId: id, command, state: 'running', pid },
      select: { id: true, command: true, state: true, pid: true, startedAt: true },
    })
  }

  /**
   * `POST /api/turns/:turnId/processes/:artifactId/start` — 제안된 프로세스를 **띄운다.**
   *
   * 끝나지 않는 것을 띄우는 건 언제나 사람이 누른다. 자동 승인으로 지나가면
   * 세션이 끝난 뒤에도 뭔가 계속 도는데 아무도 그걸 모른다.
   */
  async approveProcess(turnId: string, artifactId: string, userId: string) {
    const { turn, artifact } = await this.proposalOf(turnId, userId, artifactId, 'process', {
      act: '시작', missing: '시작할 프로세스를 찾을 수 없습니다.',
    })

    const p = artifact.payload as { command: string }
    await this.claim(artifactId)
    let started: Awaited<ReturnType<CodeSessionService['startProcess']>>
    try {
      started = await this.startProcess(turn.sessionId, userId, p.command, { artifactId, runId: turn.runId })
    } catch (e) {
      await this.release(artifactId)
      throw this.localFailure(e, '띄우지 못했습니다')
    }
    await this.prisma.artifact.update({ where: { id: artifactId }, data: { payload: this.settled(artifact.payload) } })
    return { ...started, next: await this.continueAfter(turn, userId) }
  }

  /**
   * `POST /api/turns/:turnId/processes/:artifactId/decline` — **이 프로세스는 띄우지 않는다.**
   *
   * 명령 카드의 «건너뛰기» 와 같은 반대편 버튼이다. 없으면 띄우고 싶지 않은 제안이 영영 «승인 대기» 로 남는다.
   */
  async declineProcess(turnId: string, artifactId: string, userId: string) {
    const { turn, artifact } = await this.proposalOf(turnId, userId, artifactId, 'process', {
      act: '거절', missing: '건너뛸 프로세스를 찾을 수 없습니다.',
    })
    const p = (artifact.payload ?? {}) as { command?: unknown }
    await this.prisma.$transaction(async (tx) => {
      await tx.artifact.update({
        where: { id: artifactId },
        data: { payload: { ...(artifact.payload as object), declined: true, declinedAt: new Date().toISOString() } as any },
      })
      await this.audit.record({
        action: 'coding.process_declined', actorKind: 'human', actorId: userId,
        targetKind: 'artifact', targetId: artifactId,
        ...(turn.runId ? { runId: turn.runId } : {}),
        detail: commandDetail(turn.sessionId, String(p.command ?? '')),
      }, tx)
    })
    return { turnId, artifactId, declined: true, next: await this.continueAfter(turn, userId) }
  }

  /** `POST /api/sessions/:id/processes/:procId/stop` — 장기 프로세스 중지 */
  async stopProcess(id: string, procId: string, userId: string) {
    const broker = await this.brokerFor(id, userId)
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 중지할 수 있습니다.' })

    const proc = await this.prisma.longProcess.findUnique({ where: { id: procId } })
    // 이 세션이 띄운 것만 — 세션 주인인지만 보면 남의 세션 기록을 «멈춤» 으로 바꿀 수 있다
    if (!proc || proc.sessionId !== id) throw new NotFoundException({ code: 'target_gone', message: '프로세스를 찾을 수 없습니다.' })

    // **정말로 죽인다.** 전에는 상태만 바꿨다 — 화면은 멈췄다고 말하는데 계속 돌았다.
    let note: string | null = null
    if (proc.pid) {
      try { await broker.procStop(proc.pid) } catch (e) {
        note = `브로커가 그 프로세스를 모릅니다(${e instanceof Error ? e.message : ''}). 브로커가 다시 켜졌다면 이미 죽은 것입니다.`
      }
    } else {
      note = '띄운 적이 없는 기록입니다.'
    }

    const row = await this.prisma.longProcess.update({
      where: { id: procId },
      data: { state: 'stopped', stoppedAt: new Date() },
      select: { id: true, state: true, stoppedAt: true },
    })
    return { ...row, ...(note ? { note } : {}) }
  }

  /** `GET /api/sessions/:id/processes` — 장기 프로세스 목록 */
  async listProcesses(id: string, userId: string) {
    const broker = await this.brokerFor(id, userId)
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 조회할 수 있습니다.' })

    const rows = await this.prisma.longProcess.findMany({
      where: { sessionId: id },
      orderBy: { startedAt: 'desc' },
      take: 30,
    })

    // **DB 가 아니라 실제를 묻는다.** 죽은 프로세스를 계속 「돌고 있음」으로 보여 주면
    // 사람은 멈춰 있는 개발 서버를 켜 있다고 믿고 화면만 새로고침한다.
    const live = broker.available()
    return Promise.all(rows.map(async (r) => {
      if (!live || !r.pid || r.state !== 'running') return { ...r, output: null }
      try {
        const st = await broker.procStatus(r.pid)
        if (!st.running && r.state === 'running') {
          await this.prisma.longProcess.update({
            where: { id: r.id },
            data: { state: 'exited', exitCode: st.exitCode, stoppedAt: new Date() },
          })
          return { ...r, state: 'exited', exitCode: st.exitCode, output: st.output }
        }
        return { ...r, uptimeMs: st.uptimeMs, output: st.output }
      } catch {
        return { ...r, output: null, note: '브로커가 이 프로세스를 모릅니다.' }
      }
    }))
  }

  // ===== P1: 턴 제어 (6개) =====

  /** `POST /api/sessions/:id/turns/:turnId/cancel` — 턴 중단 */
  async cancelTurn(id: string, turnId: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 중단할 수 있습니다.' })

    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId } })
    if (!turn || turn.sessionId !== id) throw new NotFoundException({ code: 'target_gone', message: '턴을 찾을 수 없습니다.' })
    if (turn.state !== 'running') throw new UnprocessableEntityException({ code: 'turn_not_running', message: '실행 중인 턴만 중단할 수 있습니다.' })

    /**
     * **도는 중일 때만 중단으로 바꾼다.** 확인과 쓰기 사이에 루프가 끝냈으면 `done` 을 `cancelled` 로
     * 덮게 된다 — 끝난 일을 «멈췄다» 고 적는 셈이다. 턴을 먼저 잡고, 잡은 쪽만 실행을 끝낸다.
     */
    const moved = await this.prisma.sessionTurn.updateMany({ where: { id: turnId, state: 'running' }, data: { state: 'cancelled' } })
    if (moved.count === 0) {
      throw new UnprocessableEntityException({ code: 'turn_not_running', message: '실행 중인 턴만 중단할 수 있습니다.' })
    }
    // run 중단 — 끝나지 않은 실행만(`RunService` 가 판정한다)
    if (turn.runId) await this.runs.failRun(turn.runId, 'cancelled')

    return { id: turnId, state: 'cancelled' }
  }

  /**
   * `POST /api/turns/:turnId/plan/approve` — **계획 승인 (면역).**
   *
   * 여기가 이 버튼이 값을 갖는 지점이다. 전에는 `{ approved: true }` 만 돌려주고
   * 아무것도 쓰지 않았다 — 산출물은 그대로 «승인 대기»였고, 계획 모드도 안 풀렸고,
   * 승인한 계획을 실행하는 턴도 열리지 않았다. **사람이 몇 번을 눌러도 화면이
   * 한 픽셀도 안 움직였다.** 요청은 200 으로 돌아오니 오류 줄조차 안 떴다.
   *
   * 승인은 말이 아니라 **실행**이다. 세 가지가 한 번에 일어난다.
   *   ① 산출물에 새긴다 — 무엇을 승인했는지가 남고, 카드의 버튼이 닫힌다
   *   ② 계획 모드를 푼다 — 쓰기 도구가 유효 집합으로 돌아온다 (사람이 토글을 또 찾지 않게)
   *   ③ 이어질 턴을 연다 — 승인한 단계를 그대로 싣는다
   *
   * ③ 은 `createTurn` 을 그대로 쓴다. 거기에 이미 「도는 중이면 새 턴 대신 끼어든다」가
   * 있어서, 계획 턴이 아직 안 끝났어도 말이 제자리에 닿는다.
   */
  async approvePlan(turnId: string, userId: string, steps: unknown[]) {
    const { session, artifact } = await this.planCard(turnId, userId, '승인')
    if (artifact.accepted) {
      throw new UnprocessableEntityException({ code: 'already_applied', message: '이미 승인한 계획입니다.' })
    }

    /**
     * **화면이 보내 온 단계를 그대로 믿지 않는다.** 「선택한 것만」은 계획에 있던
     * 단계에서 **빼는** 일이지, 없던 단계를 끼워 넣는 일이 아니다. 여기서 대조하지
     * 않으면 승인 카드가 보여 준 것과 모델이 받는 것이 갈라질 수 있고, 그러면
     * 사람이 읽고 누른 그 계획이 승인의 내용이라는 보장이 사라진다.
     */
    const payload = (artifact.payload ?? {}) as Record<string, unknown>
    const proposed = ((payload.steps ?? []) as Array<Record<string, unknown>>)
      .map((s) => String(s?.text ?? '').trim())
      .filter(Boolean)
    const picked = (Array.isArray(steps) ? steps : [])
      .map((s) => String((s as Record<string, unknown> | null)?.text ?? '').trim())
      .filter((t) => proposed.includes(t))
    if (picked.length === 0) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '진행할 단계가 없습니다.' })
    }

    // 승인 표시 · 계획 모드 풀기 · 기록 — 한 트랜잭션(A-7). 기록이 실패하면 승인도 없던 일이다.
    // 이어질 턴(아래 `createTurn`)은 그 뒤다 — 승인이 남지 않았는데 턴이 도는 일이 없게.
    await this.prisma.$transaction(async (tx) => {
      await tx.artifact.update({
        where: { id: artifact.id },
        data: { accepted: true, payload: { ...payload, approved: picked } as any },
      })
      if (session.planMode) {
        await tx.workSession.update({ where: { id: session.id }, data: { planMode: false } })
      }
      await this.audit.record({
        action: 'coding.plan_approved', actorKind: 'human', actorId: userId,
        targetKind: 'artifact', targetId: artifact.id,
        ...(artifact.runId ? { runId: artifact.runId } : {}),
        detail: { sessionId: session.id, turnId, approvedSteps: picked.length, proposedSteps: proposed.length, planModeLifted: session.planMode },
      }, tx)
    })

    const verify = ((payload.verify ?? []) as unknown[]).map(String).filter(Boolean)
    const next = await this.createTurn(session.id, userId, [
      '승인한 계획대로 진행하세요.',
      '',
      ...picked.map((t, i) => `${i + 1}. ${t}`),
      ...(picked.length < proposed.length ? ['', '나머지 단계는 사람이 뺀 것입니다. 하지 마세요.'] : []),
      ...(verify.length > 0 ? ['', `끝나면 검증: ${verify.join(', ')}`] : []),
    ].join('\n'))

    return { turnId, approved: true, steps: picked, next }
  }

  /**
   * `POST /api/turns/:turnId/plan/reject` — **다시 계획.**
   *
   * 거절은 승인의 반대편이지 「중단」이 아니다. 전에 이 버튼은 병렬 탐색을 접는
   * `probes/stop` 에 물려 있었다 — 계획과 아무 상관 없는 자리라, 눌러도 계획 카드는
   * 그대로 남고 다시 세워 주는 사람도 없었다.
   *
   * **계획 모드는 그대로 둔다.** 다시 세우라고 한 것이지 쓰기를 열어 준 게 아니다.
   */
  async rejectPlan(turnId: string, userId: string, why: string) {
    const { session, artifact } = await this.planCard(turnId, userId, '거절')
    if (artifact.accepted) {
      throw new UnprocessableEntityException({ code: 'already_applied', message: '이미 승인한 계획입니다.' })
    }

    const payload = (artifact.payload ?? {}) as Record<string, unknown>
    const reason = String(why ?? '').trim().slice(0, 500)

    // 산출물에 남긴다 — `accepted` 는 켜지 않는다. 거절은 승인이 아니다.
    // 이유 원문은 기록에 싣지 않는다 — 개인 세션의 말이다(A-10). 산출물에 있다.
    await this.prisma.$transaction(async (tx) => {
      await tx.artifact.update({
        where: { id: artifact.id },
        data: { payload: { ...payload, rejected: true, rejectedWhy: reason } as any },
      })
      await this.audit.record({
        action: 'coding.plan_rejected', actorKind: 'human', actorId: userId,
        targetKind: 'artifact', targetId: artifact.id,
        ...(artifact.runId ? { runId: artifact.runId } : {}),
        detail: { sessionId: session.id, turnId, reasonChars: reason.length },
      }, tx)
    })

    const next = await this.createTurn(session.id, userId, [
      '이 계획으로는 진행하지 않습니다. 다시 세워 주세요.',
      ...(reason ? ['', `이유: ${reason}`] : []),
    ].join('\n'))

    return { turnId, rejected: true, next }
  }

  /** 계획 카드의 두 버튼이 같은 것을 찾는다 — 턴 · 세션 · 그 턴이 내놓은 계획 산출물. */
  private async planCard(turnId: string, userId: string, act: string) {
    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId } })
    if (!turn) throw new NotFoundException({ code: 'target_gone', message: '턴을 찾을 수 없습니다.' })

    const session = await this.prisma.workSession.findUnique({ where: { id: turn.sessionId } })
    if (!session || session.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: `세션 소유자만 ${act}할 수 있습니다.` })
    }
    if (session.closedAt) throw new UnprocessableEntityException({ code: 'session_closed', message: '닫힌 세션입니다.' })

    const artifact = await this.prisma.artifact.findFirst({
      where: { runId: turn.runId ?? '', kind: 'plan' },
      orderBy: { createdAt: 'desc' },
    })
    if (!artifact) throw new NotFoundException({ code: 'target_gone', message: '계획을 찾을 수 없습니다.' })

    return { turn, session, artifact }
  }

  /**
   * `POST /api/turns/:turnId/dod/apply` — **제안된 체크를 실제로 켠다.**
   *
   * 여기가 이 기능이 값을 갖는 지점이다. 그리고 **새 쓰기 경로가 아니다** — 하는 일은
   * 이슈의 `dod` 배열에서 몇 칸의 `checked` 를 켜는 것뿐이고, 그 뒤는 원래 있던 규칙이
   * 이어받는다. `workflow.service` 의 `dod_checked` 검증이 저절로 통과하면서
   * 상태 이동 버튼이 열린다. AI 는 상태를 건드린 적이 없다.
   *
   * **산출물이 `met` 이라고 한 항목만 켠다.** 화면이 보내 온 id 를 그대로 믿으면,
   * 「판단 불가」로 내려간 것까지 켜지는 길이 열린다 — 그러면 대조를 한 의미가 없다.
   */
  async applyDodCheck(turnId: string, userId: string, artifactId: string, ids: string[], auto = false) {
    // `auto` — 사람이 누른 것이 아니라 턴이 끝나며 저절로 반영한 것(`settleShared`). 기록의 행위자가 AI 가 된다.
    const actor = this.actorOf(userId, auto)
    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId } })
    if (!turn) throw new NotFoundException({ code: 'target_gone', message: '턴을 찾을 수 없습니다.' })

    const session = await this.prisma.workSession.findUnique({ where: { id: turn.sessionId } })
    if (!session || session.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 반영할 수 있습니다.' })
    }

    const artifact = await this.prisma.artifact.findFirst({
      where: { id: artifactId, kind: 'dod_check', runId: turn.runId ?? '' },
    })
    if (!artifact) throw new NotFoundException({ code: 'target_gone', message: '대조 결과를 찾을 수 없습니다.' })

    const payload = artifact.payload as any
    const proposed = new Set(
      ((payload?.items ?? []) as Array<{ id: string; verdict: string }>)
        .filter((i) => i.verdict === 'met')
        .map((i) => i.id),
    )
    const targets = ids.filter((id) => proposed.has(id))
    if (targets.length === 0) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '켤 수 있는 항목이 없습니다.' })
    }

    const issue = await this.prisma.issue.findUnique({
      where: { id: String(payload?.issueId ?? '') },
      select: { id: true, key: true, dod: true, version: true },
    })
    if (!issue) throw new NotFoundException({ code: 'target_gone', message: '이슈를 찾을 수 없습니다.' })

    const before = Array.isArray(issue.dod) ? (issue.dod as Array<Record<string, unknown>>) : []
    const after = before.map((d) => (targets.includes(String(d.id)) ? { ...d, checked: true } : d))
    const turned = after.filter((d, i) => d.checked && !before[i]?.checked).length

    /*
      이슈 · 활동 · 카드 · 감사 기록을 **한 트랜잭션으로** — 이슈의 완료 조건은 팀이 보는 공유 상태다.
      따로 나가면 중간에 실패했을 때 체크는 켜졌는데 카드는 «아직» 이라 한 번 더 눌린다.
    */
    await this.prisma.$transaction(async (tx) => {
      await tx.issue.update({
        where: { id: issue.id },
        data: { dod: after as any, version: { increment: 1 } },
      })

      // **누가 켰고 어디서 나온 제안인지 남긴다.** 누른 것은 사람이고, 판정한 것은 실행이다 —
      // 둘 다 안 남기면 나중에 「누가 이걸 켰지」가 된다.
      await tx.activity.create({
        data: {
          id: ulid(),
          issueId: issue.id,
          actorKind: actor.audit.actorKind,
          actorId: userId,
          field: 'dod',
          before: before as any,
          after: after as any,
          refRunId: turn.runId,
        },
      })

      await tx.artifact.update({ where: { id: artifact.id }, data: { accepted: true } })
      await this.audit.record({
        action: 'coding.dod_applied', ...actor.audit,
        targetKind: 'issue', targetId: issue.id,
        ...(turn.runId ? { runId: turn.runId } : {}),
        detail: { issueKey: issue.key, artifactId: artifact.id, sessionId: session.id, turnedOn: turned, itemIds: targets },
      }, tx)
    })

    const remaining = after.filter((d) => !d.checked).length
    return {
      issueKey: issue.key,
      turnedOn: turned,
      remaining,
      // 남은 것이 없으면 전이 규칙이 풀렸다는 뜻이다 — 화면이 그걸 말할 수 있게 알려 준다
      dodComplete: remaining === 0,
    }
  }

  /**
   * 제안된 산출물을 꺼내면서 **누가 누를 수 있는지**를 같이 가린다.
   *
   * 세 갈래가 매번 똑같이 반복된다: 턴이 있나 · 이 사람이 세션 주인인가 ·
   * 그 산출물이 정말 이 턴에서 나온 것인가. 마지막이 제일 중요하다 — 없으면
   * 남의 턴에서 나온 제안을 id 만 알아도 반영할 수 있다.
   *
   * 승인 버튼 여섯(반영·실행·MCP·프로세스·코멘트·전이)이 **전부 이 한 곳을 지난다.** 전에는
   * 편집·명령·MCP·프로세스만 따로 짜여 있어 «이미 눌렀나» 와 «이 턴의 것인가» 를 안 봤다 —
   * 두 번 누르면 두 번 나갔고, 닫힌 세션의 카드도 눌렸다.
   */
  private async proposalOf(
    turnId: string,
    userId: string,
    artifactId: string,
    kind: string,
    words: { act?: string; missing?: string } = {},
  ) {
    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId } })
    if (!turn) throw new NotFoundException({ code: 'target_gone', message: '턴을 찾을 수 없습니다.' })

    const session = await this.prisma.workSession.findUnique({ where: { id: turn.sessionId } })
    if (!session || session.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: `세션 소유자만 ${words.act ?? '반영'}할 수 있습니다.` })
    }
    if (session.closedAt) throw new UnprocessableEntityException({ code: 'session_closed', message: '닫힌 세션입니다.' })

    const artifact = await this.prisma.artifact.findFirst({
      where: { id: artifactId, kind, runId: turn.runId ?? '' },
    })
    if (!artifact) throw new NotFoundException({ code: 'target_gone', message: words.missing ?? '제안을 찾을 수 없습니다.' })
    // 두 번 눌러 두 번 나가지 않게. 화면이 느릴 때 사람은 한 번 더 누른다.
    if (artifact.accepted) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '이미 반영했습니다.' })
    }
    // 「건너뛰기」 한 것을 나중에 실행하지 않는다 — 카드는 이미 «돌리지 않았습니다» 라고 말했다
    if ((artifact.payload as { declined?: unknown } | null)?.declined === true) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '건너뛰기로 한 제안입니다.' })
    }

    return { turn, session, artifact, payload: artifact.payload as any }
  }

  /**
   * **누른 것을 먼저 «내 것» 으로 잡는다.** 확인(`accepted` 가 거짓인가)과 쓰기 사이가 비어 있으면
   * 두 번 누른 요청이 둘 다 확인을 지나 두 번 나간다. 거짓일 때만 참으로 바꾸고, 바꾼 쪽만 실행한다.
   */
  private async claim(artifactId: string): Promise<void> {
    const got = await this.prisma.artifact.updateMany({ where: { id: artifactId, accepted: false }, data: { accepted: true } })
    if (got.count === 0) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '이미 반영했습니다.' })
    }
  }

  /** 잡았는데 실행이 실패했다 — 다시 누를 수 있게 놓아 준다. */
  private async release(artifactId: string): Promise<void> {
    await this.prisma.artifact.update({ where: { id: artifactId }, data: { accepted: false } }).catch(() => undefined)
  }

  /**
   * 사람이 누른 승인이 **그 사람의 컴퓨터에서** 막혔다 — 사유를 그대로 돌려준다.
   *
   * 앱이 돌려준 실패(파일이 없다·명령을 못 찾는다·시간이 지났다)는 평범한 `Error` 다. 그대로 던지면
   * 500 「서버에서 처리하지 못했습니다」가 되어 승인 단추가 고장 난 것으로 보인다 — 무엇 때문인지는
   * 앱이 이미 말해 줬다. 우리 쪽 거절(`HttpException` — 기록 실패·권한·닫힌 세션)은 그대로 둔다.
   */
  private localFailure(e: unknown, what: string): Error {
    if (e instanceof HttpException) return e
    const why = e instanceof Error ? e.message : String(e)
    return new UnprocessableEntityException({ code: 'validation_failed', message: '입력을 확인해 주세요.', detail: `${what}: ${why}` })
  }

  /**
   * **승인이 끝나면 AI 가 이어 간다.**
   *
   * 모델은 「사람이 누르면 나갑니다」를 듣고 턴을 끝냈다. 사람이 누른 결과는 다음 턴에 실리는데
   * (`AgentService.drainOutcomes`), 그 다음 턴을 여는 사람이 없으면 «승인했는데 아무 일도 안 일어난다» 가 된다 —
   * 사람이 「계속해」를 손으로 쳐야 했다. 계획 승인은 처음부터 이어 갔다(`approvePlan`). 같은 규칙을 나머지에 건다.
   *
   * 이어 가는 조건 — 전부 맞을 때만:
   * - 이 카드가 **세션의 마지막 턴** 것이고 그 턴이 제대로 끝났다(멈춘 턴·실패한 턴은 사람이 정한다)
   * - 지금 도는 턴이 없다(도는 턴은 다음 도구 경계에서 스스로 결과를 읽는다)
   * - 그 턴에 **아직 누르지 않은** 편집·명령·MCP·프로세스 카드가 없다 — 셋 중 하나만 누른 채 달려 나가지 않는다
   * - 사람이 **실행한** 것이 하나라도 있다 — 전부 건너뛰었으면 다음에 무엇을 할지는 사람이 정한다
   *
   * 못 여는 사정(턴 한도·닫힌 세션)은 삼킨다 — 승인 자체는 이미 끝났다.
   */
  private async continueAfter(
    turn: { id: string; sessionId: string; runId: string | null; state: string },
    userId: string,
  ): Promise<{ turnId: string; seq: number } | null> {
    if (!turn.runId || turn.state !== 'done') return null
    try {
      const [last, running, cards] = await Promise.all([
        this.prisma.sessionTurn.findFirst({ where: { sessionId: turn.sessionId }, orderBy: { seq: 'desc' }, select: { id: true } }),
        this.prisma.sessionTurn.findFirst({ where: { sessionId: turn.sessionId, state: 'running' }, select: { id: true } }),
        this.prisma.artifact.findMany({
          where: { runId: turn.runId, kind: { in: [...LOCAL_CARD_KINDS] } },
          select: { kind: true, accepted: true, payload: true },
        }),
      ])
      if (running || last?.id !== turn.id) return null
      if (cards.some((c) => awaitsHuman(c))) return null
      const ran = cards.some((c) => {
        const p = (c.payload ?? {}) as Record<string, unknown>
        return c.accepted && !!p.humanAt && !p.reportedIn
      })
      if (!ran) return null
      const next = await this.createTurn(turn.sessionId, userId, '승인한 것을 처리했습니다. 결과를 확인하고 이어서 진행하세요.')
      return 'steered' in next ? null : { turnId: next.turnId, seq: next.seq }
    } catch {
      return null
    }
  }

  /**
   * 사람이 처리한 뒤의 산출물 내용 — **처리한 시각**(`humanAt`)을 남기고, 알렸다는 표시는 지운다.
   * 다음 턴이 이걸 보고 「사람이 그 뒤에 무엇을 눌렀고 무엇이 나왔나」를 모델에게 전한다.
   */
  private settled(payload: unknown, extra: Record<string, unknown> = {}): any {
    const { reportedIn: _told, ...rest } = (payload ?? {}) as Record<string, unknown>
    return { ...rest, ...extra, humanAt: new Date().toISOString() }
  }

  /**
   * `POST /api/turns/:turnId/comments/:artifactId/apply` — **제안된 코멘트를 이슈에 붙인다.**
   *
   * 쓰기는 `comment.service` 로 넘긴다 — 멘션 알림도 활동 기록도 거기 있다.
   * 여기서 `prisma.comment.create` 를 부르면 그 둘이 조용히 빠진다.
   *
   * **본문 끝에 출처 한 줄을 붙인다.** 코멘트에는 «누가 썼나» 칸이 하나뿐이고,
   * 누른 사람이 거기 들어간다. 그대로 두면 두 주 뒤에 이슈를 여는 사람은
   * 이 글을 사람이 앉아서 쓴 것으로 읽는다 — 그건 사실이 아니다.
   */
  async applyIssueComment(turnId: string, userId: string, artifactId: string, auto = false) {
    const actor = this.actorOf(userId, auto)
    const { turn, session, artifact, payload } = await this.proposalOf(turnId, userId, artifactId, 'issue_comment')

    const issue = await this.prisma.issue.findFirst({
      where: { id: String(payload?.issueId ?? ''), archived: false },
      select: { id: true, key: true },
    })
    if (!issue) throw new NotFoundException({ code: 'target_gone', message: '이슈를 찾을 수 없습니다.' })

    const body = `${String(payload?.body ?? '').trim()}\n\n코딩 세션 '${session.title}'${auto ? '의 AI 가 남겼습니다.' : '에서 옮겨 적었습니다.'}`
    await this.claim(artifact.id)
    let comment: { id: string }
    try {
      // 코멘트 쓰기는 `CommentService` 의 트랜잭션이라 같이 묶지 못한다 — **쓰기 전에** 적는다(A-7).
      await this.audit.record({
        action: 'coding.issue_comment_applied', ...actor.audit,
        targetKind: 'issue', targetId: issue.id,
        ...(turn.runId ? { runId: turn.runId } : {}),
        detail: { issueKey: issue.key, artifactId: artifact.id, sessionId: session.id, bodyChars: body.length },
      })
      comment = await this.comments.create(issue.id, userId, body)
    } catch (e) {
      await this.release(artifact.id)
      throw e
    }

    // 어느 실행에서 나온 말인지. 코멘트 자체에는 담을 칸이 없어서 여기 남긴다.
    await this.prisma.activity.create({
      data: {
        id: ulid(), issueId: issue.id, actorKind: actor.audit.actorKind, actorId: userId,
        field: 'comment', after: { commentId: comment.id } as any, refRunId: turn.runId,
      },
    })
    await this.prisma.artifact.update({
      where: { id: artifact.id }, data: { payload: this.settled(artifact.payload, { commentId: comment.id }) },
    })

    return { issueKey: issue.key, commentId: comment.id }
  }

  /**
   * `POST /api/turns/:turnId/transitions/:artifactId/apply` — **제안된 상태 이동을 실제로 옮긴다.**
   *
   * 전이는 `transition.service` 가 한다. 검증(`dod_checked` 등)·후처리·활동 기록이
   * 전부 거기 붙어 있고, 세션이 `statusId` 를 직접 쓰면 그게 전부 건너뛰어진다.
   *
   * **제안한 뒤에 판이 바뀌었으면 반영하지 않는다.** 사람이 그 사이에 카드를
   * 옮겼을 수 있고, 그때 이 버튼은 «되돌리기» 가 된다 — 누른 사람이 원한 것이 아니다.
   */
  async applyIssueTransition(turnId: string, userId: string, artifactId: string, auto = false) {
    const actor = this.actorOf(userId, auto)
    const { turn, artifact, payload } = await this.proposalOf(turnId, userId, artifactId, 'issue_transition')

    const issue = await this.prisma.issue.findFirst({
      where: { id: String(payload?.issueId ?? ''), archived: false },
      select: { id: true, key: true, statusId: true, version: true },
    })
    if (!issue) throw new NotFoundException({ code: 'target_gone', message: '이슈를 찾을 수 없습니다.' })

    if (issue.statusId !== (payload?.fromStatusId ?? null)) {
      throw new UnprocessableEntityException({
        code: 'conflict',
        message: `제안한 뒤에 ${issue.key} 의 상태가 바뀌었습니다. 지금 상태를 보고 다시 판단하세요.`,
      })
    }

    // 예외 전이(사유 대고 넘기)는 여기서 열지 않는다 — 규칙을 넘는 판단은 이슈 화면에서,
    // 사람이 사유를 적어서 한다. AI 가 낸 제안에 사유를 자동으로 붙이면 규칙이 무의미해진다.
    await this.claim(artifact.id)
    let result: Awaited<ReturnType<TransitionService['transition']>>
    try {
      // 전이는 `TransitionService` 의 쓰기라 같이 묶지 못한다 — **옮기기 전에** 적는다(A-7).
      // 전이 검증에서 막히면 기록은 «옮기려 했다» 로 남는다 — 무엇이 막았는지는 응답과 이슈 이력이 말한다.
      await this.audit.record({
        action: 'coding.issue_transition_applied', ...actor.audit,
        targetKind: 'issue', targetId: issue.id,
        ...(turn.runId ? { runId: turn.runId } : {}),
        detail: {
          issueKey: issue.key, artifactId: artifact.id, sessionId: turn.sessionId,
          fromStatusId: issue.statusId, toStatusId: String(payload?.toStatusId ?? ''),
        },
      })
      result = await this.transitions.transition(issue.id, { to: String(payload?.toStatusId ?? ''), version: issue.version }, userId)
    } catch (e) {
      await this.release(artifact.id)
      throw e
    }

    /**
     * **활동은 한 줄이다.** 전이가 이미 `status` 줄을 남긴다 — 전에는 여기서 한 줄을 더 써서
     * 이슈 이력에 같은 이동이 두 번 찍혔다. 대신 그 줄에 «어느 실행이 낸 제안인지»(`refRunId`)를
     * 붙인다. 전이가 방금 쓴, 누른 사람의 실행 표시 없는 `status` 줄이 그것이다.
     */
    const line = await this.prisma.activity.findFirst({
      where: { issueId: issue.id, field: 'status', actorId: userId, refRunId: null },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    })
    if (line && turn.runId) await this.prisma.activity.update({ where: { id: line.id }, data: { refRunId: turn.runId } })
    await this.prisma.artifact.update({ where: { id: artifact.id }, data: { payload: this.settled(artifact.payload) } })

    return { issueKey: issue.key, to: payload?.toName ?? null, result }
  }

  /** `POST /api/turns/:turnId/edits/:editId/apply` — 변경 반영 */
  /**
   * `POST /api/turns/:turnId/edits/:editId/apply` — 제안된 변경을 **실제로 쓴다.**
   *
   * 여기가 승인이 값을 갖는 지점이다. 예전에는 `applied: true` 만 돌려주고 파일을
   * 건드리지 않아, 사람이 «반영»을 눌러도 아무 일도 일어나지 않았다.
   */
  async applyEdit(turnId: string, editId: string, userId: string, excludeLines: number[]) {
    const { turn, artifact } = await this.proposalOf(turnId, userId, editId, 'edit', { missing: '반영할 변경을 찾을 수 없습니다.' })

    // 손잡이는 **이 턴이 속한 세션의 폴더**로 묶는다 — 화면이 다른 세션을 보고 있어도 상관없다.
    const broker = await this.brokerFor(turn.sessionId, userId)

    const p = artifact.payload as {
      path: string; after: string; safetyBlock?: string
      lines?: Array<{ kind: string; text: string; no?: number }>
    }

    // 「이 줄만 빼기」 — **`after` 원문에서 그 줄만 뺀다.**
    //
    // 전에는 diff 배열을 되짚어 파일을 다시 조립했는데, 그 배열은 화면에 보여 주려고
    // 400줄에서 잘려 있었다. 400줄 넘는 파일에서 한 줄만 빼면 **나머지가 통째로
    // 사라진 채 저장됐다.** 보여 주려고 자른 것으로 파일을 만들면 안 된다.
    const excluded = new Set(excludeLines)
    const content = excluded.size === 0
      ? p.after
      : p.after.split('\n').filter((_, i) => !excluded.has(i + 1)).join('\n')

    await this.claim(editId)
    let written: { before: string | null }
    try {
      /*
        **쓰기 전에 적는다**(A-7) — 사람의 컴퓨터에 쓰는 일이라 트랜잭션으로 되돌릴 수 없다.
        적지 못하면 쓰지 않는다(아래 `catch` 가 카드를 놓아 준다). 본문은 싣지 않는다 — 경로·해시·길이만.

        자동 승인 면역은 **서버가 지킨다.** 화면 버튼만 막으면 API 로 그대로 뚫린다.
        여기서는 사람이 눌렀다는 사실이 곧 승인이므로 통과시키되, 차단을 넘겼다는 줄을 따로 남긴다.
      */
      const base = { actorKind: 'human', actorId: userId, targetKind: 'artifact', targetId: editId, ...(turn.runId ? { runId: turn.runId } : {}) } as const
      if (p.safetyBlock) {
        await this.audit.record({ ...base, action: 'coding.safety_override', detail: { path: p.path, reason: p.safetyBlock } })
      }
      // 칸은 AI 가 스스로 반영한 길(`agent.service.ts` · `autoEditApplied`)과 같다 — `audit-detail.ts`
      await this.audit.record({
        ...base, action: 'coding.edit_applied',
        detail: editDetail(turn.sessionId, p.path, content, excludeLines.length),
      })
      written = await broker.write(p.path, content)
    } catch (e) {
      await this.release(editId)
      throw this.localFailure(e, `${p.path} 에 쓰지 못했습니다`)
    }
    await this.prisma.artifact.update({
      where: { id: editId },
      data: { payload: this.settled(artifact.payload, excluded.size > 0 ? { excludedLines: excludeLines } : {}) },
    })

    // 되돌릴 수 있게 그 직전 내용을 체크포인트로 남긴다
    await this.prisma.checkpoint.create({
      data: {
        id: ulid(), sessionId: turn.sessionId, turnId,
        files: [{ path: p.path, before: written.before }] as any,
      },
    })

    return { turnId, editId, applied: true, path: p.path, excludedLines: excludeLines, next: await this.continueAfter(turn, userId) }
  }

  /**
   * `POST /api/turns/:turnId/edits/:editId/decline` — **이 변경은 반영하지 않는다.**
   *
   * 편집 카드에는 «반영» 만 있었다 — 원하지 않는 변경은 영영 «승인 대기» 로 남았고, 모델은 사람이
   * 그 변경을 원하지 않는다는 것을 알 길이 없었다. 건너뛴 사실은 다음 턴에 모델에게 전해진다.
   */
  async declineEdit(turnId: string, editId: string, userId: string) {
    const { turn, artifact } = await this.proposalOf(turnId, userId, editId, 'edit', {
      act: '거절', missing: '건너뛸 변경을 찾을 수 없습니다.',
    })
    const p = (artifact.payload ?? {}) as { path?: unknown }
    await this.prisma.$transaction(async (tx) => {
      await tx.artifact.update({
        where: { id: editId },
        data: { payload: { ...(artifact.payload as object), declined: true, declinedAt: new Date().toISOString() } as any },
      })
      await this.audit.record({
        action: 'coding.edit_declined', actorKind: 'human', actorId: userId,
        targetKind: 'artifact', targetId: editId,
        ...(turn.runId ? { runId: turn.runId } : {}),
        // 본문은 싣지 않는다 — 경로만
        detail: { sessionId: turn.sessionId, path: String(p.path ?? '') },
      }, tx)
    })
    return { turnId, editId, declined: true, next: await this.continueAfter(turn, userId) }
  }

  /** `POST /api/turns/:turnId/commands/:cmdId/approve` — 명령 승인 */
  /** `POST /api/turns/:turnId/commands/:cmdId/approve` — 제안된 명령을 **실제로 돌린다.** */
  async approveCommand(turnId: string, cmdId: string, userId: string) {
    const { turn, artifact } = await this.proposalOf(turnId, userId, cmdId, 'command', {
      act: '승인', missing: '실행할 명령을 찾을 수 없습니다.',
    })

    // 손잡이는 **이 턴이 속한 세션의 폴더**로 묶는다 — 화면이 다른 세션을 보고 있어도 상관없다.
    const broker = await this.brokerFor(turn.sessionId, userId)

    const p = artifact.payload as { command: string; args?: string[]; shell?: string; safetyBlock?: string }
    await this.claim(cmdId)
    let result: Awaited<ReturnType<typeof broker.exec>>
    try {
      /*
        **돌리기 전에 적는다**(A-7) — 적지 못하면 돌리지 않는다. 명령 원문·인자 값은 싣지 않는다
        (토큰이 인자로 들어 있을 수 있다) — 프로그램 이름·인자 수·해시·길이(`auditCommand`). 원문은 카드에 있다.
      */
      const base = { actorKind: 'human', actorId: userId, targetKind: 'artifact', targetId: cmdId, ...(turn.runId ? { runId: turn.runId } : {}) } as const
      if (p.safetyBlock) {
        await this.audit.record({ ...base, action: 'coding.safety_override', detail: { ...auditCommand(p.command, p.args), reason: p.safetyBlock } })
      }
      // 칸은 allow 규칙·확인 명령으로 바로 돈 길(`agent.service.ts` · `autoCommandRan`)과 같다
      await this.audit.record({
        ...base, action: 'coding.command_approved',
        detail: commandDetail(turn.sessionId, p.command, p.args),
      })
      /*
        연산자가 든 한 줄은 이 컴퓨터의 셸로 돈다(`command.ts` 머리말) — 카드에 보인 줄 그대로다.
        바로 돈 길(`agent.service.ts` 의 `propose_command`)과 같은 모양으로 띄운다.
      */
      if (typeof p.shell === 'string' && p.shell.trim()) {
        result = await broker.exec('bash', ['-c', p.shell])
      } else {
        const [head, ...rest] = p.command.split(/\s+/)
        result = await broker.exec(head, p.args?.length ? p.args : rest)
      }
    } catch (e) {
      await this.release(cmdId)
      throw this.localFailure(e, '명령을 돌리지 못했습니다')
    }

    await this.prisma.artifact.update({
      where: { id: cmdId },
      data: { payload: this.settled(artifact.payload, { result }) },
    })
    return { turnId, cmdId, approved: true, result, next: await this.continueAfter(turn, userId) }
  }

  /**
   * `POST /api/turns/:turnId/mcp/:artifactId/approve` — 승인 대기 중인 MCP 도구 호출을 실제로 보낸다.
   *
   * 명령 승인과 같은 모양이다 — 에이전트는 제안만 만들고, 나가는 것은 사람이 누를 때다.
   */
  async approveMcpCall(turnId: string, artifactId: string, userId: string) {
    const { turn, artifact } = await this.proposalOf(turnId, userId, artifactId, 'mcp_call', {
      act: '승인', missing: '부를 MCP 도구를 찾을 수 없습니다.',
    })
    const p = artifact.payload as { server: string; serverId: string; tool: string; args: Record<string, unknown> }

    // 등록이 그새 지워졌거나 꺼졌을 수 있다 — 그때는 **없는 도구**다.
    const servers = await this.mcpServers.forSession(userId, await this.projectOfSession(turn.sessionId))
    const server = servers.find((s) => s.id === p.serverId)
    if (!server) {
      throw new UnprocessableEntityException({
        code: 'target_gone',
        message: `'${p.server}' 등록이 더는 없습니다. 설정에서 다시 등록한 뒤 다시 시켜 주세요.`,
      })
    }

    await this.claim(artifactId)
    /*
      **부르기 전에 적는다**(A-7) — 바깥 도구가 무엇을 하는지는 우리가 되돌릴 수 없다. 적지 못하면 부르지 않고
      카드를 놓아 준다. 인자 **값**은 싣지 않는다(비밀이 들어 있을 수 있다) — 이름만. 등록의 헤더·환경값도 없다.
    */
    try {
      await this.audit.record({
        action: 'coding.mcp_call_approved', actorKind: 'human', actorId: userId,
        targetKind: 'artifact', targetId: artifactId,
        ...(turn.runId ? { runId: turn.runId } : {}),
        // 칸은 등록의 자동 승인으로 바로 부른 길(`agent.service.ts` · `autoMcpCalled`)과 같다
        detail: mcpDetail(turn.sessionId, server.id, server.name, p.tool, p.args),
      })
    } catch (e) {
      await this.release(artifactId)
      throw e
    }
    let result: unknown
    try {
      result = await this.mcp.call(servers, {
        name: `mcp_${server.name}_${p.tool}`, originalName: p.tool, server: server.name, serverId: server.id,
        description: '', parameters: {}, gated: true, readOnly: false,
      }, p.args ?? {})
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      // 실패도 사람이 누른 결과다 — 다음 턴이 «불렀는데 실패했다» 를 알게 남기고, 다시 누를 수 있게 놓아 준다
      await this.prisma.artifact.update({
        where: { id: artifactId }, data: { accepted: false, payload: this.settled(artifact.payload, { error: message }) },
      })
      throw new UnprocessableEntityException({ code: 'tool_failed', message })
    }

    await this.prisma.artifact.update({
      where: { id: artifactId },
      data: { payload: this.settled(artifact.payload, { result, error: undefined }) },
    })
    // 화면의 실행 기록에도 결과를 남긴다. 모델에게는 다음 판단 때 따로 전한다(`drainOutcomes`).
    await this.prisma.artifact.create({
      data: {
        id: ulid(), runId: artifact.runId, kind: 'note',
        payload: { text: `'${p.server}, ${p.tool}'을 사람이 승인해 불렀습니다. 결과:\n\n\`\`\`json\n${JSON.stringify(result).slice(0, 4000)}\n\`\`\`` } as any,
      },
    })
    return { turnId, artifactId, approved: true, result, next: await this.continueAfter(turn, userId) }
  }

  /**
   * `POST /api/turns/:turnId/mcp/:artifactId/decline` — **이 MCP 호출은 부르지 않는다.**
   *
   * 명령 카드의 「건너뛰기」와 같은 모양이다. 전에는 MCP 카드에 실행 버튼만 있어서, 부르고
   * 싶지 않은 호출은 영영 «승인 대기» 로 남았다. 건너뛴 사실은 다음 턴에 모델에게 전해진다.
   */
  async declineMcpCall(turnId: string, artifactId: string, userId: string) {
    const { turn, artifact } = await this.proposalOf(turnId, userId, artifactId, 'mcp_call', {
      act: '거절', missing: '건너뛸 MCP 호출을 찾을 수 없습니다.',
    })
    const p = (artifact.payload ?? {}) as { server?: unknown; serverId?: unknown; tool?: unknown }
    await this.prisma.$transaction(async (tx) => {
      await tx.artifact.update({
        where: { id: artifactId },
        data: { payload: { ...(artifact.payload as object), declined: true, declinedAt: new Date().toISOString() } as any },
      })
      await this.audit.record({
        action: 'coding.mcp_call_declined', actorKind: 'human', actorId: userId,
        targetKind: 'artifact', targetId: artifactId,
        ...(turn.runId ? { runId: turn.runId } : {}),
        detail: { sessionId: turn.sessionId, serverId: String(p.serverId ?? ''), server: String(p.server ?? ''), tool: String(p.tool ?? '') },
      }, tx)
    })
    return { turnId, artifactId, declined: true, next: await this.continueAfter(turn, userId) }
  }

  /** 세션이 닿는 프로젝트 — 에픽에서, 없으면 가리키는 이슈에서 유도한다. */
  private async projectOfSession(sessionId: string): Promise<string | null> {
    const session = await this.prisma.workSession.findUnique({
      where: { id: sessionId }, select: { epicId: true, currentIssueId: true },
    })
    const anchorId = session?.epicId ?? session?.currentIssueId
    if (!anchorId) return null
    const issue = await this.prisma.issue.findUnique({ where: { id: anchorId }, select: { projectId: true } })
    return issue?.projectId ?? null
  }

  /** `POST /api/turns/:turnId/verify/stop` — **검증을 여기서 접는다.** */
  async stopVerify(turnId: string, userId: string) {
    return this.stopTool(turnId, userId, 'verify')
  }

  /** `POST /api/turns/:turnId/probes/stop` — **갈래 조사를 여기서 접는다.** */
  async stopProbes(turnId: string, userId: string) {
    return this.stopTool(turnId, userId, 'probe')
  }

  /**
   * 사람이 이 턴에서 **도구 하나를 접는다.**
   *
   * 전에는 둘 다 `{ stopped: true }` 만 돌려주고 아무것도 쓰지 않았다 — 에이전트
   * 루프는 사람이 눌렀다는 사실을 알 길이 없어 조사도 검증도 계속 돌았다.
   * **누르는 사람 입장에서는 버튼이 고장 난 것과 구별되지 않았다.**
   *
   * 「중지」는 부탁이 아니라 **유효 집합에서 빼는 일**이다 — 계획 모드와 같은 모양이다.
   * 턴에 적어 두면 루프가 다음 도구 호출 경계에서 읽어 그 도구를 아예 안 싣는다.
   * 부탁으로 두면 모델이 「한 번만 더」 하고 도는 것을 사람이 보고만 있어야 한다.
   *
   * **도는 턴에만 쓴다.** 끝난 턴에 적어 봐야 읽을 루프가 없는데, 그걸 성공으로
   * 돌려주면 또 「눌렀는데 아무 일도 없다」가 된다.
   */
  private async stopTool(turnId: string, userId: string, tool: 'probe' | 'verify') {
    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId } })
    if (!turn) throw new NotFoundException({ code: 'target_gone', message: '턴을 찾을 수 없습니다.' })

    const session = await this.prisma.workSession.findUnique({ where: { id: turn.sessionId } })
    if (!session || session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 중단할 수 있습니다.' })
    if (turn.state !== 'running') {
      throw new UnprocessableEntityException({ code: 'turn_not_running', message: '이미 끝난 턴입니다. 접을 것이 없습니다.' })
    }

    const stopped = (turn.stopped && typeof turn.stopped === 'object' && !Array.isArray(turn.stopped)
      ? turn.stopped
      : {}) as Record<string, string>
    if (stopped[tool]) return { turnId, stopped: tool, at: stopped[tool], already: true }

    const at = new Date().toISOString()
    await this.prisma.sessionTurn.update({
      where: { id: turnId },
      data: { stopped: { ...stopped, [tool]: at } as any },
    })
    return { turnId, stopped: tool, at, already: false }
  }

  /**
   * `POST /api/turns/:turnId/commands/:cmdId/decline` — **이 명령은 돌리지 않는다.**
   *
   * 승인 카드의 반대편 버튼이다. 전에는 「건너뛰기」가 `verify/stop` 에 물려 있었다 —
   * 명령과 아무 상관 없는 자리인 데다 그쪽도 아무 일을 안 해서, 눌러도 카드가
   * 그대로 승인을 기다리고 있었다.
   *
   * 이 명령은 돌리지 않는다. **건너뛰기만으로는 턴을 열지 않는다** — 다음에 무엇을 시킬지는
   * 사람이 정한다. 다만 같은 턴에서 사람이 이미 실행한 것이 있고 이것이 마지막 남은 카드였으면,
   * 그 결과를 들고 이어 간다(`continueAfter`).
   */
  async declineCommand(turnId: string, cmdId: string, userId: string) {
    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId } })
    if (!turn) throw new NotFoundException({ code: 'target_gone', message: '턴을 찾을 수 없습니다.' })

    const session = await this.prisma.workSession.findUnique({ where: { id: turn.sessionId } })
    if (!session || session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 거절할 수 있습니다.' })

    const artifact = await this.prisma.artifact.findFirst({ where: { id: cmdId, runId: turn.runId ?? '' } })
    if (!artifact || artifact.kind !== 'command') {
      throw new NotFoundException({ code: 'target_gone', message: '건너뛸 명령을 찾을 수 없습니다.' })
    }
    if (artifact.accepted) {
      throw new UnprocessableEntityException({ code: 'already_applied', message: '이미 실행한 명령입니다.' })
    }

    const p = (artifact.payload ?? {}) as { command?: unknown; args?: unknown }
    await this.prisma.$transaction(async (tx) => {
      await tx.artifact.update({
        where: { id: cmdId },
        data: { payload: { ...(artifact.payload as object), declined: true, declinedAt: new Date().toISOString() } as any },
      })
      await this.audit.record({
        action: 'coding.command_declined', actorKind: 'human', actorId: userId,
        targetKind: 'artifact', targetId: cmdId,
        ...(turn.runId ? { runId: turn.runId } : {}),
        detail: commandDetail(turn.sessionId, String(p.command ?? ''), Array.isArray(p.args) ? p.args.map(String) : undefined),
      }, tx)
    })
    return { turnId, cmdId, declined: true, next: await this.continueAfter(turn, userId) }
  }

  // ===== P2: 컨텍스트·보조·승인 (8개) =====

  /** `GET /api/sessions/:id/context` — 컨텍스트 조회 */
  async getContext(id: string, userId: string) {
    const broker = await this.brokerFor(id, userId)
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 조회할 수 있습니다.' })

    const items = await this.prisma.contextItem.findMany({ where: { sessionId: id, excluded: false } })

    /**
     * **실제로 모델에 가는 것만 센다.**
     *
     * 두 군데가 틀려 있었다. 「문서」가 개인 문서까지 합해서 세는 바람에 「개인 문서」와
     * 겹쳐 셌고, 「코멘트」는 아무도 만들지 않는 `kind: 'comment'` 행을 세느라 늘 0이었다.
     * 그 숫자를 보고 사람은 «코멘트까지 실렸구나» 하고 「지금 이슈 처리해 줘」라고 한다.
     *
     * 이제 코멘트는 **지금 이 이슈의 것**이 실린다(`AgentService.buildContext`).
     * 세는 규칙을 거기에 맞춘다 — 화면과 프롬프트가 다른 말을 하면 둘 다 못 믿는다.
     */
    // 문서는 **사람이 고정한 것**(`doc`)만 행으로 있다. 나머지는 턴마다 요청에 맞춰 고른다.
    const docs = items.filter((i) => i.kind === 'doc')
    const issues = items.filter((i) => i.kind === 'issue')
    const notes = items.filter((i) => i.kind === 'personal_doc')
    // 팀 컨벤션은 맥락 행이 아니라 프로젝트에서 바로 읽는다 — 턴이 싣는 것과 같은 목록이다(`AgentService.buildContext`)
    const conventions = await this.conventions.rulesFor(await currentProjectId(this.prisma))

    const comments = session.currentIssueId
      ? await this.prisma.comment.findMany({
          where: { issueId: session.currentIssueId }, take: 20, select: { id: true },
        })
      : []

    // 지도는 앱이 들고 있다. 앱이 꺼져 있으면 «없음» 으로 보인다 — 사실이 그렇다.
    // 재는 것은 「앱이 켜져 있는가」가 아니라 **「이 세션의 폴더를 열고 있는가」** 다:
    // 다른 에픽의 세션만 열어 둔 앱은 켜져 있어도 이 세션의 파일에 닿지 못한다.
    const attached = broker.serving()
    // 교환대가 약속을 돌려주기 전에 던질 수 있다(앱이 막 끊긴 순간) — `.catch` 만으로는 못 받는다
    const codeIndex = attached ? await Promise.resolve().then(() => broker.indexStatus()).catch(() => null) : null

    /**
     * **제목을 같이 준다.**
     *
     * 예전에는 `id` 만 줬고 화면은 개수만 띄웠다 — 「문서 3 · 이슈 12」. 그런데 F-06 이
     * 약속한 것은 「상단에 실린 것이 칩으로 보임. **클릭하면 원문**」이다.
     * 무엇이 실렸는지 모르면 사람은 결국 이슈 화면을 따로 열어 확인하고, 그 순간
     * 「붙여넣지 않는다」는 이 제품의 약속이 반쯤 무너진다.
     */
    const [docTitles, issueRows, noteTitles, scope] = await Promise.all([
      this.prisma.doc.findMany({
        where: { id: { in: docs.map((d) => d.refId) } },
        select: { id: true, title: true },
      }),
      this.prisma.issue.findMany({
        where: { id: { in: issues.map((i) => i.refId) } },
        select: { id: true, key: true, title: true },
      }),
      this.prisma.doc.findMany({
        where: { id: { in: notes.map((n) => n.refId) } },
        select: { id: true, title: true },
      }),
      docsInScope(this.prisma, session.epicId),
    ])
    const docBy = new Map(docTitles.map((d) => [d.id, d]))
    const issueBy = new Map(issueRows.map((i) => [i.id, i]))
    const noteBy = new Map(noteTitles.map((n) => [n.id, n]))

    return {
      docs: docs.map((d) => ({
        id: d.refId, kind: d.kind,
        title: docBy.get(d.refId)?.title ?? null,
        link: docBy.get(d.refId) ? `#/knowledge?doc=${d.refId}` : null,
      })),
      /** 범위(이 에픽 + 전체 공통) 안 승인본 수 — 고정하지 않은 것은 턴마다 요청에 맞춰 고른다. */
      docScope: scope.length,
      issues: issues.map((i) => ({
        id: i.refId,
        title: issueBy.get(i.refId)?.title ?? null,
        key: issueBy.get(i.refId)?.key ?? null,
        link: issueBy.get(i.refId) ? `#/issue?key=${issueBy.get(i.refId)!.key}` : null,
      })),
      comments: comments.map((c) => ({ id: c.id })),
      notes: notes.map((n) => ({
        id: n.refId,
        title: noteBy.get(n.refId)?.title ?? null,
        link: noteBy.get(n.refId) ? `#/knowledge?doc=${n.refId}` : null,
      })),
      codeIndex: codeIndex && codeIndex.state !== 'none'
        ? { state: codeIndex.state, symbolCount: codeIndex.symbolCount ?? 0, fileCount: codeIndex.fileCount ?? 0 }
        : null,
      /** 이 팀의 컨벤션 — 매 턴 실리는 그 문장들. */
      conventions: conventions.map((rule) => ({ rule })),
      /**
       * 로컬에 닿을 수 있는가 — **서버가 아는 사실.**
       *
       * 화면은 이걸 «데스크탑 브리지가 있는가» 로 판정하고 있었다. 그래서 앱을 켜 둔
       * 채 웹으로 같은 세션을 열면, 파일 도구가 멀쩡히 도는데도 화면은 「브라우저에서는
       * 로컬 폴더를 읽을 수 없습니다」라고 말했다. 붙어 있음의 주인은 이 창이 아니라
       * **이 사람**이다(A-14) — 그러니 서버가 답한다.
       */
      broker: { attached },
      budget: await this.contextBudget(id, items, scope.length),
    }
  }

  /** `GET /api/sessions/:id/docs` — 고를 수 있는 팀 문서(이 에픽 + 전체 공통)와 지금 고정한 것 */
  async refDocs(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 볼 수 있습니다.' })
    const [candidates, picked] = await Promise.all([docsInScope(this.prisma, session.epicId), pinnedDocIds(this.prisma, id)])
    return { candidates, picked }
  }

  /**
   * `PUT /api/sessions/:id/docs` — 꼭 볼 팀 문서를 고정한다.
   *
   * 고정한 문서는 요청과 맞든 안 맞든 매 턴 본문이 실린다. 빈 목록은 «고정 없음».
   * 문서 세션과 같은 행(`doc`)·같은 규칙(`setPinnedDocs`)이다.
   */
  async setRefDocs(id: string, userId: string, docIds: string[]) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 바꿀 수 있습니다.' })
    return { picked: await setPinnedDocs(this.prisma, id, session.epicId, docIds) }
  }

  /**
   * 맥락이 창의 얼마를 먹고 있는가.
   *
   * **왜 필요한가**
   * 세션을 열면 그 에픽의 팀 문서 전부와 하위 이슈 전부가 실린다. 에픽이 길어지면
   * 계속 커지고, 어느 날 상한에 닿는다. 규칙은 「조용히 자르지 않는다」이므로 그날
   * 세션은 그냥 **안 열린다** — 사용자에게는 「잘 쓰던 게 갑자기 안 된다」로 보이고,
   * 원인이 「에픽이 자란 것」이라는 걸 짐작할 방법이 없다.
   *
   * 그래서 벽에 부딪히기 **전에** 보이게 한다. 값은 어림이다 — 정확한 토큰 수는
   * 모델이 세지만, 여기서 필요한 것은 「거의 찼는가」이지 정확한 숫자가 아니다.
   * **넉넉히 잡는다**: 적게 잡으면 「들어갈 줄 알았는데 넘쳤다」가 되고 그건 지금과 같다.
   */
  private async contextBudget(sessionId: string, items: Array<{ kind: string; refId: string }>, scopeDocs: number) {
    const config = loadConfig()
    const limit = config.LLM_CONTEXT_TOKENS > 0 ? config.LLM_CONTEXT_TOKENS : FALLBACK_CONTEXT_TOKENS

    // 고정한 문서는 매 턴 본문이 실린다 — 실제 길이를 잰다(지금 승인본).
    const docIds = items.filter((i) => i.kind === 'doc').map((i) => i.refId)
    const pinned = docIds.length > 0
      ? await this.prisma.doc.findMany({ where: { id: { in: docIds } }, select: { currentSnapshotId: true } })
      : []
    const snapIds = pinned.map((d) => d.currentSnapshotId).filter((x): x is string => !!x)
    const snapshots = snapIds.length > 0
      ? await this.prisma.docSnapshot.findMany({ where: { id: { in: snapIds } }, select: { body: true } })
      : []
    const docChars = snapshots.reduce((sum, s) => sum + s.body.length, 0)
    /*
      **실제로 실리는 만큼만 센다.** 전에는 고정 문서의 본문 전체와 이슈 전부를 통째로 셌다 — 문서 둘을 고정하면
      「111k / 33k, 거의 찼습니다」 가 떴는데, 실제로 실린 것은 문서 예산 안의 절 몇 개였다(2026-11-20).
      팀 문서는 예산(`codeDocBudget`)을 넘지 못하고, 이슈는 «지금 이 이슈» 하나만 전문이고 나머지는 제목 한 줄이며,
      개인 문서는 요청과 맞는 두 장까지만 본문이다(`AgentService.buildContext`).
    */
    const docBudgetTokens = codeDocBudget(limit, docIds.length)
    // 고정 문서의 절(예산의 70%) + 나머지 문서의 목록 줄(요약이 든 줄은 어림 60, 자리가 없으면 제목만 20)
    const listed = Math.max(0, scopeDocs - docIds.length)
    const docTokens = Math.min(Math.ceil(docChars * 1.4), Math.floor(docBudgetTokens * 0.7))
      + Math.min(listed * 60, Math.floor(docBudgetTokens * 0.3)) + listed * 20

    const issueCount = items.filter((i) => i.kind === 'issue').length
    const noteCount = items.filter((i) => i.kind === 'personal_doc').length
    const otherCount = items.filter((i) => i.kind !== 'doc' && i.kind !== 'issue' && i.kind !== 'personal_doc').length

    // 한글은 글자당 토큰이 영어보다 크다. 1.4 는 그 쪽에 넉넉히 잡은 값이다.
    const used = Math.ceil(
      docTokens
      + (issueCount > 0 ? 1_500 : 0) + Math.max(0, issueCount - 1) * 40
      + Math.min(noteCount, 2) * 1_700 + Math.max(0, noteCount - 2) * 30
      + otherCount * 250,
    )

    return {
      used,
      limit,
      // 화면이 임계값을 다시 정하지 않게 서버가 판정까지 내려 준다 —
      // 두 곳이 정하면 「경고는 안 떴는데 실패했다」가 생긴다.
      level: used > limit * 0.9 ? 'full' : used > limit * 0.7 ? 'near' : 'ok',
      docs: docIds.length,
      issues: issueCount,
      sessionId,
    }
  }

  /** `POST /api/sessions/:id/resume-note` — 이어가기 메모 저장 */
  async saveResumeNote(id: string, userId: string, note: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 저장할 수 있습니다.' })

    return this.prisma.workSession.update({ where: { id }, data: { resumeNote: note }, select: { id: true, resumeNote: true } })
  }

  /** `GET /api/sessions/:id/denied-access` — 차단 기록 */
  async listDeniedAccess(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 조회할 수 있습니다.' })

    return this.prisma.deniedAccess.findMany({ where: { sessionId: id }, orderBy: { createdAt: 'desc' }, take: 50 })
  }

  /** `GET /api/sessions/:id/file?path=` — 파일 내용 조회 */
  async readFile(id: string, userId: string, path: string) {
    const broker = await this.brokerFor(id, userId)
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 조회할 수 있습니다.' })

    // 경계는 **브로커가 지킨다.** 브로커는 승인된 폴더를 루트로 잡고 정규화 후 검사한다.
    // 여기서 또 절대 경로 접두사로 검사하면, 화면이 보내는 상대 경로(`src/a.ts`)가
    // 늘 «범위 밖»으로 떨어진다 — 실제로 그랬다. 두 겹으로 막으면 어느 겹이
    // 막았는지도 알 수 없다.
    try {
      const file = await broker.read(path)
      return { path, content: file.content, bytes: file.bytes }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (/작업공간 밖|경로/.test(msg)) {
        await this.prisma.deniedAccess.create({ data: { id: ulid(), sessionId: id, path, reason: 'out_of_scope' } })
        throw new ForbiddenException({ code: 'out_of_scope', message: `승인 범위 밖입니다. ${path}` })
      }
      throw new UnprocessableEntityException({ code: 'validation_failed', message: msg, detail: msg })
    }
  }

  /** `GET /api/sessions/:id/tree` — 승인된 폴더의 파일 목록. 워크스페이스가 이것으로 그린다. */
  async tree(id: string, userId: string) {
    const broker = await this.brokerFor(id, userId)
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 조회할 수 있습니다.' })
    const grants = await this.prisma.localGrant.findMany({ where: { sessionId: id, revokedAt: null } })
    if (!grants.some((g) => g.tier === 'work')) return { tree: [], reason: 'no_grant' as const }
    try {
      return { ...(await broker.tree()), reason: null }
    } catch {
      return { tree: [], reason: 'broker_down' as const }
    }
  }


  /** `GET /api/grants/exclusions` — 제외 경로 목록 */
  /**
   * `GET /api/grants/exclusions` — **승인해도 읽히지 않는** 경로.
   *
   * 세션 것만 돌려주면 기본 제외가 빠진다 — 폴더를 승인한 순간 `.env` 가 읽힌다.
   * 전역 기본과 세션 추가분을 **함께** 돌려준다. 이 목록은 승인보다 강하다.
   */
  async listExclusions(sessionId: string | undefined, userId: string) {
    if (sessionId) await this.ownSession(sessionId, userId, '조회')
    await this.ensureBuiltinExclusions()
    return this.prisma.grantExclusion.findMany({
      where: sessionId ? { OR: [{ sessionId: null }, { sessionId }] } : { sessionId: null },
      orderBy: [{ builtin: 'desc' }, { pattern: 'asc' }],
    })
  }

  /**
   * 기본 제외 — 비밀이 흘러나가는 흔한 경로.
   * 코드에 두는 이유는 시드가 돌지 않은 환경에서도 **반드시** 있어야 하기 때문이다.
   * 데이터가 없으면 없는 대로 동작하는 종류의 규칙이 아니다.
   */
  private async ensureBuiltinExclusions(): Promise<void> {
    const builtin = ['.env', '.env.*', '*.pem', '*.key', '.ssh/', '*credential*', '*secret*', '.git/config', 'id_rsa*']
    const have = await this.prisma.grantExclusion.findMany({ where: { sessionId: null, builtin: true }, select: { pattern: true } })
    const missing = builtin.filter((p) => !have.some((h) => h.pattern === p))
    if (missing.length === 0) return
    await this.prisma.grantExclusion.createMany({
      data: missing.map((pattern) => ({ id: ulid(), sessionId: null, pattern, builtin: true })),
      skipDuplicates: true,
    })
  }

  /**
   * `POST /api/grants/exclusions` — 읽지 않을 경로 추가.
   *
   * **같은 무늬를 두 번 넣지 않는다.** 검사가 없어서 실제로 `/etc/*` 가 네 줄
   * 쌓여 있었다. 목록은 한 번 어지러워지면 아무도 안 읽게 되고, 안 읽는 목록은
   * 있으나 마나다.
   */
  async addExclusion(sessionId: string | null, pattern: string, userId: string) {
    // 세션에 거는 제외는 그 세션 주인만 — 남의 세션 목록에 줄을 끼울 길이 없어야 한다(A-10).
    // 전역 제외는 **모든 세션**에 걸리는 설정이라 팀장·관리자만 넣는다.
    if (sessionId) await this.ownSession(sessionId, userId, '추가')
    else await assertLeadOrAdmin(this.prisma, userId, '모든 세션에 걸리는 제외 경로는 팀장, 관리자만 추가할 수 있습니다.')
    const clean = String(pattern ?? '').trim()
    if (!clean) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '읽지 않을 경로나 무늬를 적어야 합니다.' })
    }
    // 전역 기본은 세션 목록에도 나오므로 둘 다 본다
    const dup = await this.prisma.grantExclusion.findFirst({
      where: { pattern: clean, OR: [{ sessionId }, { sessionId: null }] },
    })
    if (dup) return { ...dup, alreadyThere: true }
    return this.prisma.grantExclusion.create({ data: { id: ulid(), sessionId, pattern: clean, builtin: false } })
  }

  /** `DELETE /api/grants/exclusions` — 제외 경로 제거. **기본 제외는 지울 수 없다.** */
  async removeExclusion(id: string, userId: string) {
    const x = await this.prisma.grantExclusion.findUnique({ where: { id } })
    if (!x) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    // **남의 세션에 건 제외를 지우면 그 세션의 AI 가 그 파일을 읽게 된다.** 세션 주인만 지운다.
    if (x.sessionId) await this.ownSession(x.sessionId, userId, '삭제')
    else if (!x.builtin) await assertLeadOrAdmin(this.prisma, userId, '모든 세션에 걸리는 제외 경로는 팀장, 관리자만 지울 수 있습니다.')
    if (x.builtin) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '기본 제외는 지울 수 없습니다. 비밀이 세션으로 흘러들지 않게 하는 최소선입니다.',
        detail: '기본 제외는 지울 수 없습니다. 비밀이 세션으로 흘러들지 않게 하는 최소선입니다.',
      })
    }
    return this.prisma.grantExclusion.delete({ where: { id } })
  }

  /** `PATCH /api/grants/:id` — 승인 철회·권한 변경 */
  /**
   * 승인 권한 바꾸기.
   *
   * **`mode` 와 `tier` 는 늘 같이 움직인다.** 전에는 `mode` 만 바꿔서, 읽기로
   * 승인한 폴더를 「권한 바꾸기」로 눌러도 `tier` 는 `reference` 로 남았다.
   * 에이전트는 `tier === 'work'` 만 보므로, 사람은 **잘못 승인한 걸 되돌릴 방법이
   * 아예 없었다** — 화면은 「읽기 + 쓰기」라는데 세션은 계속 「폴더가 없다」고 했다.
   *
   * 사람에게 이건 축이 하나다. 「고칠 수 있는가, 읽기만인가.」 그러니 하나로 움직인다.
   */
  async updateGrant(grantId: string, userId: string, body: { mode?: 'read' | 'write'; revoked?: boolean }) {
    const grant = await this.prisma.localGrant.findUnique({ where: { id: grantId }, include: { session: true } })
    if (!grant) throw new NotFoundException({ code: 'target_gone', message: '승인을 찾을 수 없습니다.' })
    if (grant.session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 변경할 수 있습니다.' })
    if (looksLikeWorkspace(grant.path)) throw new UnprocessableEntityException({ code: 'validation_failed', message: WORKSPACE_FOLDER_FIXED })

    const data: any = {}
    if (body.mode) {
      data.mode = body.mode
      data.tier = body.mode === 'write' ? 'work' : 'reference'
    }
    if (body.revoked) data.revokedAt = new Date()
    // 바꿀 것이 없으면 쓰지도 적지도 않는다 — 「바꿨다」는 기록이 아무것도 안 바뀐 줄을 가리키게 된다.
    if (Object.keys(data).length === 0) {
      return { id: grant.id, path: grant.path, mode: grant.mode, tier: grant.tier, revokedAt: grant.revokedAt }
    }

    /*
      철회가 섞이면 **철회로 적는다** — 「권한을 바꿨다」 한 줄로 두면 「언제부터 그 폴더에 못 닿았나」를
      기록에서 못 찾는다. 같은 트랜잭션이다(A-7).
    */
    return this.prisma.$transaction(async (tx) => {
      const saved = await tx.localGrant.update({
        where: { id: grantId }, data,
        select: { id: true, path: true, mode: true, tier: true, revokedAt: true },
      })
      await this.audit.record({
        action: body.revoked ? 'grant.revoked' : 'grant.updated', actorKind: 'human', actorId: userId,
        targetKind: 'grant', targetId: grantId,
        detail: {
          sessionId: grant.sessionId, path: saved.path,
          before: { mode: grant.mode, tier: grant.tier }, after: { mode: saved.mode, tier: saved.tier },
        },
      }, tx)
      return saved
    })
  }

  /** `DELETE /api/grants/:id` — 승인 삭제. 기록에는 철회(`grant.revoked`)로, 지웠다는 표시와 함께 남는다. */
  async deleteGrant(grantId: string, userId: string) {
    const grant = await this.prisma.localGrant.findUnique({ where: { id: grantId }, include: { session: true } })
    if (!grant) throw new NotFoundException({ code: 'target_gone', message: '승인을 찾을 수 없습니다.' })
    if (grant.session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 삭제할 수 있습니다.' })
    if (looksLikeWorkspace(grant.path)) throw new UnprocessableEntityException({ code: 'validation_failed', message: WORKSPACE_FOLDER_FIXED })

    return this.prisma.$transaction(async (tx) => {
      const gone = await tx.localGrant.delete({ where: { id: grantId } })
      await this.audit.record({
        action: 'grant.revoked', actorKind: 'human', actorId: userId,
        targetKind: 'grant', targetId: grantId,
        detail: { sessionId: grant.sessionId, path: grant.path, mode: grant.mode, tier: grant.tier, deleted: true },
      }, tx)
      return gone
    })
  }

  // ===== 내부 메서드 =====

  /** 이 세션의 주인인가 — 아니면 여기서 끊는다. */
  private async ownSession(sessionId: string, userId: string, act: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id: sessionId }, select: { ownerId: true } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: `세션 소유자만 ${act}할 수 있습니다.` })
  }

  /** T-62: 컨텍스트 4종 자동 적재 */
  private async autoLoadContext(sessionId: string, epicId: string | null, ownerId: string, issueId: string | null) {
    // 에픽이 없으면 실을 것은 그 이슈 하나뿐이다 — 경계가 그것뿐이므로
    if (!epicId) {
      if (issueId) await this.ensureIssueContext(sessionId, issueId)
      return
    }

    /*
      팀 문서는 **여기서 박아 두지 않는다.**

      예전에는 세션을 여는 순간 에픽의 승인본을 전부 맥락 행으로 박았다. 문서가 늘면 매 턴
      그만큼 실렸고(앞 2,000자씩, 잘렸다는 표시 없이), 세션을 연 뒤 승인된 문서나 개정판은
      그 세션에 영영 안 들어왔다. 이제 턴마다 요청에 맞춰 고르고(`selectDocContext`), 사람이
      고정한 것(`doc`)만 행으로 남는다. 나머지는 모델이 `search_docs`·`read_doc` 으로 가져간다.
    */

    // 1. 에픽 하위 이슈
    const issues = await this.prisma.issue.findMany({
      where: { epicId, archived: false },
      select: { id: true },
    })
    for (const issue of issues) {
      await this.prisma.contextItem.create({
        data: { id: ulid(), sessionId, kind: 'issue', refId: issue.id },
      })
    }

    // 2. 개인 문서
    const personalDocs = await this.prisma.doc.findMany({
      where: { authorId: ownerId, state: 'personal' },
      select: { id: true },
    })
    for (const doc of personalDocs) {
      await this.prisma.contextItem.create({
        data: { id: ulid(), sessionId, kind: 'personal_doc', refId: doc.id },
      })
    }

    // 다른 에픽의 이슈를 가리키며 열었을 수도 있다
    if (issueId) await this.ensureIssueContext(sessionId, issueId)
  }

  /** 그 이슈가 맥락에 있게 한다. 이미 있으면 그냥 둔다 — 같은 것을 두 번 싣지 않는다. */
  private async ensureIssueContext(sessionId: string, issueId: string) {
    const there = await this.prisma.contextItem.findFirst({
      where: { sessionId, kind: 'issue', refId: issueId },
    })
    if (there) {
      // 예전에 뺐던 것을 다시 가리켰으면 되살린다
      if (there.excluded) await this.prisma.contextItem.update({ where: { id: there.id }, data: { excluded: false } })
      return
    }
    await this.prisma.contextItem.create({
      data: { id: ulid(), sessionId, kind: 'issue', refId: issueId },
    })
  }

  /** 컨텍스트 빌드 — 에이전트 루프에 주입 */
  private async buildContext(sessionId: string): Promise<Array<{ kind: string; refId: string }>> {
    const session = await this.prisma.workSession.findUnique({
      where: { id: sessionId }, select: { currentIssueId: true },
    })
    const items = await this.prisma.contextItem.findMany({
      where: { sessionId, excluded: false },
    })
    const rows = items.map((i) => ({ kind: i.kind, refId: i.refId }))

    // **지금 하는 이슈를 맨 앞으로.** 맥락이 상한에 닿아 잘릴 때 제일 먼저 잘리면
    // 안 되는 것이 바로 지금 하는 일이다. 에픽에 이슈 서른 개가 있으면 그중 하나다.
    const cur = session?.currentIssueId
    if (!cur) return rows
    const at = rows.findIndex((r) => r.kind === 'issue' && r.refId === cur)
    if (at > 0) rows.unshift(rows.splice(at, 1)[0])
    else if (at < 0) rows.unshift({ kind: 'issue', refId: cur })
    return rows
  }
}

/** 서버 작업 공간의 세션에서 작업 폴더를 바꾸려 할 때 — 화면의 그 줄 아래에 그대로 뜬다. */
const WORKSPACE_FOLDER_FIXED = '이 세션의 작업 폴더는 서버 작업 공간입니다. 바꾸거나 해제할 수 없습니다.'

/** 세션에서 일어난 일 — `subscribe` 로 듣는다. */
export type SessionEvent =
  | { kind: 'turn_start'; sessionId: string; turnId: string }
  | { kind: 'turn_end'; sessionId: string; turnId: string }
  | { kind: 'closed'; sessionId: string }
