import { Controller, Get, Post, Patch, Delete, HttpCode, Body, Param, Query, Req, Res, UnprocessableEntityException } from '@nestjs/common'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { QueryNode } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { IssueService } from './issue.service.js'
import { TransitionService } from './transition.service.js'
import { CommentService } from './comment.service.js'
import { AttachmentService } from './attachment.service.js'
import { IssueExtensionService } from './issue-extension.service.js'
import { QueryService } from './query.service.js'
import { SavedFilterService } from './saved-filter.service.js'
import { SprintService } from './sprint.service.js'
import { currentProjectId } from '../../current-project.js'
import { AuthService } from '../auth/auth.service.js'
import { assertMay, bulkActions, type WorkAction } from './issue-permission.js'
import { downloadDisposition } from './work-rules.js'


/**
 * 이슈 컨트롤러 — `issues` · `issue` · `board` 화면.
 * T-31~T-3D 백엔드 라우트.
 */
@Controller('api')
export class IssueController {
  constructor(
    private readonly issues: IssueService,
    private readonly transitions: TransitionService,
    private readonly comments: CommentService,
    private readonly attachments: AttachmentService,
    private readonly extensions: IssueExtensionService,
    private readonly queries: QueryService,
    private readonly filters: SavedFilterService,
    private readonly sprints: SprintService,
    private readonly prisma: PrismaService,
    /** 권한 스킴 판정 — `/me` 의 `permissions` 와 같은 함수(`AuthService.can`, A-13.1). */
    private readonly auth: AuthService,
  ) {}

  private projectId(): Promise<string> {
    return currentProjectId(this.prisma)
  }

  private actorId(req: FastifyRequest): string {
    return (req as any).userId as string
  }

  /**
   * **이슈 쓰기는 권한 스킴을 지난다**(A-13.1) — 행위별 표(`issue_create` · `issue_edit` · `issue_delete` ·
   * `issue_transition` · `comment_create` · `sprint_manage`)를 화면과 같은 함수로 읽는다.
   *
   * 예전에는 스프린트만 역할(팀장·관리자)로 막고 나머지는 열려 있었다 — 권한 탭에서 «이슈 삭제»를
   * 팀장·관리자로 좁혀도 팀원 토큰의 `DELETE` 가 그대로 지나갔다. 표는 **그 이슈의 프로젝트** 것을 본다.
   */
  private async may(req: FastifyRequest, action: WorkAction, issueId?: string): Promise<void> {
    const projectId = issueId
      ? (await this.prisma.issue.findUnique({ where: { id: issueId }, select: { projectId: true } }))?.projectId
      : undefined
    await assertMay(this.auth, this.actorId(req), action, projectId ?? await this.projectId())
  }

  /** 스프린트를 만들고·시작하고·닫고·고치고·지우는 것 — 스킴의 `sprint_manage`(기본 팀장·관리자). */
  private sprintManager(req: FastifyRequest): Promise<void> {
    return this.may(req, 'sprint_manage')
  }

  /** 첨부 id 로 오는 길 — 이슈 첨부면 그 이슈. */
  private async issueOfAttachment(id: string): Promise<string | undefined> {
    return (await this.prisma.attachment.findUnique({ where: { id }, select: { issueId: true } }))?.issueId ?? undefined
  }

  // ===== 이슈 CRUD =====

  @Post('issues')
  async create(@Req() req: FastifyRequest, @Body() body: any) {
    await this.may(req, 'issue_create', body?.parentId || undefined)
    const pid = await this.projectId()
    // 하위 등록도 일반 등록과 **같은 칸**을 받는다 — 타입만 서버가 subtask로 고정한다(R-38)
    if (body.parentId) {
      return this.issues.createSubtask(pid, this.actorId(req), { ...body, parentId: body.parentId })
    }
    return this.issues.create(pid, this.actorId(req), body)
  }

  @Get('issues/:keyOrId')
  async getOne(@Param('keyOrId') keyOrId: string) {
    return this.issues.getOne(await this.projectId(), keyOrId)
  }

  /**
   * `POST /api/issues/query` — 조건으로 이슈를 찾는다.
   *
   * 화면은 **조건 AST(`q`)**를 보낸다. Prisma 조건을 클라이언트가 짜서 보내면
   * 질의 언어가 곧 데이터베이스 스키마가 되고, 스키마를 못 고치게 된다.
   */
  @HttpCode(200)
  @Post('issues/query')
  async query(
    @Req() req: FastifyRequest,
    @Body() body: { q?: QueryNode; text?: string; orderBy?: string; cursor?: string; limit?: number },
  ) {
    const projectId = await this.projectId()
    const node = body.q ?? (body.text ? this.queries.parse(body.text).node : null)
    const { where, notices } = await this.queries.compile(projectId, this.actorId(req), node ?? null)
    const page = await this.issues.query(projectId, { where, orderBy: body.orderBy, cursor: body.cursor, limit: body.limit })
    return { ...page, notices }
  }

  @HttpCode(200)
  /*
   * 텍스트 조건을 푸는 것은 **화면이 한다**(`parseQuery`). 한 글자 칠 때마다 서버에
   * 물으면 느리고, 무엇보다 **파서가 둘이면 두 답이 갈라진다** — 화면은 통과라는데
   * 서버는 거절하는 조건이 생긴다. 서버 쪽 짝은 아무도 안 불렀다. 지운다.
   */

  @HttpCode(200)
  @Post('issues/bulk-update')
  async bulkUpdate(@Req() req: FastifyRequest, @Body() body: { ids: string[]; patch: Record<string, unknown> }) {
    // 한 건이라도 못 하는 행위면 통째로 거절한다 — «성공 0 · 제외 N» 으로 흩어 말하면 왜인지가 줄마다 같아 읽히지 않는다.
    for (const action of bulkActions(body?.patch)) await this.may(req, action)
    return this.issues.bulkUpdate(body.ids, body.patch, this.actorId(req))
  }

  @Patch('issues/:id')
  async patch(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    await this.may(req, 'issue_edit', id)
    return this.issues.patch(id, body, this.actorId(req))
  }

  @Post('issues/:id/clone')
  async clone(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.may(req, 'issue_create', id)
    return this.issues.clone(id, this.actorId(req))
  }

  @HttpCode(200)
  @Post('issues/:id/archive')
  async archive(@Req() req: FastifyRequest, @Param('id') id: string) {
    // 보관도 목록에서 사라지게 하는 일이다(삭제와 같은 `archived`) — 지우지 못하는 사람이 보관으로 비켜 가지 않게.
    await this.may(req, 'issue_delete', id)
    await this.issues.archive(id, this.actorId(req))
    return { ok: true }
  }

  @Delete('issues/:id')
  async remove(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { subtaskAction: 'detach' | 'delete'; confirmKey: string }) {
    await this.may(req, 'issue_delete', id)
    await this.issues.remove(id, body?.subtaskAction, body?.confirmKey, this.actorId(req))
    return { ok: true }
  }

  @HttpCode(200)
  @Post('issues/:id/reorder-children')
  async reorderChildren(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { order: string[] }) {
    await this.may(req, 'issue_edit', id)
    return this.issues.reorderChildren(id, body.order, this.actorId(req))
  }

  @Get('issues/:id/activity')
  async activity(@Param('id') id: string, @Query('actor') actor?: string, @Query('field') field?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.issues.activity(id, { actor, field, from, to })
  }

  @Get('issues/:id/ai-summary')
  async aiSummary(@Param('id') id: string) {
    return this.issues.aiSummary(id)
  }

  // ===== 상태 전이 =====

  @HttpCode(200)
  @Post('issues/:id/transition')
  async transition(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    await this.may(req, 'issue_transition', id)
    return this.transitions.transition(id, body, this.actorId(req))
  }

  @HttpCode(200)
  /**
   * 옮기기 전에 물어본다 — **판정은 실제 전이와 같은 함수를 쓴다**(`runChecks`).
   * 그래서 「된다고 했는데 안 된다」가 생기지 않는다.
   */
  @Post('issues/:id/transition/check')
  async checkTransition(@Param('id') id: string, @Body() body: { to: string }) {
    return this.transitions.checkTransition(id, body.to)
  }

  @Get('issues/:id/transitions')
  async listTransitions(@Req() req: FastifyRequest, @Param('id') id: string) {
    const userId = (req as any).userId as string
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } })
    return this.transitions.listTransitions(id, userId, user?.role)
  }

  // ===== 코멘트 =====

  @Get('issues/:id/comments')
  async listComments(@Param('id') id: string) {
    return this.comments.list(id)
  }

  @Post('issues/:id/comments')
  async createComment(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { body: string; mentions?: string[] }) {
    await this.may(req, 'comment_create', id)
    return this.comments.create(id, this.actorId(req), body.body, body.mentions ?? [])
  }

  @Patch('comments/:id')
  async updateComment(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { body: string; mentions?: string[] }) {
    return this.comments.update(id, this.actorId(req), body.body, body.mentions)
  }

  @Delete('comments/:id')
  async removeComment(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.comments.remove(id, this.actorId(req))
    return { ok: true }
  }

  // ===== 첨부 =====

  @Get('issues/:id/attachments')
  async listAttachments(@Param('id') id: string) {
    return this.attachments.list(id)
  }

  @Post('issues/:id/attachments')
  async uploadAttachment(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Body() body: { filename: string; mimeType?: string; contentBase64: string },
  ) {
    await this.may(req, 'issue_edit', id)
    return this.attachments.upload(id, this.actorId(req), body)
  }

  @Delete('attachments/:id')
  async removeAttachment(@Req() req: FastifyRequest, @Param('id') id: string) {
    const issueId = await this.issueOfAttachment(id)
    // 이슈에 붙은 첨부만 이슈 편집이다 — 문서 첨부는 그 서비스의 «볼 수 있는 사람» 규칙이 맡는다.
    if (issueId) await this.may(req, 'issue_edit', issueId)
    await this.attachments.remove(id, this.actorId(req))
    return { ok: true }
  }

  /** 파일을 **파일로** 내려준다 — JSON 으로 감싸면 브라우저가 열 수 없다. */
  @Get('attachments/:id')
  async downloadAttachment(@Req() req: FastifyRequest, @Param('id') id: string, @Res() reply: FastifyReply) {
    const file = await this.attachments.download(id, this.actorId(req))
    // 올린 사람이 적은 형식을 그대로 inline 으로 내주지 않는다 — 판정은 `downloadDisposition` 한 곳.
    const { contentType, inline } = downloadDisposition(file.mimeType)
    void reply
      .header('content-type', contentType)
      .header('x-content-type-options', 'nosniff')
      .header('content-disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.filename)}`)
      .send(file.data)
  }

  // ===== 링크·워치·투표 =====

  @Get('issues/:id/links')
  async listLinks(@Param('id') id: string) {
    return this.extensions.listLinks(id)
  }

  @Post('issues/:id/links')
  async addLink(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { type: string; targetId: string }) {
    await this.may(req, 'issue_edit', id)
    return this.extensions.addLink(id, body.type, body.targetId)
  }

  @Delete('issues/:id/links')
  async removeLink(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { type: string; targetId: string }) {
    await this.may(req, 'issue_edit', id)
    await this.extensions.removeLink(id, body.type, body.targetId)
    return { ok: true }
  }

  @HttpCode(200)
  @Post('issues/:id/watch')
  async watch(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.extensions.watch(id, this.actorId(req))
    return { ok: true }
  }

  @Delete('issues/:id/watch')
  async unwatch(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.extensions.unwatch(id, this.actorId(req))
    return { ok: true }
  }

  @Get('issues/:id/watchers')
  async listWatchers(@Param('id') id: string) {
    return this.extensions.listWatchers(id)
  }

  @HttpCode(200)
  @Post('issues/:id/vote')
  async vote(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.extensions.vote(id, this.actorId(req))
    return { count: await this.extensions.voteCount(id) }
  }

  @Delete('issues/:id/vote')
  async unvote(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.extensions.unvote(id, this.actorId(req))
    return { count: await this.extensions.voteCount(id) }
  }

  @Get('issues/:id/calendar-links')
  async calendarLinks(@Param('id') id: string) {
    return this.extensions.calendarLinks(id)
  }

  // ===== 저장 조건 =====

  @Get('saved-filters')
  async listFilters(@Req() req: FastifyRequest) {
    return this.filters.list(this.actorId(req))
  }

  @Post('saved-filters')
  async createFilter(@Req() req: FastifyRequest, @Body() body: any) {
    return this.filters.create(this.actorId(req), body)
  }

  @Patch('saved-filters/:id')
  async updateFilter(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    return this.filters.update(id, this.actorId(req), body)
  }

  @Delete('saved-filters/:id')
  async removeFilter(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.filters.remove(id, this.actorId(req))
    return { ok: true }
  }

  @HttpCode(200)
  @Post('saved-filters/:id/subscribe')
  async subscribe(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.filters.subscribe(id, this.actorId(req))
    return { ok: true }
  }

  @Delete('saved-filters/:id/subscribe')
  async unsubscribe(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.filters.unsubscribe(id, this.actorId(req))
    return { ok: true }
  }

  @Post('saved-filters/:id/clone')
  async cloneFilter(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.filters.clone(id, this.actorId(req))
  }

  // ===== 스프린트 =====

  @Get('sprints')
  async listSprints() {
    return this.sprints.list(await this.projectId())
  }

  @Post('sprints')
  async createSprint(@Req() req: FastifyRequest, @Body() body: any) {
    await this.sprintManager(req)
    return this.sprints.create(await this.projectId(), body, this.actorId(req))
  }

  @HttpCode(200)
  @Post('sprints/:id/start')
  async startSprint(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.sprintManager(req)
    await this.sprints.start(id, this.actorId(req))
    return { ok: true }
  }

  @HttpCode(200)
  @Post('sprints/:id/close')
  async closeSprint(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    await this.sprintManager(req)
    await this.sprints.close(id, body, this.actorId(req))
    return { ok: true }
  }

  @Get('board')
  async board(@Query('sprintId') sprintId?: string, @Query('swimlane') swimlane?: string, @Query('filters') filtersStr?: string) {
    // 못 읽는 조건은 500 이 아니라 «입력을 확인해 주세요»다.
    let filters: unknown
    if (filtersStr) {
      try {
        filters = JSON.parse(filtersStr)
      } catch {
        throw new UnprocessableEntityException({ code: 'validation_failed', message: '보드 조건을 읽을 수 없습니다.' })
      }
    }
    return this.sprints.board(await this.projectId(), sprintId || undefined, swimlane, filters)
  }

  // ===== P5: 이슈 AI·질의 =====

  @Post('issues/:id/draft')
  async issueDraft(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { fields: string[] }) {
    return this.issues.draft(id, (req as any).userId as string, body.fields)
  }

  @Post('issues/:id/estimate')
  async issueEstimate(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.issues.estimate(id, (req as any).userId as string)
  }

  @Post('issues/query/draft')
  async queryDraft(@Req() req: FastifyRequest, @Body() body: { prompt: string }) {
    return this.queries.draft(await this.projectId(), body?.prompt ?? '', (req as any).userId as string)
  }

  @Post('issues/export')
  async exportCsv(@Req() req: FastifyRequest, @Body() body: { q?: QueryNode; columns?: string[] }) {
    const { where } = await this.queries.compile(await this.projectId(), this.actorId(req), body.q ?? null)
    return this.queries.exportCsv(where, body.columns ?? [], this.actorId(req))
  }


  // ===== P8: 스프린트 추가 =====

  @Get('backlog')
  async backlog() {
    return this.sprints.backlog(await this.projectId())
  }

  @Get('sprints/:id/issues')
  async sprintIssues(@Param('id') id: string) {
    return this.sprints.issues(id)
  }

  @Patch('sprints/:id')
  async patchSprint(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { name?: string; goal?: string; startsOn?: string; endsOn?: string }) {
    await this.sprintManager(req)
    return this.sprints.update(id, body, this.actorId(req))
  }

  @Delete('sprints/:id')
  async removeSprint(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.sprintManager(req)
    return this.sprints.remove(id, this.actorId(req))
  }

  @Get('sprints/:id/incomplete')
  async sprintIncomplete(@Param('id') id: string) {
    return this.sprints.incomplete(id)
  }

  @Get('sprints/:id/capacity')
  async sprintCapacity(@Param('id') id: string) {
    return this.sprints.capacity(id)
  }

  @Post('backlog/reorder')
  async reorderBacklog(@Req() req: FastifyRequest, @Body() body: { items: Array<{ id: string; order: number }> }) {
    await this.may(req, 'issue_edit')
    return this.sprints.reorderBacklog(body.items)
  }

}
