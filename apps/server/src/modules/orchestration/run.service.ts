import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { ulid } from 'ulid'
import type { Principal, StartRun } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { EventBus } from '../../events/event-bus.js'
import { AuditService } from '../safety/audit.service.js'
import { ProjectService } from '../work-graph/project.service.js'
import { SkillService, type SkillStep } from '../skills/skill.service.js'

/**
 * 런 수명주기 (AD-18).
 *
 * 기능 모듈은 `startRun` 만 호출하고 그 밖의 AI 실행 경로는 없다. 스텝 트리는 런 시작 시
 * 물질화되며, `over: params.*` 인 팬아웃은 시작 시점에 폭이 확정된다.
 *
 * **런 시작 시 스킬 스냅샷 해시가 핀된다** — 실행 중 재승인이 일어나도 지시가 바뀌지 않는다.
 */
@Injectable()
export class RunService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly skills: SkillService,
    private readonly projects: ProjectService,
    private readonly audit: AuditService,
    private readonly bus: EventBus,
  ) {}

  async start(input: StartRun, actor: Principal, kind: 'personal' | 'team' = 'team') {
    await this.projects.assertMember(input.projectId, actor.id)
    const skill = this.skills.get(input.skillName)

    // params 검증 — compileParams() 로 만든 zod 스키마로 사용자 입력을 검증한다(설계 §1.3).
    const validatedParams = this.skills.validateParams(input.skillName, input.params)

    // `skill: <name>` 참조 전개 — 런 시작 **전**에 수행한다(AD-17).
    // 전개 후 트리에 input 이 팬아웃 하위에 있으면 거부한다(AD-23).
    const expandedSteps = this.skills.expandSkillRefs(skill)

    const runId = ulid()
    const steps = this.materialize(expandedSteps, validatedParams)

    const run = await this.prisma.$transaction(async (tx) => {
      const created = await tx.run.create({
        data: {
          id: runId,
          projectId: input.projectId,
          kind,
          originKind: input.originKind,
          originId: input.originId ?? null,
          skillName: skill.name,
          // 실행 중 재승인이 지시를 바꾸지 않도록 시작 시점 스냅샷을 핀한다(AD-17).
          pinnedSkillHash: skill.contentHash,
          state: 'queued',
          initiatorId: actor.id,
          initiatorName: actor.name,
          initiatorRole: actor.role,
          priorityClass: skill.priorityClass,
          params: validatedParams as never,
          steps: {
            create: steps.map((s, i) => ({
              id: ulid(),
              ordinal: i,
              stepKey: s.key,
              kind: s.kind,
              // approval 이후의 스텝은 **항상 background** 다 —
              // 승인 시점에 클라이언트 연결이 보장되지 않는다(AD-18).
              mode: s.mode,
              persona: s.persona ?? null,
              allowedTools: s.allowedTools,
              state: 'pending',
            })),
          },
        },
        include: { steps: { orderBy: { ordinal: 'asc' } } },
      })

      await this.audit.record(tx, {
        projectId: input.projectId,
        actorKind: 'human',
        actorUserId: actor.id,
        actorLabel: actor.name,
        action: `런 시작 — ${skill.name}`,
        subjectType: null,
        subjectId: null,
        evidence: {
          runId,
          skill: skill.name,
          // "어느 스킬 어느 판으로 만들었나"가 재구성 가능해야 한다(NFR-5).
          skillHash: skill.contentHash,
          steps: steps.length,
          params: validatedParams,
        },
      })
      return created
    })

    await this.bus.emit({
      name: 'doc.created', // 런 전용 이벤트는 후속 — 지금은 잡 큐가 직접 소비한다
      at: new Date(),
      projectId: input.projectId,
      payload: { runId },
    })

    return run
  }

  /**
   * 스텝 트리 물질화.
   *
   * `over: params.*` 는 시작 시 폭이 확정된다. `over: steps.<id>.output.*` 는 **부분 물질화**로
   * 선행 스텝 종료 시점에 확정되는데, 여기서는 전자만 구현했다(후자는 실행기에서 확장).
   */
  private materialize(declared: SkillStep[], params: Record<string, unknown>) {
    const out: Array<{
      key: string
      kind: SkillStep['kind']
      mode: 'interactive' | 'background'
      persona?: string
      allowedTools: string[]
    }> = []

    let seenApproval = false

    for (const step of declared) {
      if (step.kind === 'fanout') {
        const values = this.resolveOver(step.over ?? '', params)
        if (values.length === 0) {
          throw new ForbiddenException(`팬아웃 정의역이 비어 있습니다: ${step.over}`)
        }
        // 유효 병렬도 = min(선언 폭, 설정 상한 8, 잔여 예산). 상한 초과는 **즉시 실패**다 —
        // 조용한 절단·자동 배치 분할은 금지다(AD-19).
        if (values.length > 8) {
          throw new ForbiddenException(
            `팬아웃 폭 ${values.length} 이 상한 8 을 넘습니다 — 상한 내로 줄이는 선행 스텝을 선언하세요`,
          )
        }
        for (const value of values) {
          out.push({
            key: `${step.id}:${String(value)}`,
            kind: 'step',
            mode: seenApproval ? 'background' : 'background',
            persona: (step.persona ?? '').replace(`{${step.as ?? 'item'}}`, String(value)),
            allowedTools: step.allowed_tools ?? [],
          })
        }
        continue
      }

      out.push({
        key: step.id,
        kind: step.kind,
        mode: 'background',
        persona: step.persona,
        allowedTools: step.allowed_tools ?? [],
      })
      if (step.kind === 'approval') seenApproval = true
    }

    return out
  }

  private resolveOver(over: string, params: Record<string, unknown>): unknown[] {
    if (over.startsWith('params.')) {
      const value = params[over.slice('params.'.length)]
      return Array.isArray(value) ? value : []
    }
    return []
  }

  /* ── 조회 ────────────────────────────────────────────── */

  /** 잡 센터는 **루트 런만** 나열한다 — 하위 런은 런 상세의 트리 뷰에서 펼친다(AD-18). */
  async list(projectId: string, viewer: Principal) {
    await this.projects.assertMember(projectId, viewer.id)
    const runs = await this.prisma.run.findMany({
      where: {
        projectId,
        parentRunId: null,
        // 조회 범위는 본인 런 + 관리 권한자 전체.
        ...(viewer.role === 'admin' ? {} : { initiatorId: viewer.id }),
      },
      orderBy: { createdAt: 'desc' },
      include: { steps: true },
      take: 100,
    })
    return runs.map((r) => ({
      ...r,
      steps: undefined,
      stepCount: r.steps.length,
      doneSteps: r.steps.filter((s) => s.state === 'done').length,
    }))
  }

  async get(runId: string, viewer: Principal) {
    const run = await this.prisma.run.findUnique({
      where: { id: runId },
      include: { steps: { orderBy: { ordinal: 'asc' } }, subRuns: true },
    })
    if (!run) throw new NotFoundException('런을 찾을 수 없습니다')
    await this.projects.assertMember(run.projectId, viewer.id)
    return run
  }

  /**
   * 취소.
   *
   * 정본은 **DB 의 취소 플래그**이고 워커는 스텝·도구 경계마다 협조적으로 폴링한다 —
   * 하위 런이 다른 워커에 분산되므로 프로세스 내 AbortController 만으로는 불충분하다.
   * 그래서 "즉시 취소"는 낙관적 표기이며 다음 경계까지의 지연을 가진다(AD-18).
   */
  async cancel(runId: string, actor: Principal) {
    const run = await this.get(runId, actor)
    if (['done', 'failed', 'cancelled'].includes(run.state)) {
      return run
    }
    if (run.initiatorId !== actor.id && actor.role !== 'admin') {
      throw new ForbiddenException('본인이 시작한 런만 취소할 수 있습니다')
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.run.updateMany({
        where: { OR: [{ id: runId }, { parentRunId: runId }] },
        data: { cancelRequested: true },
      })
      await this.audit.record(tx, {
        projectId: run.projectId,
        actorKind: 'human',
        actorUserId: actor.id,
        actorLabel: actor.name,
        action: `런 취소 요청 — ${run.skillName}`,
        evidence: { runId },
      })
    })
    return this.get(runId, actor)
  }

  /** 재시도는 실패 스텝부터 **같은 런에서** 재개한다. `failed` 에만 허용된다(AD-18). */
  async retry(runId: string, actor: Principal) {
    const run = await this.get(runId, actor)
    if (run.terminalReason !== 'failed') {
      throw new ForbiddenException(
        `재시도는 실패한 런에만 가능합니다 (현재 종결 사유: ${run.terminalReason ?? '없음'})`,
      )
    }

    const failed = run.steps.filter((s) => s.state === 'failed')
    for (const step of failed) {
      // sideEffect: final 의 의도 기록이 있는 스텝은 **자동 재실행 대상에서 제외**된다 —
      // 외부에 이미 영향이 나갔을 수 있으므로 사람이 확인하고 명시적으로 재실행해야 한다.
      if (step.intentRecordedAt) {
        throw new ForbiddenException(
          `스텝 ${step.stepKey} 은 확정 액션 의도 기록이 있어 자동 재실행할 수 없습니다`,
        )
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.runStep.updateMany({
        where: { runId, state: 'failed' },
        data: { state: 'pending', error: null, attempt: { increment: 1 } },
      })
      await tx.run.update({
        where: { id: runId },
        data: { state: 'queued', terminalReason: null, cancelRequested: false },
      })
    })
    return this.get(runId, actor)
  }
}
