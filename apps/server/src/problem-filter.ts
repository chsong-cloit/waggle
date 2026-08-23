import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common'
import type { FastifyReply } from 'fastify'
import { ERROR_MESSAGE, type ApiError, type ErrorCode } from '@waggle/contracts'

/**
 * v2 에러 응답 — `ApiError` 형식(`code` + `message` + `detail`).
 *
 * 화면은 `code` 로 분기하고 `message` 를 그대로 표시한다.
 * 서버가 `ERROR_MESSAGE` 단일 출처에서 문구를 채운다.
 */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<FastifyReply>()
    const isHttp = exception instanceof HttpException
    const status = isHttp ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR

    let code: ErrorCode = 'validation_failed'
    let detail: unknown

    if (isHttp) {
      const resp = exception.getResponse()
      if (typeof resp === 'object' && resp !== null && 'code' in resp) {
        code = (resp as { code: ErrorCode }).code
        detail = (resp as { detail?: unknown }).detail
      } else if (typeof resp === 'string') {
        detail = resp
      } else {
        detail = typeof resp === 'object' && resp !== null && 'message' in resp
          ? (resp as { message?: string }).message
          : exception.message
      }
    } else {
      code = 'unreachable'
      detail = '서버에서 처리하지 못했습니다.'
      reply.log?.error({ err: exception }, 'unhandled exception')
    }

    const body: ApiError = {
      code,
      message: ERROR_MESSAGE[code] ?? '알 수 없는 오류입니다.',
      ...(detail !== undefined ? { detail } : {}),
    }

    void reply.status(status).type('application/json').send(body)
  }
}
