import { Injectable } from '@nestjs/common'
import { ulid } from 'ulid'
import type { PriorityClass, VerifyRule } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { AgentRuntime } from '../agent-runtime/agent-runtime.module.js'
import { ToolRegistry } from '../agent-runtime/tool-registry.js'
import { LlmGateway } from '../llm-gateway/llm-gateway.module.js'
import { ApprovalService } from '../safety/approval.service.js'
import { SkillService } from '../skills/skill.service.js'

/**
 * 프리미티브 실행기 (AD-19).
 *
 * 실행은 `orchestration` 단독 소유이며 기능 모듈이 자체 다단계 조정을 구현하는 것을 금지한다.
 * 프리미티브는 **정확히 4종**이고 그 외 제어 구조는 선언 불가다.
 */
@Injectable()
export class StepExecutor {
  constructor(
    private readonly prisma: PrismaService,
    private readonly skills: SkillService,
    private readonly runtime: AgentRuntime,
    private readonly tools: ToolRegistry,
    private readonly approvals: ApprovalService,
  ) {}

  /**
   * 런 하나를 다음 대기 스텝까지 진행시킨다.
   *
   * 반환값이 `'yield'` 면 워커가 잡을 **재적재**해야 한다(예산 대기) —
   * 잡 안에서 블로킹하면 워커가 묶인다(AD-3).
   */
  async advance(runId: string): Promise<'progressed' | 'blocked' | 'finished' | 'yield'> {
    const run = await this.prisma.run.findUnique({
      where: { id: runId },
      include: { steps: { orderBy: { ordinal: 'asc' } } },
    })
    if (!run) return 'finished'

    // 취소 플래그는 스텝 경계마다 협조적으로 폴링한다(AD-18).
    if (run.cancelRequested) {
      await this.terminate(runId, 'cancelled', 'cancelled_by_user')
      return 'finished'
    }
    if (['done', 'failed', 'cancelled'].includes(run.state)) return 'finished'

    // 승인 대기 스텝이 하나라도 있으면 런은 완료될 수 없다 — 확정 액션이 아직 실행되지
    // 않았는데 `완료`로 표기하면 사용자가 승인한 일이 일어나지 않은 채 처리됨으로 내려간다.
    // 승인 대기 런은 **워커 슬롯을 점유하지 않는다**: 잡을 끝내고 런 상태로만 표현한다.
    if (run.steps.some((s) => s.state === 'awaiting_approval')) {
      if (run.state !== 'awaiting_approval') {
        await this.prisma.run.update({ where: { id: runId }, data: { state: 'awaiting_approval' } })
      }
      return 'blocked'
    }

    const next = run.steps.find((s) => s.state === 'pending' || s.state === 'running')
    if (!next) {
      await this.terminate(runId, 'done', 'completed')
      return 'finished'
    }

    const skill = this.skills.get(run.skillName)
    const declared = skill.steps.find((s) => next.stepKey.startsWith(s.id))

    await this.prisma.run.update({ where: { id: runId }, data: { state: 'running' } })
    await this.prisma.runStep.update({
      where: { id: next.id },
      data: { state: 'running', startedAt: new Date() },
    })

    try {
      switch (next.kind) {
        case 'step':
          return await this.runStep(run, next, skill, declared)
        case 'verify':
          return await this.runVerify(run, next, declared)
        case 'approval':
          return await this.runApproval(run, next, declared)
        case 'fanout':
          // fanout 노드 자신은 조정 지점이라 잡을 갖지 않는다 — 물질화 때 하위 스텝으로 펼쳐진다.
          await this.finishStep(next.id, 'done', null)
          return 'progressed'
        case 'input':
          return await this.runInput(run, next, skill, declared)
        default:
          throw new Error(`알 수 없는 스텝 종류입니다: ${next.kind}`)
      }
    } catch (error) {
      if (LlmGateway.isBudgetExhausted(error)) {
        // 예산 취득 실패 — 아직 LLM·도구를 호출하지 않아 재실행 비용이 0인 지점이다.
        await this.prisma.runStep.update({ where: { id: next.id }, data: { state: 'pending' } })
        await this.prisma.run.update({ where: { id: runId }, data: { state: 'queued' } })
        return 'yield'
      }
      // 진단 가능성이 없으면 운영에서 원인을 못 찾는다 — 스택까지 남긴다.
      console.error('[step-executor] 스텝 실패', next.kind, next.stepKey, error)
      const message = error instanceof Error ? `${error.message}\n${error.stack ?? ''}`.slice(0, 2000) : String(error)
      await this.finishStep(next.id, 'failed', null, message)
      await this.terminate(runId, 'failed', 'failed')
      return 'finished'
    }
  }

  private async runStep(
    run: { id: string; projectId: string; initiatorId: string; initiatorName: string; priorityClass: string; params: unknown },
    step: { id: string; stepKey: string; persona: string | null; allowedTools: string[] },
    skill: ReturnType<SkillService['get']>,
    declared: { id: string } | undefined,
  ): Promise<'progressed'> {
    const baseline = this.tools.baseline()
    const effective = this.tools.effectiveTools(
      step.allowedTools.length > 0 ? step.allowedTools : undefined,
      baseline,
    )

    const result = await this.runtime.run({
      systemPrompt: AgentRuntime.PLATFORM_PREAMBLE,
      persona: step.persona,
      task: this.skills.instructionFor(skill, declared?.id ?? step.stepKey),
      context: JSON.stringify(run.params ?? {}),
      allowedTools: effective,
      priorityClass: run.priorityClass as PriorityClass,
      ctx: {
        runId: run.id,
        stepId: step.id,
        projectId: run.projectId,
        initiatorId: run.initiatorId,
        initiatorName: run.initiatorName,
      },
    })

    if (result.awaitingApproval) {
      // 게이트 ask → 런이 `승인 대기` 로 전이하고 잡은 종료된다(워커 반환).
      await this.prisma.runStep.update({
        where: { id: step.id },
        data: { state: 'awaiting_approval' },
      })
      await this.prisma.run.update({ where: { id: run.id }, data: { state: 'awaiting_approval' } })
      return 'progressed'
    }

    await this.finishStep(step.id, 'done', {
      content: result.content,
      toolResults: result.toolResults,
    })
    return 'progressed'
  }

  /**
   * `verify` — **결정적 평가만** 허용한다.
   * LLM 판정이 필요하면 그것은 판정 페르소나를 가진 `kind: step` 이지 verify 가 아니다.
   */
  private async runVerify(
    run: { id: string },
    step: { id: string; stepKey: string },
    declared: { rules?: string[]; on_fail?: string; retry_limit?: number; on_exhausted?: string } | undefined,
  ): Promise<'progressed' | 'finished'> {
    const prior = await this.prisma.runStep.findMany({
      where: { runId: run.id, state: 'done' },
      orderBy: { ordinal: 'desc' },
      take: 5,
    })
    const outputs = prior.map((p) => p.output as { content?: string; toolResults?: unknown[] } | null)

    const failures: string[] = []
    for (const rule of (declared?.rules ?? []) as VerifyRule[]) {
      if (!this.evaluate(rule, outputs)) failures.push(rule)
    }

    if (failures.length === 0) {
      await this.finishStep(step.id, 'done', { passed: declared?.rules ?? [] })
      return 'progressed'
    }

    const limit = declared?.retry_limit ?? 0
    const attempt = (await this.prisma.runStep.findUnique({ where: { id: step.id } }))?.attempt ?? 1

    if (declared?.on_fail === 'retry_previous' && attempt <= limit) {
      // 직전 산출 스텝의 재실행을 의미한다.
      const previous = prior[0]
      if (previous) {
        await this.prisma.runStep.update({
          where: { id: previous.id },
          data: { state: 'pending', attempt: { increment: 1 } },
        })
      }
      await this.prisma.runStep.update({
        where: { id: step.id },
        data: { state: 'pending', attempt: { increment: 1 } },
      })
      return 'progressed'
    }

    if (declared?.on_exhausted === 'accept_partial') {
      // 부분 결과를 수용하되 **산출물에 결손 표기를 강제한다**(AD-18).
      await this.finishStep(step.id, 'done', { partial: true, failed: failures })
      return 'progressed'
    }

    await this.finishStep(step.id, 'failed', { failed: failures }, `검증 실패: ${failures.join(', ')}`)
    // 소진 종결은 `verify_exhausted` — **재시도 버튼이 렌더되지 않는다**.
    await this.terminate(run.id, 'failed', 'verify_exhausted')
    return 'finished'
  }

  private evaluate(rule: VerifyRule, outputs: Array<{ content?: string; toolResults?: unknown[] } | null>): boolean {
    switch (rule) {
      case 'output_not_empty':
        return outputs.some((o) => (o?.content ?? '').trim().length > 0 || (o?.toolResults?.length ?? 0) > 0)
      case 'no_duplicate_titles': {
        const titles = outputs.flatMap((o) =>
          (o?.toolResults ?? []).map((t) => JSON.stringify(t).slice(0, 80)),
        )
        return new Set(titles).size === titles.length
      }
      case 'every_draft_has_provenance': {
        // 도구 스키마가 `provenance` 를 필수(minItems 1)로 강제하므로(AD-14), **성공한**
        // 도구 호출은 이미 근거를 가진 것이다.
        //
        // 실패한 호출을 전부 근거 누락으로 뭉개면 안 된다 — 스텝 스코프 밖 도구를
        // 거부한 것(정상 동작)까지 "근거 없음"이 되어 진짜 원인을 가린다.
        // 여기서 잡아야 하는 것은 **스키마 검증 실패**뿐이다.
        const results = outputs.flatMap(
          (o) => (o?.toolResults as Array<{ ok: boolean; detail: string }> | undefined) ?? [],
        )
        const schemaViolation = results.some(
          (r) => !r.ok && r.detail.includes('인자가 스키마에 맞지 않습니다'),
        )
        return !schemaViolation
      }
      default:
        return false
    }
  }

  /** `approval` — 게이트 ask 로 표현되어 런이 `승인 대기` 로 전이한다. 잡은 없다. */
  private async runApproval(
    run: { id: string; projectId: string; initiatorId: string; initiatorName: string; initiatorRole?: string; skillName?: string },
    step: { id: string; stepKey: string },
    declared: { action?: string } | undefined,
  ): Promise<'progressed'> {
    const tool = declared?.action ? this.tools.get(declared.action) : undefined
    if (!tool || tool.gateClass !== 'mutating' || tool.sideEffect !== 'final') {
      throw new Error(
        `approval.action 은 mutating + final 로 등록된 도구여야 합니다: ${declared?.action}`,
      )
    }

    const request = await this.approvals.open({
      projectId: run.projectId,
      kind: 'gate_action',
      actionType: tool.actionType,
      subjectType: 'work_item',
      subjectId: run.id,
      subjectLabel: `런 산출물 확정 — ${step.stepKey}`,
      requester: {
        id: run.initiatorId,
        username: run.initiatorId,
        name: run.initiatorName,
        role: 'member',
      },
      requesterKind: 'agent',
    })

    await this.prisma.runStep.update({
      where: { id: step.id },
      data: { state: 'awaiting_approval', approvalRequestId: request.id },
    })
    await this.prisma.run.update({ where: { id: run.id }, data: { state: 'awaiting_approval' } })
    return 'progressed'
  }

  /**
   * `input` (AD-23) — 백그라운드 런이 사람에게 질문한다.
   *
   * 질문은 APPROVAL_REQUEST kind=question 으로 노티 수신함에 도착한다(FR-17).
   * 런은 `승인 대기`로 전이해 워커 슬롯을 점유하지 않는다(AD-18).
   * 응답은 선언된 schema 로 검증되고 통과분만 RUN_STEP 산출물로 확정된다.
   */
  private async runInput(
    run: { id: string; projectId: string; initiatorId: string; initiatorName: string },
    step: { id: string; stepKey: string },
    _skill: ReturnType<SkillService['get']>,
    declared: { prompt?: string; schema?: string } | undefined,
  ): Promise<'progressed'> {
    // 이미 질문이 열려 있으면(재시도 시) 기존 요청을 재사용한다 — 다시 묻지 않는다(AD-18).
    const existing = await this.prisma.runStep.findUnique({ where: { id: step.id } })
    if (existing?.approvalRequestId) {
      const req = await this.prisma.approvalRequest.findUnique({
        where: { id: existing.approvalRequestId },
      })
      if (req?.state === 'pending') {
        // 아직 응답 대기 중 — 승인 대기로 전이한다.
        await this.prisma.runStep.update({
          where: { id: step.id },
          data: { state: 'awaiting_approval' },
        })
        await this.prisma.run.update({ where: { id: run.id }, data: { state: 'awaiting_approval' } })
        return 'progressed'
      }
      // 응답이 도착한 경우 — schema 검증 후 산출물로 확정한다.
      if (req?.state === 'approved' && req.responsePayload) {
        await this.finishStep(step.id, 'done', {
          response: req.responsePayload,
          prompt: declared?.prompt,
          schema: declared?.schema,
        })
        return 'progressed'
      }
      // 반려·void — 런 종결. 재시도 버튼은 failed 에만 렌더된다.
      if (req?.state === 'rejected' || req?.state === 'void') {
        await this.finishStep(
          step.id,
          'failed',
          null,
          `input 스텝 응답이 ${req.state === 'void' ? '만료' : '반려'}되었습니다`,
        )
        await this.terminate(run.id, 'failed', req.state === 'void' ? 'expired' : 'rejected')
        return 'progressed'
      }
    }

    // 새 질문 생성 — prompt 보간은 params·직전 스텝 output으로 폐쇄(M-1).
    const prompt = declared?.prompt ?? step.stepKey
    const request = await this.approvals.open({
      projectId: run.projectId,
      kind: 'question',
      actionType: 'run.input' as never,
      subjectType: 'run_step',
      subjectId: step.id,
      subjectLabel: `스킬 질문 — ${step.stepKey}`,
      requester: {
        id: run.initiatorId,
        username: run.initiatorId,
        name: run.initiatorName,
        role: 'member',
      },
      requesterKind: 'agent',
      prompt,
      responseSchema: declared?.schema ?? undefined,
    })

    await this.prisma.runStep.update({
      where: { id: step.id },
      data: { state: 'awaiting_approval', approvalRequestId: request.id },
    })
    await this.prisma.run.update({ where: { id: run.id }, data: { state: 'awaiting_approval' } })
    return 'progressed'
  }

  private async finishStep(
    stepId: string,
    state: 'done' | 'failed',
    output: unknown,
    error?: string,
  ): Promise<void> {
    const step = await this.prisma.runStep.findUnique({ where: { id: stepId } })
    await this.prisma.$transaction(async (tx) => {
      await tx.runStep.update({
        where: { id: stepId },
        data: { state, output: output as never, error: error ?? null, finishedAt: new Date() },
      })
      // 실패 시도는 이력으로 보존한다 — 최신 시도가 정본(upsert)이다(AD-18).
      await tx.runStepAttempt.upsert({
        where: { stepId_attempt: { stepId, attempt: step?.attempt ?? 1 } },
        create: {
          id: ulid(),
          stepId,
          attempt: step?.attempt ?? 1,
          state,
          error: error ?? null,
          output: output as never,
          endedAt: new Date(),
        },
        update: { state, error: error ?? null, output: output as never, endedAt: new Date() },
      })
    })
  }

  private async terminate(
    runId: string,
    state: 'done' | 'failed' | 'cancelled',
    reason: string,
  ): Promise<void> {
    await this.prisma.run.update({
      where: { id: runId },
      data: { state, terminalReason: reason },
    })
    if (state === 'cancelled') {
      // 취소 전파: 하위 런 + 미해소 승인 요청(void).
      await this.prisma.run.updateMany({
        where: { parentRunId: runId, state: { notIn: ['done', 'failed', 'cancelled'] } },
        data: { state: 'cancelled', terminalReason: 'cancelled_by_parent' },
      })
      const steps = await this.prisma.runStep.findMany({
        where: { runId, approvalRequestId: { not: null } },
      })
      for (const s of steps) {
        if (!s.approvalRequestId) continue
        await this.prisma.approvalRequest.updateMany({
          where: { id: s.approvalRequestId, state: 'pending' },
          // void 는 `approval_request.resolved` 의 한 종류다 — 노티가 처리됨으로 내려가고
          // 승인·반려 액션이 렌더되지 않는다(AD-6).
          data: { state: 'void', voidReason: 'run_terminated', resolvedAt: new Date() },
        })
      }
      await this.prisma.runStep.updateMany({
        where: { runId, state: { in: ['pending', 'running', 'awaiting_approval'] } },
        data: { state: 'skipped', finishedAt: new Date() },
      })
    }
  }
}
