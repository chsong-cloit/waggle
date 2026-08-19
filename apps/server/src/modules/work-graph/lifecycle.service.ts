import { BadRequestException, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common'
import { ulid } from 'ulid'
import {
  DodCriterion,
  type DodCheck,
  type Principal,
  type RecordSignal,
  type TransitionSuggestion,
  type WorkItemStatus,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { EventBus, type DomainEventEnvelope } from '../../events/event-bus.js'
import { LlmGateway } from '../llm-gateway/llm-gateway.module.js'
import { ProjectService } from './project.service.js'
import { WorkflowService } from './workflow.service.js'
import { WorkItemService } from './work-item.service.js'

/** 스토리 본문의 수용 기준 — `- [ ]` 또는 불릿 목록. bundle.service 와 같은 규칙. */
const ACCEPTANCE = /^\s*[-*]\s+(?:\[[ xX]\]\s*)?(.+)$/gm

const DOD_SYSTEM_PROMPT = [
  '너는 DoD(완료 정의) 검증기다. 스토리의 수용 기준 각각을 제공된 근거에 대조해 판정한다.',
  '아래 JSON 배열 하나만 출력한다(설명·코드펜스 없이):',
  '[{ "criterion": string, "verdict": "pass"|"insufficient"|"fail", "reason": string }]',
  'verdict 규칙: 근거가 기준 충족을 보이면 pass, 근거가 부족하면 insufficient, 근거가 미충족을 보이면 fail.',
  '근거에 없는 사실을 지어내지 말 것. 각 기준마다 한 항목씩, 입력 순서대로.',
].join('\n')

/**
 * 완료 수명주기 (Epic 10) — DoD 검증(FR-9)과 신호 기반 전이 제안(FR-10).
 *
 * DoD: 완료 선언 시 수용 기준을 체크리스트로 바꿔 근거를 대조한다(LLM 원샷). 결과는 참고
 * 정보이며 전이를 강제로 막지 않는다(기본 비강제). 전이 제안: git/CI 신호를 근거로 전이를
 * 제안하되 자동 확정하지 않고 담당자 확인 후 적용한다.
 */
@Injectable()
export class LifecycleService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
    private readonly workflow: WorkflowService,
    private readonly items: WorkItemService,
    private readonly llm: LlmGateway,
    private readonly bus: EventBus,
  ) {}

  /**
   * UJ-1: **완료 선언 시 DoD 검증이 자동으로 돈다.** 상태가 done 범주로 전이되면
   * 백그라운드로 DoD 를 실행하고 결과를 노티한다 — 사람은 계속 다음 일을 하다가 노티를 받는다.
   */
  onModuleInit(): void {
    this.bus.on('work_item.status_changed', (event) => this.onStatusChanged(event))
  }

  private async onStatusChanged(event: DomainEventEnvelope): Promise<void> {
    if (!event.projectId) return
    const workItemId = typeof event.payload.workItemId === 'string' ? event.payload.workItemId : null
    const status = typeof event.payload.status === 'string' ? event.payload.status : null
    const actorId = typeof event.payload.actorId === 'string' ? event.payload.actorId : null
    if (!workItemId || !status || !actorId) return
    const categories = await this.workflow.categoryOf(event.projectId)
    if (categories.get(status) !== 'done') return
    // 완료 범주로 넘어갔다 — DoD 자동 실행(수용 기준이 있을 때만, 없으면 조용히 넘어간다).
    await this.doRun(workItemId, actorId, false)
  }

  /* ── FR-9: DoD 검증 ────────────────────────────────────── */

  /** 수동 실행 — 수용 기준이 없어도 "없습니다" 결과를 남긴다. */
  async runDod(workItemId: string, actor: Principal): Promise<DodCheck> {
    const item = await this.prisma.workItem.findUnique({
      where: { id: workItemId },
      select: { projectId: true },
    })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, actor.id)
    // evenIfEmpty=true 이므로 항상 결과가 나온다.
    return (await this.doRun(workItemId, actor.id, true)) as DodCheck
  }

  /** DoD 실행 코어 — 수동/자동이 공유한다. 자동(evenIfEmpty=false)은 기준이 없으면 건너뛴다. */
  private async doRun(
    workItemId: string,
    userId: string,
    evenIfEmpty: boolean,
  ): Promise<DodCheck | null> {
    const item = await this.prisma.workItem.findUnique({
      where: { id: workItemId },
      select: { id: true, projectId: true, title: true, body: true },
    })
    if (!item) return null

    const criteria = [...item.body.matchAll(ACCEPTANCE)].map((m) => m[1].trim()).filter(Boolean)
    if (criteria.length === 0 && !evenIfEmpty) return null

    const results = criteria.length > 0 ? await this.evaluate(criteria, item) : []
    const passed = results.filter((r) => r.verdict === 'pass').length
    const summary =
      criteria.length === 0
        ? '수용 기준이 없습니다 — 본문에 체크리스트를 추가하세요'
        : `${passed}/${criteria.length} 통과`

    const row = await this.prisma.dodCheck.create({
      data: {
        id: ulid(),
        workItemId: item.id,
        projectId: item.projectId,
        results: results as never,
        summary,
        createdBy: userId,
      },
    })

    // 결과를 노티한다(FR-9) — 자동화·notify 와 같이 이벤트로 넘긴다(AD-1).
    await this.bus.emit({
      name: 'dod.completed',
      at: new Date(),
      projectId: item.projectId,
      payload: { workItemId: item.id, title: item.title, summary, actorId: userId },
    })

    return this.toDodDto(row)
  }

  /** 최신 DoD 결과 — 없으면 null. */
  async latestDod(workItemId: string, viewer: Principal): Promise<DodCheck | null> {
    const item = await this.prisma.workItem.findUnique({
      where: { id: workItemId },
      select: { projectId: true },
    })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, viewer.id)
    const row = await this.prisma.dodCheck.findFirst({
      where: { workItemId },
      orderBy: { createdAt: 'desc' },
    })
    return row ? this.toDodDto(row) : null
  }

  /** 근거를 모아 기준별 판정을 받는다. 파싱 실패 시 전부 '근거 부족'으로 안전 처리. */
  private async evaluate(
    criteria: string[],
    item: { id: string; projectId: string; title: string; body: string },
  ): Promise<DodCriterion[]> {
    // 근거 — 번들의 사용 가능한 항목(팀 문서·코드 경로·유사 스토리)이 있으면 함께 싣는다.
    const bundle = await this.prisma.bundle.findUnique({
      where: { workItemId: item.id },
      include: { items: true },
    })
    const evidence = (bundle?.items ?? [])
      .filter((i) => i.unfitReason === null && i.section !== 'acceptance')
      .map((i) => `- [${i.section}] ${i.title}${i.content ? `: ${i.content.slice(0, 400)}` : ''}`)
      .join('\n')

    const result = await this.llm.chat({
      priorityClass: 'interactive',
      projectId: item.projectId,
      messages: [
        { role: 'system', content: DOD_SYSTEM_PROMPT },
        {
          role: 'user',
          content: `## 스토리\n${item.title}\n\n## 수용 기준\n${criteria.map((c) => `- ${c}`).join('\n')}\n\n## 근거\n${evidence || '(수집된 근거 없음)'}`,
        },
      ],
    })
    return this.parseVerdicts(result.content ?? '', criteria)
  }

  private parseVerdicts(raw: string, criteria: string[]): DodCriterion[] {
    const fallback = (): DodCriterion[] =>
      criteria.map((c) => ({ criterion: c, verdict: 'insufficient' as const, reason: 'AI 판정을 해석하지 못했습니다' }))
    const match = raw.match(/\[[\s\S]*\]/)
    if (!match) return fallback()
    let parsed: unknown
    try {
      parsed = JSON.parse(match[0])
    } catch {
      return fallback()
    }
    if (!Array.isArray(parsed)) return fallback()
    const valid = parsed
      .map((p) => DodCriterion.safeParse(p))
      .filter((r): r is { success: true; data: DodCriterion } => r.success)
      .map((r) => r.data)
    return valid.length > 0 ? valid : fallback()
  }

  private toDodDto(row: {
    id: string
    workItemId: string
    projectId: string
    results: unknown
    summary: string
    createdAt: Date
  }): DodCheck {
    return {
      id: row.id,
      workItemId: row.workItemId,
      projectId: row.projectId,
      results: row.results as DodCriterion[],
      summary: row.summary,
      createdAt: row.createdAt.toISOString(),
    }
  }

  /* ── FR-10: 신호 기반 전이 제안 ────────────────────────── */

  async recordSignal(
    workItemId: string,
    input: RecordSignal,
    actor: Principal,
  ): Promise<TransitionSuggestion> {
    const item = await this.prisma.workItem.findUnique({
      where: { id: workItemId },
      select: { id: true, projectId: true },
    })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, actor.id)

    // 제안 대상 상태는 이 프로젝트 워크플로에 실재해야 한다 — 없는 열로의 전이를 제안하지 않는다.
    const states = await this.workflow.states(item.projectId)
    if (!states.some((s) => s.id === input.toStatus)) {
      throw new BadRequestException('제안 대상 상태가 워크플로에 없습니다')
    }

    const row = await this.prisma.transitionSuggestion.create({
      data: {
        id: ulid(),
        workItemId: item.id,
        projectId: item.projectId,
        toStatus: input.toStatus,
        signalType: input.signalType,
        evidence: input.evidence,
      },
    })
    return this.toSuggestionDto(row)
  }

  async listSuggestions(workItemId: string, viewer: Principal): Promise<TransitionSuggestion[]> {
    const item = await this.prisma.workItem.findUnique({
      where: { id: workItemId },
      select: { projectId: true },
    })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, viewer.id)
    const rows = await this.prisma.transitionSuggestion.findMany({
      where: { workItemId },
      orderBy: { createdAt: 'desc' },
    })
    return rows.map((r) => this.toSuggestionDto(r))
  }

  /**
   * 제안 확인 — 담당자 원클릭. 전이는 정상 경로(items.update)를 타므로 워크플로 검증·권한
   * (item_transition)·활동 이력·이벤트가 그대로 걸린다. 자동 확정이 아니라 사람의 확인이다.
   */
  async confirmSuggestion(suggestionId: string, actor: Principal): Promise<TransitionSuggestion> {
    const row = await this.prisma.transitionSuggestion.findUnique({ where: { id: suggestionId } })
    if (!row) throw new NotFoundException('전이 제안을 찾을 수 없습니다')
    if (row.applied) throw new BadRequestException('이미 적용된 제안입니다')

    await this.items.update(row.workItemId, { status: row.toStatus as WorkItemStatus }, actor)

    const updated = await this.prisma.transitionSuggestion.update({
      where: { id: suggestionId },
      data: { applied: true },
    })
    return this.toSuggestionDto(updated)
  }

  private toSuggestionDto(row: {
    id: string
    workItemId: string
    projectId: string
    toStatus: string
    signalType: string
    evidence: string
    applied: boolean
    createdAt: Date
  }): TransitionSuggestion {
    return {
      id: row.id,
      workItemId: row.workItemId,
      projectId: row.projectId,
      toStatus: row.toStatus,
      signalType: row.signalType as TransitionSuggestion['signalType'],
      evidence: row.evidence,
      applied: row.applied,
      createdAt: row.createdAt.toISOString(),
    }
  }
}
