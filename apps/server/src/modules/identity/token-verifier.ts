import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose'
import type { Config } from '../../config.js'

/** v1 사람 역할은 2단이다 — `admin`(정책·팀 계정 관리, 전체 런 조회) / `member` (AD-12). */
export type Role = 'admin' | 'member'

export interface Principal {
  /** Keycloak `sub` — 에이전트 액션 귀속의 기준이 되는 개시 사용자 식별자. */
  id: string
  username: string
  name: string
  email?: string
  role: Role
}

interface KeycloakClaims extends JWTPayload {
  preferred_username?: string
  given_name?: string
  name?: string
  email?: string
  realm_access?: { roles?: string[] }
}

/**
 * 리소스 서버의 토큰 검증.
 *
 * AD-12: 플랫폼은 발급자가 아니라 **리소스 서버**다 — 비밀번호를 다루지 않고,
 * Keycloak 이 서명한 토큰이 유효한지(서명·발급자·audience·만료)만 확인한다.
 * 사람과 그 사람의 MCP 클라이언트는 같은 아이덴티티이므로 별도 서비스 계정 경로는 없다.
 */
export class TokenVerifier {
  private readonly jwks: ReturnType<typeof createRemoteJWKSet>

  constructor(private readonly config: Config) {
    this.jwks = createRemoteJWKSet(new URL(config.OIDC_JWKS_URI))
  }

  async verify(token: string): Promise<Principal> {
    const { payload } = await jwtVerify<KeycloakClaims>(token, this.jwks, {
      issuer: this.config.OIDC_ISSUER,
      audience: this.config.OIDC_AUDIENCE,
    })

    if (!payload.sub) throw new Error('토큰에 sub 클레임이 없습니다')

    const roles = payload.realm_access?.roles ?? []
    const username = payload.preferred_username ?? payload.sub

    return {
      id: payload.sub,
      username,
      name: payload.given_name || payload.name || username,
      email: payload.email,
      role: roles.includes('admin') ? 'admin' : 'member',
    }
  }
}
