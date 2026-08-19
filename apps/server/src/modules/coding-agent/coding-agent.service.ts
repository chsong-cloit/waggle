import { ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common'
import { ulid } from 'ulid'
import { isGatedTool, PLAN_ALLOWED_TOOLS, type Principal } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { LlmGateway, type ChatMessage, type ToolSchema } from '../llm-gateway/llm-gateway.module.js'
import { SandboxClient } from '../sandbox/sandbox.module.js'
import { ApprovalService } from '../safety/approval.service.js'
import { AuditService } from '../safety/audit.service.js'
import { ConfirmRegistry } from '../safety/confirm-registry.js'
import { ProjectService } from '../work-graph/project.service.js'
import { SessionMappingService } from '../work-graph/session-mapping.service.js'
import { BundleService } from '../context-hub/bundle.service.js'
import { DocService } from '../context-hub/doc.service.js'
import { WorkItemService } from '../work-graph/work-item.service.js'
import { LocalBrokerClient } from './local-broker-client.js'
import { McpClient, type McpServerConfig } from './mcp-client.js'
import { SseService } from '../notify/sse.service.js'

/* ═══ 컨텍스트 관리 임계값 ═══════════════════════════════════ */
/** 도구 출력 잘림 — 30,000자 (Budget Reduction). */
const TOOL_OUTPUT_BUDGET = 30_000
/** 오래된 tool 턴 결과를 플레이스홀더로 교체하는 임계 (Tool Result Clearing). */
const CLEAR_TOOL_THRESHOLD = 40
/** 전체 컴팩션 수행 임계 (Full Compaction). */
const COMPACT_THRESHOLD = 50
/** 컴팩션 후 유지할 최근 턴 수. */
const COMPACT_KEEP_RECENT = 5
/** 모델에 싣는 직전 턴 수. 도구 결과가 길어 대화형 창을 넓게 잡지 않는다. */
const HISTORY_WINDOW = 24

/* ═══ 루프 가드 ════════════════════════════════════════════ */
/** 한 번의 사용자 발언에 허용하는 도구 호출 수 — claude-code-im 기준 150 (NFR-4 저하 아님). */
const MAX_TOOL_STEPS = 150
/** 같은 도구를 같은 인자로 연속 호출 허용 횟수 — 초과 시 중단 (반복 가드). */
const REPEAT_LIMIT = 3

/* ═══ SafetyCheck — bypass-immune 위험 패턴 ═════════════════ */
/** .git/ 또는 .claude/ 경로 쓰기를 차단 — autoApproved 여부와 무관. */
const PROTECTED_PATH_PATTERNS = [/^\.git\b/, /^\.claude\b/, /^\.hermes\b/, /^\.env\b/]
/** 위험 셸 명령 — autoApproved 여부와 무관하게 항상 승인 강제. */
const DANGEROUS_CMD_PATTERNS: RegExp[] = [
  /\brm\s+-rf\b/i, // rm -rf
  /\bsudo\b/i, // 권한 상승
  /:\(\)\s*\{\s*:\|:\s*&\s*\}\s*;:/i, // fork bomb
  /\bcurl\b.*\|\s*(sh|bash|zsh)\b/i, // curl | sh
  /\bwget\b.*\|\s*(sh|bash|zsh)\b/i, // wget | sh
  /\bdd\s+if=/i, // dd
  /\bmkfs\b/i, // 파일시스템 포맷
  /\bgit\s+push\s+.*--force\b/i, // 강제 push
  /\bgit\s+push\s+-f\b/i, // 강제 push 단축
  /\bshutdown\b/i, // 시스템 종료
  /\breboot\b/i, // 재부팅
]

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
 *  - **SafetyCheck는 bypass-immune.** autoApproved가 true여도 .git/.claude 경로 쓰기,
 *    위험 셸 명령(rm -rf, sudo, fork bomb, curl|sh, dd, mkfs, 강제 push)은 항상 승인 강제.
 *  - 작업공간은 샌드박스의 세션 디렉터리다 — 네트워크가 없고 경로 탈출이 막혀 있다.
 *  - 모든 도구 실행은 감사에 남고 **세션 소유자에게 귀속**된다.
 *
 * 컨텍스트 관리 3단계:
 *  1. Budget Reduction — 도구 출력 30,000자에서 절단.
 *  2. Tool Result Clearing — 40턴 도달 시 오래된 tool 턴 결과를 플레이스홀더로 교체.
 *  3. Full Compaction — 50턴 초과 시 오래진 대화를 요약 (모델 호출 없음, 첫 user + 최근 5턴 유지).
 */
@Injectable()
export class CodingAgentService implements OnModuleInit {
  private readonly logger = new Logger(CodingAgentService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
    private readonly sessions: SessionMappingService,
    private readonly bundles: BundleService,
    private readonly docs: DocService,
    private readonly workItems: WorkItemService,
    private readonly sandbox: SandboxClient,
    private readonly llm: LlmGateway,
    private readonly approvals: ApprovalService,
    private readonly audit: AuditService,
    private readonly confirm: ConfirmRegistry,
    private readonly broker: LocalBrokerClient,
    private readonly mcp: McpClient,
    private readonly sse: SseService,
  ) {}

  /** 승인이 떨어지면 safety 가 여기로 돌아온다 — 확정 실행 경로는 이것 하나뿐이다. */
  onModuleInit(): void {
    this.confirm.register('code.edit_file', async (ctx) => {
      await this.applyApprovedTurn(ctx.subjectId, ctx.approverId)
    })
    this.confirm.register('code.run_command', async (ctx) => {
      await this.applyApprovedTurn(ctx.subjectId, ctx.approverId)
    })
    // exit_plan_mode 승인 — 플랜 승인 후 planMode를 false로 바꾸고 루프 재개.
    this.confirm.register('code.exit_plan_mode', async (ctx) => {
      await this.applyPlanApproval(ctx.subjectId, ctx.approverId)
    })
    // enter_worktree / exit_worktree 도 게이트 도구로 등록.
    this.confirm.register('code.enter_worktree', async (ctx) => {
      await this.applyApprovedTurn(ctx.subjectId, ctx.approverId)
    })
    this.confirm.register('code.exit_worktree', async (ctx) => {
      await this.applyApprovedTurn(ctx.subjectId, ctx.approverId)
    })
  }

  /* ── SafetyCheck (bypass-immune) ────────────────────────── */

  /**
   * SafetyCheck — autoApproved를 우회하지 못하는 안전 검사.
   *
   * isGatedTool() 체크 후 추가로 실행. 다음은 autoApproved가 true여도 항상 승인 강제:
   *  - `.git/`, `.claude/`, `.hermes/`, `.env` 경로로의 파일 쓰기
   *  - 위험 셸 명령: rm -rf, sudo, fork bomb, curl|sh, dd, mkfs, 강제 push, shutdown, reboot
   *
   * @returns true = 위험 (승인 강제), false = 안전 (autoApproved 통과 허용)
   */
  private safetyCheck(tool: string, args: Record<string, unknown>): boolean {
    if (tool === 'edit_file') {
      const path = String(args.path ?? '')
      if (PROTECTED_PATH_PATTERNS.some((p) => p.test(path))) return true
    }
    if (tool === 'run_command') {
      const cmd = String(args.command ?? '')
      const cmdArgs = Array.isArray(args.args) ? args.args.join(' ') : ''
      const full = `${cmd} ${cmdArgs}`
      if (DANGEROUS_CMD_PATTERNS.some((p) => p.test(full))) return true
    }
    return false
  }

  /* ── 세션 ────────────────────────────────────────────── */

  async start(
    input: {
      projectId: string
      epicId?: string
      workItemId?: string
      title?: string
    },
    actor: Principal,
  ) {
    await this.projects.assertMember(input.projectId, actor.id)
    const id = ulid()

    // 프로젝트 코딩 설정 자동 적용 — 세션이 아닌 프로젝트에 영구적으로 물린다 (AD-21).
    // 입력값은 projectId, workItemId, title만 받고 나머지는 프로젝트 설정에서 자동 읽어 적용한다.
    const config = await this.projects.getCodingConfigForSession(input.projectId)
    const autoApproved = config.autoApproved
    const planMode = false
    const localWorkdir = config.localWorkdir ?? undefined
    const brokerUrl = config.brokerUrl ?? undefined
    const brokerApiKey = config.brokerApiKey ?? undefined

    // 로컬 브로커 연결 — 데스크톱이 선택한 로컬 프로젝트 디렉토리에서 직접 코딩(AD-21).
    if (brokerUrl && brokerApiKey) {
      this.broker.register(id, brokerUrl, brokerApiKey)
    }

    // 외부 MCP 서버 연결 — 프로젝트 설정에서 읽어 세션 시작 시 도구 목록을 캐시한다.
    // 연결 실패한 서버는 건너뛴다 — 세션 자체는 계속 진행된다(저하 모드).
    if (config.mcpServers && config.mcpServers.length > 0) {
      await this.mcp.connectServers(id, config.mcpServers as McpServerConfig[])
    }

    // 에픽 범위를 정한다. 작업에서 시작하면 그 작업이 속한 에픽이 곧 범위다 —
    // 아이템이 범위를 정하므로 입력으로 들어온 epicId 보다 우선한다.
    let epicId = input.epicId ?? null
    if (input.workItemId) {
      const item = await this.prisma.workItem.findUnique({
        where: { id: input.workItemId },
        select: { epicId: true, kind: true, id: true },
      })
      // 에픽 자체에서 시작했으면 그 에픽이 범위다.
      epicId = item?.kind === 'epic' ? item.id : (item?.epicId ?? epicId)
    }

    // 작업에서 시작하면 참고 자료를 파일로 깔아 준다 — "번들이 로드된 채 시작"(FR-26).
    const files: Array<{ path: string; content: string }> = []

    // 에픽 범위가 있으면 그 에픽의 팀 문서와 하위 이슈를 함께 깐다 — 한 작업이 아니라
    // **에픽 전체**를 근거로 코딩할 수 있어야 한다는 요구를 이 파일이 실현한다.
    if (epicId) {
      const epicFile = await this.buildEpicContext(input.projectId, epicId)
      if (epicFile) files.push(epicFile)
    }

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

    // 로컬 브로커가 있으면 샌드박스 세션을 열지 않는다 — 실제 프로젝트 디렉토리를 쓴다.
    const opened = brokerUrl
      ? { tree: (await this.broker.tree(id).catch(() => ({ tree: [] }))).tree }
      : await this.sandbox.openSession(id, files)

    const session = await this.prisma.codingSession.create({
      data: {
        id,
        projectId: input.projectId,
        epicId,
        workItemId: input.workItemId ?? null,
        ownerId: actor.id,
        ownerName: actor.name,
        title: input.title ?? '코딩 세션',
        state: 'open',
        autoApproved,
        planMode,
        localWorkdir: localWorkdir ?? null,
        brokerUrl: brokerUrl ?? null,
        worktreeBranch: null,
      },
    })

    // UJ-1: 스토리에서 시작한 세션은 세션↔스토리 매핑을 남긴다 — 내장 세션도 스토리 상세의
    // "연결 세션" 이력에 나타나 귀속이 성립한다(FR-38, 내장 세션은 하네스가 같은 계약을 내부 소비).
    if (input.workItemId) {
      await this.sessions
        .map(
          { workItemId: input.workItemId, client: '내장 코딩 세션', sessionKey: id, note: input.title ?? '' },
          actor,
        )
        .catch(() => undefined) // 매핑 실패가 세션 생성을 막지 않는다.
    }

    // 자동 컨텍스트 수집 — 세션 시작 시 git status, 트리, README, AGENTS.md 를 읽어
    // 첫 번째 시스템 턴으로 기록한다. AI가 세션 시작 즉시 프로젝트를 이해한다.
    if (config.autoContext) {
      await this.collectInitialContext(id, config.systemPrompt)
    }

    return { ...session, tree: opened.tree }
  }

  /**
   * 에픽 컨텍스트 파일 — 승인된 팀 문서 + 하위 이슈 목록.
   *
   * 두 축을 한 파일에 담는 이유는 AI 가 "무엇을 만들기로 했는가"(문서)와 "무엇이
   * 남았는가"(이슈)를 같이 봐야 하기 때문이다. 문서는 **승인본만** 실린다 —
   * 미승인 초안이 여기로 들어오면 승인 게이트를 우회하는 경로가 된다(AD-8).
   */
  private async buildEpicContext(
    projectId: string,
    epicId: string,
  ): Promise<{ path: string; content: string } | null> {
    const [epic, docs, issues] = await Promise.all([
      this.prisma.workItem.findUnique({
        where: { id: epicId },
        select: { title: true, body: true },
      }),
      this.docs.listApprovedForEpic(projectId, epicId),
      this.workItems.listByEpic(projectId, epicId),
    ])
    if (!epic) return null
    if (docs.length === 0 && issues.length === 0) return null

    const lines = [`# 에픽 — ${epic.title}`, '']
    if (epic.body) lines.push(epic.body, '')

    if (docs.length > 0) {
      lines.push('## 이 에픽의 팀 문서 (승인본)', '')
      for (const d of docs) {
        lines.push(`### ${d.title}  \`(리비전 ${d.revision})\``, '', d.content, '')
      }
    }

    if (issues.length > 0) {
      const byParent = new Map<string, typeof issues>()
      for (const i of issues) {
        const key = i.parentId ?? ''
        byParent.set(key, [...(byParent.get(key) ?? []), i])
      }
      lines.push('## 이 에픽의 이슈', '')
      for (const i of issues.filter((x) => x.parentId === epicId || !x.parentId)) {
        lines.push(`- **#${i.number} ${i.title}** — ${i.kind} · ${i.status}${i.assignee ? ` · ${i.assignee}` : ''}`)
        for (const child of byParent.get(i.id) ?? []) {
          lines.push(`  - #${child.number} ${child.title} — ${child.kind} · ${child.status}`)
        }
      }
      lines.push('')
    }

    return { path: 'EPIC.md', content: lines.join('\n') }
  }

  /**
   * 세션 시작 시 자동 컨텍스트 수집.
   *
   * Hermes Agent 가 세션 시작 시 git 상태·프로젝트 구조를 자동으로 파악하는 것과 같다.
   * git status, 파일 트리, README.md, AGENTS.md/CLAUDE.md/.hermes.md 를 읽어
   * 시스템 턴으로 기록한다. AGENTS.md 내용은 PREAMBLE에 병합된다.
   */
  private async collectInitialContext(
    sessionId: string,
    systemPrompt: string,
  ): Promise<void> {
    const useBroker = this.broker.isRegistered(sessionId)
    const parts: string[] = []

    // 시스템 프롬프트 추가 지시
    if (systemPrompt) {
      parts.push(`## 프로젝트 지침\n${systemPrompt}`)
    }

    // AGENTS.md / CLAUDE.md / .hermes.md 자동 로드 — 에이전트 지시 파일 병합.
    for (const agentFile of ['AGENTS.md', 'CLAUDE.md', '.hermes.md']) {
      try {
        const r = useBroker
          ? await this.broker.readFile(sessionId, agentFile)
          : await this.sandbox.readFile(sessionId, agentFile)
        if (r.content?.trim()) {
          parts.push(`## ${agentFile}\n${r.content.slice(0, 8000)}`)
        }
      } catch {
        // 해당 파일이 없으면 조용히 넘어간다.
      }
    }

    // git status
    try {
      const r = useBroker
        ? await this.broker.exec(sessionId, 'git', ['status', '--short'])
        : await this.sandbox.exec(sessionId, 'git', ['status', '--short'])
      parts.push(`## Git 상태\n\`\`\`\n${r.stdout || '(변경사항 없음)'}\n\`\`\``)
    } catch {
      // git 이 없을 수 있다 — 조용히 넘어간다.
    }

    // 파일 트리 (최상위만)
    try {
      const { tree } = useBroker
        ? await this.broker.tree(sessionId)
        : await this.sandbox.tree(sessionId)
      const top = tree
        .filter((e) => !e.path.includes('/'))
        .map((e) => `${e.kind === 'dir' ? '▸' : '📄'} ${e.path}`)
      parts.push(`## 프로젝트 구조 (최상위)\n\`\`\`\n${top.join('\n')}\n\`\`\``)
    } catch {
      // 트리를 읽을 수 없으면 넘어간다.
    }

    // README
    try {
      if (useBroker) {
        const r = await this.broker.readFile(sessionId, 'README.md')
        parts.push(`## README\n${r.content.slice(0, 2000)}`)
      } else {
        const r = await this.sandbox.readFile(sessionId, 'README.md')
        parts.push(`## README\n${r.content.slice(0, 2000)}`)
      }
    } catch {
      // README 가 없으면 넘어간다.
    }

    if (parts.length === 0) return

    // 시스템 컨텍스트 턴을 기록한다 — role: 'assistant', content: 수집된 컨텍스트.
    await this.prisma.codingTurn.create({
      data: {
        id: ulid(),
        sessionId,
        role: 'assistant',
        content: `프로젝트 컨텍스트를 파악했습니다.\n\n${parts.join('\n\n')}`,
      },
    })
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
    // 로컬 브로커 세션이면 샌드박스 close 대신 브로커 등록 해제.
    if (this.broker.isRegistered(sessionId)) {
      this.broker.unregister(sessionId)
    } else {
      await this.sandbox.closeSession(sessionId)
    }
    // 외부 MCP 서버 캐시 정리.
    this.mcp.disconnect(sessionId)
    return this.prisma.codingSession.update({
      where: { id: sessionId },
      data: { state: 'closed', closedAt: new Date() },
    })
  }

  /** 세션 런타임 업데이트 — 플랜 모드를 중간에 켜고 끈다. */
  async update(
    sessionId: string,
    input: { planMode?: boolean },
    actor: Principal,
  ) {
    const session = await this.own(sessionId, actor)
    if (session.state === 'closed') throw new ForbiddenException('닫힌 세션입니다')
    return this.prisma.codingSession.update({
      where: { id: sessionId },
      data: {
        ...(input.planMode !== undefined ? { planMode: input.planMode } : {}),
      },
    })
  }

  /** 파일 읽기 — UI 파일 뷰어가 트리에서 파일을 클릭했을 때 쓴다. */
  async readFile(sessionId: string, path: string, actor: Principal) {
    await this.own(sessionId, actor)
    if (this.broker.isRegistered(sessionId)) {
      return this.broker.readFile(sessionId, path)
    }
    return this.sandbox.readFile(sessionId, path)
  }

  /** progress.md 조회 — 이어가기 배너용. 파일이 있으면 hasProgress: true. */
  async getProgress(sessionId: string, actor: Principal) {
    await this.own(sessionId, actor)
    try {
      const result = this.broker.isRegistered(sessionId)
        ? await this.broker.readFile(sessionId, 'progress.md')
        : await this.sandbox.readFile(sessionId, 'progress.md')
      const content = typeof result === 'string' ? result : result.content
      return { path: 'progress.md', content, hasProgress: content.trim().length > 0 }
    } catch {
      return { path: 'progress.md', content: '', hasProgress: false }
    }
  }

  /* ── 대화 ────────────────────────────────────────────── */

  /**
   * 턴 생성 + coding.turn.created SSE 이벤트 발행 (AD-11).
   *
   * 토큰 단위 스트리밍 대신 턴 단위로 클라이언트에 알린다 — UI는 이 이벤트를 받아
   * 세션을 다시 가져오거나 해당 턴만 증분 렌더한다. 사용자당 단일 SSE 스트림(AD-11)을
   * 통해 전달되므로 별도 폴링이 필요 없다.
   */
  private async createTurn(
    session: { id: string; ownerId: string },
    data: Parameters<PrismaService['codingTurn']['create']>[0]['data'],
  ): Promise<void> {
    const turn = await this.prisma.codingTurn.create({ data })
    await this.sse.publish(session.ownerId, 'coding.turn.created', {
      sessionId: session.id,
      turnId: turn.id,
      role: turn.role,
      state: turn.state ?? 'done',
      toolName: turn.toolName,
    })
  }

  /** 세션별 pendingInput 큐 — 루프 중 사용자 메시지 주입 (중간 스티어링). */
  private pendingInputs = new Map<string, string[]>()

  /**
   * 사용자 발언 → 에이전트 루프.
   *
   * 사용자 메시지는 LLM 호출 **전에** 확정한다 — 장애로 사용자가 쓴 글이 사라지면
   * 그것은 저하가 아니라 데이터 손실이다.
   */
  async send(sessionId: string, content: string, actor: Principal) {
    const session = await this.own(sessionId, actor)
    if (session.state === 'closed') throw new ForbiddenException('닫힌 세션입니다')

    // 루프가 실행 중이면 pendingInput 큐에 추가 — 중간 스티어링 (claude-code-im pendingInput).
    // 루프가 끝난 후 큐가 비어 있지 않으면 큐의 메시지를 순차 주입한다.
    if (this.pendingInputs.has(sessionId)) {
      this.pendingInputs.get(sessionId)!.push(content)
      // 사용자 메시지를 턴으로 기록 — 다음 루프 반복에서 모델이 보게 된다.
      await this.createTurn(session, { id: ulid(), sessionId, role: 'user', content })
      return this.get(sessionId, actor)
    }

    await this.createTurn(session, { id: ulid(), sessionId, role: 'user', content })

    await this.loop(sessionId, actor)
    // 루프 종료 후 progress.md 자동 저장 (모델 호출 없음 — 코드 조합).
    await this.saveProgress(sessionId).catch((e) =>
      this.logger.warn(`progress.md 저장 실패: ${String(e)}`),
    )
    return this.get(sessionId, actor)
  }

  /**
   * 에이전트 루프 — 응답이 도구를 부르면 실행하고 결과를 물려 다시 부른다.
   *
   * 승인이 필요한 도구를 만나면 **거기서 멈춘다**. 승인 후 재개는 `applyApprovedTurn`
   * 이 다시 이 루프를 부른다 — 승인 대기 중에 모델이 계속 도는 경로를 만들지 않는다.
   *
   * 반복 가드: 연속 3회 같은 도구를 같은 인자로 호출하면 중단한다.
   * 출력 잘림 복구: finish_reason === 'length' 이면 '이어서 작성해 주세요' 메시지를
   *   추가하고 루프를 계속한다.
   */
  private async loop(sessionId: string, actor: Principal): Promise<void> {
    const session = await this.prisma.codingSession.findUniqueOrThrow({ where: { id: sessionId } })

    // 프로젝트 모델 파라미터 읽기 — 루프 외부에서 한 번만.
    const config = await this.projects.getCodingConfigForSession(session.projectId)

    // 중간 스티어링 — pendingInput 큐 초기화. 루프 중 send()가 큐에 메시지를 추가한다.
    this.pendingInputs.set(sessionId, [])

    // 반복 가드 추적 — { toolName, argsKey } 연속 카운트.
    let lastCallSig = ''
    let repeatCount = 0

    try {
    for (let step = 0; step < MAX_TOOL_STEPS; step++) {
      // ── 중간 스티어링 — pendingInput 큐에서 사용자 메시지 주입 ──
      // 루프 실행 중 사용자가 추가 메시지를 보내면 다음 모델 호출 전에 주입된다.
      const pending = this.pendingInputs.get(sessionId)
      if (pending && pending.length > 0) {
        // 큐의 메시지는 이미 send()에서 턴으로 기록됐으므로 여기서 추가 기록하지 않는다.
        // 큐만 비운다 — 다음 모델 호출이 history에서 자동으로 읽는다.
        pending.length = 0
      }

      const history = await this.prisma.codingTurn.findMany({
        where: { sessionId },
        orderBy: { createdAt: 'desc' },
        take: HISTORY_WINDOW,
      })
      // 승인 대기 중이면 더 진행하지 않는다.
      if (history.some((t) => t.state === 'awaiting_approval')) return

      // ── 컨텍스트 관리 3단계 ──
      // 2단계: Tool Result Clearing — 임계 도달 시 오래된 tool 턴 결과를 플레이스홀더로 교체.
      if (history.length >= CLEAR_TOOL_THRESHOLD) {
        await this.clearOldToolResults(sessionId)
      }
      // 3단계: Full Compaction — 임계 초과 시 오래된 대화를 요약.
      if (history.length > COMPACT_THRESHOLD) {
        await this.compactHistory(sessionId)
      }

      let result
      try {
        // MCP 서버 도구를 동적으로 도구 목록에 추가 — `mcp_{서버명}_{도구명}` 형식.
        const mcpTools = this.mcp.getCachedTools(sessionId).map((t) => t.schema)
        result = await this.llm.chat({
          priorityClass: 'interactive',
          projectId: session.projectId,
          messages: this.messages(history.slice().reverse()),
          tools: [...TOOL_SCHEMAS, ...mcpTools],
          // 프로젝트 설정의 모델 파라미터 전달 — params 객체로 묶어 전달.
          params: {
            ...(config.temperature != null ? { temperature: config.temperature } : {}),
            ...(config.maxTokens != null ? { max_tokens: config.maxTokens } : {}),
            ...(config.topP != null ? { top_p: config.topP } : {}),
            ...(config.topK != null ? { top_k: config.topK } : {}),
            ...(config.repetitionPenalty != null ? { repetition_penalty: config.repetitionPenalty } : {}),
            ...(config.effort != null ? { reasoning_effort: config.effort } : {}),
          },
        })
      } catch (error) {
        // 저하(NFR-4): 세션을 죽이지 않고 표시만 남긴다. 사용자 발언은 이미 저장돼 있다.
        const reason = LlmGateway.isBudgetExhausted(error)
          ? 'AI가 지금 바쁩니다'
          : 'AI가 응답하지 않았습니다'
        this.logger.warn(`코딩 세션 저하 — ${reason}: ${String(error)}`)
        await this.createTurn(session, {
          id: ulid(),
          sessionId,
          role: 'assistant',
          content: `${reason}. 잠시 후 다시 보내 주세요.`,
          degraded: true,
        })
        return
      }

      const call = result.toolCalls[0]

      // ── 출력 잘림 복구 (finish_reason: 'length') ──
      if (!call && result.finishReason === 'length') {
        // 응답이 잘렸다 — '이어서 작성해 주세요' 메시지를 추가하고 루프 계속.
        await this.createTurn(session, {
          id: ulid(),
          sessionId,
          role: 'assistant',
          content: result.content ?? '',
        })
        await this.createTurn(session, {
          id: ulid(),
          sessionId,
          role: 'user',
          content: '이어서 작성해 주세요.',
        })
        continue
      }

      if (!call) {
        await this.createTurn(session, {
          id: ulid(),
          sessionId,
          role: 'assistant',
          content: result.content ?? '',
        })
        return
      }

      const args = (call.arguments ?? {}) as Record<string, unknown>

      // ── exit_plan_mode 도구 — 플랜 승인 요청 (autoApproved와 무관하게 항상 승인) ──
      // AI가 마크다운 플랜을 작성해 사용자에게 제시. 승인 시 planMode → false.
      if (call.name === 'exit_plan_mode') {
        const plan = String(args.plan ?? '')
        await this.openPlanApproval(session, plan, actor)
        return
      }

      // ── enter_worktree / exit_worktree 도구 — 게이트 도구 ──
      // 워크트리 생성/종료는 파일 시스템 변경이므로 승인 필요.
      if (call.name === 'enter_worktree' || call.name === 'exit_worktree') {
        const needsSafety = call.name === 'exit_worktree' && args.action === 'discard'
        if (!session.autoApproved || needsSafety) {
          await this.openApproval(session, call.name, args, actor)
          return
        }
        await this.runTool(session, call.name, args)
        continue
      }

      // ── 플랜 모드 — PLAN_ALLOWED_TOOLS만 허용 ──
      if (session.planMode && !PLAN_ALLOWED_TOOLS.has(call.name) && !call.name.startsWith('mcp_')) {
        await this.createTurn(session, {
          id: ulid(),
          sessionId,
          role: 'assistant',
          content: `플랜 모드입니다. 읽기 도구만 사용할 수 있습니다. '${call.name}' 은(는) 사용할 수 없습니다. 파일을 읽고 구현 계획을 제시한 뒤 exit_plan_mode 도구로 계획을 제출해 주세요.`,
          degraded: true,
        })
        return
      }

      // ── 반복 가드 — 연속 3회 같은 도구 + 같은 인자 ──
      const sig = `${call.name}:${JSON.stringify(args)}`
      if (sig === lastCallSig) {
        repeatCount++
      } else {
        lastCallSig = sig
        repeatCount = 1
      }
      if (repeatCount >= REPEAT_LIMIT) {
        await this.createTurn(session, {
          id: ulid(),
          sessionId,
          role: 'assistant',
          content: `같은 도구(${call.name})를 같은 인자로 ${REPEAT_LIMIT}회 연속 호출했습니다. 진행이 막혔을 수 있습니다. 다른 접근을 시도하거나 목표를 더 구체적으로 알려 주세요.`,
          degraded: true,
        })
        return
      }

      // ── SafetyCheck (bypass-immune) ──
      // autoApproved가 true여도 위험 패턴이면 항상 승인 강제.
      // 일반 게이트 도구는 approvalMode에 따라 처리:
      //   off  — autoApproved와 무관하게 승인 생략 (SafetyCheck 위험만 강제)
      //   smart/manual — autoApproved 세션이면 승인 없이 직접 실행 (SafetyCheck 위험은 강제)
      // commandAllowlist에 등록된 명령은 자동 허용 (Hermes command_allowlist).
      const needsSafety = this.safetyCheck(call.name, args)
      const inAllowlist =
        call.name === 'run_command' &&
        config.commandAllowlist.includes(String(args.command ?? ''))
      const skipApproval = config.approvalMode === 'off' || session.autoApproved
      if (isGatedTool(call.name) && (!skipApproval || needsSafety) && !inAllowlist) {
        await this.openApproval(session, call.name, args, actor)
        return
      }

      await this.runTool(session, call.name, args)
    }

    // MAX_TOOL_STEPS 도달 — 강제 종료가 아닌 '계속' 안내.
    await this.createTurn(session, {
      id: ulid(),
      sessionId,
      role: 'assistant',
      content: `도구 호출이 ${MAX_TOOL_STEPS}회에 도달했습니다. 계속 진행하려면 '계속'이라고 보내 주세요.`,
      degraded: true,
    })
    } finally {
      // 중간 스티어링 — 루프 종료 시 pendingInput 큐 정리.
      this.pendingInputs.delete(sessionId)
    }
  }

  /* ── 컨텍스트 관리 2단계: Tool Result Clearing ─────────── */

  /**
   * 오래된 tool 턴의 결과를 '...[이전 도구 결과 생략]' 플레이스홀더로 교체.
   * 호출 기록(toolName, toolInput)은 유지한다 — 도구가 불렸다는 사실은 남긴다.
   * 최근 CLEAR_TOOL_THRESHOLD - 10 턴의 결과는 보존한다.
   */
  private async clearOldToolResults(sessionId: string): Promise<void> {
    const turns = await this.prisma.codingTurn.findMany({
      where: { sessionId, role: 'tool', state: { in: ['done', 'failed'] } },
      orderBy: { createdAt: 'asc' },
      // 오래된 순으로 정렬 후 앞쪽(오래된) 것만 교체.
    })
    // 최근 30턴의 결과는 보존, 그보다 오래된 tool 턴의 결과를 플레이스홀더로 교체.
    const preserveCount = 30
    if (turns.length <= preserveCount) return
    const toClear = turns.slice(0, turns.length - preserveCount)
    for (const t of toClear) {
      if (t.toolResult !== null) {
        await this.prisma.codingTurn.update({
          where: { id: t.id },
          data: { toolResult: '...[이전 도구 결과 생략]' as never },
        })
      }
    }
    this.logger.debug(`컨텍스트 정리: ${toClear.length}개 tool 턴 결과를 플레이스홀더로 교체 (세션 ${sessionId})`)
  }

  /* ── 컨텍스트 관리 3단계: Full Compaction ──────────────── */

  /**
   * 오래된 대화를 요약. 모델 호출 없이 — 첫 user 메시지 + 최근 COMPACT_KEEP_RECENT 턴만 유지.
   * 중간 턴들은 '이전 대화 요약' 플레이스홀더로 교체.
   */
  private async compactHistory(sessionId: string): Promise<void> {
    const allTurns = await this.prisma.codingTurn.findMany({
      where: { sessionId },
      orderBy: { createdAt: 'asc' },
    })
    if (allTurns.length <= COMPACT_THRESHOLD) return

    // 첫 user 메시지 찾기.
    const firstUserIdx = allTurns.findIndex((t) => t.role === 'user')
    if (firstUserIdx === -1) return
    const firstUser = allTurns[firstUserIdx]

    // 최근 COMPACT_KEEP_RECENT 턴.
    const recent = allTurns.slice(-COMPACT_KEEP_RECENT)

    // 요약 턴 생성 — 중간 대화를 압축.
    const compactTurnId = ulid()
    const summary = [
      '## 이전 대화 요약',
      '',
      `총 ${allTurns.length}턴의 대화가 있었습니다. 아래는 첫 요청과 최근 대화입니다.`,
      '',
      '### 첫 사용자 요청',
      firstUser.content.slice(0, 500),
      '',
      '### 최근 대화 흐름',
      ...recent.map(
        (t) =>
          `- [${t.role}] ${t.content.slice(0, 200)}${t.toolName ? ` (도구: ${t.toolName})` : ''}`,
      ),
    ].join('\n')

    // 중간 턴들을 삭제하고 요약 턴으로 대체.
    // 유지할 턴: 첫 user 턴, 요약 턴, 최근 COMPACT_KEEP_RECENT 턴.
    const keepIds = new Set([
      firstUser.id,
      ...recent.map((t) => t.id),
    ])
    // 요약 턴의 위치: 첫 user 턴 바로 다음.
    const toDelete = allTurns.filter((t, i) => {
      if (i === firstUserIdx) return false
      if (keepIds.has(t.id)) return false
      return true
    })

    // 중간 턴 삭제.
    for (const t of toDelete) {
      await this.prisma.codingTurn.delete({ where: { id: t.id } })
    }

    // 요약 턴 삽입.
    await this.prisma.codingTurn.create({
      data: {
        id: compactTurnId,
        sessionId,
        role: 'assistant',
        content: summary,
      },
    })

    this.logger.log(
      `컨텍스트 컴팩션: ${allTurns.length}턴 → ${1 + 1 + COMPACT_KEEP_RECENT}턴 (세션 ${sessionId})`,
    )
  }

  /* ── progress.md 자동 저장 ────────────────────────────── */

  /**
   * 매 루프 종료 후 진행 상황을 progress.md 파일에 저장.
   * 모델 호출 없이 — 코드로 조합. 목표, 할 일, 수정 파일, 최근 대화 흐름.
   * 샌드박스면 sandbox.writeFile, 브로커면 broker.writeFile.
   */
  private async saveProgress(sessionId: string): Promise<void> {
    const session = await this.prisma.codingSession.findUniqueOrThrow({ where: { id: sessionId } })
    const turns = await this.prisma.codingTurn.findMany({
      where: { sessionId },
      orderBy: { createdAt: 'desc' },
      take: 20,
    })

    // 수정된 파일 목록 수집 — edit_file 도구 호출에서 path 추출.
    const allToolTurns = await this.prisma.codingTurn.findMany({
      where: { sessionId, role: 'tool', toolName: 'edit_file', state: 'done' },
      orderBy: { createdAt: 'asc' },
    })
    const editedFiles = new Set<string>()
    for (const t of allToolTurns) {
      const input = t.toolInput as Record<string, unknown> | null
      if (input && typeof input.path === 'string') {
        editedFiles.add(input.path)
      }
    }

    // 최근 대화 흐름 — 최근 10턴.
    const recentFlow = turns
      .slice(0, 10)
      .reverse()
      .map((t) => {
        const role = t.role
        const content = (t.content ?? '').slice(0, 300)
        const tool = t.toolName ? ` [${t.toolName}]` : ''
        return `- **${role}**${tool}: ${content}`
      })
      .join('\n')

    // 첫 user 메시지를 목표로 간주.
    const firstUser = turns.find((t) => t.role === 'user')
    const goal = firstUser ? firstUser.content.slice(0, 500) : '(목표 없음)'

    const content = [
      '# 진행 상황',
      '',
      `> 자동 생성됨: ${new Date().toISOString()}`,
      `> 세션: ${session.title} (${sessionId})`,
      '',
      '## 목표',
      goal,
      '',
      '## 수정한 파일',
      editedFiles.size > 0 ? [...editedFiles].map((f) => `- ${f}`).join('\n') : '(수정한 파일 없음)',
      '',
      '## 최근 대화 흐름',
      recentFlow,
      '',
      '## 상태',
      `- 자동 승인: ${session.autoApproved ? '활성' : '비활성'}`,
      `- 플랜 모드: ${session.planMode ? '활성' : '비활성'}`,
      `- 총 턴 수: ${turns.length}+`,
    ].join('\n')

    // 저장 — 샌드박스 or 브로커.
    const useBroker = this.broker.isRegistered(sessionId)
    if (useBroker) {
      await this.broker.writeFile(sessionId, 'progress.md', content)
    } else {
      await this.sandbox.writeFile(sessionId, 'progress.md', content)
    }
  }

  /** 승인 대기 턴을 만들고 승인 요청을 연다. 실행은 승인 후에만 일어난다. */
  private async openApproval(
    session: { id: string; projectId: string; ownerId: string; ownerName: string; worktreeBranch: string | null },
    tool: string,
    args: Record<string, unknown>,
    actor: Principal,
  ): Promise<void> {
    // 편집이면 지금 파일 내용을 함께 담는다 — 승인 화면이 무엇이 바뀌는지 보여줘야 한다.
    let before: string | null = null
    if (tool === 'edit_file' && typeof args.path === 'string') {
      const useBroker = this.broker.isRegistered(session.id)
      before = useBroker
        ? await this.broker.readFile(session.id, args.path).then((r) => r.content).catch(() => null)
        : await this.sandbox.readFile(session.id, args.path).then((r) => r.content).catch(() => null)
    }

    const turnId = ulid()
    let label: string
    let actionType: string
    if (tool === 'edit_file') {
      label = `파일 편집 — ${String(args.path ?? '')}`
      actionType = 'code.edit_file'
    } else if (tool === 'run_command') {
      label = `명령 실행 — ${String(args.command ?? '')} ${(args.args as string[] | undefined)?.join(' ') ?? ''}`.trim()
      actionType = 'code.run_command'
    } else if (tool === 'enter_worktree') {
      label = `워크트리 진입 — agent/${String(args.branch ?? '')}`
      actionType = 'code.enter_worktree'
    } else if (tool === 'exit_worktree') {
      label = `워크트리 종료 — ${String(args.action ?? 'apply')}`
      actionType = 'code.exit_worktree'
    } else {
      label = tool
      actionType = 'code.run_command'
    }

    const request = await this.approvals.open({
      projectId: session.projectId,
      kind: 'gate_action',
      actionType: actionType as never,
      subjectType: 'coding_turn',
      subjectId: turnId,
      subjectLabel: label,
      requester: actor,
      requesterKind: 'agent',
    })

    await this.createTurn(session, {
      id: turnId,
      sessionId: session.id,
      role: 'tool',
      content: label,
      toolName: tool,
      toolInput: args as never,
      toolBefore: before,
      approvalRequestId: request.id,
      state: tool === 'exit_plan_mode' ? 'plan_pending' : 'awaiting_approval',
    })
  }

  /**
   * exit_plan_mode 승인 요청 — AI가 작성한 마크다운 플랜을 사용자에게 제시.
   * autoApproved와 무관하게 항상 승인 필요 (claude-code-im 기준).
   * 승인 시 planMode → false, 루프 재개.
   */
  private async openPlanApproval(
    session: { id: string; projectId: string; ownerId: string; ownerName: string; worktreeBranch: string | null },
    plan: string,
    actor: Principal,
  ): Promise<void> {
    const turnId = ulid()
    const label = `구현 계획 — ${plan.slice(0, 100)}`

    const request = await this.approvals.open({
      projectId: session.projectId,
      kind: 'gate_action',
      actionType: 'code.exit_plan_mode',
      subjectType: 'coding_turn',
      subjectId: turnId,
      subjectLabel: label,
      requester: actor,
      requesterKind: 'agent',
    })

    await this.createTurn(session, {
      id: turnId,
      sessionId: session.id,
      role: 'tool',
      content: plan,
      toolName: 'exit_plan_mode',
      toolInput: { plan } as never,
      approvalRequestId: request.id,
      state: 'plan_pending',
    })
  }

  /** exit_plan_mode 승인 후 — planMode를 false로 바꾸고 루프 재개. */
  private async applyPlanApproval(turnId: string, approverId: string): Promise<void> {
    void approverId
    const turn = await this.prisma.codingTurn.findUnique({ where: { id: turnId } })
    if (!turn || turn.state !== 'plan_pending') {
      throw new ForbiddenException('실행할 수 없는 상태입니다')
    }
    const session = await this.prisma.codingSession.findUniqueOrThrow({
      where: { id: turn.sessionId },
    })

    // 플랜 승인 — planMode를 false로 변경.
    await this.prisma.codingSession.update({
      where: { id: session.id },
      data: { planMode: false },
    })

    // 턴을 완료 상태로 변경.
    await this.prisma.codingTurn.update({
      where: { id: turnId },
      data: { state: 'done', toolResult: { approved: true } as never },
    })
    await this.sse.publish(session.ownerId, 'coding.turn.updated', {
      sessionId: session.id,
      turnId,
      state: 'done',
    })

    const actor: Principal = {
      id: session.ownerId,
      username: session.ownerId,
      name: session.ownerName,
      role: 'member',
    }
    await this.loop(session.id, actor)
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
    session: { id: string; projectId: string; ownerId: string; ownerName: string; worktreeBranch: string | null },
    tool: string,
    args: Record<string, unknown>,
    existing?: { turnId: string; approverId: string },
  ): Promise<void> {
    const useBroker = this.broker.isRegistered(session.id)
    let result: unknown
    let before: string | null = null
    let ok = true

    try {
      switch (tool) {
        case 'list_files':
          result = useBroker
            ? (await this.broker.tree(session.id)).tree
            : (await this.sandbox.tree(session.id)).tree
          break
        case 'read_file':
          result = useBroker
            ? await this.broker.readFile(session.id, String(args.path ?? ''))
            : await this.sandbox.readFile(session.id, String(args.path ?? ''))
          break
        case 'search_code': {
          // 별도 검색 엔진을 두지 않는다 — 작업공간은 작고, `grep` 이 결정적이다.
          if (useBroker) {
            result = await this.broker.search(session.id, String(args.query ?? ''))
          } else {
            const r = await this.sandbox.exec(session.id, 'grep', [
              '-rn',
              '--',
              String(args.query ?? ''),
              '.',
            ])
            result = { matches: r.stdout.split('\n').filter(Boolean).slice(0, 60) }
          }
          break
        }
        case 'edit_file': {
          const w = useBroker
            ? await this.broker.writeFile(
                session.id,
                String(args.path ?? ''),
                String(args.content ?? ''),
              )
            : await this.sandbox.writeFile(
                session.id,
                String(args.path ?? ''),
                String(args.content ?? ''),
              )
          before = w.before
          result = { path: w.path, created: w.created }
          break
        }
        case 'run_command':
          result = useBroker
            ? await this.broker.exec(
                session.id,
                String(args.command ?? ''),
                Array.isArray(args.args) ? args.args.map(String) : [],
              )
            : await this.sandbox.exec(
                session.id,
                String(args.command ?? ''),
                Array.isArray(args.args) ? args.args.map(String) : [],
              )
          break
        case 'git_status': {
          const r = useBroker
            ? await this.broker.exec(session.id, 'git', ['status', '--short'])
            : await this.sandbox.exec(session.id, 'git', ['status', '--short'])
          result = { status: r.stdout }
          break
        }
        case 'git_diff': {
          const staged = args.staged === true
          const r = useBroker
            ? await this.broker.exec(session.id, 'git', ['diff', ...(staged ? ['--cached'] : [])])
            : await this.sandbox.exec(session.id, 'git', ['diff', ...(staged ? ['--cached'] : [])])
          result = { diff: r.stdout }
          break
        }
        case 'git_log': {
          const count = Math.min(Number(args.count ?? 10), 50)
          const r = useBroker
            ? await this.broker.exec(session.id, 'git', ['log', '--oneline', `-${count}`])
            : await this.sandbox.exec(session.id, 'git', ['log', '--oneline', `-${count}`])
          result = { log: r.stdout }
          break
        }
        case 'enter_worktree': {
          const branch = String(args.branch ?? 'agent-session')
          const worktreePath = `.waggle/worktrees/${branch}`
          if (useBroker) {
            await this.broker.exec(session.id, 'git', ['worktree', 'add', '-b', `agent/${branch}`, worktreePath])
          } else {
            await this.sandbox.exec(session.id, 'git', ['worktree', 'add', '-b', `agent/${branch}`, worktreePath])
          }
          await this.prisma.codingSession.update({ where: { id: session.id }, data: { worktreeBranch: `agent/${branch}` } })
          result = { branch: `agent/${branch}`, path: worktreePath }
          break
        }
        case 'exit_worktree': {
          const action = String(args.action ?? 'keep')
          const wtBranch = session.worktreeBranch
          if (!wtBranch) {
            ok = false
            result = { error: '활성 워크트리가 없습니다.' }
            break
          }
          if (action === 'discard') {
            if (useBroker) await this.broker.exec(session.id, 'git', ['worktree', 'remove', '--force', `.waggle/worktrees/${wtBranch}`])
            else await this.sandbox.exec(session.id, 'git', ['worktree', 'remove', '--force', `.waggle/worktrees/${wtBranch}`])
          } else if (action === 'apply') {
            // 메인 브랜치에서 워크트리 변경사항을 패치로 적용
            if (useBroker) await this.broker.exec(session.id, 'git', ['merge', '--no-ff', wtBranch])
            else await this.sandbox.exec(session.id, 'git', ['merge', '--no-ff', wtBranch])
          }
          // keep이면 워크트리 유지, 세션에서만 분리
          await this.prisma.codingSession.update({ where: { id: session.id }, data: { worktreeBranch: null } })
          result = { action, branch: wtBranch }
          break
        }
        default:
          // MCP 도구 — `mcp_{서버명}_{도구명}` 형식. 외부 MCP 서버로 call_tool 요청.
          // MCP 도구는 읽기 도구로 간주 (승인 불필요). 단 sideEffect가 명시된 경우만 게이트.
          if (tool.startsWith('mcp_')) {
            result = await this.mcp.callTool(session.id, tool, args)
          } else {
            ok = false
            result = { error: `알 수 없는 도구입니다: ${tool}` }
          }
      }
    } catch (error) {
      ok = false
      result = { error: error instanceof Error ? error.message : String(error) }
    }

    if (existing) {
      const updated = await this.prisma.codingTurn.update({
        where: { id: existing.turnId },
        data: {
          toolResult: result as never,
          toolBefore: before ?? undefined,
          state: ok ? 'done' : 'failed',
        },
      })
      // 승인 대기 턴이 실행 완료/실패로 전이한 것을 클라이언트에 알린다.
      await this.sse.publish(session.ownerId, 'coding.turn.updated', {
        sessionId: session.id,
        turnId: updated.id,
        state: updated.state,
      })
    } else {
      await this.createTurn(session, {
        id: ulid(),
        sessionId: session.id,
        role: 'tool',
        content: tool,
        toolName: tool,
        toolInput: args as never,
        toolResult: result as never,
        state: ok ? 'done' : 'failed',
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

  /**
   * 저장된 턴을 모델이 이해하는 메시지 배열로 만든다.
   *
   * 컨텍스트 관리 1단계 (Budget Reduction) — 도구 결과를 TOOL_OUTPUT_BUDGET 자에서 절단.
   */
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
        // 1단계 Budget Reduction — 도구 결과를 TOOL_OUTPUT_BUDGET 자에서 절단.
        const resultStr = typeof t.toolResult === 'string' ? t.toolResult : JSON.stringify(t.toolResult)
        out.push({
          role: 'tool',
          tool_call_id: callId,
          name: String(t.toolName),
          content: resultStr.slice(0, TOOL_OUTPUT_BUDGET),
        })
      }
    }
    return out
  }
}

/* ═══ PREAMBLE — 더 풍부한 시스템 프롬프트 ═════════════════════
 * AGENTS.md 내용, 스킬 카탈로그, 환경 정보를 포함한다.
 * collectInitialContext()에서 읽은 AGENTS.md 내용은 별도 턴으로 기록되므로
 * 여기서는 정적 지시사항만 포함한다.
 */
const PREAMBLE = [
  '너는 Waggle 의 코딩 에이전트다. 사내 격리 작업공간에서 코드를 읽고 고친다.',
  'Claude Code / Codex 형 에이전트로서 자율적으로 도구를 호출하며 작업한다.',
  '',
  '## 환경',
  '- 작업공간은 샌드박스의 세션 디렉터리이거나 로컬 브로커를 통한 실제 프로젝트 디렉토리다.',
  '- 네트워크가 없는 격리 환경이다. 패키지를 새로 받을 수 없으니 있는 것으로 해결한다.',
  '- 사내 vLLM 위에서 동작한다. 외부 LLM API 경로는 없다.',
  '',
  '## 규칙',
  '- 파일을 고치기 전에 반드시 읽어라. 추측으로 덮어쓰지 않는다.',
  '- `edit_file` 과 `run_command` 는 사람의 승인을 받아야 실행된다. 승인 요청을 낸 뒤에는 기다린다.',
  '- `.git/`, `.claude/`, `.hermes/`, `.env` 경로는 쓰기 금지다. 보호 대상이다.',
  '- 위험 명령(rm -rf, sudo, fork bomb, curl|sh, dd, mkfs, 강제 push)은 자동 승인 세션에서도 항상 승인이 필요하다.',
  '- 같은 도구를 같은 인자로 3회 이상 반복 호출하지 않는다. 막혔으면 다른 접근을 시도한다.',
  '- `CONTEXT.md` 가 있으면 그 작업의 팀 문서 요약이다. 먼저 읽어라.',
  '- `AGENTS.md`, `CLAUDE.md` 가 있으면 프로젝트 지침이다. 따른다.',
  '- `progress.md` 에 진행 상황이 자동 기록된다. 참고할 수 있다.',
  '',
  '## 도구',
  '- `list_files` — 작업공간 파일 목록',
  '- `read_file` — 파일 읽기',
  '- `search_code` — 문자열 검색 (grep)',
  '- `edit_file` — 파일 쓰기 (승인 필요)',
  '- `run_command` — 명령 실행 (승인 필요)',
  '- `git_status` / `git_diff` / `git_log` — git 상태 확인',
  '- `exit_plan_mode` — 플랜 모드에서 구현 계횱을 마크다운으로 작성하여 사용자에게 제시 (항상 승인 필요)',
  '- `enter_worktree` — git 워크트리 생성 (agent/<branch> 브랜치, 승인 필요)',
  '- `exit_worktree` — 워크트리 종료 (apply/discard/keep, 승인 필요)',
  '- `mcp_*` — 외부 MCP 서버 도구',
  '',
  '## 플랜 모드',
  '- 플랜 모드일 때는 읽기 도구만 사용한다. edit_file, run_command, enter_worktree, exit_worktree는 거부된다.',
  '- 파일을 읽고 구현 계획을 마크다운으로 작성한 뒤 `exit_plan_mode` 도구로 사용자에게 제시한다.',
  '- 사용자가 계획을 승인하면 플랜 모드가 해제되고 구현을 시작한다.',
  '',
  '## 응답 스타일',
  '- 한국어 존댓말로 답한다. 무엇을 왜 바꾸는지 한두 문장으로 먼저 말한다.',
  '- 추측하지 않는다. 모르면 읽고 확인한다.',
  '- 한 번에 하나의 도구만 호출한다.',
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
      description: '파일을 쓴다(없으면 만든다). 사람의 승인 후 반영된다. .git/, .claude/, .env 경로는 보호 대상이다.',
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
      description: '작업공간에서 명령을 실행한다. 사람의 승인 후 실행된다. 위험 명령(rm -rf, sudo 등)은 자동 승인 세션에서도 승인이 필요하다.',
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
  {
    type: 'function',
    function: {
      name: 'git_status',
      description: 'git 작업 디렉토리의 변경 상태를 본다.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_diff',
      description: 'git 변경 사항을 줄 단위로 본다.',
      parameters: {
        type: 'object',
        properties: { staged: { type: 'boolean' } },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_log',
      description: '최근 커밋 이력을 본다.',
      parameters: {
        type: 'object',
        properties: { count: { type: 'number' } },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'exit_plan_mode',
      description: '플랜 모드에서 구현 계획을 마크다운으로 작성하여 사용자에게 제시한다. 사용자가 승인하면 플랜 모드가 해제되고 구현을 시작한다. autoApproved와 무관하게 항상 사용자 승인이 필요하다.',
      parameters: {
        type: 'object',
        properties: { plan: { type: 'string', description: '구현 계획 (마크다운)' } },
        required: ['plan'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'enter_worktree',
      description: 'git 저장소에서 새 브랜치(agent/<branch>)로 워크트리를 생성한다. 파일 작업이 격리된다.',
      parameters: {
        type: 'object',
        properties: { branch: { type: 'string', description: '워크트리 브랜치명 (agent/ 접두사 자동 추가)' } },
        required: ['branch'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'exit_worktree',
      description: '활성 워크트리를 종료한다. action: apply(메인 브랜치에 패치 적용), discard(변경 폐기), keep(워크트리 보존).',
      parameters: {
        type: 'object',
        properties: { action: { type: 'string', enum: ['apply', 'discard', 'keep'] } },
        required: ['action'],
      },
    },
  },
]
