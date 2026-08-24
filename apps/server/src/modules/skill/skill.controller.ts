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

  @Post(':id/run')
  async runSkill(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { sessionId: string; inputs: Record<string, unknown> }) {
    return this.skills.run(id, (req as any).userId as string, body.sessionId, body.inputs)
  }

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
