import { Module } from '@nestjs/common'
import { HealthController } from './health.controller.js'

/**
 * 헬스 모듈 — 컨트롤러 하나뿐이다. 도메인이 아니라 **운영 표면**이라 따로 둔다.
 * `PrismaService` 는 전역 모듈이 제공한다(PrismaModule).
 */
@Module({ controllers: [HealthController] })
export class HealthModule {}
