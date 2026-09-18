import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { McpServerInput, McpServerPatch } from '@waggle/contracts'
import { ZodPipe } from '../../zod.pipe.js'
import { PrismaService } from '../../prisma.service.js'
import { McpServerService } from './mcp-server.service.js'

/**
 * 바깥 도구(MCP) 등록.
 *
 * 자리가 둘이라 라우트도 둘이다 — 프로젝트 것과 내 것. 고치고 지우는 것은 등록 id 하나로
 * 한다(어느 자리 것인지는 서버가 안다).
 */
@Controller('api')
export class McpController {
  constructor(private readonly servers: McpServerService, private readonly prisma: PrismaService) {}

  private async role(req: FastifyRequest): Promise<string> {
    const user = await this.prisma.user.findUnique({ where: { id: (req as any).userId as string }, select: { role: true } })
    return user?.role ?? 'member'
  }

  @Get('projects/:projectId/mcp-servers')
  async listProject(@Req() req: FastifyRequest, @Param('projectId') projectId: string) {
    return this.servers.list('project', (req as any).userId as string, projectId)
  }

  @Post('projects/:projectId/mcp-servers')
  async createProject(
    @Req() req: FastifyRequest,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(McpServerInput)) body: McpServerInput,
  ) {
    return this.servers.create('project', (req as any).userId as string, await this.role(req), body, projectId)
  }

  @Get('me/mcp-servers')
  async listMine(@Req() req: FastifyRequest) {
    return this.servers.list('user', (req as any).userId as string)
  }

  @Post('me/mcp-servers')
  async createMine(@Req() req: FastifyRequest, @Body(new ZodPipe(McpServerInput)) body: McpServerInput) {
    return this.servers.create('user', (req as any).userId as string, await this.role(req), body)
  }

  @Patch('mcp-servers/:id')
  async update(@Req() req: FastifyRequest, @Param('id') id: string, @Body(new ZodPipe(McpServerPatch)) body: McpServerPatch) {
    return this.servers.update(id, (req as any).userId as string, await this.role(req), body)
  }

  @Delete('mcp-servers/:id')
  async remove(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.servers.remove(id, (req as any).userId as string, await this.role(req))
  }

  /** 붙나 눌러 본다 — 도구 목록이 나오면 붙은 것이다. */
  @Post('mcp-servers/:id/probe')
  async probe(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.servers.probe(id, (req as any).userId as string, await this.role(req))
  }
}
