import { Controller, Get, Post, Put, Patch, Delete, HttpCode, Body, Param, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { CodeSessionService } from './code-session.service.js'
import { CodeIndexService } from './code-index.service.js'

/**
 * 코딩 세션 컨트롤러 — `code-session` 화면(R-43~R-58).
 * T-61~T-6F 백엔드 라우트.
 */
@Controller('api')
export class CodeSessionController {
  constructor(
    private readonly sessions: CodeSessionService,
    private readonly index: CodeIndexService,
  ) {}

  // ===== 세션 수명 =====

  @Post('sessions')
  async create(
    @Req() req: FastifyRequest,
    // `input`·`folder` — 에픽도 이슈도 안 골랐을 때 첫 말과 작업 폴더로 자리를 정한다(자동 편성)
    @Body() body: { epicId?: string; issueId?: string; title?: string; input?: string; folder?: string },
  ) {
    return this.sessions.create((req as any).userId as string, body)
  }

  @Get('sessions')
  async list(@Req() req: FastifyRequest, @Query('epicId') epicId?: string) {
    return this.sessions.list((req as any).userId as string, epicId)
  }

  @Get('sessions/:id')
  async get(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.get(id, (req as any).userId as string)
  }

  /** «지금 이 이슈»로 고를 수 있는 이슈들 — 세션의 경계는 서버가 안다. */
  @Get('sessions/:id/issues')
  async candidateIssues(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.listCandidateIssues(id, (req as any).userId as string)
  }

  @Patch('sessions/:id')
  async updateSettings(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    return this.sessions.updateSettings(id, (req as any).userId as string, body)
  }

  @Post('sessions/:id/close')
  async close(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.close(id, (req as any).userId as string)
  }

  // ===== 턴 =====

  @Post('sessions/:id/turns')
  async createTurn(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { input: string }) {
    return this.sessions.createTurn(id, (req as any).userId as string, body.input)
  }

  @Get('sessions/:id/turns')
  async listTurns(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.listTurns(id, (req as any).userId as string)
  }

  // ===== 승인 =====

  @Post('sessions/:id/grants')
  async grant(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    return this.sessions.grantAccess(id, (req as any).userId as string, body)
  }

  @Get('sessions/:id/grants')
  async listGrants(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.listGrants(id, (req as any).userId as string)
  }

  /*
   * 승인 철회는 `DELETE /api/grants/:id` 하나다.
   * 세션 경로를 낀 짝(`sessions/:id/grants/:grantId`)은 아무도 안 불렀다 —
   * **같은 일을 하는 길이 둘이면 언젠가 한쪽만 고쳐진다.**
   */

  // ===== 체크포인트 =====

  @Post('sessions/:id/checkpoints')
  async checkpoint(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { turnId: string }) {
    return this.sessions.checkpoint(id, body.turnId, (req as any).userId as string)
  }

  /** 지금 어느 브랜치 위에서 도는가 + 커밋 메시지 초안. */
  @Get('sessions/:id/git')
  async git(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.git(id, (req as any).userId as string)
  }

  /*
   * 지도·색인 자리는 **세션 주인만** 부른다(A-10). 전에는 요청자를 안 봐서, 세션 id 만 알면
   * 남의 컴퓨터에 있는 저장소의 뼈대·심볼·영향 범위를 물을 수 있었다 — 그 사람의 앱에 일을 시키면서.
   */
  @Get('sessions/:id/repo-map')
  async repoMap(@Req() req: FastifyRequest, @Param('id') id: string, @Query('mentioned') mentioned?: string) {
    await this.index.ownedBy(id, (req as any).userId as string)
    return this.index.repoMap(id, mentioned ? mentioned.split(',').filter(Boolean) : [])
  }

  @Get('sessions/:id/checkpoints')
  async checkpoints(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.checkpoints(id, (req as any).userId as string)
  }

  @Post('sessions/:id/checkpoints/:cpId/revert')
  async revert(@Req() req: FastifyRequest, @Param('id') id: string, @Param('cpId') cpId: string) {
    return this.sessions.revertCheckpoint(id, cpId, (req as any).userId as string)
  }

  // ===== 장기 프로세스 =====

  @Post('sessions/:id/processes')
  async startProcess(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { command: string }) {
    return this.sessions.startProcess(id, (req as any).userId as string, body.command)
  }

  @Post('turns/:turnId/processes/:artifactId/start')
  async approveProcess(@Req() req: FastifyRequest, @Param('turnId') turnId: string, @Param('artifactId') artifactId: string) {
    return this.sessions.approveProcess(turnId, artifactId, (req as any).userId as string)
  }

  /** 「건너뛰기」 — 이 프로세스는 띄우지 않는다. */
  @Post('turns/:turnId/processes/:artifactId/decline')
  async declineProcess(@Req() req: FastifyRequest, @Param('turnId') turnId: string, @Param('artifactId') artifactId: string) {
    return this.sessions.declineProcess(turnId, artifactId, (req as any).userId as string)
  }

  @Post('sessions/:id/processes/:procId/stop')
  async stopProcess(@Req() req: FastifyRequest, @Param('id') id: string, @Param('procId') procId: string) {
    return this.sessions.stopProcess(id, procId, (req as any).userId as string)
  }

  @Get('sessions/:id/processes')
  async listProcesses(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.listProcesses(id, (req as any).userId as string)
  }

  // ===== 코드 인덱스 =====

  /**
   * 지도를 만드는 것은 **앱**이다 — 파일이 거기 있다.
   * `rootPath` 를 받지 않는 이유: 앱은 승인된 폴더 하나만 알고, 그게 곧 뿌리다.
   * 서버가 경로를 지정하면 승인 밖을 색인하라고 시킬 수 있게 된다.
   */
  @Post('sessions/:id/index')
  async buildIndex(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.index.ownedBy(id, (req as any).userId as string)
    return this.index.build(id)
  }

  @Get('sessions/:id/index')
  async indexStatus(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.index.ownedBy(id, (req as any).userId as string)
    return this.index.status(id)
  }

  /*
   * `POST .../index/symbols` · `POST .../index/refs` 는 없앴다.
   * 서버가 지도를 DB 에 들고 있던 시절, 한 줄씩 채워 넣던 자리다 —
   * 지금은 앱이 자기 파일에서 통째로 뽑으므로 밖에서 끼워 넣을 이유가 없다.
   */

  @Get('sessions/:id/index/symbols')
  async findSymbols(@Req() req: FastifyRequest, @Param('id') id: string, @Query('name') name?: string) {
    await this.index.ownedBy(id, (req as any).userId as string)
    return this.index.findSymbols(id, name)
  }

  @Get('sessions/:id/index/impact')
  async impactAnalysis(@Req() req: FastifyRequest, @Param('id') id: string, @Query('symbolName') symbolName: string) {
    await this.index.ownedBy(id, (req as any).userId as string)
    return this.index.impactAnalysis(id, symbolName)
  }

  // ===== P1: 턴 제어 =====

  @Post('sessions/:id/turns/:turnId/cancel')
  async cancelTurn(@Req() req: FastifyRequest, @Param('id') id: string, @Param('turnId') turnId: string) {
    return this.sessions.cancelTurn(id, turnId, (req as any).userId as string)
  }

  @Post('turns/:turnId/plan/approve')
  async approvePlan(@Req() req: FastifyRequest, @Param('turnId') turnId: string, @Body() body: { steps: unknown[] }) {
    return this.sessions.approvePlan(turnId, (req as any).userId as string, body.steps)
  }

  /** 「다시 계획」 — 거절은 승인의 반대편이지 탐색 중단이 아니다. */
  @Post('turns/:turnId/plan/reject')
  async rejectPlan(@Req() req: FastifyRequest, @Param('turnId') turnId: string, @Body() body: { why?: string }) {
    return this.sessions.rejectPlan(turnId, (req as any).userId as string, body?.why ?? '')
  }

  /** 제안된 완료 조건 체크를 실제로 켠다 — 그 뒤는 원래 있던 전이 규칙이 이어받는다. */
  @Post('turns/:turnId/dod/apply')
  async applyDodCheck(
    @Req() req: FastifyRequest,
    @Param('turnId') turnId: string,
    @Body() body: { artifactId: string; ids: string[] },
  ) {
    return this.sessions.applyDodCheck(
      turnId, (req as any).userId as string, body.artifactId, Array.isArray(body.ids) ? body.ids : [],
    )
  }

  /**
   * AI 가 제안한 코멘트를 이슈에 붙인다.
   *
   * **자동 승인이 닿지 않는 자리다**(기획서 §6.1 «공유 상태 변경»). 세션의 자동
   * 승인은 내 작업 폴더에만 걸린다 — 팀이 읽는 것은 사람이 누른다.
   */
  @Post('turns/:turnId/comments/:artifactId/apply')
  async applyIssueComment(
    @Req() req: FastifyRequest,
    @Param('turnId') turnId: string,
    @Param('artifactId') artifactId: string,
  ) {
    return this.sessions.applyIssueComment(turnId, (req as any).userId as string, artifactId)
  }

  /** AI 가 제안한 상태 이동을 실제로 옮긴다 — 검증·후처리는 전이 규칙이 그대로 돈다. */
  @Post('turns/:turnId/transitions/:artifactId/apply')
  async applyIssueTransition(
    @Req() req: FastifyRequest,
    @Param('turnId') turnId: string,
    @Param('artifactId') artifactId: string,
  ) {
    return this.sessions.applyIssueTransition(turnId, (req as any).userId as string, artifactId)
  }

  @Post('turns/:turnId/edits/:editId/apply')
  async applyEdit(@Req() req: FastifyRequest, @Param('turnId') turnId: string, @Param('editId') editId: string, @Body() body: { excludeLines?: number[] }) {
    return this.sessions.applyEdit(turnId, editId, (req as any).userId as string, body.excludeLines ?? [])
  }

  /** 「건너뛰기」 — 이 변경은 반영하지 않는다. */
  @Post('turns/:turnId/edits/:editId/decline')
  async declineEdit(@Req() req: FastifyRequest, @Param('turnId') turnId: string, @Param('editId') editId: string) {
    return this.sessions.declineEdit(turnId, editId, (req as any).userId as string)
  }

  /** 승인 대기 중인 MCP 도구 호출을 실제로 보낸다 — 명령 승인과 같은 모양이다. */
  @Post('turns/:turnId/mcp/:artifactId/approve')
  async approveMcpCall(@Req() req: FastifyRequest, @Param('turnId') turnId: string, @Param('artifactId') artifactId: string) {
    return this.sessions.approveMcpCall(turnId, artifactId, (req as any).userId as string)
  }

  @Post('turns/:turnId/commands/:cmdId/approve')
  async approveCommand(@Req() req: FastifyRequest, @Param('turnId') turnId: string, @Param('cmdId') cmdId: string) {
    return this.sessions.approveCommand(turnId, cmdId, (req as any).userId as string)
  }

  /** 「건너뛰기」 — 이 MCP 호출은 부르지 않는다. 명령 카드와 같은 반대편 버튼이다. */
  @Post('turns/:turnId/mcp/:artifactId/decline')
  async declineMcpCall(@Req() req: FastifyRequest, @Param('turnId') turnId: string, @Param('artifactId') artifactId: string) {
    return this.sessions.declineMcpCall(turnId, artifactId, (req as any).userId as string)
  }

  /** 「건너뛰기」 — 이 명령은 돌리지 않는다. 승인 카드의 반대편이다. */
  @Post('turns/:turnId/commands/:cmdId/decline')
  async declineCommand(@Req() req: FastifyRequest, @Param('turnId') turnId: string, @Param('cmdId') cmdId: string) {
    return this.sessions.declineCommand(turnId, cmdId, (req as any).userId as string)
  }

  @Post('turns/:turnId/verify/stop')
  async stopVerify(@Req() req: FastifyRequest, @Param('turnId') turnId: string) {
    return this.sessions.stopVerify(turnId, (req as any).userId as string)
  }

  @Post('turns/:turnId/probes/stop')
  async stopProbes(@Req() req: FastifyRequest, @Param('turnId') turnId: string) {
    return this.sessions.stopProbes(turnId, (req as any).userId as string)
  }

  // ===== P2: 컨텍스트·보조·승인 =====

  @Get('sessions/:id/context')
  async getContext(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.getContext(id, (req as any).userId as string)
  }

  /** 꼭 볼 팀 문서를 고정한다 — 고정 안 한 문서는 턴마다 요청에 맞춰 고른다. */
  @Get('sessions/:id/docs')
  async refDocs(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.refDocs(id, (req as any).userId as string)
  }

  @Put('sessions/:id/docs')
  async setRefDocs(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { docIds?: string[] }) {
    return this.sessions.setRefDocs(id, (req as any).userId as string, body.docIds ?? [])
  }

  /** 인계 글의 초안 — 기록에서 지은 글과, 남길 이슈. 아무것도 쓰지 않는다(R-143). */
  @Get('sessions/:id/handoff')
  async handoffDraft(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.handoffDraft(id, (req as any).userId as string)
  }

  /** 인계 남기기 — `{ text }` 를 이 세션이 가리키는 이슈의 코멘트로. */
  @Post('sessions/:id/handoff')
  async postHandoff(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { text?: unknown }) {
    return this.sessions.postHandoff(id, (req as any).userId as string, body?.text)
  }

  @Post('sessions/:id/resume-note')
  async saveResumeNote(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { note: string }) {
    return this.sessions.saveResumeNote(id, (req as any).userId as string, body.note)
  }

  @Get('sessions/:id/denied-access')
  async listDeniedAccess(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.listDeniedAccess(id, (req as any).userId as string)
  }

  @HttpCode(200)
  @Post('sessions/:id/worktree/exit')
  async exitWorktree(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { action: 'apply' | 'discard' | 'keep' }) {
    return this.sessions.exitWorktree(id, (req as any).userId as string, body.action ?? 'keep')
  }

  @Get('sessions/:id/progress')
  async progress(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.progress(id, (req as any).userId as string)
  }

  @Get('sessions/:id/tree')
  async tree(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.tree(id, (req as any).userId as string)
  }

  @Get('sessions/:id/file')
  async readFile(@Req() req: FastifyRequest, @Param('id') id: string, @Query('path') path: string) {
    return this.sessions.readFile(id, (req as any).userId as string, path)
  }

  @Post('sessions/:id/index/rebuild')
  async rebuildIndex(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.index.ownedBy(id, (req as any).userId as string)
    return this.index.rebuild(id)
  }

  /*
   * 되돌리기는 `POST /api/sessions/:id/checkpoints/:cpId/revert` 하나다.
   * 세션 없이 체크포인트 id 만 받는 짝은 아무도 안 불렀고, 그 길로는 «누구의
   * 세션인가» 를 한 번 더 조회해야 한다 — 세션을 아는 길이 더 곧다.
   */

  // ===== 로컬 승인 — 제외 경로·승인 CRUD =====

  @Get('grants/exclusions')
  async listExclusions(@Req() req: FastifyRequest, @Query('sessionId') sessionId?: string) {
    return this.sessions.listExclusions(sessionId, (req as any).userId as string)
  }

  @Post('grants/exclusions')
  async addExclusion(@Req() req: FastifyRequest, @Body() body: { sessionId?: string; pattern: string }) {
    return this.sessions.addExclusion(body.sessionId ?? null, body.pattern, (req as any).userId as string)
  }

  @Delete('grants/exclusions')
  async removeExclusion(@Req() req: FastifyRequest, @Body() body: { id: string }) {
    return this.sessions.removeExclusion(body.id, (req as any).userId as string)
  }

  @Patch('grants/:id')
  async updateGrant(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { mode?: 'read' | 'write'; revoked?: boolean }) {
    return this.sessions.updateGrant(id, (req as any).userId as string, body)
  }

  @Delete('grants/:id')
  async deleteGrant(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.deleteGrant(id, (req as any).userId as string)
  }
}
