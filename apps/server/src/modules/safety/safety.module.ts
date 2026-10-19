import { Global, Module } from '@nestjs/common'
import { APP_INTERCEPTOR } from '@nestjs/core'
import { AuditService } from './audit.service.js'
import { AuditContextInterceptor } from './audit-context.interceptor.js'

/**
 * safety — 감사 기록(A-7). 게이트(A-6)는 아직 여기 없다.
 *
 * **`@Global`** 이다 — 기록은 모든 모듈의 행위에 붙는다. 모듈마다 `imports` 에 적게 하면
 * 하나를 빠뜨린 모듈이 기록 없이 돌 길이 생긴다(DI 가 실패하는 대신 누가 `prisma.auditEvent`
 * 를 직접 부르게 된다). 적는 자리는 `AuditService` 하나다.
 *
 * 전역 인터셉터는 요청의 로그인 사용자를 기록부에 담는다 — 사람 행위의 «누가» 를 컨트롤러가
 * 넘기지 않는 자리에서도 잃지 않게(`audit-context.interceptor.ts`).
 */
@Global()
@Module({
  providers: [
    AuditService,
    { provide: APP_INTERCEPTOR, useClass: AuditContextInterceptor },
  ],
  exports: [AuditService],
})
export class SafetyModule {}
