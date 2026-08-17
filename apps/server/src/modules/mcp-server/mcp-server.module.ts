import { All, Controller, Get, Module, Req, Res, UseGuards } from '@nestjs/common'
import type { FastifyReply } from 'fastify'
import { AuthGuard, type AuthedRequest } from '../identity/auth.guard.js'
import { ContextHubModule } from '../context-hub/context-hub.module.js'
import { loadConfig } from '../../config.js'
import { McpService } from './mcp.service.js'

/**
 * MCP 마운트 (AD-2: `api` 프로세스에 마운트하되 모듈 경계를 유지해 독립 프로세스로 추출 가능).
 */
@Controller()
class McpController {
  constructor(private readonly mcp: McpService) {}

  /**
   * OAuth 2.1 리소스 서버 메타데이터 (RFC 9728).
   *
   * MCP 클라이언트는 401 을 받으면 이 문서를 찾아 인가 서버를 발견한다 —
   * 익명 접근은 없고 사용자별 토큰만 허용된다(AD-9).
   */
  @Get('.well-known/oauth-protected-resource')
  protectedResourceMetadata(@Req() req: AuthedRequest) {
    const config = loadConfig()
    const origin = `${req.protocol}://${req.headers.host ?? 'localhost:3000'}`
    return {
      resource: `${origin}/mcp`,
      authorization_servers: [config.OIDC_ISSUER],
      bearer_methods_supported: ['header'],
      scopes_supported: ['openid', 'profile', 'email'],
    }
  }

  /**
   * MCP Streamable HTTP 엔드포인트.
   *
   * SDK 는 Web 표준 `Request`/`Response` 로 동작하고 Fastify 는 Node 스트림을 쓰므로
   * 여기서 다리를 놓는다. 인증은 앱의 다른 표면과 **같은 AuthGuard** 를 쓴다 —
   * 접근면마다 다른 인증 체계를 만들지 않는다(AD-12).
   */
  @All('mcp')
  @UseGuards(AuthGuard)
  async mcpEndpoint(@Req() req: AuthedRequest, @Res() reply: FastifyReply): Promise<void> {
    const origin = `${req.protocol}://${req.headers.host ?? 'localhost:3000'}`
    const headers = new Headers()
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') headers.set(k, v)
      else if (Array.isArray(v)) headers.set(k, v.join(', '))
    }

    const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
    const webRequest = new Request(`${origin}${req.url}`, {
      method: req.method,
      headers,
      ...(hasBody ? { body: JSON.stringify(req.body ?? {}) } : {}),
    })

    const response = await this.mcp.handle(req.principal!, webRequest)

    void reply.status(response.status)
    response.headers.forEach((value, key) => {
      // content-length 는 Fastify 가 다시 계산한다.
      if (key.toLowerCase() !== 'content-length') void reply.header(key, value)
    })
    void reply.send(response.body ? await response.text() : null)
  }

  /** mcp-connect-card 가 쓰는 집계 — "연결됨 · 팀 문서 N건 구독 중". */
  @Get('api/mcp/status')
  @UseGuards(AuthGuard)
  async status(@Req() req: AuthedRequest) {
    return {
      endpoint: '/mcp',
      subscribedDocs: await this.mcp.subscribedDocCount(req.principal!),
    }
  }
}

@Module({
  imports: [ContextHubModule],
  controllers: [McpController],
  providers: [McpService],
})
export class McpServerModule {}
