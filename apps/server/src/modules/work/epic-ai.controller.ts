import { Controller, Get, Post, Body, Param, Req, Res, HttpCode, NotFoundException } from '@nestjs/common'
import type { FastifyRequest, FastifyReply } from 'fastify'
import { EpicAiService } from './epic-ai.service.js'
import { AttachmentService } from './attachment.service.js'
import { RunService } from '../llm/run.service.js'
import { PrismaService } from '../../prisma.service.js'
import { resolveGround, IMAGE_KIND } from '../llm/grounding.js'

/**
 * 에픽 AI 컨트롤러 — «AI로 채우기» · «이슈로 쪼개기» · 근거 조회 · 실행 이력.
 *
 * A-14: 근거 없는 AI 산출물은 text:null, reason:"no_grounds"
 * AI 미연결 → 503 ai_unavailable
 */
@Controller('api')
export class EpicAiController {
  constructor(
    private readonly epicAi: EpicAiService,
    private readonly runs: RunService,
    private readonly prisma: PrismaService,
    private readonly attachments: AttachmentService,
  ) {}

  /** `GET /api/epics/:id/draft/eligibility` — 팀 문서 0건 판정 */
  @Get('epics/:id/draft/eligibility')
  async eligibility(@Param('id') id: string) {
    return this.epicAi.eligibility(id)
  }

  /** `POST /api/epics/:id/draft` — AI로 채우기. `instruction` 은 사용자가 적어 준 자연어. */
  @Post('epics/:id/draft')
  async draft(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Body() body: { fields: string[]; instruction?: string },
  ) {
    const actorId = (req as any).userId as string
    return this.epicAi.draft(id, actorId, body.fields, body.instruction)
  }

  /** `POST /api/epics/:id/split` — 이슈로 쪼개기 (생성 안 함) */
  @Post('epics/:id/split')
  async split(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Body() body: { instruction?: string } = {},
  ) {
    const actorId = (req as any).userId as string
    return this.epicAi.split(id, actorId, body.instruction)
  }

  /** `POST /api/epics/:id/split/dedupe` — 후보 중복 재판정 */
  @Post('epics/:id/split/dedupe')
  async dedupe(@Param('id') id: string, @Body() body: { candidates: Array<{ title: string; id?: string }> }) {
    return this.epicAi.dedupe(id, body.candidates)
  }

  /** `POST /api/issues/bulk` — 선택한 N건 만들기 (원자적) */
  @Post('issues/bulk')
  async bulkCreate(
    @Req() req: FastifyRequest,
    @Body() body: {
      epicId: string
      items: Array<{ title: string; dod: Array<{ id: string; text: string; checked: boolean }>; size: number | null; type: string }>
      runId: string
    },
  ) {
    const actorId = (req as any).userId as string
    return this.epicAi.bulkCreate(body.epicId, body.items, body.runId, actorId)
  }

  /** `POST /api/issues/bulk/undo` — 10초 되돌리기 */
  @Post('issues/bulk/undo')
  @HttpCode(204)
  async undo(@Body() body: { undoToken: string }) {
    await this.epicAi.undo(body.undoToken)
  }

  /** `GET /api/grounds/:id` — 근거 → 인용 문단 */
  @Get('grounds/:id')
  async grounds(@Param('id') id: string) {
    const provenance = await this.prisma.provenance.findUnique({ where: { id } })
    if (!provenance) {
      return { code: 'target_gone', message: '대상이 사라졌습니다.' }
    }

    const resolved = await resolveGround(this.prisma, provenance)
    if (resolved.gone) {
      return { code: 'target_gone', message: '대상이 사라졌습니다.' }
    }
    return resolved
  }

  /**
   * `GET /api/grounds/:id/image` — 근거로 쓰인 그림.
   *
   * **첨부가 지워진 뒤에도 나온다.** 근거는 「그때 이 그림을 보고 만들었다」는 기록이라
   * 원본을 지웠다고 사라지면 안 된다(A-12). 파일이 남아 있는 것은 첨부 삭제가 근거로
   * 쓰인 해시를 건너뛰기 때문이다(`AttachmentService.usedAsGround`).
   */
  @Get('grounds/:id/image')
  async groundImage(@Param('id') id: string, @Res() reply: FastifyReply) {
    const provenance = await this.prisma.provenance.findUnique({ where: { id } })
    if (!provenance || provenance.kind !== IMAGE_KIND) {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }
    const file = await this.attachments.groundImage(provenance.refId)
    void reply
      .header('content-type', file.mimeType)
      .header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.filename)}`)
      .send(file.data)
  }

  /** `GET /api/runs/:runId` — 실행 이력 */
  @Get('runs/:runId')
  async run(@Param('runId') runId: string) {
    const run = await this.runs.getRun(runId)
    if (!run) {
      return { code: 'target_gone', message: '대상이 사라졌습니다.' }
    }
    return run
  }

  /**
   * `POST /api/runs/:runId/artifacts/:artifactId/accept` — 이 산출물을 **썼다**.
   *
   * 초안을 «넣기» 로 반영하는 것은 화면이 자기 API(에픽 PATCH 등)로 한다 — 서버는
   * 그 초안이 쓰였는지 모른다. 그래서 되짚기가 늘 «반영 안 됨»이었다. 반영한 화면이
   * 여기를 한 번 두드려 사실을 남긴다.
   */
  @Post('runs/:runId/artifacts/:artifactId/accept')
  @HttpCode(204)
  async acceptArtifact(@Param('runId') runId: string, @Param('artifactId') artifactId: string) {
    await this.runs.acceptArtifact(runId, artifactId)
  }

  // ===== P6: 런 추가 =====

  @Post('runs/:id/answer')
  async runAnswer(@Param('id') id: string, @Body() body: { stepId: string; value: unknown }) {
    return this.runs.answer(id, body.stepId, body.value)
  }

  @Post('runs/:id/sandbox')
  async runSandbox(@Param('id') id: string, @Body() body: { code: string }) {
    return this.runs.sandbox(id, body.code)
  }

}
