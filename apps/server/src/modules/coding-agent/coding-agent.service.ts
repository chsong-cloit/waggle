import { ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common'
import { ulid } from 'ulid'
import { isGatedTool, type Principal } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { LlmGateway, type ChatMessage, type ToolSchema } from '../llm-gateway/llm-gateway.module.js'
import { SandboxClient } from '../sandbox/sandbox.module.js'
import { ApprovalService } from '../safety/approval.service.js'
import { AuditService } from '../safety/audit.service.js'
import { ConfirmRegistry } from '../safety/confirm-registry.js'
import { ProjectService } from '../work-graph/project.service.js'
import { BundleService } from '../context-hub/bundle.service.js'

/** 모델에 싣는 직전 턴 수. 도구 결과가 길어 대화형 창을 넓게 잡지 않는다. */
const HISTORY_WINDOW = 24
/** 한 번의 사용자 발언에 허용하는 도구 호출 수 — 무한 루프 방지. */
const MAX_TOOL_STEPS = 8

/**
 * 코딩 에이전트 세션 (FR-26).
 *
 * Claude Code / Codex 형 루프를 **사내 vLLM 위에서** 돌린다. 왜 필요한가:
 * NFR-1 이 외부 LLM API 경로를 금지하는 환경에서는 Claude Code·Cursor 가 애초에
 * 동작하지 않는다 — MCP(FR-3)만 있으면 붙일 클라이언트가 없다. 이 세션이 개발자에게
 * AI 를 전달하는 실제 경로다.
 *
 * 안전 규칙:
 *  - **읽기는 즉시, 쓰기·실행은 승인 후.** 파일 열람마다 승인을 요구하면 세션이 성립하지
 *    않으므로 게이트는 `edit_file` · `run_command` 에만 건다(둘 다 우회 불가 액션).
 *  - 작업공간은 샌드박스의 세션 디렉터리다 — 네트워크가 없고 경로 탈출이 막혀 있다.
 *  - 모든 도구 실행은 감사에 남고 **세션 소유자에게 귀속**된다.
 */
@Injectable()
export class CodingAgentService implements OnModuleInit {
  private readonly logger = new Logger(CodingAgentService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
    private readonly bundles: BundleService,
    private readonly sandbox: SandboxClient,
    private readonly llm: LlmGateway,
    private readonly approvals: ApprovalService,
    private readonly audit: AuditService,
    private readonly confirm: ConfirmRegistry,
  ) {}

  /** 승인이 떨어지면 safety 가 여기로 돌아온다 — 확정 실행 경로는 이것 하나뿐이다. */
  onModuleInit(): void {
    this.confirm.register('code.edit_file', async (ctx) => {
      await this.applyApprovedTurn(ctx.subjectId, ctx.approverId)
    })
    this.confirm.register('code.run_command', async (ctx) => {
      await this.applyApprovedTurn(ctx.subjectId, ctx.approverId)
    })
  }

  /* ── 세션 ────────────────────────────────────────────── */

  async start(input: { projectId: string; workItemId?: string; title: string }, actor: Principal) {
    await this.projects.assertMember(input.projectId, actor.id)
    const id = ulid()

    // 작업에서 시작하면 참고 자료를 파일로 깔아 준다 — "번들이 로드된 채 시작"(FR-26).
    const files: Array<{ path: string; content: string }> = []
    if (input.workItemId) {
      const bundle = await this.bundles.get(input.workItemId, actor).catch(() => null)
      if (bundle && bundle.items.length > 0) {
        files.push({
          path: 'CONTEXT.md',
          content: [
            '# 이 작업의 참고 자료',
            '',
            '아래는 Waggle 이 이 작업과 관련해 모아 둔 팀 문서·코드 경로·비슷한 작업입니다.',
            '',
            ...bundle.items.map(
              (i) => `## ${i.title}\n출처: ${i.provenance.ref}\n\n${i.content || '(내용 없음)'}\n`,
            ),
          ].join('\n'),
        })
      }
    }

    const opened = await this.sandbox.openSession(id, files)

    const session = await this.prisma.codingSession.create({
      data: {
        id,
        projectId: input.projectId,
        workItemId: input.workItemId ?? null,
        ownerId: actor.id,
        ownerName: actor.name,
        title: input.title,
        state: 'open',
      },
    })

    return { ...session, tree: opened.tree }
  }

  async list(projectId: string, viewer: Principal) {
    await this.projects.assertMember(projectId, viewer.id)
    // 세션은 개인 작업 공간이다 — 남의 세션은 목록에도 없다.
    return this.prisma.codingSession.findMany({
      where: { projectId, ownerId: viewer.id },
      orderBy: { updatedAt: 'desc' },
    })
  }

  private async own(sessionId: string, viewer: Principal) {
    const session = await this.prisma.codingSession.findUnique({ where: { id: sessionId } })
    if (!session) throw new NotFoundException('세션을 찾을 수 없습니다')
    if (session.ownerId !== viewer.id) throw new ForbiddenException('내 세션이 아닙니다')
    return session
  }

  async get(sessionId: string, viewer: Principal) {
    const session = await this.own(sessionId, viewer)
    const [turns, workspace] = await Promise.all([
      this.prisma.codingTurn.findMany({ where: { sessionId }, orderBy: { createdAt: 'asc' } }),
      this.sandbox.tree(sessionId).catch(() => ({ tree: [] })),
    ])
    return { ...session, turns, tree: workspace.tree }
  }

  async close(sessionId: string, actor: Principal) {
    await this.own(sessionId, actor)
    await this.sandbox.closeSession(sessionId)
    return this.prisma.codingSession.update({
      where: { id: sessionId },
      data: { state: 'closed', closedAt: new Date() },
    })
  }

  /* ── 대화 ────────────────────────────────────────────── */

  /**
   * 사용자 발언 → 에이전트 루프.
   *
   * 사용자 메시지는 LLM 호출 **전에** 확정한다 — 장애로 사용자가 쓴 글이 사라지면
   * 그것은 저하가 아니라 데이터 손실이다.
   */
  async send(sessionId: string, content: string, actor: Principal) {
    const session = await this.own(sessionId, actor)
    if (session.state === 'closed') throw new ForbiddenException('닫힌 세션입니다')

    await this.prisma.codingTurn.create({
      data: { id: ulid(), sessionId, role: 'user', content },
    })

    await this.loop(sessionId, actor)
    return this.get(sessionId, actor)
  }

  /**
   * 에이전트 루프 — 응답이 도구를 부르면 실행하고 결과를 물려 다시 부른다.
   *
   * 승인이 필요한 도구를 만나면 **거기서 멈춘다**. 승인 후 재개는 `applyApprovedTurn`
   * 이 다시 이 루프를 부른다 — 승인 대기 중에 모델이 계속 도는 경로를 만들지 않는다.
   */
  private async loop(sessionId: string, actor: Principal): Promise<void> {
    const session = await this.prisma.codingSession.findUniqueOrThrow({ where: { id: sessionId } })

    for (let step = 0; step < MAX_TOOL_STEPS; step++) {
      const history = await this.prisma.codingTurn.findMany({
        where: { sessionId },
        orderBy: { createdAt: 'desc' },
        take: HISTORY_WINDOW,
      })
      // 승인 대기 중이면 더 진행하지 않는다.
      if (history.some((t) => t.state === 'awaiting_approval')) return

      let result
      try {
        result = await this.llm.chat({
          priorityClass: 'interactive',
          projectId: session.projectId,
          messages: this.messages(history.slice().reverse()),
          tools: TOOL_SCHEMAS,
        })
      } catch (error) {
        // 저하(NFR-4): 세션을 죽이지 않고 표시만 남긴다. 사용자 발언은 이미 저장돼 있다.
        const reason = LlmGateway.isBudgetExhausted(error)
          ? 'AI가 지금 바쁩니다'
          : 'AI가 응답하지 않았습니다'
        this.logger.warn(`코딩 세션 저하 — ${reason}: ${String(error)}`)
        await this.prisma.codingTurn.create({
          data: {
            id: ulid(),
            sessionId,
            role: 'assistant',
            content: `${reason}. 잠시 후 다시 보내 주세요.`,
            degraded: true,
          },
        })
        return
      }

      const call = result.toolCalls[0]
      if (!call) {
        await this.prisma.codingTurn.create({
          data: { id: ulid(), sessionId, role: 'assistant', content: result.content ?? '' },
        })
        return
      }

      const args = (call.arguments ?? {}) as Record<string, unknown>

      if (isGatedTool(call.name)) {
        await this.openApproval(session, call.name, args, actor)
        return
      }

      await this.runTool(session, call.name, args)
    }

    await this.prisma.codingTurn.create({
      data: {
        id: ulid(),
        sessionId,
        role: 'assistant',
        content: `도구 호출이 ${MAX_TOOL_STEPS}회를 넘어 멈췄습니다. 무엇을 하려는지 더 구체적으로 알려 주세요.`,
        degraded: true,
      },
    })
  }

  /** 승인 대기 턴을 만들고 승인 요청을 연다. 실행은 승인 후에만 일어난다. */
  private async openApproval(
    session: { id: string; projectId: string; ownerId: string; ownerName: string },
    tool: string,
    args: Record<string, unknown>,
    actor: Principal,
  ): Promise<void> {
    // 편집이면 지금 파일 내용을 함께 담는다 — 승인 화면이 무엇이 바뀌는지 보여줘야 한다.
    let before: string | null = null
    if (tool === 'edit_file' && typeof args.path === 'string') {
      before = await this.sandbox
        .readFile(session.id, args.path)
        .then((r) => r.content)
        .catch(() => null)
    }

    const turnId = ulid()
    const label =
      tool === 'edit_file'
        ? `파일 편집 — ${String(args.path ?? '')}`
        : `명령 실행 — ${String(args.command ?? '')} ${(args.args as string[] | undefined)?.join(' ') ?? ''}`.trim()

    const request = await this.approvals.open({
      projectId: session.projectId,
      kind: 'gate_action',
      actionType: tool === 'edit_file' ? 'code.edit_file' : 'code.run_command',
      subjectType: 'coding_turn',
      subjectId: turnId,
      subjectLabel: label,
      requester: actor,
      requesterKind: 'agent',
    })

    await this.prisma.codingTurn.create({
      data: {
        id: turnId,
        sessionId: session.id,
        role: 'tool',
        content: label,
        toolName: tool,
        toolInput: args as never,
        toolBefore: before,
        approvalRequestId: request.id,
        state: 'awaiting_approval',
      },
    })
  }

  /** 승인된 턴을 실제로 실행하고 루프를 재개한다. */
  private async applyApprovedTurn(turnId: string, approverId: string): Promise<void> {
    const turn = await this.prisma.codingTurn.findUnique({ where: { id: turnId } })
    if (!turn || turn.state !== 'awaiting_approval') {
      throw new ForbiddenException('실행할 수 없는 상태입니다')
    }
    const session = await this.prisma.codingSession.findUniqueOrThrow({
      where: { id: turn.sessionId },
    })
    const actor: Principal = {
      id: session.ownerId,
      username: session.ownerId,
      name: session.ownerName,
      role: 'member',
    }

    await this.runTool(session, turn.toolName as string, (turn.toolInput ?? {}) as Record<string, unknown>, {
      turnId,
      approverId,
    })
    // 도구 결과를 얻었으니 모델이 이어서 말하게 한다.
    await this.loop(session.id, actor)
  }

  /** 도구 실행 + 감사. `existing` 이 있으면 승인 대기 턴을 완료로 바꾼다. */
  private async runTool(
    session: { id: string; projectId: string; ownerId: string; ownerName: string },
    tool: string,
    args: Record<string, unknown>,
    existing?: { turnId: string; approverId: string },
  ): Promise<void> {
    let result: unknown
    let before: string | null = null
    let ok = true

    try {
      switch (tool) {
        case 'list_files':
          result = (await this.sandbox.tree(session.id)).tree
          break
        case 'read_file':
          result = await this.sandbox.readFile(session.id, String(args.path ?? ''))
          break
        case 'search_code': {
          // 별도 검색 엔진을 두지 않는다 — 작업공간은 작고, `grep` 이 결정적이다.
          const r = await this.sandbox.exec(session.id, 'grep', [
            '-rn',
            '--',
            String(args.query ?? ''),
            '.',
          ])
          result = { matches: r.stdout.split('\n').filter(Boolean).slice(0, 60) }
          break
        }
        case 'edit_file': {
          const w = await this.sandbox.writeFile(
            session.id,
            String(args.path ?? ''),
            String(args.content ?? ''),
          )
          before = w.before
          result = { path: w.path, created: w.created }
          break
        }
        case 'run_command':
          result = await this.sandbox.exec(
            session.id,
            String(args.command ?? ''),
            Array.isArray(args.args) ? args.args.map(String) : [],
          )
          break
        default:
          ok = false
          result = { error: `알 수 없는 도구입니다: ${tool}` }
      }
    } catch (error) {
      ok = false
      result = { error: error instanceof Error ? error.message : String(error) }
    }

    if (existing) {
      await this.prisma.codingTurn.update({
        where: { id: existing.turnId },
        data: {
          toolResult: result as never,
          toolBefore: before ?? undefined,
          state: ok ? 'done' : 'failed',
        },
      })
    } else {
      await this.prisma.codingTurn.create({
        data: {
          id: ulid(),
          sessionId: session.id,
          role: 'tool',
          content: tool,
          toolName: tool,
          toolInput: args as never,
          toolResult: result as never,
          state: ok ? 'done' : 'failed',
        },
      })
    }

    await this.prisma.$transaction(async (tx) => {
      await this.audit.record(tx, {
        projectId: session.projectId,
        actorKind: 'agent',
        // 에이전트 액션은 세션 소유자에게 귀속된다(AD-12).
        actorUserId: session.ownerId,
        actorLabel: session.ownerName,
        action: `코딩 에이전트 ${tool} — ${ok ? '완료' : '실패'}`,
        actionType: isGatedTool(tool)
          ? tool === 'edit_file'
            ? 'code.edit_file'
            : 'code.run_command'
          : null,
        decision: isGatedTool(tool) ? 'allow' : null,
        subjectType: 'coding_turn',
        subjectId: existing?.turnId ?? session.id,
        evidence: {
          tool,
          args,
          ...(existing ? { approverId: existing.approverId } : {}),
        },
      })
    })

    await this.prisma.codingSession.update({
      where: { id: session.id },
      data: { updatedAt: new Date() },
    })
  }

  /** 저장된 턴을 모델이 이해하는 메시지 배열로 만든다. */
  private messages(turns: Array<Record<string, unknown>>): ChatMessage[] {
    const out: ChatMessage[] = [{ role: 'system', content: PREAMBLE }]
    for (const t of turns) {
      const role = t.role as string
      if (role === 'user') out.push({ role: 'user', content: String(t.content ?? '') })
      else if (role === 'assistant') out.push({ role: 'assistant', content: String(t.content ?? '') })
      else if (role === 'tool' && t.toolResult !== null && t.toolResult !== undefined) {
        // **OpenAI 표준 왕복**: assistant 가 도구를 부르고 tool 이 결과를 돌려준다.
        // 결과를 `user` 로 되먹이면 모델 입장에서 사용자가 같은 요청을 반복한 것처럼 보여
        // 같은 도구를 계속 다시 부른다(실제로 8회 상한까지 돌았다).
        const callId = `call_${String(t.id)}`
        out.push({
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: callId,
              type: 'function',
              function: {
                name: String(t.toolName),
                arguments: JSON.stringify(t.toolInput ?? {}),
              },
            },
          ],
        })
        out.push({
          role: 'tool',
          tool_call_id: callId,
          name: String(t.toolName),
          content: JSON.stringify(t.toolResult).slice(0, 4000),
        })
      }
    }
    return out
  }
}

const PREAMBLE = [
  '너는 Waggle 의 코딩 에이전트다. 사내 격리 작업공간에서 코드를 읽고 고친다.',
  '',
  '규칙:',
  '- 파일을 고치기 전에 반드시 읽어라. 추측으로 덮어쓰지 않는다.',
  '- `edit_file` 과 `run_command` 는 사람의 승인을 받아야 실행된다. 승인 요청을 낸 뒤에는 기다린다.',
  '- 작업공간에는 네트워크가 없다. 패키지를 새로 받을 수 없으니 있는 것으로 해결한다.',
  '- `CONTEXT.md` 가 있으면 그 작업의 팀 문서 요약이다. 먼저 읽어라.',
  '- 한국어 존댓말로 답한다. 무엇을 왜 바꾸는지 한두 문장으로 먼저 말한다.',
].join('\n')

const TOOL_SCHEMAS: ToolSchema[] = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: '작업공간의 파일 목록을 본다.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: '파일 내용을 읽는다.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_code',
      description: '작업공간에서 문자열을 찾는다.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: '파일을 쓴다(없으면 만든다). 사람의 승인 후 반영된다.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' }, content: { type: 'string' } },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: '작업공간에서 명령을 실행한다. 사람의 승인 후 실행된다.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string' },
          args: { type: 'array', items: { type: 'string' } },
        },
        required: ['command'],
      },
    },
  },
]
