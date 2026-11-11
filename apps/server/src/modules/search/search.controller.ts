import { BadRequestException, Controller, Get, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { SearchService } from './search.service.js'

/** 검색 컨트롤러 — §2-1 */
@Controller('api')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  /**
   * `q` 가 **없으면 400** 이다(빈 글자는 빈 결과). 예전에는 없는 `q` 에 `.match` 를 불러 500 이 났다 —
   * 부르는 쪽이 「무엇을 빠뜨렸나」를 알 수 없는 응답이다.
   */
  @Get('search')
  async doSearch(@Req() req: FastifyRequest, @Query('q') q?: string, @Query('types') types?: string, @Query('cursor') _cursor?: string) {
    if (typeof q !== 'string') {
      throw new BadRequestException({ code: 'validation_failed', message: '검색어(q)가 필요합니다.' })
    }
    const typeList = types ? types.split(',') : undefined
    return this.search.search((req as any).userId as string, q, typeList, _cursor)
  }

  /** 비슷한 이슈 — 이슈를 쓰는 동안 제목으로 묻는다(R-142). 제목이 없으면 빈 목록이다. */
  @Get('search/similar-issues')
  async similar(@Query('title') title?: string, @Query('exceptId') exceptId?: string) {
    return this.search.similarIssues(typeof title === 'string' ? title : '', exceptId || undefined)
  }

  @Get('search/recent')
  async recent(@Req() req: FastifyRequest) {
    return this.search.recent((req as any).userId as string)
  }
}
