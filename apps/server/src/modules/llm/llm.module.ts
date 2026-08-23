import { Module } from '@nestjs/common'
import { RunService } from './run.service.js'

/**
 * LLM 모듈 — AI 실행 레일.
 *
 * A-3: vLLM 단일 포트. 용도별 모델 2종(코드/글)은 서버 설정값.
 * A-14: 근거 없는 AI 산출물은 저장 자체가 안 된다.
 */
@Module({
  providers: [RunService],
  exports: [RunService],
})
export class LlmModule {}
