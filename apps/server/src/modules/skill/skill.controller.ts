import { Controller, Get, Post, Patch, Delete, Body, Param, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { SkillCreateRequest, SkillDraftRequest, SkillImportRequest, SkillUpdateRequest, SkillVersionRequest } from '@waggle/contracts'
import { ZodPipe } from '../../zod.pipe.js'
import { SkillService } from './skill.service.js'

/** 스킬 컨트롤러 — T-73~T-74 */
@Controller('api/skills')
export class SkillController {
  constructor(private readonly skills: SkillService) {}

  @Get()
  async list(@Req() req: FastifyRequest) {
    return this.skills.list((req as any).userId as string)
  }

  /*
   * 만들기·고치기·새 판은 **계약으로 받는다.** 예전에는 아무 모양이나 받아서, `steps` 에
   * 객체를 보내면 저장은 되고 그 판을 «검사»하는 순간 500 이 났다. 이름도 줄바꿈·빗금이
   * 들어가 `/이름` 으로 부를 수 없는 스킬이 만들어졌다.
   */
  @Post()
  async create(@Req() req: FastifyRequest, @Body(new ZodPipe(SkillCreateRequest)) body: SkillCreateRequest) {
    return this.skills.create((req as any).userId as string, body)
  }

  /**
   * 폴더째 가져오기. `:id` 라우트보다 **먼저** 선언한다 — 뒤에 두면 `import` 가 id 로 읽힌다.
   */
  @Post('import')
  async importSkills(@Req() req: FastifyRequest, @Body(new ZodPipe(SkillImportRequest)) body: any) {
    const userId = (req as any).userId as string
    const user = await this.skills.getUserRole(userId)
    return this.skills.import(userId, user?.role ?? 'member', body)
  }

  /**
   * 조직 설정의 배포 화면 — **관리자만.** 팀원이 만든 스킬까지 후보로 준다(`SkillService.distribution`).
   * `:id` 라우트보다 먼저 선언한다.
   */
  @Get('distribution')
  async distribution(@Req() req: FastifyRequest) {
    const user = await this.skills.getUserRole((req as any).userId as string)
    return this.skills.distribution(user?.role ?? 'member')
  }

  @Get(':id')
  async get(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.skills.get(id, (req as any).userId as string)
  }

  @Get(':id/file')
  async file(@Req() req: FastifyRequest, @Param('id') id: string, @Query('path') path: string) {
    return this.skills.file(id, (req as any).userId as string, String(path ?? ''))
  }

  @Post(':id/clone')
  async clone(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.skills.clone(id, (req as any).userId as string)
  }

  @Patch(':id')
  async update(@Req() req: FastifyRequest, @Param('id') id: string, @Body(new ZodPipe(SkillUpdateRequest)) body: SkillUpdateRequest) {
    return this.skills.update(id, (req as any).userId as string, body)
  }

  @Post(':id/versions')
  async addVersion(@Req() req: FastifyRequest, @Param('id') id: string, @Body(new ZodPipe(SkillVersionRequest)) body: SkillVersionRequest) {
    return this.skills.addVersion(id, (req as any).userId as string, body.steps, body.body)
  }

  @Post(':id/test')
  async test(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    return this.skills.test(id, (req as any).userId as string, body.inputs ?? {})
  }

  @Post(':id/publish')
  async publish(@Req() req: FastifyRequest, @Param('id') id: string) {
    const userId = (req as any).userId as string
    const user = await this.skills.getUserRole(userId)
    return this.skills.publish(id, userId, user?.role ?? 'member')
  }

  @Delete(':id/publish')
  async unpublish(@Req() req: FastifyRequest, @Param('id') id: string) {
    const user = await this.skills.getUserRole((req as any).userId as string)
    return this.skills.unpublish(id, user?.role ?? 'member')
  }

  @Delete(':id')
  async remove(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.skills.remove(id, (req as any).userId as string)
  }

  // ===== P6: 스킬 추가 =====

  /*
   * 스킬을 «실행» 하는 길은 **세션에서 `/이름` 을 치는 것** 하나다
   * (`expandSkillCommand`). 세션 밖에서 스킬만 따로 돌리는 이 짝은 아무도 안 불렀고,
   * 돌려도 갈 곳이 없다 — 산출물은 세션의 턴에 붙어야 사람이 본다.
   *
   * 시험 삼아 한 번 돌리는 것은 `POST :id/test` 다. 그건 결과를 **버린다**(초안 오염 금지).
   */

  @Post(':id/validate')
  async validateSkill(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.skills.validate(id, (req as any).userId as string)
  }

  @Get(':id/versions/:v')
  async getVersion(@Req() req: FastifyRequest, @Param('id') id: string, @Param('v') v: string) {
    return this.skills.getVersion(id, (req as any).userId as string, parseInt(v, 10))
  }

  @Post('draft-from-artifacts')
  async draftFromArtifacts(@Req() req: FastifyRequest, @Body(new ZodPipe(SkillDraftRequest)) body: SkillDraftRequest) {
    return this.skills.draftFromArtifacts(body.artifactIds, (req as any).userId as string)
  }

}
