import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common'
import type { FastifyReply } from 'fastify'

/**
 * 에러 응답은 RFC 9457 `application/problem+json` 이다(아키텍처 컨벤션).
 * 내부 예외 메시지를 그대로 흘리지 않는다 — 5xx 는 일반 문구로 덮는다.
 */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<FastifyReply>()
    const isHttp = exception instanceof HttpException
    const status = isHttp ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR

    const detail = isHttp
      ? typeof exception.getResponse() === 'string'
        ? (exception.getResponse() as string)
        : ((exception.getResponse() as { message?: string }).message ?? exception.message)
      : '서버에서 처리하지 못했습니다.'

    if (!isHttp) {
      reply.log?.error({ err: exception }, 'unhandled exception')
    }

    void reply.status(status).type('application/problem+json').send({
      type: 'about:blank',
      title: HttpStatus[status] ?? 'Error',
      status,
      detail,
    })
  }
}
