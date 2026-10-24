import { Controller, Get, Post, Body, Param, Req, Res, HttpCode, NotFoundException } from '@nestjs/common'
import type { FastifyRequest, FastifyReply } from 'fastify'
import { RunAnswerRequest, RunSandboxRequest } from '@waggle/contracts'
import { ZodPipe } from '../../zod.pipe.js'
import { EpicAiService } from './epic-ai.service.js'
import { AttachmentService } from './attachment.service.js'
import { RunService } from '../llm/run.service.js'
import { PrismaService } from '../../prisma.service.js'
import { resolveGround, IMAGE_KIND } from '../llm/grounding.js'
import { AuthService } from '../auth/auth.service.js'
import { assertMay } from './issue-permission.js'

/**
 * 없는 것과 **볼 수 없는 것**은 같은 404 다 — 남의 실행이 있다는 사실도 새지 않게
 * (스킬의 «남의 개인 스킬은 없는 것이다»와 같은 규칙).
 */
const GONE = { code: 'target_gone', message: '대상이 사라졌습니다.' } as const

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
    /** 권한 스킴 판정 — `/me` 의 `permissions` 와 같은 함수(A-13.1). */
    private readonly auth: AuthService,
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
    // 고른 후보를 만드는 것은 이슈를 만드는 일이다 — 손으로 등록하는 길과 같은 칸(`issue_create`), 그 에픽의 프로젝트 표.
    const epic = await this.prisma.issue.findUnique({ where: { id: body?.epicId ?? '' }, select: { projectId: true } })
    await assertMay(this.auth, actorId, 'issue_create', epic?.projectId)
    return this.epicAi.bulkCreate(body.epicId, body.items, body.runId, actorId)
  }

  /** `POST /api/issues/bulk/undo` — 10초 되돌리기. 만든 사람만 되돌린다(토큰만 알아서는 안 된다). */
  @Post('issues/bulk/undo')
  @HttpCode(204)
  async undo(@Req() req: FastifyRequest, @Body() body: { undoToken: string }) {
    // 되돌리기는 방금 만든 것을 거두는 «만들기»의 끝이다 — 만들 수 있던 사람만, 만든 그 사람만(서비스가 본다).
    await assertMay(this.auth, (req as any).userId as string, 'issue_create')
    await this.epicAi.undo(body.undoToken, (req as any).userId as string)
  }

  /**
   * 근거 한 줄이 이 사람에게 열리는가 — 근거는 **그 근거를 단 실행**의 규칙을 따른다.
   *
   * 예전에는 판정이 없어서 근거 id 만 알면 남의 세션이 실은 문서 절·첨부 요약·그림이 열렸다.
   */
  private async visibleGround(id: string, userId: string) {
    const provenance = await this.prisma.provenance.findUnique({
      where: { id },
      include: { artifact: { select: { runId: true } } },
    })
    if (!provenance || !(await this.runs.runFor(provenance.artifact.runId, userId, 'see'))) return null
    return provenance
  }

  /**
   * `GET /api/grounds/:id` — 근거 → 인용 문단.
   *
   * 근거가 없거나 가리키던 것(스냅샷·이슈)이 사라졌으면 **404** 다. 예전에는 200 에
   * `{ code: 'target_gone' }` 을 실어 보냈다 — 화면은 그것을 근거로 읽고 빈 칸을 그렸다.
   */
  @Get('grounds/:id')
  async grounds(@Req() req: FastifyRequest, @Param('id') id: string) {
    const provenance = await this.visibleGround(id, (req as any).userId as string)
    if (!provenance) throw new NotFoundException(GONE)

    const { kind, refId, quote } = provenance
    const resolved = await resolveGround(this.prisma, { id, kind, refId, quote })
    if (resolved.gone) throw new NotFoundException(GONE)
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
  async groundImage(@Req() req: FastifyRequest, @Param('id') id: string, @Res() reply: FastifyReply) {
    const provenance = await this.visibleGround(id, (req as any).userId as string)
    if (!provenance || provenance.kind !== IMAGE_KIND) throw new NotFoundException(GONE)
    const file = await this.attachments.groundImage(provenance.refId)
    void reply
      .header('content-type', file.mimeType)
      .header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.filename)}`)
      .send(file.data)
  }

  /**
   * `GET /api/runs/:runId` — 실행 상세.
   *
   * 만든 사람·그 세션의 주인, 그리고 팀 일의 실행이면 팀장·관리자가 본다(`run-access.ts`).
   * 없거나 볼 수 없으면 404 — 예전에는 200 `{ code: 'target_gone' }` 이라 실행 이력 화면이
   * 그것을 실행으로 읽다가 `artifacts` 가 없어 통째로 죽었다.
   */
  @Get('runs/:runId')
  async run(@Req() req: FastifyRequest, @Param('runId') runId: string) {
    if (!(await this.runs.runFor(runId, (req as any).userId as string, 'see'))) throw new NotFoundException(GONE)
    const run = await this.runs.getRun(runId)
    if (!run) throw new NotFoundException(GONE)
    return run
  }

  /**
   * `POST /api/runs/:runId/artifacts/:artifactId/accept` — 이 산출물을 **썼다**.
   *
   * 초안을 «넣기» 로 반영하는 것은 화면이 자기 API(에픽 PATCH 등)로 한다 — 서버는
   * 그 초안이 쓰였는지 모른다. 그래서 되짚기가 늘 «반영 안 됨»이었다. 반영한 화면이
   * 여기를 한 번 두드려 사실을 남긴다.
   *
   * 실행의 주인만, 그 실행의 산출물만 — 아니면 404.
   */
  @Post('runs/:runId/artifacts/:artifactId/accept')
  @HttpCode(204)
  async acceptArtifact(@Req() req: FastifyRequest, @Param('runId') runId: string, @Param('artifactId') artifactId: string) {
    const ok = await this.runs.acceptArtifact(runId, artifactId, (req as any).userId as string)
    if (!ok) throw new NotFoundException(GONE)
  }

  // ===== P6: 런 추가 =====

  /** 되묻기에 답한다 — 그 실행의 주인만. */
  @Post('runs/:id/answer')
  async runAnswer(@Req() req: FastifyRequest, @Param('id') id: string, @Body(new ZodPipe(RunAnswerRequest)) body: RunAnswerRequest) {
    return this.runs.answer(id, (req as any).userId as string, body.stepId, body.value)
  }

  /** 격리 실행 — 그 실행의 주인만. 그 세션에 올라온 파일이 함께 실려 간다. */
  @Post('runs/:id/sandbox')
  async runSandbox(@Req() req: FastifyRequest, @Param('id') id: string, @Body(new ZodPipe(RunSandboxRequest)) body: RunSandboxRequest) {
    return this.runs.sandbox(id, (req as any).userId as string, body.code)
  }
}
