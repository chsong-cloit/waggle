import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common'
import { ulid } from 'ulid'
import type { CodeArtifact, Principal, SandboxPolicy } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { LlmGateway } from '../llm-gateway/llm-gateway.module.js'
import { SandboxClient } from '../sandbox/sandbox.module.js'
import { ApprovalService } from '../safety/approval.service.js'
import { AuditService } from '../safety/audit.service.js'
import { ConfirmRegistry } from '../safety/confirm-registry.js'

/** LLM 이 없을 때 쓰는 계획. 요청을 그대로 실행하지 않고 **사람이 코드를 채우게** 한다. */
const FALLBACK_PLAN =
  'AI 계획 생성이 불가능한 상태입니다. 아래 코드는 뼈대이며, 승인 전에 직접 수정해 주세요.'

const FALLBACK_CODE = `# AI 계획 생성 실패 — 실행할 코드를 직접 작성해 주세요.
# 이 상태로 승인하면 아무 일도 하지 않습니다.
print("실행할 코드가 비어 있습니다")
`

/**
 * 코드인터프리터 (FR-19, AD-13).
 *
 * 실행에 이르는 경로는 **하나뿐**이다:
 *   계획 생성(`plan`) → 승인 요청 → 사람이 승인 → ConfirmRegistry → 샌드박스.
 *
 * 이 서비스에는 계획 없이 코드를 실행하는 공개 메서드가 없다. `execute` 는 private 이고
 * 호출자는 등록된 확정 핸들러 하나뿐이다 — 문서 승격(AD-8)과 같은 형태다.
 * `code.execute` 는 우회 불가 액션이라 어떤 정책 설정으로도 자동 허용되지 않는다.
 */
@Injectable()
export class CodeInterpreterService implements OnModuleInit {
  private readonly logger = new Logger(CodeInterpreterService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmGateway,
    private readonly sandbox: SandboxClient,
    private readonly approvals: ApprovalService,
    private readonly audit: AuditService,
    private readonly confirm: ConfirmRegistry,
  ) {}

  onModuleInit(): void {
    this.confirm.register('code.execute', async (ctx) => {
      await this.execute(ctx.subjectId, ctx.approverId, ctx.approverName)
    })
  }

  policy(): SandboxPolicy {
    return this.sandbox.policy()
  }

  /**
   * 계획 생성 — **실행하지 않는다.**
   *
   * LLM 이 죽어 있어도 계획 행은 만들어진다. 그래야 사용자가 코드를 직접 채워 승인하는
   * 경로가 남는다: 코드인터프리터 전체가 AI 가용성에 묶이면 "AI 없이 쓸 수 있는 것"이 아니다.
   */
  async plan(sessionId: string, request: string, actor: Principal) {
    const session = await this.prisma.chatSession.findUnique({ where: { id: sessionId } })
    if (!session) throw new NotFoundException('세션을 찾을 수 없습니다')
    if (session.ownerId !== actor.id) throw new ForbiddenException('내 세션이 아닙니다')

    // 개인 대화에는 코드 실행이 없다. `code.execute` 는 우회 불가 액션이라 승인 요청과
    // 감사가 **프로젝트에 귀속**되어야 하는데(AD-13·AD-7), 개인 대화에는 귀속시킬
    // 프로젝트가 없다. 권한 검사를 건너뛰는 실행 경로를 만드는 대신 기능을 닫는다.
    if (session.scope !== 'team' || !session.projectId) {
      throw new BadRequestException(
        '개인 대화에서는 코드 실행을 쓸 수 없습니다 — 프로젝트 작업실에서 실행하세요',
      )
    }
    const projectId = session.projectId

    let plan = FALLBACK_PLAN
    let code = FALLBACK_CODE
    try {
      const drafted = await this.draft(request, projectId)
      plan = drafted.plan
      code = drafted.code
    } catch (error) {
      this.logger.warn(`계획 생성 저하 — ${String(error)}`)
    }

    const execution = await this.prisma.codeExecution.create({
      data: {
        id: ulid(),
        sessionId,
        projectId,
        requestedBy: actor.id,
        plan,
        code,
        state: 'planned',
      },
    })

    // 승인 요청은 계획과 **함께** 열린다. 계획만 만들고 승인 요청을 나중에 열면
    // "계획은 있는데 아무도 모르는" 상태가 생기고, 그 틈에서 실행 경로가 갈라진다.
    const approval = await this.approvals.open({
      projectId,
      kind: 'gate_action',
      actionType: 'code.execute',
      subjectType: 'code_execution',
      subjectId: execution.id,
      subjectLabel: `코드 실행 — ${request.slice(0, 60)}`,
      requester: actor,
      requesterKind: 'human',
    })

    return this.prisma.codeExecution.update({
      where: { id: execution.id },
      data: { approvalRequestId: approval.id },
    })
  }

  async list(sessionId: string, viewer: Principal) {
    const session = await this.prisma.chatSession.findUnique({ where: { id: sessionId } })
    if (!session) throw new NotFoundException('세션을 찾을 수 없습니다')
    if (session.ownerId !== viewer.id) throw new ForbiddenException('내 세션이 아닙니다')
    return this.prisma.codeExecution.findMany({ where: { sessionId }, orderBy: { createdAt: 'asc' } })
  }

  /** 승인 전 코드 수정 — 계획 상태에서만 가능하다. */
  async amend(executionId: string, code: string, actor: Principal) {
    const execution = await this.prisma.codeExecution.findUnique({ where: { id: executionId } })
    if (!execution) throw new NotFoundException('실행을 찾을 수 없습니다')
    if (execution.requestedBy !== actor.id) throw new ForbiddenException('요청자만 수정할 수 있습니다')
    if (execution.state !== 'planned') {
      throw new ForbiddenException('승인 전 계획만 수정할 수 있습니다')
    }
    return this.prisma.codeExecution.update({ where: { id: executionId }, data: { code } })
  }

  /**
   * 실행 — **승인 후 ConfirmRegistry 를 통해서만 도달한다.**
   *
   * private 이므로 컨트롤러에서 부를 수 없고, 승인 반려된 계획은 `discarded` 로 남아
   * 실행 경로에 다시 오르지 않는다.
   */
  private async execute(executionId: string, approverId: string, approverName: string): Promise<void> {
    const execution = await this.prisma.codeExecution.findUnique({ where: { id: executionId } })
    if (!execution) throw new NotFoundException('실행을 찾을 수 없습니다')
    if (execution.state !== 'planned') {
      // 같은 승인이 두 번 확정되는 경로를 막는다 — 재실행은 새 계획을 통해서만.
      throw new ForbiddenException(`실행할 수 없는 상태입니다: ${execution.state}`)
    }

    await this.prisma.codeExecution.update({
      where: { id: executionId },
      data: { state: 'running', startedAt: new Date() },
    })

    try {
      const result = await this.sandbox.execute(execution.code)
      const ok = result.exitCode === 0 && !result.timedOut
      await this.prisma.$transaction(async (tx) => {
        await tx.codeExecution.update({
          where: { id: executionId },
          data: {
            state: ok ? 'succeeded' : 'failed',
            stdout: result.stdout,
            stderr: result.stderr,
            exitCode: result.exitCode,
            // 실패·타임아웃 실행의 산출물은 버린다(AD-13) — 부분 결과를 남기면
            // "취소는 파괴적이지 않다"가 성립하지 않는다.
            artifacts: (ok ? result.artifacts : []) as never,
            durationMs: result.durationMs,
            error: ok ? null : result.timedOut ? '실행 시간 상한 초과' : `종료 코드 ${result.exitCode}`,
            finishedAt: new Date(),
          },
        })
        await this.audit.record(tx, {
          projectId: execution.projectId,
          actorKind: 'human',
          actorUserId: execution.requestedBy,
          actorLabel: approverName,
          action: `샌드박스 코드 실행 — ${ok ? '성공' : '실패'} (${result.durationMs}ms)`,
          actionType: 'code.execute',
          decision: 'allow',
          subjectType: 'code_execution',
          subjectId: executionId,
          evidence: {
            approverId,
            exitCode: result.exitCode,
            timedOut: result.timedOut,
            artifacts: (ok ? result.artifacts : []).map((a: CodeArtifact) => a.name),
            policy: this.sandbox.policy(),
          },
        })
      })
    } catch (error) {
      // 샌드박스 자체가 죽은 경우 — 승인은 이미 났으므로 실패를 명시적으로 남긴다.
      await this.prisma.codeExecution.update({
        where: { id: executionId },
        data: { state: 'failed', error: String(error), finishedAt: new Date() },
      })
      throw error
    }
  }

  /** 계획 초안 생성. 코드 펜스를 벗겨 실행 가능한 본문만 남긴다. */
  private async draft(request: string, projectId: string): Promise<{ plan: string; code: string }> {
    const result = await this.llm.chat({
      priorityClass: 'interactive',
      projectId,
      messages: [
        {
          role: 'system',
          content:
            '너는 데이터 분석 코드를 작성한다. 네트워크는 차단되어 있고 파일은 현재 디렉터리에만 쓸 수 있다. ' +
            'pandas·matplotlib 를 쓸 수 있다. 표는 CSV, 차트는 PNG 로 현재 디렉터리에 저장한다. ' +
            '먼저 무엇을 할지 한국어 존댓말 3문장 이내로 설명하고, 이어서 ```python 코드 블록```을 하나만 낸다.',
        },
        { role: 'user', content: request },
      ],
    })
    const text = result.content ?? ''
    const fence = /```(?:python)?\s*\n([\s\S]*?)```/.exec(text)
    const code = fence ? fence[1].trim() : ''
    const plan = text.replace(/```[\s\S]*?```/g, '').trim()
    if (!code) throw new Error('코드 블록이 없습니다')
    return { plan: plan || '(계획 설명 없음)', code }
  }
}
