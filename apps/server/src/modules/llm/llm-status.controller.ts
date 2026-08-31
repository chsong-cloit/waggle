import { Body, Controller, ForbiddenException, Get, Post, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { loadConfig } from '../../config.js'
import { RunService } from './run.service.js'
import { visionAvailable, resetVisionCache } from './vision.js'
import { LlmKeyService } from './llm-key.service.js'

/**
 * AI 진단 — 「지금 무엇에 붙어 있는가」.
 *
 * 왜 있나
 * ───────
 * AI 주소·모델은 서버 환경변수라 화면에서 바꿀 수 없다(A-18). 그건 그대로 두더라도,
 * **무엇에 붙어 있는지조차 화면이 말하지 않는 것**은 다른 문제다. 모델을 바꾼 뒤
 * 「AI가 이상하다」는 말이 오면 관리자는 서버에 들어가 `.env` 를 열어 봐야 했다.
 *
 * 기획(F-01)은 원래 설치 마법사에서 「연결 확인」과 「이 모델로 짧게 시험」을 하게 했고,
 * **"관리자가 모델 하나를 잘못 고르면 팀 전체의 결과 품질이 같이 내려간다"** 는 위험을
 * 스스로 지적했다. 그 화면이 사라지면서 위험을 막을 장치도 같이 사라졌다. 여기서 되돌린다.
 *
 * **바꾸는 것은 없다.** 읽기와 시험뿐이다.
 */
@Controller('api/admin')
export class LlmStatusController {
  constructor(
    private readonly runs: RunService,
    private readonly keys: LlmKeyService,
  ) {}

  /** `GET /api/admin/llm-status` — 지금 붙어 있는 곳과 상태. */
  @Get('llm-status')
  async status(@Req() req: FastifyRequest) {
    mustBeAdmin(req)
    const config = loadConfig()

    const started = Date.now()
    const reachable = await this.runs.checkAiAvailable()
    const latencyMs = Date.now() - started

    return {
      // 주소는 관리자에게 보여 준다 — 「어느 서버를 보는가」가 진단의 절반이다.
      // **키는 절대 내보내지 않는다.** 있는지 없는지만 말한다.
      baseUrl: config.LLM_BASE_URL,
      hasApiKey: config.LLM_API_KEY.length > 0,
      modelCode: config.LLM_MODEL_CODE,
      modelText: config.LLM_MODEL_TEXT,
      maxTokens: config.LLM_MAX_TOKENS,
      contextTokens: config.LLM_CONTEXT_TOKENS,
      reachable,
      latencyMs,
      vision: config.LLM_VISION,
      visionMaxImages: config.LLM_VISION_MAX_IMAGES,
    }
  }

  /**
   * `POST /api/admin/llm-probe` — **이 모델로 짧게 시험한다.**
   *
   * 「연결됨」만으로는 부족하다. 주소가 살아 있어도 모델 이름이 그 서버에 없으면
   * 실제 요청에서만 404 가 나고, 화면에는 「근거 없음」으로 보인다. 한 번 불러 본다.
   */
  @Post('llm-probe')
  async probe(@Req() req: FastifyRequest, @Body() body: { prompt?: string }) {
    mustBeAdmin(req)
    const userId = (req as unknown as { userId: string }).userId
    const started = Date.now()
    try {
      const answer = await this.runs.callLlm(
        userId,
        body?.prompt?.trim() || '한 문장으로 답하세요: 지금 응답할 수 있습니까?',
      )
      return { ok: true, answer: answer.slice(0, 500), latencyMs: Date.now() - started }
    } catch (e) {
      // **실패도 결과다.** 무엇이 틀렸는지 그대로 올린다 — 「실패」 한 단어로는
      // 주소가 틀렸는지 모델 이름이 틀렸는지 알 수 없다.
      return { ok: false, error: String(e instanceof Error ? e.message : e), latencyMs: Date.now() - started }
    }
  }

  /**
   * `POST /api/admin/vision-probe` — 그림을 실을 수 있는 모델인지 **지금 다시** 확인한다.
   *
   * 판정은 캐시된다(10분). 모델을 방금 바꿨을 때 기다리게 하지 않으려고 강제 갱신을 연다.
   */
  @Post('vision-probe')
  async visionProbe(@Req() req: FastifyRequest) {
    mustBeAdmin(req)
    const userId = (req as unknown as { userId: string }).userId
    resetVisionCache()
    const apiKey = await this.keys.keyFor(userId)
    const started = Date.now()
    const supported = await visionAvailable(apiKey)
    return { supported, latencyMs: Date.now() - started, setting: loadConfig().LLM_VISION }
  }
}

/**
 * 관리자만. 역할 검사를 서비스가 아니라 여기서 하는 이유는 이 컨트롤러가
 * **설정을 그대로 비추기** 때문이다 — 주소와 모델 이름은 팀원에게 줄 값이 아니다.
 */
function mustBeAdmin(req: FastifyRequest): void {
  const role = (req as unknown as { user?: { role?: string } }).user?.role
  if (role !== 'admin') {
    throw new ForbiddenException({ code: 'forbidden', message: 'AI 진단은 관리자만 볼 수 있습니다.' })
  }
}
