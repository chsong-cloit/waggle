import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common'
import { ImportPack, type ImportPackResult } from '@waggle/contracts'
import { AuthGuard, type AuthedRequest } from '../identity/auth.guard.js'
import { ZodPipe } from '../../zod.pipe.js'
import { SkillService } from './skill.service.js'

/**
 * 스킬 관리 API (Story 14.5).
 *
 * 인덱스 조회·팩 임포트를 제공한다.
 * 스킬 실행은 run 엔드포인트(RunService.start) 경로로 간다 — 여기서 런을 시작하지 않는다(AD-4).
 */
@Controller('api/skills')
@UseGuards(AuthGuard)
export class SkillController {
  constructor(private readonly skills: SkillService) {}

  /** 스킬 인덱스 — 이름·설명·상태·도구 범위(AD-17 2단 지연 로딩 1단). */
  @Get()
  index() {
    return this.skills.index()
  }

  /** 스킬 상세 — params 스키마 포함. 프론트엔드 "스킬로 생성" 폼에서 사용. */
  @Get(':name/manifest')
  manifest(@Param('name') name: string) {
    return this.skills.manifest(name)
  }

  /**
   * 팩 임포트 (Story 14.5).
   *
   * 외부 스킬 팩을 초안 문서로 생성한다.
   * 검증을 통과한 스킬만 임포트되며, 실패 스킬은 반려 사유와 함께 반환된다.
   */
  @Post('import')
  async importPack(
    @Req() req: AuthedRequest,
    @Query('projectId') projectId: string,
    @Body(new ZodPipe(ImportPack)) body: ImportPack,
  ): Promise<ImportPackResult> {
    if (!projectId) {
      return { imported: [], rejected: [] }
    }
    return this.skills.importPack(
      { source: body.source, skills: body.skills },
      projectId,
      { id: req.principal!.id, name: req.principal!.name },
    )
  }
}
