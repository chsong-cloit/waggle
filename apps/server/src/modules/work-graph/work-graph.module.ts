import {
  Body,
  Controller,
  Get,
  Global,
  Module,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common'
import {
  AddProjectMember,
  AssignReleaseItem,
  BoardQuery,
  CreateAutomationRule,
  CreateComponent,
  CreateCustomField,
  CreateIssueLink,
  CreateProject,
  CreateRelease,
  CreateSavedFilter,
  CreateSprint,
  CreateWorkItem,
  DraftAutomationRule,
  MapSession,
  RecordSignal,
  UpdateInvolvementPolicy,
  LinkWorkItems,
  ResolveDrafts,
  ResolveEstimate,
  StructuredQuery,
  UpdateAutomationRule,
  UpdateBoardConfig,
  UpdateNotificationScheme,
  UpdatePermissionScheme,
  UpdateProjectCodingConfig,
  UpdateProjectMemberRole,
  UpdateSavedFilter,
  UpdateWorkflowConfig,
  UpdateWorkItem,
} from '@waggle/contracts'
import { AuthGuard, type AuthedRequest } from '../identity/auth.guard.js'
import { ZodPipe } from '../../zod.pipe.js'
import { PROJECT_QUERY_PORT, type ProjectQueryPort } from '../safety/ports.js'
import { AutomationService } from './automation.service.js'
import { BoardConfigService } from './board-config.service.js'
import { InvolvementService } from './involvement.service.js'
import { IssueExtensionService } from './issue-extension.service.js'
import { LifecycleService } from './lifecycle.service.js'
import { ProjectService } from './project.service.js'
import { ReleaseService } from './release.service.js'
import { ReportService } from './report.service.js'
import { SavedFilterService } from './saved-filter.service.js'
import { SchemeService } from './scheme.service.js'
import { SessionMappingService } from './session-mapping.service.js'
import { WorkItemService } from './work-item.service.js'
import { WorkflowService } from './workflow.service.js'

@Controller('api/projects')
@UseGuards(AuthGuard)
class ProjectController {
  constructor(
    private readonly projects: ProjectService,
    private readonly boardConfig: BoardConfigService,
    private readonly issueExt: IssueExtensionService,
    private readonly savedFilters: SavedFilterService,
    private readonly workflow: WorkflowService,
    private readonly releases: ReleaseService,
    private readonly reports: ReportService,
    private readonly automation: AutomationService,
    private readonly schemes: SchemeService,
    private readonly involvement: InvolvementService,
  ) {}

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

  /** 구성원 추가는 project_admin 권한자만 할 수 있다(서비스에서 검증). */
  @Post(':id/members')
  addMember(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(AddProjectMember)) body: AddProjectMember,
  ) {
    return this.projects.addMember(id, body, req.principal!)
  }

  /** 구성원 역할 변경 — project_admin 필요(서비스에서 검증). */
  @Post(':id/members/:userId/role')
  updateMemberRole(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('userId') userId: string,
    @Body(new ZodPipe(UpdateProjectMemberRole)) body: UpdateProjectMemberRole,
  ) {
    return this.projects.updateMemberRole(id, userId, body, req.principal!)
  }

  /**
   * 내 권한 — 화면이 "무엇을 렌더할지"를 서버 판정과 같은 근거로 정하게 한다(FR-36).
   * 역할·스킴 해석을 UI 가 각자 하면 화면 허용과 서버 허용이 갈린다.
   */
  @Get(':id/my-permissions')
  myPermissions(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.projects.resolveProjectPermissions(id, req.principal!.id)
  }

  /** 프로젝트 코딩 설정 조회 (AD-21). */
  @Get(':id/coding-config')
  getCodingConfig(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.projects.getCodingConfig(id, req.principal!)
  }

  /** 프로젝트 코딩 설정 갱신 — 프로젝트에 영구적으로 물린다. */
  @Put(':id/coding-config')
  updateCodingConfig(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(UpdateProjectCodingConfig)) body: UpdateProjectCodingConfig,
  ) {
    return this.projects.updateCodingConfig(id, body, req.principal!)
  }

  /** 보드 설정 조회 (FR-32). */
  @Get(':id/board-config')
  getBoardConfig(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.boardConfig.get(id, req.principal!)
  }

  /** 보드 설정 갱신 — 스윔레인·WIP 제한·퀵필터. */
  @Put(':id/board-config')
  updateBoardConfig(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(UpdateBoardConfig)) body: UpdateBoardConfig,
  ) {
    return this.boardConfig.update(id, body, req.principal!)
  }

  /* ── 커스텀 필드 (FR-31) ─────────────────────────────── */

  /** 커스텀 필드 정의 목록. */
  @Get(':id/custom-fields')
  listCustomFields(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.issueExt.listCustomFields(id, req.principal!)
  }

  /** 커스텀 필드 정의 생성. */
  @Post(':id/custom-fields')
  createCustomField(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(CreateCustomField)) body: CreateCustomField,
  ) {
    return this.issueExt.createCustomField(id, body, req.principal!)
  }

  /* ── 저장 필터 (FR-29) ───────────────────────────────── */

  /** 저장 필터 목록 — 공유 필터는 모두가, 비공유는 작성자만. */
  @Get(':id/saved-filters')
  listSavedFilters(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.savedFilters.list(id, req.principal!)
  }

  /** 저장 필터 생성. */
  @Post(':id/saved-filters')
  createSavedFilter(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(CreateSavedFilter)) body: CreateSavedFilter,
  ) {
    return this.savedFilters.create(id, body, req.principal!)
  }

  /** 저장 필터 삭제 — 작성자 또는 project_admin(공유 필터). */
  @Post(':id/saved-filters/:filterId/delete')
  deleteSavedFilter(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('filterId') filterId: string,
  ) {
    return this.savedFilters.remove(id, filterId, req.principal!)
  }

  /** 저장 필터 공유 토글 — 작성자만. */
  @Post(':id/saved-filters/:filterId/share')
  shareSavedFilter(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('filterId') filterId: string,
    @Body(new ZodPipe(UpdateSavedFilter)) body: UpdateSavedFilter,
  ) {
    return this.savedFilters.setShared(id, filterId, body, req.principal!)
  }

  /* ── 구조화 질의 실행 (FR-29) ────────────────────────── */

  /** 구조화 질의 실행 — JQL 상당의 AND 조건으로 워크 아이템을 조회. */
  @Post(':id/query')
  executeQuery(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(StructuredQuery)) body: StructuredQuery,
  ) {
    return this.savedFilters.executeQuery(
      { ...body, projectId: id },
      req.principal!,
    )
  }

  /* ── 워크플로 설정 (FR-30) ──────────────────────────── */

  /** 워크플로 설정 조회 — 전이 규칙. */
  @Get(':id/workflow')
  getWorkflow(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.workflow.get(id, req.principal!)
  }

  /** 워크플로 설정 갱신 — 허용 전이 규칙 정의. */
  @Put(':id/workflow')
  updateWorkflow(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(UpdateWorkflowConfig)) body: UpdateWorkflowConfig,
  ) {
    return this.workflow.update(id, body, req.principal!)
  }

  /* ── 릴리스 (FR-35) ──────────────────────────────────── */

  /** 릴리스 목록. */
  @Get(':id/releases')
  listReleases(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.releases.listReleases(id, req.principal!)
  }

  /** 릴리스 생성. */
  @Post(':id/releases')
  createRelease(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(CreateRelease)) body: CreateRelease,
  ) {
    return this.releases.createRelease(id, body, req.principal!)
  }

  /** 릴리스에 아이템 배정 (FR-35). */
  @Post(':id/releases/:releaseId/items')
  addReleaseItem(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('releaseId') releaseId: string,
    @Body(new ZodPipe(AssignReleaseItem)) body: AssignReleaseItem,
  ) {
    return this.releases.addItem(id, releaseId, body.itemId, req.principal!)
  }

  /** 릴리스에서 아이템 해제 (FR-35). */
  @Post(':id/releases/:releaseId/items/:itemId/delete')
  removeReleaseItem(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('releaseId') releaseId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.releases.removeItem(id, releaseId, itemId, req.principal!)
  }

  /** 릴리스 노트 AI 초안 (FR-35). 저장하지 않고 초안만 돌려준다. */
  @Post(':id/releases/:releaseId/notes/draft')
  draftReleaseNotes(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('releaseId') releaseId: string,
  ) {
    return this.releases.draftNotes(id, releaseId, req.principal!)
  }

  /* ── 컴포넌트 (FR-35) ────────────────────────────────── */

  /** 컴포넌트 목록. */
  @Get(':id/components')
  listComponents(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.releases.listComponents(id, req.principal!)
  }

  /** 컴포넌트 생성. */
  @Post(':id/components')
  createComponent(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(CreateComponent)) body: CreateComponent,
  ) {
    return this.releases.createComponent(id, body, req.principal!)
  }

  /* ── 리포트 (FR-33) ──────────────────────────────────── */

  /** 번다운 리포트 — 스프린트별 남은 포인트 추이. */
  @Get(':id/reports/burndown')
  burndown(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Query('sprintId') sprintId: string,
  ) {
    return this.reports.burndown(id, sprintId, req.principal!)
  }

  /** 벨로시티 리포트 — 종료된 스프린트별 완료 포인트. */
  @Get(':id/reports/velocity')
  velocity(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.reports.velocity(id, req.principal!)
  }

  /** 누적 흐름도 — 일자별 상태별 항목 수 (최근 90일). */
  @Get(':id/reports/cumulative-flow')
  cumulativeFlow(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.reports.cumulativeFlow(id, req.principal!)
  }

  /* ── 자동화 규칙 (FR-34) ──────────────────────────────── */

  /** 자동화 규칙 목록. */
  @Get(':id/automation-rules')
  listAutomationRules(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.automation.list(id, req.principal!)
  }

  /** 자동화 규칙 생성. */
  @Post(':id/automation-rules')
  createAutomationRule(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(CreateAutomationRule)) body: CreateAutomationRule,
  ) {
    return this.automation.create(id, body, req.principal!)
  }

  /** 자연어 → 자동화 규칙 초안 (AI). 저장하지 않고 초안만 돌려준다 — 확정은 위 생성 경로. */
  @Post(':id/automation-rules/draft')
  draftAutomationRule(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(DraftAutomationRule)) body: DraftAutomationRule,
  ) {
    return this.automation.draftFromNL(id, body, req.principal!)
  }

  /* ── 권한 스킴 (FR-36) ─────────────────────────────────── */

  /** 권한 스킴 조회 — 역할→권한 매핑. */
  @Get(':id/permission-scheme')
  getPermissionScheme(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.schemes.getPermissionScheme(id, req.principal!)
  }

  /** 권한 스킴 갱신 — 역할→권한 매핑 수정. */
  @Put(':id/permission-scheme')
  updatePermissionScheme(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(UpdatePermissionScheme)) body: UpdatePermissionScheme,
  ) {
    return this.schemes.updatePermissionScheme(id, body, req.principal!)
  }

  /* ── 알림 스킴 (FR-36) ─────────────────────────────────── */

  /** 알림 스킴 조회 — 이벤트→수신자 매핑. */
  @Get(':id/notification-scheme')
  getNotificationScheme(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.schemes.getNotificationScheme(id, req.principal!)
  }

  /** 알림 스킴 갱신 — 이벤트→수신자 규칙 수정. */
  @Put(':id/notification-scheme')
  updateNotificationScheme(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(UpdateNotificationScheme)) body: UpdateNotificationScheme,
  ) {
    return this.schemes.updateNotificationScheme(id, body, req.principal!)
  }

  /* ── AI 관여 매트릭스 (FR-37) ──────────────────────────── */

  /** 관여 매트릭스 조회 — 카탈로그에 프로젝트 수준을 적용한 표. */
  @Get(':id/involvement')
  getInvolvement(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.involvement.getMatrix(id, req.principal!)
  }

  /** 관여 수준 갱신 — project_admin. 우회 불가 액션에는 auto 불가. */
  @Put(':id/involvement')
  updateInvolvement(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(UpdateInvolvementPolicy)) body: UpdateInvolvementPolicy,
  ) {
    return this.involvement.updatePolicy(id, body, req.principal!)
  }
}

@Controller('api')
@UseGuards(AuthGuard)
class WorkItemController {
  constructor(
    private readonly items: WorkItemService,
    private readonly issueExt: IssueExtensionService,
    private readonly automation: AutomationService,
    private readonly sessions: SessionMappingService,
    private readonly involvement: InvolvementService,
    private readonly lifecycle: LifecycleService,
  ) {}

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

  /* ── 이슈 확장 (FR-31) ──────────────────────────────── */

  /** 활동 이력 — 이슈의 모든 필드 변경. 감사 로그와 별개 표면. */
  @Get('work-items/:id/activity')
  listActivity(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.issueExt.listActivity(id, req.principal!)
  }

  /** 워치 토글 — 이미 워치 중이면 해제, 아니면 워치. */
  @Post('work-items/:id/watch')
  toggleWatch(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.issueExt.toggleWatch(id, req.principal!)
  }

  /** 워처 목록. */
  @Get('work-items/:id/watchers')
  listWatchers(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.issueExt.listWatchers(id, req.principal!)
  }

  /** 투표 토글 — 이미 투표했으면 취소, 아니면 투표. */
  @Post('work-items/:id/vote')
  toggleVote(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.issueExt.toggleVote(id, req.principal!)
  }

  /** 투표수 조회. */
  @Get('work-items/:id/votes')
  getVotes(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.issueExt.getVotes(id, req.principal!)
  }

  /** 이슈 링크 생성 — blocks/relates/duplicates/clones (FR-31). */
  @Post('work-items/:id/links')
  createLink(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(CreateIssueLink)) body: CreateIssueLink,
  ) {
    return this.issueExt.createLink(id, body, req.principal!)
  }

  /** 이슈 링크 목록 — 양방향 모두. */
  @Get('work-items/:id/links')
  listLinks(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.issueExt.listLinks(id, req.principal!)
  }

  /** 이슈 링크 삭제. */
  @Post('work-items/:id/links/:linkId/delete')
  deleteLink(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('linkId') linkId: string,
  ) {
    return this.issueExt.deleteLink(id, linkId, req.principal!)
  }

  /* ── 자동화 규칙 (FR-34) — 규칙 단위 엔드포인트 ─────── */

  /** 자동화 규칙 갱신 — 부분 갱신. 활성화 토글 포함. */
  @Put('automation-rules/:ruleId')
  updateAutomationRule(
    @Req() req: AuthedRequest,
    @Param('ruleId') ruleId: string,
    @Body(new ZodPipe(UpdateAutomationRule)) body: UpdateAutomationRule,
  ) {
    return this.automation.update(ruleId, body, req.principal!)
  }

  /** 자동화 규칙 실행 이력 조회. */
  @Get('automation-rules/:ruleId/executions')
  listAutomationExecutions(
    @Req() req: AuthedRequest,
    @Param('ruleId') ruleId: string,
  ) {
    return this.automation.listExecutions(ruleId, req.principal!)
  }

  /* ── 커스텀 필드 값 (FR-31) ─────────────────────────────── */

  /** 이슈의 커스텀 필드 값 목록. */
  @Get('work-items/:id/custom-field-values')
  listCustomFieldValues(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.issueExt.listCustomFieldValues(id, req.principal!)
  }

  /** 커스텀 필드 값 upsert — 저장/갱신. */
  @Post('work-items/:id/custom-field-values/:fieldId')
  upsertCustomFieldValue(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('fieldId') fieldId: string,
    @Body() body: { value: unknown },
  ) {
    return this.issueExt.upsertCustomFieldValue(id, fieldId, body.value, req.principal!)
  }

  /** 커스텀 필드 값 삭제. */
  @Post('work-items/:id/custom-field-values/:fieldId/delete')
  deleteCustomFieldValue(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('fieldId') fieldId: string,
  ) {
    return this.issueExt.deleteCustomFieldValue(id, fieldId, req.principal!)
  }

  /* ── 세션 매핑 (FR-38) ────────────────────────────────── */

  /** 스토리 상세의 연결 세션 이력 — MCP `session.map` 이 기록한 매핑. */
  @Get('work-items/:id/sessions')
  listSessions(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.sessions.listForItem(id, req.principal!)
  }

  /** 이 이슈의 AI 관여 — 현재 단계 + 역량별 수준·상태 (FR-37). */
  @Get('work-items/:id/involvement')
  itemInvolvement(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.involvement.itemInvolvement(id, req.principal!)
  }

  /**
   * 세션 매핑 시작 — MCP `map_session` 도구와 같은 계약. 내장 코딩 세션(FR-26)도
   * 이 경로를 내부 소비한다. `workItemId` 는 바디에 싣는다(MCP 계약과 일치).
   */
  @Post('sessions')
  mapSession(@Req() req: AuthedRequest, @Body(new ZodPipe(MapSession)) body: MapSession) {
    return this.sessions.map(body, req.principal!)
  }

  /* ── DoD 검증 (FR-9) ──────────────────────────────────── */

  /** DoD 검증 실행 — 수용 기준을 근거에 대조. 결과는 참고 정보(전이를 막지 않음). */
  @Post('work-items/:id/dod')
  runDod(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.lifecycle.runDod(id, req.principal!)
  }

  /** 최신 DoD 결과. */
  @Get('work-items/:id/dod')
  latestDod(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.lifecycle.latestDod(id, req.principal!)
  }

  /* ── 신호 기반 전이 제안 (FR-10) ──────────────────────── */

  /** git/CI 신호 기록 → 전이 제안 생성. 연동(NFR-6)이 호출한다. */
  @Post('work-items/:id/signals')
  recordSignal(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(RecordSignal)) body: RecordSignal,
  ) {
    return this.lifecycle.recordSignal(id, body, req.principal!)
  }

  /** 이 이슈의 전이 제안 목록. */
  @Get('work-items/:id/transition-suggestions')
  listSuggestions(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.lifecycle.listSuggestions(id, req.principal!)
  }

  /** 전이 제안 확인 — 담당자 원클릭. 정상 전이 경로를 탄다(item_transition 필요). */
  @Post('transition-suggestions/:id/confirm')
  confirmSuggestion(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.lifecycle.confirmSuggestion(id, req.principal!)
  }
}

/** work-graph — PROJECT(Epic 1) + WORK_ITEM·SPRINT(Epic 3) + FR-29~35. */
@Global()
@Module({
  controllers: [ProjectController, WorkItemController],
  providers: [
    ProjectService,
    WorkItemService,
    BoardConfigService,
    IssueExtensionService,
    SavedFilterService,
    WorkflowService,
    ReportService,
    ReleaseService,
    AutomationService,
    SchemeService,
    SessionMappingService,
    InvolvementService,
    LifecycleService,
    // safety 는 이 토큰만 알고 work-graph 를 import 하지 않는다(AD-1).
    {
      provide: PROJECT_QUERY_PORT,
      useFactory: (projects: ProjectService): ProjectQueryPort => ({
        isMember: (projectId, userId) => projects.isMember(projectId, userId),
      }),
      inject: [ProjectService],
    },
  ],
  exports: [
    ProjectService,
    WorkItemService,
    BoardConfigService,
    IssueExtensionService,
    SavedFilterService,
    WorkflowService,
    ReportService,
    ReleaseService,
    AutomationService,
    SchemeService,
    SessionMappingService,
    InvolvementService,
    LifecycleService,
    PROJECT_QUERY_PORT,
  ],
})
export class WorkGraphModule {}
