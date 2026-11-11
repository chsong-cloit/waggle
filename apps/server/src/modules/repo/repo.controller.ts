import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { RepoConnectionInput, RepoConnectionPatch } from '@waggle/contracts'
import { ZodPipe } from '../../zod.pipe.js'
import { PrismaService } from '../../prisma.service.js'
import { AuthService } from '../auth/auth.service.js'
import { assertLeadOrAdmin } from '../work/guards.js'
import { assertMay } from '../work/issue-permission.js'
import { RepoService } from './repo.service.js'
import { RepoReviewService } from './repo-review.service.js'

/** 화면이 버튼을 감추는 것은 규칙이 아니다 — 서버가 같은 판정으로 막는다(`work/guards.ts`). */
export const REPO_DENIED = '코드 저장소는 팀장, 관리자가 연결합니다.'

/**
 * 코드 저장소 — 연결은 프로젝트 설정(팀장·관리자), 붙은 것은 이슈 한 장(누구나).
 *
 * 목록도 팀장·관리자만 본다. 내려가는 모양에 토큰은 없지만 **웹훅 주소**가 있다 — 그 주소를 아는 사람은
 * 서명이 틀린 사건이라도 서버에 던져 볼 수 있다. 이슈 쪽(`code-refs`)은 연결의 속을 드러내지 않는다.
 */
@Controller('api')
export class RepoController {
  constructor(
    private readonly repos: RepoService,
    private readonly reviews: RepoReviewService,
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
  ) {}

  private actor(req: FastifyRequest): string {
    return (req as any).userId as string
  }

  private lead(req: FastifyRequest): Promise<void> {
    return assertLeadOrAdmin(this.prisma, this.actor(req), REPO_DENIED)
  }

  @Get('projects/:projectId/repos')
  async list(@Req() req: FastifyRequest, @Param('projectId') projectId: string) {
    await this.lead(req)
    return this.repos.list(projectId)
  }

  @Post('projects/:projectId/repos')
  async create(
    @Req() req: FastifyRequest,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(RepoConnectionInput)) body: RepoConnectionInput,
  ) {
    await this.lead(req)
    return this.repos.create(projectId, this.actor(req), body)
  }

  @Patch('repos/:id')
  async update(@Req() req: FastifyRequest, @Param('id') id: string, @Body(new ZodPipe(RepoConnectionPatch)) body: RepoConnectionPatch) {
    await this.lead(req)
    return this.repos.update(id, this.actor(req), body)
  }

  @Delete('repos/:id')
  async remove(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.lead(req)
    return this.repos.remove(id, this.actor(req))
  }

  /** 연결 확인 — 저장소 이름과 기본 브랜치가 나오면 닿은 것이다. */
  @Post('repos/:id/probe')
  async probe(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.lead(req)
    return this.repos.probe(id)
  }

  /** 지금 맞추기 — 줄에 세우고 돌아온다. */
  @Post('repos/:id/sync')
  async sync(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.lead(req)
    return this.repos.sync(id)
  }

  /** 웹훅 비밀 값 새로 받기 — 새 값은 이 응답에만 있다. */
  @Post('repos/:id/hook-secret')
  async rotate(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.lead(req)
    return this.repos.rotateHookSecret(id, this.actor(req))
  }

  /** 이슈 한 장의 «개발» 절. */
  @Get('issues/:id/code-refs')
  async refs(@Param('id') id: string) {
    return this.repos.issueRefs(id)
  }

  /**
   * «팀 문서에 비춰 보기» — PR 의 변경을 이 이슈의 범위 안 팀 문서와 견준다(R-139). 사람이 누르고 그 답을 기다린다.
   * 이슈를 볼 수 있으면 누구나 — 결과는 Waggle 안에만 남는다(저장소에 쓰지 않는다).
   */
  @Post('issues/:id/code-refs/:refId/review')
  async review(@Req() req: FastifyRequest, @Param('id') id: string, @Param('refId') refId: string) {
    return this.reviews.review(id, refId, this.actor(req))
  }

  /** «연결 끊기» — 이슈를 고칠 수 있는 사람이 한다(권한 스킴의 `issue_edit` — A-13.1). */
  @Delete('issues/:id/code-refs/:refId')
  async unlink(@Req() req: FastifyRequest, @Param('id') id: string, @Param('refId') refId: string) {
    const issue = await this.prisma.issue.findUnique({ where: { id }, select: { projectId: true } })
    await assertMay(this.auth, this.actor(req), 'issue_edit', issue?.projectId)
    return this.repos.unlink(id, refId, this.actor(req))
  }
}
