import { Controller, Get, Post, Patch, Delete, Body, Param, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { SkillService } from './skill.service.js'

/** 스킬 컨트롤러 — T-73~T-74 */
@Controller('api/skills')
export class SkillController {
  constructor(private readonly skills: SkillService) {}

  @Get()
  async list(@Req() req: FastifyRequest) {
    return this.skills.list((req as any).userId as string)
  }

  @Post()
  async create(@Req() req: FastifyRequest, @Body() body: { name: string; descript?: string }) {
    return this.skills.create((req as any).userId as string, body)
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    return this.skills.get(id)
  }

  @Patch(':id')
  async update(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    return this.skills.update(id, (req as any).userId as string, body)
  }

  @Post(':id/versions')
  async addVersion(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    return this.skills.addVersion(id, (req as any).userId as string, body.steps ?? [])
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
  async validateSkill(@Param('id') id: string) {
    return this.skills.validate(id)
  }

  @Get(':id/versions/:v')
  async getVersion(@Param('id') id: string, @Param('v') v: string) {
    return this.skills.getVersion(id, parseInt(v, 10))
  }

  @Post('draft-from-artifacts')
  async draftFromArtifacts(@Req() req: FastifyRequest, @Body() body: { artifactIds: string[] }) {
    return this.skills.draftFromArtifacts(body.artifactIds, (req as any).userId as string)
  }

}
