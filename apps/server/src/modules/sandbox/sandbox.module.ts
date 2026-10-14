import { Module } from '@nestjs/common'
import { SandboxClient } from './sandbox.client.js'

/**
 * 격리 실행 모듈 — 네트워크가 끊긴 곳에서 코드를 돌린다(A-15).
 *
 * 이 모듈이 들고 있는 것은 **말을 거는 길** 하나다. 격리 자체는 배포 형상(`infra/compose`)이
 * 한다 — 여기에 격리 로직을 두면 「코드로 격리한다」는 착각이 생기고, 그 착각은
 * 예전에 `execSync` 한 줄로 실제 사고가 됐다.
 */
@Module({
  providers: [SandboxClient],
  exports: [SandboxClient],
})
export class SandboxModule {}
