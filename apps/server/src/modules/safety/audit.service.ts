import { Injectable } from '@nestjs/common'
import { ulid } from 'ulid'
import type { ActionType, ActorKind, AuditEvent, GateDecision } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'

/** 감사 기록에 실을 최소 정보. 근거(evidence)는 사후 재구성의 재료다(NFR-5). */
export interface AuditInput {
  projectId?: string | null
  actorKind: ActorKind
  actorUserId?: string | null
  actorLabel: string
  action: string
  actionType?: ActionType | null
  decision?: GateDecision | null
  subjectType?: AuditEvent['subjectType']
  subjectId?: string | null
  evidence?: Record<string, unknown>
}

/** 트랜잭션 안에서 호출할 수 있도록 PrismaClient 의 최소 표면만 요구한다. */
type TxClient = Pick<PrismaService, 'auditEvent'>

/**
 * 감사 로그 (AD-7).
 *
 * **기록은 행위가 일어나는 트랜잭션 안에서 동기 호출로 남긴다** — 도메인 이벤트 경유
 * 적재는 금지다(유실 가능 경로). 그래서 `record` 는 트랜잭션 클라이언트를 받는다:
 * 호출부가 변이와 같은 트랜잭션을 넘기지 않으면 애초에 쓸 수 없는 형태다.
 *
 * append-only 는 DB 가 강제한다 — 앱 롤에 UPDATE/DELETE 권한이 없고, 트리거가
 * 소유자 롤의 변이까지 막는다. 여기에는 수정·삭제 메서드가 존재하지 않는다.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** 변이와 **같은 트랜잭션**에서 기록한다. */
  async record(tx: TxClient, input: AuditInput): Promise<void> {
    await tx.auditEvent.create({
      data: {
        id: ulid(),
        projectId: input.projectId ?? null,
        actorKind: input.actorKind,
        actorUserId: input.actorUserId ?? null,
        actorLabel: input.actorLabel,
        action: input.action,
        actionType: input.actionType ?? null,
        decision: input.decision ?? null,
        subjectType: input.subjectType ?? null,
        subjectId: input.subjectId ?? null,
        evidence: (input.evidence ?? {}) as never,
      },
    })
  }

  /**
   * 변이가 없는 조회형 감사(readonly 도구·스킬 로드)는 단독 트랜잭션 INSERT 로 남긴다.
   * 이 경로에는 `actionType` 이 없다 — 정책 축은 mutating 항목에만 적용된다.
   */
  async recordStandalone(input: AuditInput): Promise<void> {
    await this.record(this.prisma, input)
  }

  async query(params: {
    projectId?: string
    actorKind?: ActorKind
    actorUserId?: string
    actionType?: ActionType
    limit: number
    cursor?: string
  }) {
    const rows = await this.prisma.auditEvent.findMany({
      where: {
        ...(params.projectId ? { projectId: params.projectId } : {}),
        ...(params.actorKind ? { actorKind: params.actorKind } : {}),
        ...(params.actorUserId ? { actorUserId: params.actorUserId } : {}),
        ...(params.actionType ? { actionType: params.actionType } : {}),
      },
      orderBy: { id: 'desc' },
      take: params.limit + 1,
      ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
    })
    const hasMore = rows.length > params.limit
    const items = hasMore ? rows.slice(0, params.limit) : rows
    return { items, nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null }
  }
}
