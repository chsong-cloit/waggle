import { Controller, Delete, Get, Logger, Post, Req, Res, type OnModuleDestroy } from '@nestjs/common'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { Readable } from 'node:stream'
import { createMcpHandler, type McpHttpHandler } from '@modelcontextprotocol/server'
import { Public } from '../auth/public.decorator.js'
import { AccessTokenService, type TokenOwner } from '../auth/access-token.service.js'
import { loadConfig } from '../../config.js'
import { DocsMcpService } from './docs-mcp.service.js'
import { WorkMcpService } from './work-mcp.service.js'
import { originAllowed } from './origin.js'

/**
 * `/api/mcp` — **바깥 도구가 Waggle 에 붙는 자리**(MCP, Streamable HTTP).
 *
 * Claude Code · Cursor 같은 도구가 개인 접근 토큰(`Authorization: Bearer wgl_pat_…`)으로 붙어
 * 팀 문서를 읽고 쓰고, 코딩하는 동안 이슈·스프린트를 맞춘다. 지금까지 Waggle 의 MCP 는 한 방향뿐이었다 — Waggle 의 AI 가 바깥 도구를
 * 부르는 쪽. 이쪽은 반대 방향이다: 사람이 늘 쓰는 도구 안에서 팀 문서를 부른다.
 *
 * 왜 `@Public()` 인가: 전역 가드는 **로그인 세션 토큰**만 받는다. 여기는 그 대신 개인 접근
 * 토큰만 받는다 — 세션 토큰을 바깥 도구 설정 파일에 넣게 두면, 브라우저 세션이 통째로 그
 * 파일에 들어가는 셈이다. 그래서 가드를 비켜 두고 여기서 직접 판정한다.
 *
 * 프로토콜은 SDK(`@modelcontextprotocol/server` v2)가 맡는다 — 2026-07-28 판과, 그 전 판(2025)
 * 클라이언트를 위한 상태 없는 대체 경로까지. 여기서 하는 일은 셋뿐이다:
 * 토큰 확인 · 오리진 확인 · Fastify 요청 ↔ 웹 표준 Request/Response 옮기기.
 */
@Controller('api')
export class McpHostController implements OnModuleDestroy {
  private readonly logger = new Logger('mcp-host')
  private readonly handler: McpHttpHandler

  constructor(
    private readonly tokens: AccessTokenService,
    private readonly docs: DocsMcpService,
    private readonly work: WorkMcpService,
  ) {
    this.handler = createMcpHandler(
      (ctx) => {
        // 서버 하나에 두 묶음 — 팀 문서 도구에 일(이슈 · 스프린트) 도구를 이어 건다.
        const owner = ownerOf(ctx.authInfo?.extra)
        const server = this.docs.build(owner, this.work.instructions(owner))
        this.work.register(server, owner)
        return server
      },
      {
        // 도구 결과는 한 번에 끝난다 — 흐름(SSE)으로 열 이유가 없다. 구독 흐름은 SDK 가 알아서 SSE 로 둔다.
        responseMode: 'json',
        onerror: (err) => this.logger.warn(`MCP 요청 실패: ${err.message}`),
      },
    )
  }

  async onModuleDestroy(): Promise<void> {
    await this.handler.close()
  }

  @Public()
  @Post('mcp')
  post(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    return this.serve(req, reply)
  }

  @Public()
  @Get('mcp')
  get(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    return this.serve(req, reply)
  }

  @Public()
  @Delete('mcp')
  remove(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    return this.serve(req, reply)
  }

  private async serve(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    /*
      **오리진 확인.** 명령줄 도구는 Origin 을 보내지 않는다. 보냈다면 브라우저 안에서 온 것이고,
      그 페이지가 우리가 허락한 곳(CORS_ORIGINS · 같은 오리진 — 스킴·호스트·포트)이 아니면 받지
      않는다 — MCP 명세가 HTTP 서버에 요구하는 DNS 리바인딩 방어다.
    */
    const origin = req.headers.origin
    if (origin && !originAllowed(origin, `${req.protocol}://${req.host}`, loadConfig().CORS_ORIGINS)) {
      reply.code(403).send({ code: 'forbidden', message: '허락하지 않은 오리진입니다.' })
      return
    }

    const owner = await this.tokens.verify(bearerOf(req) ?? '')
    if (!owner) {
      // 401 + WWW-Authenticate — MCP 클라이언트는 이 머리를 보고 「인증이 필요하다」를 안다.
      reply
        .code(401)
        .header('WWW-Authenticate', 'Bearer realm="waggle", error="invalid_token"')
        .send({
          code: 'invalid_token',
          message: '토큰이 없거나 끊겼습니다. Waggle 「내 설정 › 외부 도구 연결」에서 토큰을 만드세요.',
        })
      return
    }

    // 연결이 끊기면 SDK 쪽 처리도 멈추게 한다 — 응답(`reply.raw`)의 close 를 본다.
    // 요청(`req.raw`)의 close 는 몸통을 다 읽으면 바로 오므로 그걸 보면 시작하자마자 끊긴다.
    const abort = new AbortController()
    reply.raw.on('close', () => { if (!reply.raw.writableFinished) abort.abort() })

    const request = new Request(`${req.protocol}://${req.headers.host ?? req.hostname}${req.url}`, {
      method: req.method,
      headers: headersOf(req),
      body: req.method === 'POST' ? JSON.stringify(req.body ?? null) : undefined,
      signal: abort.signal,
    })

    let res: Response
    try {
      res = await this.handler.fetch(request, {
        // 토큰 원문은 넘기지 않는다 — 도구가 알아야 하는 것은 «누구 · 무슨 권한» 뿐이다.
        authInfo: { token: owner.tokenId, clientId: owner.tokenId, scopes: [owner.scope], extra: { owner } },
        parsedBody: req.method === 'POST' ? req.body : undefined,
      })
    } catch (err) {
      this.logger.warn(`MCP 처리 중 오류: ${String(err)}`)
      reply.code(500).send({ code: 'internal', message: 'MCP 요청을 처리하지 못했습니다.' })
      return
    }

    reply.code(res.status)
    res.headers.forEach((value, key) => {
      // 길이·전송 방식은 Fastify 가 다시 정한다 — 옮겨 적으면 몸통과 어긋난다.
      if (key === 'content-length' || key === 'transfer-encoding') return
      reply.header(key, value)
    })
    if (!res.body) {
      reply.send()
      return
    }
    reply.send(Readable.fromWeb(res.body as never))
  }
}

/** SDK 가 돌려주는 `authInfo.extra` → 토큰 주인. 컨트롤러가 넣은 것만 꺼낸다. */
function ownerOf(extra: Record<string, unknown> | undefined): TokenOwner {
  const owner = extra?.owner as TokenOwner | undefined
  // 여기 닿았다면 컨트롤러가 이미 토큰을 확인했다. 없으면 코드가 틀린 것이다 — 조용히 넘기지 않는다.
  if (!owner) throw new Error('토큰 주인 없이 MCP 서버를 만들 수 없습니다.')
  return owner
}

function bearerOf(req: FastifyRequest): string | null {
  const auth = req.headers.authorization
  if (!auth?.startsWith('Bearer ')) return null
  return auth.slice(7).trim()
}

/** Fastify 머리 → 웹 표준 Headers. 연결에 딸린 머리는 옮기지 않는다. */
function headersOf(req: FastifyRequest): Headers {
  const out = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    if (['host', 'connection', 'content-length', 'transfer-encoding', 'keep-alive', 'upgrade'].includes(key)) continue
    out.set(key, Array.isArray(value) ? value.join(', ') : value)
  }
  return out
}
