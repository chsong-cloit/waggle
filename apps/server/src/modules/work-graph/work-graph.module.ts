import {
  Body,
  Controller,
  Get,
  Global,
  Module,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common'
import {
  AddProjectMember,
  BoardQuery,
  CreateProject,
  CreateSprint,
  CreateWorkItem,
  LinkWorkItems,
  ResolveDrafts,
  ResolveEstimate,
  UpdateWorkItem,
} from '@waggle/contracts'
import { AuthGuard, type AuthedRequest } from '../identity/auth.guard.js'
import { ZodPipe } from '../../zod.pipe.js'
import { PROJECT_QUERY_PORT, type ProjectQueryPort } from '../safety/ports.js'
import { ProjectService } from './project.service.js'
import { WorkItemService } from './work-item.service.js'

@Controller('api/projects')
@UseGuards(AuthGuard)
class ProjectController {
  constructor(private readonly projects: ProjectService) {}

  @Get()
  list(@Req() req: AuthedRequest) {
    return this.projects.listForUser(req.principal!.id)
  }

  @Post()
  create(@Req() req: AuthedRequest, @Body(new ZodPipe(CreateProject)) body: CreateProject) {
    return this.projects.create(body, req.principal!)
  }

  @Get(':id')
  async get(@Req() req: AuthedRequest, @Param('id') id: string) {
    await this.projects.assertMember(id, req.principal!.id)
    return this.projects.get(id)
  }

  /** 담당자 선택 등에 쓰는 구성원 목록. 구성원만 볼 수 있다. */
  @Get(':id/members')
  async members(@Req() req: AuthedRequest, @Param('id') id: string) {
    await this.projects.assertMember(id, req.principal!.id)
    return (await this.projects.get(id)).members
  }

  /** 구성원 추가는 기존 구성원만 할 수 있다(서비스에서 검증). */
  @Post(':id/members')
  addMember(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(AddProjectMember)) body: AddProjectMember,
  ) {
    return this.projects.addMember(id, body, req.principal!)
  }
}

@Controller('api')
@UseGuards(AuthGuard)
class WorkItemController {
  constructor(private readonly items: WorkItemService) {}

  /** 칸반 보드 — 텍스트·구조 필터(담당자/라벨/스프린트)를 함께 받는다(FR-6). */
  @Get('board')
  board(@Req() req: AuthedRequest, @Query(new ZodPipe(BoardQuery)) query: BoardQuery) {
    return this.items.board(query, req.principal!)
  }

  /** 상세 조회 — 보드가 아니라 항목 하나. 초안도 여기서는 보인다(검토 화면이 쓴다). */
  @Get('work-items/:id')
  item(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.items.get(id, req.principal!)
  }

  @Post('work-items')
  create(@Req() req: AuthedRequest, @Body(new ZodPipe(CreateWorkItem)) body: CreateWorkItem) {
    return this.items.create(body, req.principal!)
  }

  @Post('work-items/:id')
  update(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(UpdateWorkItem)) body: UpdateWorkItem,
  ) {
    return this.items.update(id, body, req.principal!)
  }

  @Post('work-items/:id/blocks')
  link(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(LinkWorkItems)) body: LinkWorkItems,
  ) {
    return this.items.link(id, body.blockedId, req.principal!)
  }

  /** AI 분해 초안 — 승인 전에는 보드에 섞이지 않는다(FR-7). */
  @Get('work-item-drafts')
  drafts(
    @Req() req: AuthedRequest,
    @Query('projectId') projectId: string,
    @Query('epicId') epicId?: string,
  ) {
    return this.items.listDrafts(projectId, req.principal!, epicId)
  }

  /** 개별 승인도 같은 경로를 쓴다 — `ids` 길이 1 이면 개별, N 이면 일괄이다. */
  @Post('work-item-drafts/resolve')
  resolveDrafts(@Req() req: AuthedRequest, @Body(new ZodPipe(ResolveDrafts)) body: ResolveDrafts) {
    return this.items.resolveDrafts(body.ids, body.decision, req.principal!)
  }

  /** AI 추정 제안 대기 목록 (FR-8). */
  @Get('estimate-proposals')
  estimates(@Req() req: AuthedRequest, @Query('projectId') projectId: string) {
    return this.items.listEstimateProposals(projectId, req.principal!)
  }

  @Post('work-items/:id/estimate')
  resolveEstimate(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(ResolveEstimate)) body: ResolveEstimate,
  ) {
    return this.items.resolveEstimate(id, body.decision, req.principal!)
  }

  @Get('sprints')
  listSprints(@Req() req: AuthedRequest, @Query('projectId') projectId: string) {
    return this.items.listSprints(projectId, req.principal!)
  }

  @Post('sprints')
  createSprint(@Req() req: AuthedRequest, @Body(new ZodPipe(CreateSprint)) body: CreateSprint) {
    return this.items.createSprint(body, req.principal!)
  }

  @Post('sprints/:id/start')
  startSprint(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.items.startSprint(id, req.principal!)
  }

  @Post('sprints/:id/close')
  closeSprint(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.items.closeSprint(id, req.principal!)
  }
}

/** work-graph — PROJECT(Epic 1) + WORK_ITEM·SPRINT(Epic 3). */
@Global()
@Module({
  controllers: [ProjectController, WorkItemController],
  providers: [
    ProjectService,
    WorkItemService,
    // safety 는 이 토큰만 알고 work-graph 를 import 하지 않는다(AD-1).
    {
      provide: PROJECT_QUERY_PORT,
      useFactory: (projects: ProjectService): ProjectQueryPort => ({
        isMember: (projectId, userId) => projects.isMember(projectId, userId),
      }),
      inject: [ProjectService],
    },
  ],
  exports: [ProjectService, WorkItemService, PROJECT_QUERY_PORT],
})
export class WorkGraphModule {}
