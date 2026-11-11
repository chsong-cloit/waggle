import { Controller, Get, Post, Patch, Delete, Body, Param, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { DocService, type DocFileInput } from './doc.service.js'
import { DocDigestService } from './doc-digest.service.js'
import { DocStaleService } from './doc-stale.service.js'

/**
 * 팀 문서 컨트롤러 — `knowledge` 화면(R-29~R-33).
 * T-51~T-55 백엔드 라우트.
 */
@Controller('api')
export class DocController {
  constructor(
    private readonly docs: DocService,
    private readonly indexer: DocDigestService,
    private readonly stale: DocStaleService,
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

  /** `POST /api/docs/:id/digest` — 지금 게시본의 요약·핵심어를 다시 읽는다 */
  @Post('docs/:id/digest')
  async digest(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.indexer.redigest(id, (req as any).userId as string)
  }

  /**
   * `POST /api/docs` — 올린다. `state` 로 개인 문서 / 팀 문서를 고르고, `file` 을 주면 **그 파일이 문서가 된다.**
   */
  @Post('docs')
  async create(
    @Req() req: FastifyRequest,
    @Body() body: { title?: string; epicId?: string | null; content?: string; state?: string; file?: DocFileInput },
  ) {
    const userId = (req as any).userId as string
    return this.docs.create(userId, {
      title: body?.title, epicId: body?.epicId, content: body?.content, state: body?.state, file: body?.file,
    })
  }

  /** `GET /api/docs/:id` — 상세 */
  @Get('docs/:id')
  async get(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.docs.get(id, (req as any).userId as string)
  }

  /** `PATCH /api/docs/:id` — 고친다(제목 · 본문 · 소속 에픽 · 개인 ↔ 팀). 팀 문서는 저장하는 순간 팀에 나간다. */
  @Patch('docs/:id')
  async update(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Body() body: { title?: string; content?: string; state?: string; epicId?: string | null; version: number },
  ) {
    return this.docs.update(
      id, { title: body.title, content: body.content, state: body.state, epicId: body.epicId }, body.version, (req as any).userId as string,
    )
  }

  /** `POST /api/docs/:id/file` — 파일을 바꿔 올린다(파일로 올린 문서의 새 판). */
  @Post('docs/:id/file')
  async replaceFile(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: DocFileInput & { version: number }) {
    return this.docs.replaceFile(id, (req as any).userId as string, body, body.version)
  }

  /** `DELETE /api/docs/:id` — 삭제 */
  @Delete('docs/:id')
  async remove(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.docs.remove(id, (req as any).userId as string)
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
    @Body() body: DocFileInput,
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

  /** «확인했습니다» — 가리키는 코드가 바뀌었지만 문서는 그대로 맞다(F-11 · R-138). */
  @Post('docs/:id/stale/confirm')
  async confirmStale(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.stale.confirm(id, (req as any).userId as string)
  }


}
