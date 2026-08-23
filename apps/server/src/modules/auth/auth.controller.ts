import { Controller, Post, Get, Patch, Put, HttpCode, Body, Req, UnauthorizedException } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { AuthService } from './auth.service.js'
import { ZodPipe } from '../../zod.pipe.js'
import { LoginRequest } from '@waggle/contracts'
import { Public } from './public.decorator.js'

/**
 * 인증 컨트롤러 — `entry` 화면(R-1 · R-9).
 *
 * `POST /api/auth/login` · `POST /api/auth/logout` — @Public
 * `GET /api/me` — 토큰으로 세션 확인
 */
@Controller('api/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body(new ZodPipe(LoginRequest)) body: { loginId: string; password: string }) {
    return this.auth.login(body.loginId, body.password)
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: FastifyRequest) {
    const token = extractToken(req)
    if (token) await this.auth.logout(token)
  }
}

/**
 * 세션 확인 — `GET /api/me`.
 */
@Controller('api')
export class MeController {
  constructor(private readonly auth: AuthService) {}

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
}

function extractToken(req: FastifyRequest): string | null {
  const auth = req.headers.authorization
  if (!auth?.startsWith('Bearer ')) return null
  return auth.slice(7)
}
