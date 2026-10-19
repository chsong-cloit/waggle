import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common'
import { ERROR_MESSAGE } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { AuditLog } from './audit.js'

/**
 * 감사 기록부 — 모든 모듈이 주입받는다(`SafetyModule` 은 `@Global`).
 *
 * 쓰는 법과 규칙은 `AuditLog`(`audit.ts`)에 있다 — 이 클래스는 앱의 Prisma 클라이언트를 물리고,
 * 실패를 화면이 아는 오류(`audit_failed`)로 바꾸는 것만 한다.
 *
 *     await this.prisma.$transaction(async (tx) => {
 *       await tx.skill.update(…)
 *       await this.audit.record({ action: 'skill.published', actorKind: 'human', actorId, targetKind: 'skill', targetId: id }, tx)
 *     })
 *
 *     // 트랜잭션에 담을 수 없는 행위 — 적지 못하면 하지 않는다
 *     await this.audit.before({ action: 'sandbox.requested', … }, () => this.sandboxes.execute(code, files))
 *
 * 실패의 원인(DB 오류·계약 위반)은 **응답에 싣지 않고 로그에 남긴다** — SQL 조각이나 내부 칸
 * 이름이 화면으로 나갈 이유가 없다. 화면은 「기록에 실패해 실행을 중단했습니다」를 본다.
 */
@Injectable()
export class AuditService extends AuditLog {
  constructor(prisma: PrismaService) {
    const logger = new Logger('audit')
    super(prisma, (cause) => {
      logger.error(`감사 기록 실패 — 행위를 중단합니다: ${cause instanceof Error ? cause.message : String(cause)}`)
      return new InternalServerErrorException({ code: 'audit_failed', message: ERROR_MESSAGE.audit_failed })
    })
  }
}
