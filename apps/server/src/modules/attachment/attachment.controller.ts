import { Controller, Param, Post, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { AttachmentDigestService } from './attachment-digest.service.js'

/**
 * 첨부 요약 컨트롤러 — **다시 읽기** 하나.
 *
 * 왜 필요한가: 요약은 올릴 때 한 번 만들어지고, 그때 AI 가 꺼져 있었거나 그림을 못 읽는
 * 모델이었으면 `unsupported` 로 굳는다. 그 뒤 모델을 바꿔도 요약은 그대로다 —
 * 사람이 다시 누를 자리가 없으면 첨부를 지웠다 다시 올리는 수밖에 없다.
 *
 * 올리기·내려받기·지우기는 붙는 자리(이슈·문서·세션)마다 규칙이 달라 각 모듈에 있다.
 * 요약은 규칙이 하나뿐이라 여기 하나만 둔다.
 */
@Controller('api/attachments')
export class AttachmentController {
  constructor(private readonly digests: AttachmentDigestService) {}

  /**
   * `POST /api/attachments/:id/digest` — 다시 읽는다.
   *
   * **기다린다.** 사람이 누른 것이라 화면이 결과를 바로 보여 줘야 한다 — 올릴 때와
   * 다른 점이 이것 하나다(그때는 올리기를 붙잡아 두지 않으려고 띄운다).
   * 그 첨부를 볼 수 있는 사람만 누른다(`redigest`) — 붙은 자리마다 보는 사람이 다르다.
   */
  @Post(':id/digest')
  async digest(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.digests.redigest(id, (req as any).userId as string)
  }
}
