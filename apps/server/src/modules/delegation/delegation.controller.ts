import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { DelegationInput } from '@waggle/contracts'
import { ZodPipe } from '../../zod.pipe.js'
import { PrismaService } from '../../prisma.service.js'
import { AuthService } from '../auth/auth.service.js'
import { assertMay } from '../work/issue-permission.js'
import { DelegationService } from './delegation.service.js'

/**
 * 이슈를 AI에게 맡기기 (R-148 · T-20) — 이슈 한 장의 「AI에게 맡기기」.
 *
 * 보는 것은 이슈를 볼 수 있으면 누구나(누가 맡겼고 어디까지 왔는지 — 세션의 내용은 없다).
 * 맡기는 것은 이슈를 고칠 수 있는 사람이다(권한 스킴의 `issue_edit` — A-13.1). 쓰기 토큰은 팀장 · 관리자가
 * 프로젝트 설정에서 넣는다 — 그 토큰이 없는 저장소에는 누구도 맡길 수 없다.
 */
@Controller('api')
export class DelegationController {
  constructor(
    private readonly delegations: DelegationService,
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
  ) {}

  private actor(req: FastifyRequest): string {
    return (req as any).userId as string
  }

  /** 팀장 · 관리자인가 — 요청마다 DB 의 역할에서 읽는다(세션에 실어 두면 역할을 내려도 옛 역할로 돈다). */
  private async lead(req: FastifyRequest): Promise<boolean> {
    const user = await this.prisma.user.findUnique({ where: { id: this.actor(req) }, select: { role: true, active: true } })
    return !!user?.active && (user.role === 'lead' || user.role === 'admin')
  }

  /** 이 서버에 서버 작업 공간이 켜져 있는가 — 프로젝트 설정이 쓰기 토큰 칸을 보일지 정한다. */
  @Get('delegation')
  status() {
    return this.delegations.status()
  }

  @Get('issues/:id/delegation')
  async get(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.delegations.forIssue(id, this.actor(req), await this.lead(req))
  }

  @Post('issues/:id/delegation')
  async start(@Req() req: FastifyRequest, @Param('id') id: string, @Body(new ZodPipe(DelegationInput)) body: DelegationInput) {
    const issue = await this.prisma.issue.findUnique({ where: { id }, select: { projectId: true } })
    await assertMay(this.auth, this.actor(req), 'issue_edit', issue?.projectId)
    return this.delegations.start(id, this.actor(req), body.connectionId)
  }

  /** 「그만두기」 — 맡긴 사람이나 팀장 · 관리자. 도는 턴을 멈추고 작업 공간을 지운다(올라간 가지와 PR 은 그대로). */
  @Post('issues/:id/delegation/stop')
  async stop(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.delegations.stop(id, this.actor(req), await this.lead(req))
  }
}
