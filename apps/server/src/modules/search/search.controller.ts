import { Controller, Get, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { SearchService } from './search.service.js'

/** 검색 컨트롤러 — §2-1 */
@Controller('api')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get('search')
  async doSearch(@Req() req: FastifyRequest, @Query('q') q: string, @Query('types') types?: string, @Query('cursor') _cursor?: string) {
    const typeList = types ? types.split(',') : undefined
    return this.search.search((req as any).userId as string, q, typeList, _cursor)
  }

  @Get('search/recent')
  async recent(@Req() req: FastifyRequest) {
    return this.search.recent((req as any).userId as string)
  }
}
