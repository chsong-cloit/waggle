import { Injectable, Logger } from '@nestjs/common'
import type { ActionType } from '@waggle/contracts'

export interface ConfirmContext {
  approvalRequestId: string
  projectId: string
  subjectId: string
  subjectRevision: number | null
  /** 승인한 사람. 귀속 기준인 개시 사용자와는 다를 수 있다. */
  approverId: string
  approverName: string
}

export type ConfirmHandler = (ctx: ConfirmContext) => Promise<void>

/**
 * 승인 후 **확정 액션**의 실행 지점 — 핸들러 역전(AD-1).
 *
 * safety 는 도메인 모듈을 import 하지 않는다. 각 소유 모듈이 부팅 시 자기 `actionType` 의
 * 핸들러를 여기 등록하고, safety 는 **액션 이름만 알고** 실행은 레지스트리를 경유한다.
 * 그래서 safety → context-hub 방향 의존이 생기지 않는다.
 *
 * 우회 불가 액션(예: 팀 문서 승격 확정)의 실제 수행 경로는 이 레지스트리를 통해서만
 * 도달 가능해야 한다 — 도메인 서비스가 자체 경로로 확정하면 게이트가 무의미해진다.
 */
@Injectable()
export class ConfirmRegistry {
  private readonly logger = new Logger(ConfirmRegistry.name)
  private readonly handlers = new Map<ActionType, ConfirmHandler>()

  register(actionType: ActionType, handler: ConfirmHandler): void {
    if (this.handlers.has(actionType)) {
      throw new Error(`확정 핸들러가 중복 등록되었습니다: ${actionType}`)
    }
    this.handlers.set(actionType, handler)
    this.logger.log(`확정 핸들러 등록: ${actionType}`)
  }

  async run(actionType: ActionType, ctx: ConfirmContext): Promise<void> {
    const handler = this.handlers.get(actionType)
    if (!handler) {
      // 승인은 났는데 실행할 핸들러가 없다 — 조용히 성공시키면 사용자가 승인한 일이
      // 일어나지 않은 채 처리됨으로 내려간다. 명시적으로 실패시킨다.
      throw new Error(`확정 핸들러가 등록되지 않은 actionType: ${actionType}`)
    }
    await handler(ctx)
  }
}
