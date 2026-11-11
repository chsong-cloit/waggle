import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common'
import type { FastifyReply } from 'fastify'
import { ERROR_MESSAGE, type ApiError, type ErrorCode } from '@waggle/contracts'
import { BrokerUnavailable } from './modules/broker/broker.hub.js'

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
    /**
     * **앱에 닿지 못한 것은 서버 고장이 아니다.** 「앱이 꺼져 있다 · 그 폴더를 안 열고 있다」는 사람이
     * 고칠 수 있는 사정인데, 500 「서버에서 처리하지 못했습니다」로 뭉개면 승인 단추가 고장 난 것으로 보인다
     * (실제로 «반영»·«실행» 이 그렇게 보였다). 사유를 그대로 실어 422 로 돌려준다.
     */
    const offline = exception instanceof BrokerUnavailable
    const status = isHttp ? exception.getStatus() : offline ? HttpStatus.UNPROCESSABLE_ENTITY : HttpStatus.INTERNAL_SERVER_ERROR

    let code: ErrorCode = 'validation_failed'
    let detail: unknown

    if (isHttp) {
      const resp = exception.getResponse()
      if (typeof resp === 'object' && resp !== null && 'code' in resp) {
        code = (resp as { code: ErrorCode }).code
        /**
         * `detail` 이 없으면 서버가 쓴 `message` 를 detail 로 올린다.
         *
         * `message` 는 아래에서 **코드별 카탈로그 문구로 덮인다.** 그래서 예전에는
         * 「하위 이슈를 둘 수 없는 이슈입니다」처럼 서비스가 애써 쓴 사유가 통째로
         * 사라지고 화면에는 「입력을 확인해 주세요」만 남았다 — 사용자는 무엇이
         * 잘못됐는지 알 길이 없었다. 카탈로그 문구는 code 분기용으로 남기고,
         * 구체적 사정은 detail 로 함께 보낸다.
         */
        detail = (resp as { detail?: unknown }).detail
          ?? (resp as { message?: unknown }).message
      } else if (typeof resp === 'string') {
        detail = resp
      } else {
        detail = typeof resp === 'object' && resp !== null && 'message' in resp
          ? (resp as { message?: string }).message
          : exception.message
      }
    } else if (offline) {
      code = 'validation_failed'
      detail = exception.message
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
