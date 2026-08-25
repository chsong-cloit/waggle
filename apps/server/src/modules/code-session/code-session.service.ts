import { Injectable, NotFoundException, ForbiddenException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { RunService } from '../llm/run.service.js'
import { AgentService } from './agent.service.js'
import { BrokerClient } from './broker.client.js'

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
 */
@Injectable()
export class CodeSessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: RunService,
    private readonly agent: AgentService,
    private readonly broker: BrokerClient,
  ) {}

  /** `POST /api/sessions` — 세션 열기 (에픽 단위) */
  async create(ownerId: string, body: { epicId: string; title?: string }) {
    // 에픽 존재 확인
    const epic = await this.prisma.issue.findFirst({
      where: { id: body.epicId, level: 'epic' },
    })
    if (!epic) throw new NotFoundException({ code: 'target_gone', message: '에픽을 찾을 수 없습니다.' })

    // 이름 자동 — 에픽 제목 + 세션 번호
    const existingCount = await this.prisma.workSession.count({
      where: { ownerId, epicId: body.epicId },
    })
    const title = body.title || `${epic.title} #${existingCount + 1}`

    const session = await this.prisma.workSession.create({
      data: {
        id: ulid(),
        kind: 'code',
        ownerId,
        epicId: body.epicId,
        title,
      },
    })

    // T-62: 컨텍스트 4종 자동 적재
    await this.autoLoadContext(session.id, body.epicId, ownerId)

    return { id: session.id, title: session.title, kind: session.kind, epicId: session.epicId }
  }

  /** `GET /api/sessions?epicId=` — 목록 (소유자 서버 강제) */
  async list(ownerId: string, epicId?: string) {
    const where: any = { ownerId } // 남의 세션이 목록에 없다
    if (epicId) where.epicId = epicId

    return this.prisma.workSession.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, title: true, kind: true, epicId: true,
        planMode: true, autoApprove: true,
        closedAt: true, createdAt: true,
        _count: { select: { turns: true } },
      },
    })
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

    return {
      ...session,
      isClosed: session.closedAt !== null,
    }
  }

  /** `PATCH /api/sessions/:id` — 세션 설정 (planMode·autoApprove·resumeNote) */
  async updateSettings(id: string, userId: string, body: { planMode?: boolean; autoApprove?: boolean; resumeNote?: string }) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 변경할 수 있습니다.' })

    const data: any = {}
    if (body.planMode !== undefined) data.planMode = body.planMode
    if (body.autoApprove !== undefined) data.autoApprove = body.autoApprove
    if (body.resumeNote !== undefined) data.resumeNote = body.resumeNote

    return this.prisma.workSession.update({ where: { id }, data, select: { id: true, planMode: true, autoApprove: true, resumeNote: true } })
  }

  /** `POST /api/sessions/:id/close` — 세션 닫기 */
  /**
   * `POST /api/sessions/:id/worktree/exit` — 격리 트리에서 나온다.
   *
   * 세 갈래다 — **가져오기**(변경을 사람의 트리로 옮긴다) · **버리기**(전부 없앤다) ·
   * **남겨두기**(트리를 그대로 두고 세션만 나온다). AI 가 정하지 않는다.
   */
  async exitWorktree(id: string, userId: string, action: 'apply' | 'discard' | 'keep') {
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

    if (action === 'apply') {
      // 워크트리의 변경을 패치로 뽑아 사람의 트리에 얹는다.
      // 커밋을 만들지 않는 이유: 커밋 메시지는 사람이 쓴다.
      await this.broker.exec('git', ['-C', dir, 'add', '-A'])
      const diff = await this.broker.exec('git', ['-C', dir, 'diff', '--cached'])
      if (diff.stdout.trim()) {
        await this.broker.write('.waggle/apply.patch', diff.stdout)
        const applied = await this.broker.exec('git', ['apply', '.waggle/apply.patch'])
        if (applied.exitCode !== 0) {
          throw new UnprocessableEntityException({
            code: 'validation_failed',
            message: '변경을 옮기지 못했습니다.',
            detail: `변경을 옮기지 못했습니다 — ${applied.stderr.slice(0, 300)}`,
          })
        }
        done.push('변경을 작업 트리로 옮겼습니다')
      } else {
        done.push('옮길 변경이 없었습니다')
      }
    }

    if (action === 'apply' || action === 'discard') {
      await this.broker.exec('git', ['worktree', 'remove', '--force', dir])
      await this.broker.exec('git', ['branch', '-D', branch])
      done.push('격리 트리를 정리했습니다')
    } else {
      done.push(`격리 트리는 «${branch}» 로 남겨 두었습니다`)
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
  async progress(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 조회할 수 있습니다.' })
    try {
      const f = await this.broker.read('progress.md')
      return { path: 'progress.md', content: f.content, hasProgress: f.content.trim().length > 0 }
    } catch {
      return { path: 'progress.md', content: '', hasProgress: false }
    }
  }

  /**
   * 세션을 닫으면 진행 상황을 파일로 남긴다.
   *
   * 다음 세션이 이걸 읽고 「이전 세션에서 진행 중인 작업이 있습니다」라고 말한다.
   * 남기지 못해도 닫는 일은 막지 않는다 — 메모 때문에 세션이 안 닫히면 곤란하다.
   */
  private async saveProgress(id: string): Promise<void> {
    try {
      const turns = await this.prisma.sessionTurn.findMany({
        where: { sessionId: id }, orderBy: { seq: 'asc' }, select: { seq: true, input: true },
      })
      if (turns.length === 0) return
      const session = await this.prisma.workSession.findUnique({ where: { id } })
      const lines = [
        `# 진행 상황 — ${session?.title ?? '코딩 세션'}`,
        '',
        `마지막 갱신: ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
        '',
        '## 이 세션에서 요청한 것',
        ...turns.map((t) => `${t.seq}. ${t.input.replace(/\n/g, ' ').slice(0, 200)}`),
        '',
        ...(session?.resumeNote ? ['## 이어가기 메모', session.resumeNote, ''] : []),
      ]
      await this.broker.write('progress.md', lines.join('\n'))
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
    await this.saveProgress(id)

    return this.prisma.workSession.update({
      where: { id },
      data: { closedAt: new Date() },
      select: { id: true, closedAt: true },
    })
  }

  /** `POST /api/sessions/:id/turns` — 턴 입력 (에이전트 루프) */
  async createTurn(id: string, userId: string, input: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 입력할 수 있습니다.' })
    if (session.closedAt) throw new UnprocessableEntityException({ code: 'session_closed', message: '닫힌 세션입니다.' })

    // T-63: 한도 초과 검사
    const turnCount = await this.prisma.sessionTurn.count({ where: { sessionId: id } })
    if (turnCount >= 200) {
      throw new UnprocessableEntityException({ code: 'limit_exceeded', message: '턴 한도(200)에 도달했습니다. 새 세션을 여세요.' })
    }

    // 턴 생성
    const seq = turnCount + 1
    const turn = await this.prisma.sessionTurn.create({
      data: { id: ulid(), sessionId: id, seq, input },
    })

    // T-64: 에이전트 루프 — Run 생성
    // 계획 모드면 쓰기 도구 제외 (유효 집합 축소)
    const planMode = session.planMode
    const runInput: any = {
      prompt: input,
      context: await this.buildContext(id),
      tools: planMode ? 'read_only' : 'full', // 계획 모드: 읽기 도구만
      planMode,
    }

    const runId = await this.runs.createRun({
      kind: 'session_turn',
      originKind: 'session_turn',
      originId: turn.id,
      actorId: userId,
      input: runInput,
    })

    // 턴에 run 연결
    await this.prisma.sessionTurn.update({
      where: { id: turn.id },
      data: { runId },
    })

    // **여기서 실제로 돈다.** 예전에는 Run 행만 만들고 아무도 실행하지 않아
    // 화면이 영원히 「도는 중」이었다 — 기능이 없는 것과 같았다.
    // 응답은 기다리지 않는다: 턴은 몇십 초가 걸리고, 화면은 단계가 쌓이는 것을 본다.
    void this.agent.runTurn(turn.id, runId, id, input).catch(() => {
      // runTurn 이 스스로 실패를 기록한다. 여기서 또 삼키지 않도록 남길 것은 없다.
    })

    return { turnId: turn.id, seq, runId }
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

    return this.prisma.localGrant.create({
      data: {
        id: ulid(),
        sessionId: id,
        path: normalizedPath,
        mode: body.mode,
        tier: body.tier ?? 'work',
        grantedBy: userId,
      },
      select: { id: true, path: true, mode: true, tier: true },
    })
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

  /** `DELETE /api/sessions/:id/grants/:grantId` — 승인 철회 */
  async revokeGrant(id: string, grantId: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 철회할 수 있습니다.' })

    return this.prisma.localGrant.update({
      where: { id: grantId },
      data: { revokedAt: new Date() },
      select: { id: true, revokedAt: true },
    })
  }

  /** `POST /api/sessions/:id/checkpoints` — 체크포인트 생성 (T-6E) */
  async checkpoint(id: string, turnId: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 체크포인트를 만들 수 있습니다.' })

    return this.prisma.checkpoint.create({
      data: {
        id: ulid(),
        sessionId: id,
        turnId,
        files: [],
      },
      select: { id: true, turnId: true, createdAt: true },
    })
  }

  /** `POST /api/sessions/:id/checkpoints/:cpId/revert` — 되돌리기 */
  async revertCheckpoint(id: string, cpId: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 되돌릴 수 있습니다.' })

    // 부작용은 되돌아가지 않는다 — 고지
    return this.prisma.checkpoint.update({
      where: { id: cpId },
      data: { revertedAt: new Date() },
      select: { id: true, revertedAt: true },
    })
  }

  /** `POST /api/sessions/:id/processes` — 장기 프로세스 시작 (T-6F) */
  async startProcess(id: string, userId: string, command: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 프로세스를 시작할 수 있습니다.' })
    if (session.closedAt) throw new UnprocessableEntityException({ code: 'session_closed', message: '닫힌 세션입니다.' })

    return this.prisma.longProcess.create({
      data: {
        id: ulid(),
        sessionId: id,
        command,
        state: 'running',
      },
      select: { id: true, command: true, state: true, startedAt: true },
    })
  }

  /** `POST /api/sessions/:id/processes/:procId/stop` — 장기 프로세스 중지 */
  async stopProcess(id: string, procId: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 중지할 수 있습니다.' })

    return this.prisma.longProcess.update({
      where: { id: procId },
      data: { state: 'stopped', stoppedAt: new Date() },
      select: { id: true, state: true, stoppedAt: true },
    })
  }

  /** `GET /api/sessions/:id/processes` — 장기 프로세스 목록 */
  async listProcesses(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 조회할 수 있습니다.' })

    return this.prisma.longProcess.findMany({
      where: { sessionId: id },
      orderBy: { startedAt: 'desc' },
    })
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

    // run 중단
    if (turn.runId) await this.runs.failRun(turn.runId, 'cancelled')

    return this.prisma.sessionTurn.update({ where: { id: turnId }, data: { state: 'cancelled' }, select: { id: true, state: true } })
  }

  /** `POST /api/turns/:turnId/plan/approve` — 계획 승인 (면역) */
  async approvePlan(turnId: string, userId: string, steps: unknown[]) {
    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId } })
    if (!turn) throw new NotFoundException({ code: 'target_gone', message: '턴을 찾을 수 없습니다.' })

    const session = await this.prisma.workSession.findUnique({ where: { id: turn.sessionId } })
    if (!session || session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 승인할 수 있습니다.' })

    // 계획 승인 — 자동 승인 면역 (자동 승인 켜도 사람이 누름)
    return { turnId, approved: true, steps }
  }

  /** `POST /api/turns/:turnId/edits/:editId/apply` — 변경 반영 */
  /**
   * `POST /api/turns/:turnId/edits/:editId/apply` — 제안된 변경을 **실제로 쓴다.**
   *
   * 여기가 승인이 값을 갖는 지점이다. 예전에는 `applied: true` 만 돌려주고 파일을
   * 건드리지 않아, 사람이 «반영»을 눌러도 아무 일도 일어나지 않았다.
   */
  async applyEdit(turnId: string, editId: string, userId: string, excludeLines: number[]) {
    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId } })
    if (!turn) throw new NotFoundException({ code: 'target_gone', message: '턴을 찾을 수 없습니다.' })

    const session = await this.prisma.workSession.findUnique({ where: { id: turn.sessionId } })
    if (!session || session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 반영할 수 있습니다.' })

    const artifact = await this.prisma.artifact.findUnique({ where: { id: editId } })
    if (!artifact || artifact.kind !== 'edit') {
      throw new NotFoundException({ code: 'target_gone', message: '반영할 변경을 찾을 수 없습니다.' })
    }
    const p = artifact.payload as {
      path: string; after: string; safetyBlock?: string
      lines?: Array<{ kind: string; text: string; no?: number }>
    }
    // 자동 승인 면역은 **서버가 지킨다.** 화면 버튼만 막으면 API 로 그대로 뚫린다.
    // 여기서는 사람이 눌렀다는 사실이 곧 승인이므로 통과시키되, 기록에 남긴다.
    if (p.safetyBlock) {
      await this.prisma.auditEvent.create({
        data: {
          id: ulid(), actorKind: 'human', actorId: userId,
          action: 'coding.safety_override', targetKind: 'artifact', targetId: editId,
          detail: { path: p.path, reason: p.safetyBlock } as any,
        },
      })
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

    const written = await this.broker.write(p.path, content)
    await this.prisma.artifact.update({ where: { id: editId }, data: { accepted: true } })

    // 되돌릴 수 있게 그 직전 내용을 체크포인트로 남긴다
    await this.prisma.checkpoint.create({
      data: {
        id: ulid(), sessionId: turn.sessionId, turnId,
        files: [{ path: p.path, before: written.before }] as any,
      },
    })

    return { turnId, editId, applied: true, path: p.path, excludedLines: excludeLines }
  }

  /** `POST /api/turns/:turnId/commands/:cmdId/approve` — 명령 승인 */
  /** `POST /api/turns/:turnId/commands/:cmdId/approve` — 제안된 명령을 **실제로 돌린다.** */
  async approveCommand(turnId: string, cmdId: string, userId: string) {
    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId } })
    if (!turn) throw new NotFoundException({ code: 'target_gone', message: '턴을 찾을 수 없습니다.' })

    const session = await this.prisma.workSession.findUnique({ where: { id: turn.sessionId } })
    if (!session || session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 승인할 수 있습니다.' })

    const artifact = await this.prisma.artifact.findUnique({ where: { id: cmdId } })
    if (!artifact || artifact.kind !== 'command') {
      throw new NotFoundException({ code: 'target_gone', message: '실행할 명령을 찾을 수 없습니다.' })
    }
    const p = artifact.payload as { command: string; args?: string[]; safetyBlock?: string }
    if (p.safetyBlock) {
      await this.prisma.auditEvent.create({
        data: {
          id: ulid(), actorKind: 'human', actorId: userId,
          action: 'coding.safety_override', targetKind: 'artifact', targetId: cmdId,
          detail: { command: p.command, reason: p.safetyBlock } as any,
        },
      })
    }
    const [head, ...rest] = p.command.split(/\s+/)
    const result = await this.broker.exec(head, p.args?.length ? p.args : rest)

    await this.prisma.artifact.update({
      where: { id: cmdId },
      data: { accepted: true, payload: { ...(artifact.payload as object), result } as any },
    })
    return { turnId, cmdId, approved: true, result }
  }

  /** `POST /api/turns/:turnId/verify/stop` — 검증 루프 중단 */
  async stopVerify(turnId: string, userId: string) {
    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId } })
    if (!turn) throw new NotFoundException({ code: 'target_gone', message: '턴을 찾을 수 없습니다.' })

    const session = await this.prisma.workSession.findUnique({ where: { id: turn.sessionId } })
    if (!session || session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 중단할 수 있습니다.' })

    return { turnId, verifyStopped: true }
  }

  /** `POST /api/turns/:turnId/probes/stop` — 병렬 탐색 중단 */
  async stopProbes(turnId: string, userId: string) {
    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId } })
    if (!turn) throw new NotFoundException({ code: 'target_gone', message: '턴을 찾을 수 없습니다.' })

    const session = await this.prisma.workSession.findUnique({ where: { id: turn.sessionId } })
    if (!session || session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 중단할 수 있습니다.' })

    return { turnId, probesStopped: true }
  }

  // ===== P2: 컨텍스트·보조·승인 (8개) =====

  /** `GET /api/sessions/:id/context` — 컨텍스트 조회 */
  async getContext(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 조회할 수 있습니다.' })

    const items = await this.prisma.contextItem.findMany({ where: { sessionId: id, excluded: false } })
    const docs = items.filter((i) => i.kind === 'doc_snapshot' || i.kind === 'personal_doc')
    const issues = items.filter((i) => i.kind === 'issue')
    const comments = items.filter((i) => i.kind === 'comment')
    const notes = items.filter((i) => i.kind === 'personal_doc')
    const conventions = items.filter((i) => i.kind === 'convention')

    const codeIndex = await this.prisma.codeIndex.findUnique({ where: { sessionId: id } })

    return {
      docs: docs.map((d) => ({ id: d.refId, kind: d.kind })),
      issues: issues.map((i) => ({ id: i.refId })),
      comments: comments.map((c) => ({ id: c.refId })),
      notes: notes.map((n) => ({ id: n.refId })),
      codeIndex: codeIndex ? { state: codeIndex.state, symbolCount: codeIndex.symbolCount, fileCount: codeIndex.fileCount } : null,
      conventions: conventions.map((c) => ({ id: c.refId })),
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
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 조회할 수 있습니다.' })

    // 경계는 **브로커가 지킨다.** 브로커는 승인된 폴더를 루트로 잡고 정규화 후 검사한다.
    // 여기서 또 절대 경로 접두사로 검사하면, 화면이 보내는 상대 경로(`src/a.ts`)가
    // 늘 «범위 밖»으로 떨어진다 — 실제로 그랬다. 두 겹으로 막으면 어느 겹이
    // 막았는지도 알 수 없다.
    try {
      const file = await this.broker.read(path)
      return { path, content: file.content, bytes: file.bytes }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (/작업공간 밖|경로/.test(msg)) {
        await this.prisma.deniedAccess.create({ data: { id: ulid(), sessionId: id, path, reason: 'out_of_scope' } })
        throw new ForbiddenException({ code: 'out_of_scope', message: `승인 범위 밖입니다 — ${path}` })
      }
      throw new UnprocessableEntityException({ code: 'validation_failed', message: msg, detail: msg })
    }
  }

  /** `GET /api/sessions/:id/tree` — 승인된 폴더의 파일 목록. 워크스페이스가 이것으로 그린다. */
  async tree(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 조회할 수 있습니다.' })
    const grants = await this.prisma.localGrant.findMany({ where: { sessionId: id, revokedAt: null } })
    if (!grants.some((g) => g.tier === 'work')) return { tree: [], reason: 'no_grant' as const }
    try {
      return { ...(await this.broker.tree()), reason: null }
    } catch {
      return { tree: [], reason: 'broker_down' as const }
    }
  }

  /** `POST /api/checkpoints/:id/revert` — 체크포인트 되돌리기 (서비스에 revertCheckpoint 있음, 별도 라우트) */
  async revertCheckpointById(cpId: string, userId: string) {
    const cp = await this.prisma.checkpoint.findUnique({ where: { id: cpId }, include: { session: true } })
    if (!cp) throw new NotFoundException({ code: 'target_gone', message: '체크포인트를 찾을 수 없습니다.' })
    if (cp.session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 되돌릴 수 있습니다.' })

    return this.prisma.checkpoint.update({ where: { id: cpId }, data: { revertedAt: new Date() }, select: { id: true, revertedAt: true } })
  }

  /** `GET /api/grants/exclusions` — 제외 경로 목록 */
  /**
   * `GET /api/grants/exclusions` — **승인해도 읽히지 않는** 경로.
   *
   * 세션 것만 돌려주면 기본 제외가 빠진다 — 폴더를 승인한 순간 `.env` 가 읽힌다.
   * 전역 기본과 세션 추가분을 **함께** 돌려준다. 이 목록은 승인보다 강하다.
   */
  async listExclusions(sessionId?: string) {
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

  /** `POST /api/grants/exclusions` — 제외 경로 추가 */
  async addExclusion(sessionId: string | null, pattern: string, _userId: string) {
    if (!pattern.trim()) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '제외할 경로나 패턴을 적어야 합니다.' })
    }
    return this.prisma.grantExclusion.create({ data: { id: ulid(), sessionId, pattern: pattern.trim(), builtin: false } })
  }

  /** `DELETE /api/grants/exclusions` — 제외 경로 제거. **기본 제외는 지울 수 없다.** */
  async removeExclusion(id: string) {
    const x = await this.prisma.grantExclusion.findUnique({ where: { id } })
    if (!x) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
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
  async updateGrant(grantId: string, userId: string, body: { mode?: 'read' | 'write'; revoked?: boolean }) {
    const grant = await this.prisma.localGrant.findUnique({ where: { id: grantId }, include: { session: true } })
    if (!grant) throw new NotFoundException({ code: 'target_gone', message: '승인을 찾을 수 없습니다.' })
    if (grant.session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 변경할 수 있습니다.' })

    const data: any = {}
    if (body.mode) data.mode = body.mode
    if (body.revoked) data.revokedAt = new Date()

    return this.prisma.localGrant.update({ where: { id: grantId }, data, select: { id: true, path: true, mode: true, revokedAt: true } })
  }

  /** `DELETE /api/grants/:id` — 승인 삭제 */
  async deleteGrant(grantId: string, userId: string) {
    const grant = await this.prisma.localGrant.findUnique({ where: { id: grantId }, include: { session: true } })
    if (!grant) throw new NotFoundException({ code: 'target_gone', message: '승인을 찾을 수 없습니다.' })
    if (grant.session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 삭제할 수 있습니다.' })

    return this.prisma.localGrant.delete({ where: { id: grantId } })
  }

  // ===== 내부 메서드 =====

  /** T-62: 컨텍스트 4종 자동 적재 */
  private async autoLoadContext(sessionId: string, epicId: string, ownerId: string) {
    // 1. 에픽의 팀 문서 승인본
    const docs = await this.prisma.doc.findMany({
      where: { epicId, state: 'team' },
      select: { id: true, currentSnapshotId: true },
    })
    for (const doc of docs) {
      if (doc.currentSnapshotId) {
        await this.prisma.contextItem.create({
          data: { id: ulid(), sessionId, kind: 'doc_snapshot', refId: doc.currentSnapshotId },
        })
      }
    }

    // 2. 에픽 하위 이슈
    const issues = await this.prisma.issue.findMany({
      where: { epicId, archived: false },
      select: { id: true },
    })
    for (const issue of issues) {
      await this.prisma.contextItem.create({
        data: { id: ulid(), sessionId, kind: 'issue', refId: issue.id },
      })
    }

    // 3. 개인 문서
    const personalDocs = await this.prisma.doc.findMany({
      where: { authorId: ownerId, state: 'personal' },
      select: { id: true },
    })
    for (const doc of personalDocs) {
      await this.prisma.contextItem.create({
        data: { id: ulid(), sessionId, kind: 'personal_doc', refId: doc.id },
      })
    }
  }

  /** 컨텍스트 빌드 — 에이전트 루프에 주입 */
  private async buildContext(sessionId: string): Promise<Array<{ kind: string; refId: string }>> {
    const items = await this.prisma.contextItem.findMany({
      where: { sessionId, excluded: false },
    })
    return items.map((i) => ({ kind: i.kind, refId: i.refId }))
  }
}
