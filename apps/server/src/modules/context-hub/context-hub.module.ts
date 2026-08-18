import {
  Body,
  Controller,
  Get,
  Module,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common'
import type { FastifyReply } from 'fastify'
import {
  CreateDoc,
  DocQuery,
  MarkUnfit,
  RequestPromotion,
  RestoreRevision,
  UpdateDoc,
} from '@waggle/contracts'
import { AuthGuard, type AuthedRequest } from '../identity/auth.guard.js'
import { SkillsModule } from '../skills/skills.module.js'
import { WorkGraphModule } from '../work-graph/work-graph.module.js'
import { ZodPipe } from '../../zod.pipe.js'
import { BundleService } from './bundle.service.js'
import { DocIndexService } from './doc-index.service.js'
import { DocQueryService } from './doc-query.service.js'
import { DocService } from './doc.service.js'

@Controller('api/docs')
@UseGuards(AuthGuard)
class DocController {
  constructor(private readonly docs: DocService) {}

  /** `epicId` 를 주면 그 에픽에 묶인 문서만 — 에픽 단위 컨텍스트의 문서 축. */
  @Get()
  list(
    @Req() req: AuthedRequest,
    @Query('projectId') projectId: string,
    @Query('epicId') epicId?: string,
  ) {
    return this.docs.list(projectId, req.principal!, epicId || undefined)
  }

  @Post()
  create(@Req() req: AuthedRequest, @Body(new ZodPipe(CreateDoc)) body: CreateDoc) {
    return this.docs.create(body, req.principal!)
  }

  @Get(':id')
  get(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.docs.get(id, req.principal!)
  }

  @Get(':id/history')
  history(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.docs.history(id, req.principal!)
  }

  @Post(':id/revisions')
  update(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(UpdateDoc)) body: UpdateDoc,
  ) {
    return this.docs.update(id, body, req.principal!)
  }

  @Post(':id/restore')
  restore(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(RestoreRevision)) body: RestoreRevision,
  ) {
    return this.docs.restore(id, body.revision, req.principal!)
  }

  /**
   * 승격 **요청**. 이 엔드포인트는 팀 문서를 만들지 않는다 — 승인 요청을 열 뿐이다.
   * 확정 경로는 승인 처리(`POST /api/approvals/:id`) 하나뿐이다(AD-6).
   */
  @Post(':id/promotion-requests')
  requestPromotion(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(RequestPromotion)) body: RequestPromotion,
  ) {
    return this.docs.requestPromotion(id, body, req.principal!)
  }
}

/**
 * 팀 문서 자연어 질의 (FR-24).
 *
 * `POST` 인 이유는 질문이 URL 에 남지 않게 하기 위해서다 — 질문 문자열은 프록시 로그·
 * 브라우저 이력에 남기에 부적절한 내용을 담을 수 있다.
 */
@Controller('api/doc-query')
@UseGuards(AuthGuard)
class DocQueryController {
  constructor(
    private readonly queries: DocQueryService,
    private readonly index: DocIndexService,
  ) {}

  @Post()
  ask(@Req() req: AuthedRequest, @Body(new ZodPipe(DocQuery)) body: DocQuery) {
    return this.queries.ask(body, req.principal!)
  }

  /** 재색인 — 색인은 승인 스냅샷에서 언제든 다시 만들 수 있는 파생물이다. */
  @Post('reindex')
  async reindex(@Req() req: AuthedRequest, @Query('projectId') projectId: string) {
    await this.projectsGuard(projectId, req)
    return this.index.reindexProject(projectId)
  }

  /** 재색인도 프로젝트 구성원만 — 색인 결과가 문서 존재 여부를 흘리지 않게 한다. */
  private async projectsGuard(projectId: string, req: AuthedRequest): Promise<void> {
    await this.queries.assertReadable(projectId, req.principal!)
  }
}

/** 컨텍스트 번들 (FR-4). 구성은 결정적 신호만 쓴다(AD-14) — LLM 호출이 없다. */
@Controller('api/work-items/:id/bundle')
@UseGuards(AuthGuard)
class BundleController {
  constructor(private readonly bundles: BundleService) {}

  @Get()
  get(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.bundles.get(id, req.principal!)
  }

  /** 재구성 — 번들은 파생물이라 언제든 다시 만들 수 있다. */
  @Post('build')
  build(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.bundles.build(id, req.principal!)
  }

  @Get('export')
  export(@Req() req: AuthedRequest, @Param('id') id: string) {
    const origin = `${req.protocol}://${req.headers.host ?? 'localhost:3000'}`
    return this.bundles.exportBundle(id, origin, req.principal!)
  }

  /** 세션 스니펫이 그대로 파이프할 수 있는 원본 마크다운. */
  @Get('export.md')
  async exportMarkdown(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const origin = `${req.protocol}://${req.headers.host ?? 'localhost:3000'}`
    const out = await this.bundles.exportBundle(id, origin, req.principal!)
    void reply.type('text/markdown; charset=utf-8').send(out.markdown)
  }
}

@Controller('api/bundle-items')
@UseGuards(AuthGuard)
class BundleItemController {
  constructor(private readonly bundles: BundleService) {}

  /** 부적합 표시(무관/불충분). `reason: null` 이면 해제한다. */
  @Post(':itemId/unfit')
  markUnfit(
    @Req() req: AuthedRequest,
    @Param('itemId') itemId: string,
    @Body(new ZodPipe(MarkUnfit)) body: MarkUnfit,
  ) {
    return this.bundles.markUnfit(itemId, body.reason, req.principal!)
  }

  /** SM-1 의 품질 견제 지표 — 개인별로 집계하지 않는다. */
  @Get('unfit-rate')
  unfitRate(@Req() req: AuthedRequest, @Query('projectId') projectId: string) {
    return this.bundles.unfitRate(projectId, req.principal!)
  }
}

@Module({
  imports: [WorkGraphModule, SkillsModule],
  controllers: [DocController, DocQueryController, BundleController, BundleItemController],
  providers: [DocService, BundleService, DocIndexService, DocQueryService],
  exports: [DocService, BundleService, DocIndexService],
})
export class ContextHubModule {}
