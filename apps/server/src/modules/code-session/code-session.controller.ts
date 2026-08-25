import { Controller, Get, Post, Patch, Delete, HttpCode, Body, Param, Query, Req } from '@nestjs/common'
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
  async create(@Req() req: FastifyRequest, @Body() body: { epicId: string; title?: string }) {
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

  @Delete('sessions/:id/grants/:grantId')
  async revokeGrant(@Req() req: FastifyRequest, @Param('id') id: string, @Param('grantId') grantId: string) {
    return this.sessions.revokeGrant(id, grantId, (req as any).userId as string)
  }

  // ===== 체크포인트 =====

  @Post('sessions/:id/checkpoints')
  async checkpoint(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { turnId: string }) {
    return this.sessions.checkpoint(id, body.turnId, (req as any).userId as string)
  }

  @Get('sessions/:id/repo-map')
  async repoMap(@Req() req: FastifyRequest, @Param('id') id: string, @Query('mentioned') mentioned?: string) {
    void req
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

  @Post('sessions/:id/processes/:procId/stop')
  async stopProcess(@Req() req: FastifyRequest, @Param('id') id: string, @Param('procId') procId: string) {
    return this.sessions.stopProcess(id, procId, (req as any).userId as string)
  }

  @Get('sessions/:id/processes')
  async listProcesses(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.listProcesses(id, (req as any).userId as string)
  }

  // ===== 코드 인덱스 =====

  @Post('sessions/:id/index')
  async buildIndex(@Param('id') id: string, @Body() body: { rootPath: string }) {
    return this.index.build(id, body.rootPath)
  }

  @Get('sessions/:id/index')
  async indexStatus(@Param('id') id: string) {
    return this.index.status(id)
  }

  @Post('sessions/:id/index/symbols')
  async addSymbol(@Param('id') id: string, @Body() body: any) {
    return this.index.addSymbol(id, body)
  }

  @Get('sessions/:id/index/symbols')
  async findSymbols(@Param('id') id: string, @Query('name') name?: string) {
    return this.index.findSymbols(id, name)
  }

  @Post('sessions/:id/index/refs')
  async addRef(@Param('id') id: string, @Body() body: any) {
    return this.index.addRef(id, body)
  }

  @Get('sessions/:id/index/impact')
  async impactAnalysis(@Param('id') id: string, @Query('symbolName') symbolName: string) {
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

  @Post('turns/:turnId/edits/:editId/apply')
  async applyEdit(@Req() req: FastifyRequest, @Param('turnId') turnId: string, @Param('editId') editId: string, @Body() body: { excludeLines?: number[] }) {
    return this.sessions.applyEdit(turnId, editId, (req as any).userId as string, body.excludeLines ?? [])
  }

  @Post('turns/:turnId/commands/:cmdId/approve')
  async approveCommand(@Req() req: FastifyRequest, @Param('turnId') turnId: string, @Param('cmdId') cmdId: string) {
    return this.sessions.approveCommand(turnId, cmdId, (req as any).userId as string)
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
  async rebuildIndex(@Param('id') id: string) {
    return this.index.rebuild(id)
  }

  @Post('checkpoints/:id/revert')
  async revertCheckpointById(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.revertCheckpointById(id, (req as any).userId as string)
  }

  // ===== 로컬 승인 — 제외 경로·승인 CRUD =====

  @Get('grants/exclusions')
  async listExclusions(@Query('sessionId') sessionId?: string) {
    return this.sessions.listExclusions(sessionId)
  }

  @Post('grants/exclusions')
  async addExclusion(@Req() req: FastifyRequest, @Body() body: { sessionId?: string; pattern: string }) {
    return this.sessions.addExclusion(body.sessionId ?? null, body.pattern, (req as any).userId as string)
  }

  @Delete('grants/exclusions')
  async removeExclusion(@Body() body: { id: string }) {
    return this.sessions.removeExclusion(body.id)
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
