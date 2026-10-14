import { Module } from '@nestjs/common'
import { RunService } from './run.service.js'
import { LlmKeyService } from './llm-key.service.js'
import { LlmStatusController } from './llm-status.controller.js'
// 격리 실행에 실어 보낼 첨부 내용을 읽는다 — 보관 방식은 저기 안에서만 안다.
import { StorageModule } from '../storage/storage.module.js'
import { SandboxModule } from '../sandbox/sandbox.module.js'

/**
 * LLM 모듈 — AI 실행 레일.
 *
 * A-3: vLLM 단일 포트. 용도별 모델 2종(코드/글)은 서버 설정값.
 * A-14: 근거 없는 AI 산출물은 저장 자체가 안 된다.
 * 키는 **사람마다 다르다** — 제공 측이 키로 사용량을 재므로(`LlmKeyService`).
 */
@Module({
  imports: [StorageModule, SandboxModule],
  controllers: [LlmStatusController],
  providers: [RunService, LlmKeyService],
  exports: [RunService, LlmKeyService],
})
export class LlmModule {}
