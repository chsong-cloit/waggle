import { Controller, Post, Body, Param, Req, HttpCode } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { SprintAiService } from './sprint-ai.service.js'

/**
 * 스프린트 AI 컨트롤러 — «스토리 짜기».
 *
 * `plan` 은 아무것도 만들지 않는다. 사람이 본 뒤 `commit` 한 것만 이슈가 된다.
 */
@Controller('api')
export class SprintAiController {
  constructor(private readonly sprintAi: SprintAiService) {}

  /** `POST /api/sprints/:id/plan` — 스토리 후보 (생성 안 함) */
  @HttpCode(200)
  @Post('sprints/:id/plan')
  async plan(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Body() body: { instruction: string },
  ) {
    const actorId = (req as any).userId as string
    return this.sprintAi.plan(id, actorId, body.instruction)
  }

  /** `POST /api/sprints/:id/plan/commit` — 승인한 것만 만들기 */
  @Post('sprints/:id/plan/commit')
  async commit(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Body() body: { items: Array<Record<string, any>>; runId?: string },
  ) {
    const actorId = (req as any).userId as string
    return this.sprintAi.commit(id, actorId, (body.items ?? []) as any, body.runId)
  }

  /** `POST /api/sprints/plan/undo` — 10초 되돌리기 */
  @HttpCode(204)
  @Post('sprints/plan/undo')
  async undo(@Req() req: FastifyRequest, @Body() body: { undoToken: string }) {
    // 되돌리기는 **만든 사람만** — 토큰만 알면 남이 방금 만든 것을 지우게 두지 않는다.
    const actorId = (req as any).userId as string
    await this.sprintAi.undo(body.undoToken, actorId)
  }
}
