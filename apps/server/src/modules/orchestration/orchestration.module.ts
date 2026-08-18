import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  OnModuleInit,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common'
import { z } from 'zod'
import { StartRun, type PriorityClass } from '@waggle/contracts'
import { AuthGuard, type AuthedRequest } from '../identity/auth.guard.js'
import { ZodPipe } from '../../zod.pipe.js'
import { PrismaService } from '../../prisma.service.js'
import { JobsService } from '../jobs/jobs.module.js'
import { SseService } from '../notify/sse.service.js'
import { SkillsModule } from '../skills/skills.module.js'
import { ToolRegistry } from '../agent-runtime/tool-registry.js'
import { WorkGraphModule } from '../work-graph/work-graph.module.js'
import { WorkItemService } from '../work-graph/work-item.service.js'
import { RunService } from './run.service.js'
import { StepExecutor } from './step-executor.js'

/**
 * 런 실행 드라이버.
 *
 * 워커가 잡을 집으면 이 서비스가 런을 다음 대기 지점까지 밀고, `yield`(예산 대기)면
 * **잡을 재적재**한다 — 잡 안에서 블로킹하지 않는다(AD-3).
 */
@Injectable()
export class RunDriver {
  constructor(
    private readonly executor: StepExecutor,
    private readonly jobs: JobsService,
    private readonly prisma: PrismaService,
    private readonly sse: SseService,
  ) {}

  async drive(runId: string): Promise<void> {
    let lastState: string | null = null
    // 한 잡에서 여러 스텝을 진행하되, 경계마다 취소·예산을 다시 본다.
    for (let i = 0; i < 20; i++) {
      const result = await this.executor.advance(runId)
      lastState = await this.announce(runId, lastState)
      if (result === 'finished' || result === 'blocked') return
      if (result === 'yield') {
        const run = await this.prisma.run.findUnique({ where: { id: runId } })
        if (!run) return
        // 백오프 후 재적재 — 워커는 즉시 반환된다.
        await this.jobs.enqueue(runId, run.priorityClass as PriorityClass, 2)
        return
      }
    }
  }

  /**
   * 상태가 **바뀐 경우에만** 스트림에 알린다(AD-11).
   *
   * 스텝 경계마다 무조건 발행하면 팬아웃 하나가 아웃박스를 수십 행으로 채우고,
   * 화면은 같은 내용으로 반복 재조회한다. 수신자는 **런의 개시 사용자** 한 명이다 —
   * 다른 사람에게 밀어 넣으면 그 사람이 볼 권한이 없는 런의 존재를 알게 된다.
   */
  private async announce(runId: string, lastState: string | null): Promise<string | null> {
    const run = await this.prisma.run.findUnique({
      where: { id: runId },
      select: { id: true, state: true, terminalReason: true, initiatorId: true },
    })
    if (!run || run.state === lastState) return lastState
    await this.sse.publish(run.initiatorId, 'run.changed', {
      type: 'run.changed',
      v: 1,
      runId: run.id,
      state: run.state,
      terminalReason: run.terminalReason,
    })
    return run.state
  }
}

@Controller('api/runs')
@UseGuards(AuthGuard)
class RunController {
  constructor(
    private readonly runs: RunService,
    private readonly jobs: JobsService,
  ) {}

  @Get()
  list(@Req() req: AuthedRequest, @Query('projectId') projectId: string) {
    return this.runs.list(projectId, req.principal!)
  }

  @Get(':id')
  get(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.runs.get(id, req.principal!)
  }

  @Post()
  async start(@Req() req: AuthedRequest, @Body(new ZodPipe(StartRun)) body: StartRun) {
    const run = await this.runs.start(body, req.principal!)
    await this.jobs.enqueue(run.id, run.priorityClass as PriorityClass)
    return run
  }

  /** 취소는 확인 다이얼로그 없이 즉시다 — 파괴적이지 않다(재실행 가능). */
  @Post(':id/cancel')
  cancel(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.runs.cancel(id, req.principal!)
  }

  /** 재시도 버튼은 `terminalReason=failed` 에만 렌더된다(AD-18). */
  @Post(':id/retry')
  async retry(@Req() req: AuthedRequest, @Param('id') id: string) {
    const run = await this.runs.retry(id, req.principal!)
    await this.jobs.enqueue(run.id, run.priorityClass as PriorityClass)
    return run
  }
}

/**
 * 도메인 도구 등록 — **핸들러 역전**(AD-1).
 *
 * agent-runtime 은 도메인 도구를 내장하지 않는다. 각 소유 모듈이 부팅 시 자기 도구를
 * 레지스트리에 등록하고, 런타임은 **이름만 알고** 실행은 레지스트리를 경유한다.
 * `provenance` 가 스키마 레벨 필수인 것에 주의 — "근거 없는 AI 산출물 금지"(AD-14)를
 * 프롬프트가 아니라 **스키마가** 강제한다.
 */
@Injectable()
class DomainTools implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly prisma: PrismaService,
    private readonly items: WorkItemService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'read_team_doc',
      ownerModule: 'context-hub',
      gateClass: 'readonly',
      description: '승인된 팀 문서 스냅샷을 읽는다. 미승인 문서는 조회되지 않는다.',
      parameters: z.object({ projectId: z.string(), query: z.string() }),
      run: async (args: { projectId: string; query: string }) => {
        const docs = await this.prisma.doc.findMany({
          where: { projectId: args.projectId, status: 'team', approvedRevision: { not: null } },
          take: 5,
        })
        return docs.map((d) => ({ title: d.title, revision: d.approvedRevision }))
      },
    })

    this.registry.register({
      name: 'search_similar_stories',
      ownerModule: 'work-graph',
      gateClass: 'readonly',
      description: '같은 에픽·라벨을 가진 완료 스토리를 찾는다(결정적 신호만).',
      parameters: z.object({ projectId: z.string(), labels: z.array(z.string()).default([]) }),
      run: async (args: { projectId: string; labels: string[] }) => {
        const rows = await this.prisma.workItem.findMany({
          where: {
            projectId: args.projectId,
            status: 'done',
            ...(args.labels.length ? { labels: { hasSome: args.labels } } : {}),
          },
          take: 5,
        })
        return rows.map((r) => ({ number: r.number, title: r.title, points: r.points }))
      },
    })

    this.registry.register({
      name: 'create_draft_story',
      ownerModule: 'work-graph',
      gateClass: 'mutating',
      actionType: 'work_item.create_draft',
      // 초안은 확정 상태 공간에 도달하지 않으므로 카탈로그에서 allow 다.
      sideEffect: 'draft',
      description: '에픽 아래에 스토리 초안을 만든다. 초안은 백로그에 들어가지 않으며 사람 승인 대상이다.',
      parameters: z.object({
        epicId: z.string(),
        title: z.string(),
        body: z.string().default(''),
        targetRole: z.enum(['backend', 'frontend', 'qa', 'pm']),
        // 최소 1건 — 근거 없는 초안은 스키마가 거부한다.
        provenance: z
          .array(z.object({ kind: z.enum(['doc_anchor', 'work_item', 'code_path']), ref: z.string() }))
          .min(1),
      }),
      run: async (args, ctx) => {
        const epic = await this.prisma.workItem.findUnique({ where: { id: args.epicId } })
        const created = await this.items.create(
          {
            projectId: epic?.projectId ?? ctx.projectId,
            kind: 'story',
            title: args.title,
            body: args.body,
            parentId: args.epicId,
            priority: 'normal',
            labels: [args.targetRole],
          },
          { id: ctx.initiatorId, username: ctx.initiatorId, name: ctx.initiatorName, role: 'member' },
          // 근거를 함께 저장한다 — 승인 화면이 "무엇을 보고 만들었나"를 보여줘야 한다(AD-14).
          { draft: true, provenance: args.provenance, originRunId: ctx.runId },
        )
        return { id: created.id, number: created.number, draft: true }
      },
    })

    this.registry.register({
      name: 'attach_drafts_to_backlog',
      ownerModule: 'work-graph',
      gateClass: 'mutating',
      actionType: 'work_item.update',
      // 팀 가시 상태 전이 — 확정이므로 승인 없이는 실행되지 않는다.
      sideEffect: 'final',
      description: '승인된 초안을 백로그에 진입시킨다.',
      parameters: z.object({ epicId: z.string() }),
      run: async (args: { epicId: string }) => {
        const result = await this.prisma.workItem.updateMany({
          where: { parentId: args.epicId, draft: true },
          data: { draft: false },
        })
        return { attached: result.count }
      },
    })

    this.registry.register({
      name: 'propose_estimate',
      ownerModule: 'work-graph',
      gateClass: 'mutating',
      actionType: 'work_item.create_draft',
      sideEffect: 'draft',
      description: '스토리 포인트를 제안한다. 근거로 삼은 유사 스토리를 provenance 에 담는다.',
      parameters: z.object({
        workItemId: z.string(),
        points: z.number().int().min(0).max(100),
        provenance: z
          .array(z.object({ kind: z.enum(['doc_anchor', 'work_item', 'code_path']), ref: z.string() }))
          .min(1),
      }),
      // 제안은 `proposedPoints` 에만 쓴다 — 정본 `points` 는 사람이 수락해야 바뀐다(FR-8).
      run: async (args) => {
        await this.prisma.workItem.update({
          where: { id: args.workItemId },
          data: { proposedPoints: args.points, proposalProvenance: args.provenance },
        })
        return { workItemId: args.workItemId, points: args.points, draft: true }
      },
    })

    // 스킬 실행 산출물 — 초안 문서 생성 (Story 14.2, FR-27).
    // 스킬이 만든 산출물은 항상 초안 상태로 생성되며 provenance-chip에 실행 출처가 남는다.
    this.registry.register({
      name: 'create_draft_doc',
      ownerModule: 'context-hub',
      gateClass: 'mutating',
      actionType: 'doc.create_draft',
      sideEffect: 'draft',
      description: '스킬 실행 산출물로 초안 문서를 생성한다. 초안 상태로만 생성되며 승격은 사람이 한다.',
      parameters: z.object({
        title: z.string().min(1).max(200),
        content: z.string().min(1),
        kind: z.enum(['doc', 'skill']).default('doc'),
        provenance: z
          .array(z.object({ kind: z.enum(['doc_anchor', 'work_item', 'code_path']), ref: z.string() }))
          .min(1),
      }),
      run: async (args, ctx) => {
        const run = await this.prisma.run.findUnique({ where: { id: ctx.runId } })
        const { ulid } = await import('ulid')
        const { createHash } = await import('node:crypto')
        const docId = ulid()
        const doc = await this.prisma.doc.create({
          data: {
            id: docId,
            projectId: ctx.projectId,
            kind: args.kind,
            visibility: 'personal',
            status: 'draft',
            title: args.title,
            ownerId: ctx.initiatorId,
            ownerName: ctx.initiatorName,
            headRevision: 1,
            approvedRevision: null,
            originRunId: ctx.runId,
            originSkillHash: run?.pinnedSkillHash ?? null,
            versions: {
              create: {
                id: ulid(),
                revision: 1,
                content: args.content,
                contentHash: createHash('sha256').update(args.content, 'utf8').digest('hex'),
                authorId: ctx.initiatorId,
                authorName: ctx.initiatorName,
              },
            },
          },
        })
        return { id: doc.id, title: doc.title, draft: true, runId: ctx.runId }
      },
    })
  }
}

@Module({
  imports: [SkillsModule, WorkGraphModule],
  controllers: [RunController],
  providers: [RunService, StepExecutor, RunDriver, DomainTools],
  exports: [RunService, StepExecutor, RunDriver],
})
export class OrchestrationModule {}
