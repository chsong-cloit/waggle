import { Controller, Get, Post, Body, Param, Req, HttpCode } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { IssueAiService } from './issue-ai.service.js'
import type { SplitItem } from './split-prompt.js'
import { AuthService } from '../auth/auth.service.js'
import { PrismaService } from '../../prisma.service.js'
import { assertMay } from './issue-permission.js'

/**
 * 이슈 AI 컨트롤러 — «AI로 하위 이슈 쪼개기».
 *
 * 에픽 쪼개기(`/api/epics/:id/split`)와 **같은 모양의 길**이다: 후보 → 사람이 고름 →
 * 만들기 → 10초 되돌리기. 화면마다 절차가 다르면 사용자가 매번 다시 배워야 한다.
 */
@Controller('api')
export class IssueAiController {
  constructor(
    private readonly issueAi: IssueAiService,
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  /** `GET /api/issues/:id/split/eligibility` — 근거 0건 판정 */
  @Get('issues/:id/split/eligibility')
  async eligibility(@Param('id') id: string) {
    return this.issueAi.eligibility(id)
  }

  /** `POST /api/issues/:id/split` — 하위 이슈 후보 만들기 (생성 안 함) */
  @Post('issues/:id/split')
  async split(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Body() body: { instruction?: string } = {},
  ) {
    return this.issueAi.split(id, (req as any).userId as string, body?.instruction)
  }

  /** `POST /api/issues/:id/split/create` — 고른 N건 만들기 (원자적) */
  @Post('issues/:id/split/create')
  async createPicked(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Body() body: { items: SplitItem[]; runId?: string },
  ) {
    // 고른 후보를 만드는 것은 이슈를 만드는 일이다 — 손으로 등록하는 길과 같은 스킴 칸(`issue_create`, A-13.1).
    const parent = await this.prisma.issue.findUnique({ where: { id }, select: { projectId: true } })
    await assertMay(this.auth, (req as any).userId as string, 'issue_create', parent?.projectId)
    return this.issueAi.createPicked(id, body.items ?? [], (req as any).userId as string, body.runId)
  }

  /** `POST /api/issues/split/undo` — 10초 되돌리기. 만든 사람만. */
  @Post('issues/split/undo')
  @HttpCode(204)
  async undo(@Req() req: FastifyRequest, @Body() body: { undoToken: string }) {
    await this.issueAi.undo(String(body?.undoToken ?? ''), (req as any).userId as string)
  }
}
