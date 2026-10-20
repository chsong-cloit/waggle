import { Controller, Get, Post, Patch, Delete, Body, Param, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { DocService } from './doc.service.js'
import { DocDigestService } from './doc-digest.service.js'

/**
 * 팀 문서 컨트롤러 — `knowledge` 화면(R-29~R-33).
 * T-51~T-55 백엔드 라우트.
 */
@Controller('api')
export class DocController {
  constructor(
    private readonly docs: DocService,
    private readonly indexer: DocDigestService,
  ) {}

  /** `GET /api/docs?epicId=&state=&q=` — 목록. `q` 가 있으면 제목·본문·요약·핵심어로 찾는다. */
  @Get('docs')
  async list(
    @Req() req: FastifyRequest,
    @Query('epicId') epicId?: string,
    @Query('state') state?: string,
    @Query('authorId') authorId?: string,
    @Query('q') q?: string,
  ) {
    return this.docs.list((req as any).userId as string, { epicId, state, authorId, q })
  }

  /** `POST /api/docs/:id/digest` — 지금 승인본의 요약·핵심어를 다시 읽는다 */
  @Post('docs/:id/digest')
  async digest(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.indexer.redigest(id, (req as any).userId as string)
  }

  /** `POST /api/docs` — 생성 */
  @Post('docs')
  async create(@Req() req: FastifyRequest, @Body() body: { title: string; epicId?: string; content?: string }) {
    const userId = (req as any).userId as string
    return this.docs.create(userId, body)
  }

  /** `GET /api/docs/:id` — 상세 */
  @Get('docs/:id')
  async get(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.docs.get(id, (req as any).userId as string)
  }

  /** `PATCH /api/docs/:id` — 본문 편집 */
  @Patch('docs/:id')
  async update(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { title?: string; content?: string; version: number }) {
    return this.docs.update(id, { title: body.title, content: body.content }, body.version, (req as any).userId as string)
  }

  /** `DELETE /api/docs/:id` — 삭제 */
  @Delete('docs/:id')
  async remove(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.docs.remove(id, (req as any).userId as string)
  }

  /** `POST /api/docs/:id/promote` — 승격 요청 */
  @Post('docs/:id/promote')
  async promote(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.docs.promote(id, (req as any).userId as string)
  }

  /**
   * `POST /api/docs/:id/approve` — 승인 → 스냅샷 발행.
   * `version` 은 승인하는 사람이 화면에서 본 판이다 — 주면 그 판일 때만 굳는다.
   */
  @Post('docs/:id/approve')
  async approve(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body?: { version?: unknown }) {
    const userId = (req as any).userId as string
    const user = await this.docs.getUserRole(userId)
    const seen = typeof body?.version === 'number' && Number.isInteger(body.version) ? body.version : undefined
    return this.docs.approve(id, userId, user?.role ?? 'member', seen)
  }

  /** `POST /api/docs/:id/reject` — 반려 (사유 필수) */
  @Post('docs/:id/reject')
  async reject(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { reason?: string }) {
    const userId = (req as any).userId as string
    const user = await this.docs.getUserRole(userId)
    return this.docs.reject(id, userId, user?.role ?? 'member', body?.reason)
  }

  /** `POST /api/docs/:id/withdraw` — 검토 요청 취소 (검토를 요청한 사람만 · 검토 중일 때만) */
  @Post('docs/:id/withdraw')
  async withdraw(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.docs.withdraw(id, (req as any).userId as string)
  }

  /** `GET /api/docs/:id/diff` — 수정본 대조 */
  @Get('docs/:id/diff')
  async diff(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.docs.diff(id, (req as any).userId as string)
  }

  /** `GET /api/docs/:id/snapshots` — 스냅샷 이력 */
  @Get('docs/:id/snapshots')
  async snapshots(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.docs.snapshots(id, (req as any).userId as string)
  }

  /** `GET /api/docs/snapshot/:snapshotId/section/:anchor` — 문단 앵커 */
  @Get('docs/snapshot/:snapshotId/section/:anchor')
  async section(@Req() req: FastifyRequest, @Param('snapshotId') snapshotId: string, @Param('anchor') anchor: string) {
    return this.docs.section(snapshotId, anchor, (req as any).userId as string)
  }

  // ===== P8: 팀 문서 추가 =====

  @Post('docs/:id/attachments')
  async docAttachment(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Body() body: { filename: string; mimeType?: string; contentBase64: string },
  ) {
    return this.docs.addAttachment(id, (req as any).userId as string, body)
  }

  @Get('docs/:id/attachments')
  async listDocAttachments(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.docs.listAttachments(id, (req as any).userId as string)
  }

  @Get('docs/:id/history')
  async docHistory(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.docs.history(id, (req as any).userId as string)
  }

  @Delete('docs/:id/revision')
  async discardRevision(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.docs.discardRevision(id, (req as any).userId as string)
  }

}
