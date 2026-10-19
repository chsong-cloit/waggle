import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { createHash, randomBytes } from 'node:crypto'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { AuditService } from '../safety/audit.service.js'
import type { AccessTokenCreated, AccessTokenInput, AccessTokenScope, AccessTokenView } from '@waggle/contracts'

/**
 * 개인 접근 토큰 — 바깥 도구(MCP 클라이언트)가 **이 사람 이름으로** 붙는 열쇠.
 *
 * 세션 토큰과 같은 방식으로 다룬다: 원문은 만들 때 한 번만 돌려주고 sha256 해시만 둔다.
 * 다른 점은 셋이다 — 만료가 없고(사람이 끊는다), 이름이 있고, 권한이 좁다(`read`·`write`).
 *
 * 원문은 `wgl_pat_` 로 시작한다. 설정 파일이나 저장소에 새어 나갔을 때 무엇인지 바로
 * 알아볼 수 있어야 하고, 비밀 탐지 도구가 무늬로 잡을 수 있어야 한다.
 */
export const TOKEN_PREFIX = 'wgl_pat_'

/** 한 사람이 들 수 있는 토큰 수. 도구마다 하나씩이면 이 정도로 충분하다 — 무한히 쌓이면 무엇을 끊을지 모른다. */
const MAX_TOKENS_PER_USER = 20

/** 마지막 사용 시각은 이만큼 지났을 때만 다시 적는다 — 도구 호출마다 쓰기가 한 번씩 붙지 않게. */
const TOUCH_INTERVAL_MS = 60_000

export interface TokenOwner {
  tokenId: string
  tokenName: string
  scope: AccessTokenScope
  userId: string
  role: string
}

@Injectable()
export class AccessTokenService {
  constructor(
    private readonly prisma: PrismaService,
    /** 발급·폐기는 같은 트랜잭션에 기록한다(A-7) — 원문은 적지 않는다. 바깥 AI 의 쓰기 기록이 이 토큰 id 를 가리킨다. */
    private readonly audit: AuditService,
  ) {}

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex')
  }

  private view(row: { id: string; name: string; scope: string; prefix: string; createdAt: Date; lastUsedAt: Date | null }): AccessTokenView {
    return {
      id: row.id,
      name: row.name,
      scope: row.scope as AccessTokenScope,
      prefix: row.prefix,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    }
  }

  /** `GET /api/me/access-tokens` — 끊지 않은 것만. 원문은 없다. */
  async list(userId: string): Promise<AccessTokenView[]> {
    const rows = await this.prisma.accessToken.findMany({
      where: { userId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    })
    return rows.map((r) => this.view(r))
  }

  /** `POST /api/me/access-tokens` — 원문을 **이번 한 번만** 돌려준다. */
  async create(userId: string, input: AccessTokenInput): Promise<AccessTokenCreated> {
    const live = await this.prisma.accessToken.count({ where: { userId, revokedAt: null } })
    if (live >= MAX_TOKENS_PER_USER) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: `토큰은 ${MAX_TOKENS_PER_USER}개까지 둘 수 있습니다. 안 쓰는 것을 끊고 다시 만드세요.`,
      })
    }
    const token = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
    const row = await this.prisma.$transaction(async (tx) => {
      const made = await tx.accessToken.create({
        data: {
          id: ulid(),
          userId,
          name: input.name,
          scope: input.scope,
          tokenHash: this.hash(token),
          prefix: token.slice(0, TOKEN_PREFIX.length + 4),
        },
      })
      await this.audit.record({
        action: 'access_token.created', actorKind: 'human', actorId: userId,
        targetKind: 'access_token', targetId: made.id,
        detail: { name: made.name, scope: made.scope, prefix: made.prefix },
      }, tx)
      return made
    })
    return { ...this.view(row), token }
  }

  /**
   * `DELETE /api/me/access-tokens/:id` — 끊는다. 행은 지우지 않는다 — 감사 기록이 이 토큰을
   * 가리키고, 「그때 어느 열쇠로 들어왔나」는 끊은 뒤에도 답할 수 있어야 한다.
   */
  async revoke(userId: string, id: string): Promise<{ id: string }> {
    const done = await this.prisma.$transaction(async (tx) => {
      const r = await tx.accessToken.updateMany({
        where: { id, userId, revokedAt: null },
        data: { revokedAt: new Date() },
      })
      if (r.count === 0) return false
      await this.audit.record({
        action: 'access_token.revoked', actorKind: 'human', actorId: userId,
        targetKind: 'access_token', targetId: id,
      }, tx)
      return true
    })
    if (!done) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    return { id }
  }

  /**
   * 원문 → 주인. 모르는 것·끊은 것·비활성 사용자는 `null` 이다(이유를 가르지 않는다 —
   * 「있긴 있는데 끊겼다」도 밖에 줄 정보가 아니다).
   */
  async verify(token: string): Promise<TokenOwner | null> {
    if (!token.startsWith(TOKEN_PREFIX)) return null
    const row = await this.prisma.accessToken.findUnique({
      where: { tokenHash: this.hash(token) },
      include: { user: { select: { id: true, role: true, active: true } } },
    })
    if (!row || row.revokedAt || !row.user.active) return null

    if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
      await this.prisma.accessToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined)
    }
    return { tokenId: row.id, tokenName: row.name, scope: row.scope as AccessTokenScope, userId: row.user.id, role: row.user.role }
  }
}
