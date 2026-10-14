import { Controller, Post, Get, Patch, Put, Param, HttpCode, Body, Req, Res, UnauthorizedException } from '@nestjs/common'
import type { FastifyRequest, FastifyReply } from 'fastify'
import { AuthService, LoginThrottledException } from './auth.service.js'
import { ZodPipe } from '../../zod.pipe.js'
import { LoginRequest, CreateMemberRequest, UpdateMemberRequest, ChangePasswordRequest } from '@waggle/contracts'
import { Public } from './public.decorator.js'
import { extractToken } from './auth.guard.js'
import { LlmKeyService } from '../llm/llm-key.service.js'

/**
 * 인증 컨트롤러 — `entry` 화면(R-1 · R-9).
 *
 * `POST /api/auth/login` · `POST /api/auth/logout` — @Public
 * `GET /api/me` — 토큰으로 세션 확인
 */
@Controller('api/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /**
   * 시도 제한(`login-throttle.ts`)에 걸리면 `429` 와 함께 **언제 다시 되는지**를
   * `Retry-After` 로 붙인다. 예외 필터는 응답에 앉아 있던 헤더를 그대로 내보낸다.
   *
   * 주소는 `req.ip` 다 — `trustProxy` 가 켜져 있어 프록시가 적은 `X-Forwarded-For` 를 따른다.
   */
  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodPipe(LoginRequest)) body: { loginId: string; password: string },
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    try {
      return await this.auth.login(body.loginId, body.password, req.ip)
    } catch (err) {
      if (err instanceof LoginThrottledException) reply.header('retry-after', String(err.retryAfterSec))
      throw err
    }
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: FastifyRequest) {
    const token = extractToken(req)
    if (token) await this.auth.logout(token)
  }

  /**
   * `POST /api/auth/accept-invite` — 초대를 받아 **본인이** 비밀번호를 정한다.
   *
   * @Public 이어야 한다 — 초대를 받는 사람은 아직 로그인할 수 없다. 그게 요점이다.
   */
  @Public()
  @Post('accept-invite')
  @HttpCode(200)
  async acceptInvite(@Body() body: { token?: string; password?: string }) {
    return this.auth.acceptInvite(String(body?.token ?? ''), String(body?.password ?? ''))
  }
}

/**
 * 세션 확인 — `GET /api/me`.
 */
@Controller('api')
export class MeController {
  constructor(
    private readonly auth: AuthService,
    private readonly llmKeys: LlmKeyService,
  ) {}

  @Public()
  @Get('me')
  async me(@Req() req: FastifyRequest) {
    const token = extractToken(req)
    if (!token) throw new UnauthorizedException({ code: 'session_expired', message: '세션이 만료되어 다시 로그인해야 합니다.' })
    const session = await this.auth.verifySession(token)
    if (!session) throw new UnauthorizedException({ code: 'session_expired', message: '세션이 만료되어 다시 로그인해야 합니다.' })
    return this.auth.me(session.userId)
  }

  // ===== P7: 내 설정 =====

  @Patch('me/profile')
  async updateProfile(@Req() req: FastifyRequest, @Body() body: { name?: string; email?: string }) {
    return this.auth.updateProfile((req as any).userId as string, body)
  }

  /**
   * `GET /api/me/llm-key` — 내 AI 키.
   *
   * 직접 넣은 키의 **원문은 나가지 않는다**(`value: null`). 기본값은 로그인 아이디에서
   * 만든 값이라 비밀이 아니므로 그대로 보여 준다 — 가려 두면 사람이 자기 이름표가
   * 무엇으로 잡히는지 확인할 방법이 없다.
   */
  @Get('me/llm-key')
  async llmKey(@Req() req: FastifyRequest) {
    return this.llmKeys.describe((req as any).userId as string)
  }

  /** `PATCH /api/me/llm-key` — 빈 값이면 기본값으로 되돌린다. */
  @Patch('me/llm-key')
  async updateLlmKey(@Req() req: FastifyRequest, @Body() body: { key?: string | null }) {
    return this.llmKeys.set((req as any).userId as string, body.key ?? null)
  }

  @Patch('me/preferences')
  async updatePreferences(@Req() req: FastifyRequest, @Body() body: { theme?: string; presenceOptOut?: boolean }) {
    return this.auth.updatePreferences((req as any).userId as string, body)
  }

  @Get('me/notifications')
  async getNotifications(@Req() req: FastifyRequest) {
    return this.auth.getNotifications((req as any).userId as string)
  }

  @Put('me/home-layout')
  async updateHomeLayout(@Req() req: FastifyRequest, @Body() body: { widgets: Array<{ id: string; order: number }> }) {
    return this.auth.updateHomeLayout((req as any).userId as string, body.widgets)
  }

  /**
   * `GET /api/members` — 팀 사람 목록.
   *
   * 담당·보고자는 화면 어디서나 **이름**으로 뜬다. id 를 그대로 보여 주는 화면은 없다.
   * 쓴 적 없는 사람을 목록에서 지우면 과거 이슈의 담당이 «누구»인지 말할 수 없으므로,
   * 비활성 계정도 목록에 남기고 `active` 로 구별한다.
   */
  /** `POST /api/me/password` — 내 비밀번호 바꾸기. 바꾸면 모든 세션이 끊긴다. */
  @Post('me/password')
  @HttpCode(200)
  async changePassword(
    @Req() req: FastifyRequest,
    @Body(new ZodPipe(ChangePasswordRequest)) body: ChangePasswordRequest,
  ) {
    return this.auth.changePassword(userId(req), body.current, body.next)
  }

  /* ── 팀 계정 (관리자) ─────────────────────────────── */

  @Post('members')
  @HttpCode(201)
  async createMember(@Req() req: FastifyRequest, @Body(new ZodPipe(CreateMemberRequest)) body: CreateMemberRequest) {
    return this.auth.createMember(role(req), body)
  }

  @Patch('members/:id')
  async updateMember(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(UpdateMemberRequest)) body: UpdateMemberRequest,
  ) {
    return this.auth.updateMember(userId(req), role(req), id, body)
  }

  /**
   * `POST /api/members/:id/invite` — 초대를 다시 만든다.
   *
   * 비밀번호를 잊었을 때도 이 길을 쓴다. 새 비밀번호를 관리자가 지어 주는 대신
   * 링크를 주면, **관리자가 남의 비밀번호를 아는 상태**가 다시 생기지 않는다.
   */
  @Post('members/:id/invite')
  @HttpCode(200)
  async reissueInvite(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.auth.reissueInvite(role(req), id)
  }

  @Get('members')
  async members() {
    return this.auth.members()
  }
}

/** 가드가 세션에서 실어 둔 값 — 계정 관리의 게이트는 이 역할로 건다. */
function role(req: FastifyRequest): string {
  return (req as unknown as { user?: { role?: string } }).user?.role ?? ''
}

function userId(req: FastifyRequest): string {
  return (req as unknown as { userId: string }).userId
}
