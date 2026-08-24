import { Controller, Get, Patch, Put, Post, Delete, Body, Param } from '@nestjs/common'
import { ProjectService } from './project.service.js'
import { StatusService } from './status.service.js'
import { WorkflowService } from './workflow.service.js'
import type { StatusCategory } from '@waggle/contracts'

/**
 * 프로젝트 설정 컨트롤러 — `project-settings` 화면(R-7 · R-83).
 *
 * A-13: 상태·전이는 프로젝트가 소유한다.
 */
@Controller('api')
export class ProjectController {
  constructor(
    private readonly projectSvc: ProjectService,
    private readonly statusSvc: StatusService,
    private readonly workflowSvc: WorkflowService,
  ) {}

  /** `POST /api/projects` — 새 프로젝트 (기본 상태 3개 자동) */
  @Post('projects')
  async createProject(@Body() body: { name: string; key: string }) {
    return this.projectSvc.create(body)
  }

  /** `GET /api/projects/:id` — 일반 */
  @Get('projects/:id')
  async get(@Param('id') id: string) {
    return this.projectSvc.get(id)
  }

  /** `PATCH /api/projects/:id` — 일반 편집 */
  @Patch('projects/:id')
  async patch(@Param('id') id: string, @Body() body: { name?: string; description?: string; version: number }) {
    return this.projectSvc.patch(id, body)
  }

  /** `GET /api/projects/:id/statuses` — 상태 목록 */
  @Get('projects/:id/statuses')
  async getStatuses(@Param('id') id: string) {
    return this.statusSvc.list(id)
  }

  /** `PUT /api/projects/:id/statuses` — 상태 일괄 저장 */
  @Put('projects/:id/statuses')
  async putStatuses(
    @Param('id') id: string,
    @Body() body: {
      statuses: Array<{ id?: string; name: string; category: StatusCategory; order: number }>
      version: number
    },
  ) {
    return this.statusSvc.replace(id, body)
  }

  /** `POST /api/projects/:id/statuses/impact` — 저장 전 영향 요약 */
  @Post('projects/:id/statuses/impact')
  async statusImpact(
    @Param('id') id: string,
    @Body() body: {
      statuses: Array<{ id?: string; name: string; category: StatusCategory; order: number }>
    },
  ) {
    return this.statusSvc.impact(id, body)
  }

  /** `GET /api/projects/:id/workflow` — 워크플로 조회 */
  @Get('projects/:id/workflow')
  async getWorkflow(@Param('id') id: string) {
    return this.workflowSvc.get(id)
  }

  /** `PUT /api/projects/:id/workflow` — 워크플로 저장 */
  @Put('projects/:id/workflow')
  async putWorkflow(@Param('id') id: string, @Body() body: any) {
    return this.workflowSvc.put(id, body)
  }

  /** `POST /api/projects/:id/workflow/impact` — 워크플로 영향 요약 */
  @Post('projects/:id/workflow/impact')
  async workflowImpact(@Param('id') id: string, @Body() body: any) {
    return this.workflowSvc.impact(id, body)
  }

  // ===== P3: 프로젝트 설정 추가 라우트 =====

  /** `GET /api/projects/:id/issue-types` — 이슈 타입 목록 */
  @Get('projects/:id/issue-types')
  async listIssueTypes(@Param('id') id: string) {
    return this.projectSvc.listIssueTypes(id)
  }

  /** `GET /api/projects/:id/screens/:typeId` — 화면 배치 조회 */
  @Post('projects/:id/issue-types')
  async createIssueType(@Param('id') id: string, @Body() body: { key: string; name: string; level?: string; icon?: string }) {
    return this.projectSvc.createIssueType(id, body)
  }

  @Patch('projects/:id/issue-types/:typeId')
  async patchIssueType(@Param('typeId') typeId: string, @Body() body: { name?: string; icon?: string; active?: boolean; level?: string }) {
    return this.projectSvc.patchIssueType(typeId, body)
  }

  @Patch('projects/:id/components/:componentId')
  async patchComponent(@Param('componentId') componentId: string, @Body() body: { name?: string; descript?: string; defaultAssignee?: string | null }) {
    return this.projectSvc.patchComponent(componentId, body)
  }

  @Delete('projects/:id/components/:componentId')
  async removeComponent(@Param('componentId') componentId: string) {
    return this.projectSvc.removeComponent(componentId)
  }

  @Get('projects/:id/screens/:typeId')
  async getScreen(@Param('id') id: string, @Param('typeId') typeId: string) {
    return this.projectSvc.getScreen(id, typeId)
  }

  /** `PUT /api/projects/:id/screens/:typeId` — 화면 배치 저장 */
  @Put('projects/:id/screens/:typeId')
  async putScreen(@Param('id') id: string, @Param('typeId') typeId: string, @Body() body: { layout: unknown[] }) {
    return this.projectSvc.putScreen(id, typeId, body.layout)
  }

  /** `GET /api/projects/:id/board-config` — 보드 설정 조회 */
  @Get('projects/:id/board-config')
  async getBoardConfig(@Param('id') id: string) {
    return this.projectSvc.getBoardConfig(id)
  }

  /** `PUT /api/projects/:id/board-config` — 보드 설정 저장 */
  @Put('projects/:id/board-config')
  async putBoardConfig(@Param('id') id: string, @Body() body: any) {
    return this.projectSvc.putBoardConfig(id, body)
  }

  /** `GET /api/projects/:id/components` — 컴포넌트 목록 */
  @Get('projects/:id/components')
  async listComponents(@Param('id') id: string) {
    return this.projectSvc.listComponents(id)
  }

  /** `POST /api/projects/:id/components` — 컴포넌트 생성 */
  @Post('projects/:id/components')
  async createComponent(@Param('id') id: string, @Body() body: { name: string; descript?: string; defaultAssignee?: string }) {
    return this.projectSvc.createComponent(id, body)
  }
}
