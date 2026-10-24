import {
  Injectable, Logger, HttpException, HttpStatus,
  UnauthorizedException, ForbiddenException, NotFoundException, UnprocessableEntityException,
} from '@nestjs/common'
import { createHash, randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { loadConfig } from '../../config.js'
import type { User, Landing, PermissionAction } from '@waggle/contracts'
import { normalizePermissionGrants, DEFAULT_PERMISSION_GRANTS } from '@waggle/contracts'
import { currentProjectId } from '../../current-project.js'
import { AuditService } from '../safety/audit.service.js'
import { LoginThrottle } from './login-throttle.js'

/**
 * 로그인 시도가 너무 많아 잠시 막혔다 — `429`.
 *
 * 코드는 `validation_failed` 다. 계약의 `LoginError` 가 인정하는 셋 중 하나이고,
 * 「너무 많다」를 따로 말하는 코드와 문구는 아직 계약(`ERROR_MESSAGE`)·기획서에 없다.
 * 사정은 `detail` 로 보내고, 기다릴 시간은 컨트롤러가 `Retry-After` 로 붙인다.
 */
export class LoginThrottledException extends HttpException {
  constructor(readonly retryAfterSec: number) {
    super(
      {
        code: 'validation_failed',
        detail: `로그인 시도가 너무 많습니다. ${Math.max(1, Math.ceil(retryAfterSec / 60))}분 뒤에 다시 시도하세요.`,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    )
  }
}

/**
 * v2 인증 — 서버 발급 계정 + 세션 토큰.
 *
 * A-18: 팀·계정·역할은 서버 구축 시점에 고정된다. 앱에 만드는 화면이 없다.
 * 토큰은 랜덤 32바이트 → base64url. 해시(SHA-256)만 DB에 저장한다.
 */
/** 계약(`MeResponse`)이 인정하는 테마. 여기 없는 값은 저장하지 않는다. */
const THEMES = ['system', 'light', 'dark']

/**
 * 홈 섹션 — **순서가 곧 이 배열의 순서다.**
 *
 * `waiting` 은 항상 맨 앞이다. 「나를 기다리는 것」은 처리하기 전까지 내려가지 않는
 * 것이 홈의 규칙이라(R-10), 사람이 내려 두면 그 규칙이 사라진다.
 *
 * **여기 있는 것은 주 열의 절뿐이다.** 「이번 스프린트」는 오른쪽 레일의 요약 카드라
 * 위아래로 밀 대상이 아니다 — 목록에 넣어 두면 홈의 차례 바꾸기에 «눌러도 아무것도
 * 안 움직이는 줄»이 하나 생긴다. 저장된 값에 남아 있더라도 아래 정규화가 떨군다.
 */
const HOME_SECTIONS = ['waiting', 'myIssues', 'schedule'] as const
const PINNED_SECTION = 'waiting'

/**
 * 저장된 배치를 **믿지 않고 다시 세운다.**
 *
 * 저장은 사람이 그때 본 섹션 목록으로 한다. 그 뒤에 섹션이 늘거나 없어지면 저장된
 * 배열은 낡는다 — 새 섹션이 홈에서 통째로 빠지거나, 없는 섹션 자리가 남는다.
 * 그래서 쓸 때마다 **지금 있는 섹션**과 맞춘다: 아는 것만 순서대로, 빠진 것은 뒤에.
 */
function normalizeHomeLayout(raw: unknown): string[] {
  const saved = Array.isArray(raw)
    ? raw.map((w) => (typeof w === 'string' ? w : (w as { id?: unknown })?.id)).filter((id): id is string => typeof id === 'string')
    : []
  const known = saved.filter((id) => (HOME_SECTIONS as readonly string[]).includes(id) && id !== PINNED_SECTION)
  const rest = HOME_SECTIONS.filter((id) => id !== PINNED_SECTION && !known.includes(id))
  return [PINNED_SECTION, ...new Set([...known, ...rest])]
}

/**
 * 없는 아이디에도 **같은 시간을 쓰게 하는** 비교 대상.
 *
 * 없는 아이디에서 bcrypt 를 건너뛰면 응답이 수백 ms 빨라진다 — 문구를 똑같이 맞춰도
 * 시간이 «그런 계정은 없다»를 말해 준다. 처음 필요할 때 한 번만 만든다.
 */
let dummyHash: Promise<string> | null = null
function absentUserHash(): Promise<string> {
  // 만들다 실패하면 실패를 붙잡아 두지 않는다 — 다음 시도가 다시 만든다.
  dummyHash ??= bcrypt.hash(randomBytes(16).toString('hex'), loadConfig().BCRYPT_ROUNDS).catch((err: unknown) => {
    dummyHash = null
    throw err
  })
  return dummyHash
}

type UserRow = { id: string; loginId: string; name: string; email: string | null; role: string; active: boolean }

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name)
  /** 로그인 시도 제한 — 이 서비스는 프로세스에 하나라 숫자도 하나다. */
  private readonly throttle = new LoginThrottle()

  constructor(
    private readonly prisma: PrismaService,
    /**
     * 계정을 바꾸는 쓰기는 같은 트랜잭션에 기록한다(A-7). **비밀번호·초대 토큰은 적지 않는다.**
     * 컨트롤러가 역할만 넘기는 자리(`createMember` · `reissueInvite`)의 행위자는 기록부가
     * 요청의 로그인 사용자로 채운다.
     */
    private readonly audit: AuditService,
  ) {}

  /**
   * 로그인 — 아이디·비밀번호 검증 후 세션 토큰 발급.
   *
   * **비밀번호를 먼저 본다.** 예전에는 비활성 계정을 비밀번호 확인 전에 403 으로 돌려보냈다 —
   * 아무 비밀번호나 넣어도 「이 계정은 사용할 수 없습니다」가 나오니, 그 아이디가 **있고**
   * **꺼져 있다**는 것을 누구나 알 수 있었다. 이제 비활성이라는 사실은 비밀번호를 아는
   * 사람에게만 보인다. 없는 아이디도 같은 문구·같은 시간으로 돌려준다.
   *
   * `ip` 는 시도 제한에만 쓴다(없으면 아이디로만 센다).
   */
  async login(loginId: string, password: string, ip?: string): Promise<{
    token: string
    expiresAt: string
    user: User
    landing: Landing
  }> {
    const who = { loginId, ip }
    const waitMs = this.throttle.take(who)
    if (waitMs > 0) throw new LoginThrottledException(Math.ceil(waitMs / 1000))

    const user = await this.prisma.user.findUnique({
      where: { loginId },
    })

    const ok = await bcrypt.compare(password, user?.passwordHash ?? (await absentUserHash()))
    this.throttle.settle(who, !!user && ok)
    if (!user || !ok) {
      throw new UnauthorizedException({
        code: 'invalid_credentials',
        message: '아이디 또는 비밀번호가 올바르지 않습니다.',
      })
    }

    if (!user.active) {
      throw new ForbiddenException({
        code: 'account_disabled',
        message: '이 계정은 사용할 수 없습니다. 관리자에게 문의하세요.',
      })
    }

    return this.startSession(user)
  }

  /**
   * 세션을 연다 — 자격 확인을 **끝낸 뒤에만** 부른다(`login` · `acceptInvite`).
   *
   * 초대 수락이 `login` 을 다시 부르지 않는 이유: 방금 비밀번호를 정한 사람이
   * 남이 그 아이디로 쌓아 둔 시도 제한에 걸려 「너무 많습니다」를 받으면 안 된다.
   */
  private async startSession(user: UserRow): Promise<{
    token: string
    expiresAt: string
    user: User
    landing: Landing
  }> {
    const config = loadConfig()
    const token = randomBytes(32).toString('base64url')
    const tokenHash = this.hashToken(token)
    const expiresAt = new Date(Date.now() + config.SESSION_TTL_HOURS * 3600_000)

    /**
     * **이 사람의 만료된 세션을 치운다.** 지우는 곳이 없어서 로그인할 때마다 한 줄씩
     * 쌓이기만 했다. 따로 도는 청소 작업을 두지 않고 여기서 한다 — 들어오는 사람은
     * 자기 몫을 치우고, 안 들어오는 사람의 줄은 몇 개 안 된다.
     * 청소가 실패했다고 로그인을 막지는 않는다.
     */
    await this.prisma.authSession
      .deleteMany({ where: { userId: user.id, expiresAt: { lt: new Date() } } })
      .catch((err: unknown) => this.logger.warn(`만료 세션 정리 실패: ${String(err)}`))

    await this.prisma.authSession.create({
      data: {
        id: ulid(),
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    })

    // 착지 판정 — 복귀 대상이 있으면 그 화면, 없으면 홈.
    // 1순위에서는 항상 home (복귀 대상 판정은 3순위 이슈 화면에서 추가)
    const landing: Landing = { kind: 'home' }

    return {
      token,
      expiresAt: expiresAt.toISOString(),
      user: {
        id: user.id,
        loginId: user.loginId,
        name: user.name,
        email: user.email ?? undefined,
        role: user.role as 'admin' | 'lead' | 'member',
        active: user.active,
      },
      landing,
    }
  }

  /** 세션 검증 — 토큰 해시로 조회. 만료 시 401 */
  async verifySession(token: string): Promise<{ userId: string; user: User } | null> {
    const tokenHash = this.hashToken(token)
    const session = await this.prisma.authSession.findUnique({
      where: { tokenHash },
      include: { user: true },
    })

    if (!session) return null
    if (session.expiresAt < new Date()) {
      // 만료된 토큰이 다시 들어왔다 — 이 줄은 더 쓸 데가 없다. 지우지 못해도 판정은 같다.
      await this.prisma.authSession
        .deleteMany({ where: { id: session.id } })
        .catch((err: unknown) => this.logger.warn(`만료 세션 정리 실패: ${String(err)}`))
      return null
    }
    if (!session.user.active) return null

    return {
      userId: session.userId,
      user: {
        id: session.user.id,
        loginId: session.user.loginId,
        name: session.user.name,
        email: session.user.email ?? undefined,
        role: session.user.role as 'admin' | 'lead' | 'member',
        active: session.user.active,
      },
    }
  }

  /** 로그아웃 — 세션 삭제 */
  async logout(token: string): Promise<void> {
    const tokenHash = this.hashToken(token)
    await this.prisma.authSession.deleteMany({ where: { tokenHash } })
  }

  /** `GET /me` — 사용자·팀·AI 연결·권한·프로젝트 */
  async me(userId: string): Promise<{
    user: User
    team: { id: string; name: string }
    aiConnected: boolean
    permissions: string[]
    projectId: string
    /** 내 설정 화면이 «지금 값»을 그릴 수 있게. 없으면 화면이 기본값을 지어내야 한다. */
    preferences: { theme: string; presenceOptOut: boolean }
    homeLayout: string[]
  }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } })
    if (!user || !user.active) return null as never

    const team = await this.prisma.team.findFirst()
    const pref = await this.prisma.userPreference.findUnique({ where: { userId } })

    // AI 연결 여부 — LLM 단일 포트에 헬스 체크(A-3)
    const aiConnected = await this.checkAiConnected()

    // 권한 투영 — 권한 스킴에서 역할에 따른 허용 행위 조회
    const permissions = await this.resolvePermissions(userId, user.role)

    return {
      user: {
        id: user.id,
        loginId: user.loginId,
        name: user.name,
        email: user.email ?? undefined,
        role: user.role as 'admin' | 'lead' | 'member',
        active: user.active,
      },
      team: team ? { id: team.id, name: team.name } : { id: '', name: '' },
      aiConnected,
      permissions,
      projectId: await currentProjectId(this.prisma),
      preferences: {
        // 계약 밖 값이 예전에 들어갔을 수 있다 — 화면에 그대로 내보내면 부팅이 계약을 어긴다.
        theme: (THEMES.includes(pref?.theme ?? '') ? pref!.theme : 'system') as 'system' | 'light' | 'dark',
        presenceOptOut: (pref?.notifications as any)?.presenceOptOut ?? false,
      },
      /**
       * 홈 섹션 차례 — **읽는 길이 없었다.**
       *
       * `PUT /api/me/home-layout` 은 있었는데 부팅 응답이 이걸 안 줬다. 저장해도
       * 화면이 못 읽으니 새로 고치면 원래대로 돌아갔다 — 저장되는 것처럼 보이는데
       * 안 남는 것이 제일 나쁘다. 저장할 때와 **같은 함수**로 세워서 돌려준다.
       */
      homeLayout: normalizeHomeLayout(pref?.homeLayout),
    }
  }

  /**
   * **이 사람이 이 행위를 할 수 있나** — 권한 스킴으로 판정한다(A-13.1).
   *
   * `/me` 의 `permissions` 와 **같은 함수**(`resolvePermissions`)로 읽는다. 화면이 버튼을 감추는 근거와
   * 서버가 막는 근거가 다른 표를 보면, 버튼은 없는데 주소로는 되거나 그 반대가 된다.
   * 역할·활성 상태는 요청마다 DB 에서 읽는다(세션에 실어 두면 역할을 내려도 옛 역할로 한다).
   */
  async can(userId: string | undefined, action: PermissionAction, projectId?: string): Promise<boolean> {
    if (!userId) return false
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true, active: true } })
    if (!user?.active) return false
    const perms = await this.resolvePermissions(userId, user.role, projectId)
    return perms.includes('*') || perms.includes(action)
  }

  /** 권한 스킴에서 역할에 따른 허용 행위 목록. `projectId` 가 없으면 「현재 프로젝트」의 표다. */
  private async resolvePermissions(_userId: string, role: string, forProject?: string): Promise<string[]> {
    // 「현재 프로젝트」의 표를 읽는다 — 조건 없는 findFirst 는 아무 프로젝트의 표나 집었다.
    const projectId = forProject || await currentProjectId(this.prisma)
    const scheme = projectId ? await this.prisma.permissionScheme.findUnique({ where: { projectId } }) : null
    if (!scheme) {
      // 스킴이 없으면 역할 기본값 — 스킴 기본표(`DEFAULT_PERMISSION_GRANTS`)와 같은 출처다. 따로 적어 두면
      // 어긋난다(실제로 팀장에게 «릴리스 관리» 가 빠져 있었다).
      if (role === 'admin') return ['*']
      return Object.entries(DEFAULT_PERMISSION_GRANTS)
        .filter(([, roles]) => (roles as readonly string[]).includes(role))
        .map(([action]) => action)
    }

    // 옛 모양(역할 → 점형 행위)으로 저장된 표도 있다 — 권한 탭이 고쳐 쓰기 전까지는
    // 그대로 읽으면 팀원 행위가 0개로 투영된다. 저장할 때와 같은 함수로 접어서 읽는다.
    const grants = normalizePermissionGrants(scheme.grants)
    const perms: string[] = []
    for (const [action, roles] of Object.entries(grants)) {
      if ((roles as string[]).includes(role)) perms.push(action)
    }
    return perms
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex')
  }

  /** LLM 단일 포트 헬스 체크 — AI 연결 여부 판정(A-3) */
  private async checkAiConnected(): Promise<boolean> {
    try {
      const config = loadConfig()
      const res = await fetch(`${config.LLM_BASE_URL}/models`, {
        signal: AbortSignal.timeout(3_000),
        headers: config.LLM_API_KEY ? { authorization: `Bearer ${config.LLM_API_KEY}` } : {},
      })
      return res.ok
    } catch {
      return false
    }
  }

  // ===== P7: 내 설정 =====

  /** `GET /api/members` — 팀 사람 목록. 비활성도 남긴다(과거 담당을 지우지 않는다). */
  async members(): Promise<Array<{ id: string; name: string; loginId: string; role: string; active: boolean }>> {
    const users = await this.prisma.user.findMany({
      select: { id: true, name: true, loginId: true, role: true, active: true },
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
    })
    return users
  }

  /**
   * `POST /api/me/password` — 내 비밀번호 바꾸기.
   *
   * 지금 비밀번호를 확인한다. 세션 토큰만으로 바꾸게 두면 자리를 비운 사이 열린
   * 화면을 만진 사람이 계정을 가져간다 — 토큰은 «이 사람이 로그인했었다» 는 뜻이지
   * «지금 그 사람이 앉아 있다» 는 뜻이 아니다.
   */
  async changePassword(userId: string, current: string, next: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } })
    if (!user) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    if (!(await bcrypt.compare(current, user.passwordHash))) {
      throw new UnauthorizedException({
        code: 'invalid_credentials',
        message: '지금 비밀번호가 올바르지 않습니다.',
      })
    }
    if (current === next) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '입력을 확인해 주세요.',
        detail: '지금과 같은 비밀번호입니다.',
      })
    }

    const passwordHash = await bcrypt.hash(next, loadConfig().BCRYPT_ROUNDS)
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash } })
      await this.audit.record({
        action: 'account.password_changed', actorKind: 'human', actorId: userId,
        targetKind: 'user', targetId: userId, detail: { loginId: user.loginId },
      }, tx)
    })

    /**
     * **다른 자리의 세션을 끊는다.** 비밀번호를 바꾸는 이유의 절반은 「누가 아는 것
     * 같다」이고, 그 경우 바꿔 놓고 상대의 세션이 그대로 살아 있으면 아무것도 한 게 없다.
     * 지금 쓰는 세션도 함께 끊긴다 — 다시 로그인하면 된다.
     */
    const cleared = await this.prisma.authSession.deleteMany({ where: { userId } })
    return { ok: true, endedSessions: cleared.count }
  }

  /* ── 팀 계정 관리 (관리자) ─────────────────────────────
   *
   * 게이트는 **역할로 건다.** 권한 스킴(`PermissionScheme`)으로 걸지 않는 이유는,
   * 스킴이 있으면 관리자도 스킴에 적힌 것만 갖게 되는데 스킴은 프로젝트 안의 일
   * (이슈·스프린트·워크플로)만 알기 때문이다. 계정 발급은 그 바깥의 일이다.
   */

  /** `POST /api/members` — 팀원 추가. 비밀번호는 **이때 한 번만** 돌려준다. */
  async createMember(
    actorRole: string,
    body: { loginId: string; name: string; role: 'admin' | 'lead' | 'member'; password?: string },
  ) {
    if (actorRole !== 'admin') {
      throw new ForbiddenException({ code: 'forbidden', message: '관리자만 팀원을 추가할 수 있습니다.' })
    }

    const loginId = body.loginId.trim().toLowerCase()
    if (await this.prisma.user.findUnique({ where: { loginId } })) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '입력을 확인해 주세요.',
        detail: `이미 있는 아이디입니다 — ${loginId}`,
      })
    }

    /**
     * **비밀번호를 만들지 않는다.**
     *
     * 예전에는 관리자가 만든 비밀번호가 화면에 한 번 뜨고, 그걸 메신저로 보내는 것이
     * 유일한 전달 경로였다. 그러면 관리자가 남의 비밀번호를 아는 상태가 만들어지고,
     * 무엇보다 **비밀번호를 채팅에 붙이는 관행이 제품 때문에** 생긴다.
     *
     * 대신 초대를 만든다. 링크를 받은 본인이 비밀번호를 정한다.
     * 그때까지 이 계정으로는 로그인할 수 없다 — 아무도 모르는 값을 해시로 넣어 둔다.
     */
    const invite = this.newInvite()
    // 로그인 불가 상태. 초대를 받아야 진짜 비밀번호가 앉는다. (해시는 트랜잭션 밖에서 — 수백 ms 를 붙잡지 않게)
    const placeholder = await bcrypt.hash(randomBytes(32).toString('hex'), loadConfig().BCRYPT_ROUNDS)
    const user = await this.prisma.$transaction(async (tx) => {
      const made = await tx.user.create({
        data: {
          id: ulid(),
          loginId,
          name: body.name.trim(),
          role: body.role,
          active: true,
          passwordHash: placeholder,
          inviteHash: invite.hash,
          inviteExpiresAt: invite.expiresAt,
        },
        select: { id: true, name: true, loginId: true, role: true, active: true },
      })
      await this.audit.record({
        action: 'account.created', actorKind: 'human',
        targetKind: 'user', targetId: made.id,
        detail: { loginId, name: made.name, role: made.role, inviteExpiresAt: invite.expiresAt.toISOString() },
      }, tx)
      return made
    })

    // **여기서만 토큰 평문이 나간다.** 해시만 저장하므로 잃어버리면 다시 발급해야 한다.
    return { member: user, invite: { token: invite.token, expiresAt: invite.expiresAt.toISOString() } }
  }

  /** 초대 유효 기간. 채팅 로그에 영원히 유효한 링크가 남지 않게 짧게 둔다. */
  private static readonly INVITE_HOURS = 72

  private newInvite(): { token: string; hash: string; expiresAt: Date } {
    const token = randomBytes(24).toString('base64url')
    return {
      token,
      hash: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + AuthService.INVITE_HOURS * 3_600_000),
    }
  }

  /**
   * `POST /api/members/:id/invite` — 초대를 **다시** 만든다.
   *
   * 비밀번호를 잊었을 때도 이 길을 쓴다. 관리자가 새 비밀번호를 지어 주는 대신
   * 링크를 주면, 관리자가 남의 비밀번호를 아는 상태가 다시 생기지 않는다.
   */
  async reissueInvite(actorRole: string, id: string) {
    if (actorRole !== 'admin') {
      throw new ForbiddenException({ code: 'forbidden', message: '관리자만 초대를 만들 수 있습니다.' })
    }
    const user = await this.prisma.user.findUnique({ where: { id }, select: { id: true, loginId: true, name: true } })
    if (!user) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    const invite = this.newInvite()
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { inviteHash: invite.hash, inviteExpiresAt: invite.expiresAt },
      })
      // 이 링크로 비밀번호를 새로 정할 수 있다 — 비밀번호 초기화와 같은 무게다.
      await this.audit.record({
        action: 'account.invited', actorKind: 'human',
        targetKind: 'user', targetId: id,
        detail: { loginId: user.loginId, inviteExpiresAt: invite.expiresAt.toISOString() },
      }, tx)
    })
    return { loginId: user.loginId, name: user.name, invite: { token: invite.token, expiresAt: invite.expiresAt.toISOString() } }
  }

  /**
   * `POST /api/auth/accept-invite` — 초대를 받아 **본인이** 비밀번호를 정한다.
   *
   * 성공하면 바로 로그인된다. 비밀번호를 정한 다음 다시 로그인 화면으로 보내면
   * 방금 정한 것을 한 번 더 치게 되고, 그 한 번이 오타를 만든다.
   */
  async acceptInvite(token: string, password: string) {
    const hash = createHash('sha256').update(token).digest('hex')
    const user = await this.prisma.user.findFirst({ where: { inviteHash: hash } })

    // **왜 안 되는지 구분하지 않는다.** 「없는 초대」와 「만료된 초대」를 나눠 알려 주면
    // 토큰을 넣어 보며 유효한 것을 찾을 수 있다.
    if (!user || !user.inviteExpiresAt || user.inviteExpiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException({
        code: 'invite_invalid',
        message: '이 초대는 쓸 수 없습니다. 관리자에게 새 링크를 요청하세요.',
      })
    }
    if (!user.active) {
      throw new ForbiddenException({ code: 'account_disabled', message: '이 계정은 사용할 수 없습니다.' })
    }
    if (password.length < 8) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '비밀번호는 8자 이상이어야 합니다.',
      })
    }

    const passwordHash = await bcrypt.hash(password, loadConfig().BCRYPT_ROUNDS)
    const updated = await this.prisma.$transaction(async (tx) => {
      const done = await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          // **한 번 쓰면 끝난다.** 링크가 남아 있는 채팅 로그로 다시 들어올 수 없게.
          inviteHash: null,
          inviteExpiresAt: null,
        },
      })
      // 로그인 전의 길(`@Public`)이라 요청에 사람이 없다 — 초대를 받은 그 사람이 행위자다.
      await this.audit.record({
        action: 'account.invite_accepted', actorKind: 'human', actorId: user.id,
        targetKind: 'user', targetId: user.id, detail: { loginId: user.loginId },
      }, tx)
      return done
    })

    // 자격은 방금 초대 토큰으로 확인했다 — 비밀번호를 다시 대조하지 않고 세션을 연다.
    return this.startSession(updated)
  }

  /** `PATCH /api/members/:id` — 이름·역할·사용 여부. */
  async updateMember(
    actorId: string,
    actorRole: string,
    id: string,
    body: { name?: string; role?: 'admin' | 'lead' | 'member'; active?: boolean },
  ) {
    if (actorRole !== 'admin') {
      throw new ForbiddenException({ code: 'forbidden', message: '관리자만 팀원 정보를 바꿀 수 있습니다.' })
    }
    const target = await this.prisma.user.findUnique({ where: { id } })
    if (!target) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    // **자기 자신을 잠그지 못하게 한다.** 관리자가 스스로를 끄면 되돌릴 사람이 없다.
    if (id === actorId && (body.active === false || (body.role && body.role !== 'admin'))) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '입력을 확인해 주세요.',
        detail: '자기 자신의 관리자 권한은 내릴 수 없습니다. 다른 관리자가 바꿔 주어야 합니다.',
      })
    }

    // 마지막 관리자를 없애지 못하게 한다 — 같은 이유다.
    const losesAdmin = target.role === 'admin' && (body.active === false || (body.role && body.role !== 'admin'))
    if (losesAdmin) {
      const admins = await this.prisma.user.count({ where: { role: 'admin', active: true } })
      if (admins <= 1) {
        throw new UnprocessableEntityException({
          code: 'validation_failed',
          message: '입력을 확인해 주세요.',
          detail: '마지막 관리자입니다. 다른 사람을 먼저 관리자로 올리세요.',
        })
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id },
        data: {
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(body.role !== undefined ? { role: body.role } : {}),
          ...(body.active !== undefined ? { active: body.active } : {}),
        },
        select: { id: true, name: true, loginId: true, role: true, active: true },
      })
      // 바뀐 칸만 «전 → 후» 로 남긴다 — 역할·사용 여부가 언제 누구 손에 바뀌었는지가 요점이다.
      const changes: Record<string, { from: unknown; to: unknown }> = {}
      if (updated.name !== target.name) changes.name = { from: target.name, to: updated.name }
      if (updated.role !== target.role) changes.role = { from: target.role, to: updated.role }
      if (updated.active !== target.active) changes.active = { from: target.active, to: updated.active }
      await this.audit.record({
        action: 'account.updated', actorKind: 'human', actorId,
        targetKind: 'user', targetId: id, detail: { loginId: target.loginId, changes },
      }, tx)
      return updated
    })
  }

  /*
   * `resetMemberPassword` 는 없앴다 — 관리자가 새 비밀번호를 지어 화면에 띄우던 길이다.
   * 지금은 `reissueInvite` 가 그 자리를 대신한다: 링크를 주고 본인이 정하게 하면
   * **관리자가 남의 비밀번호를 아는 상태**가 아예 생기지 않는다.
   */

  async updateProfile(userId: string, body: { name?: string; email?: string }) {
    const data: any = {}

    if (body.name !== undefined) {
      // 이름은 화면 어디서나 사람을 가리키는 유일한 표시다 — 담당·보고자·감사 기록이
      // 전부 이름으로 뜬다. 빈 이름을 받으면 그 사람이 «누구»인지 말할 수 없게 된다.
      const name = body.name.trim()
      if (name.length === 0 || name.length > 40) {
        throw new UnprocessableEntityException({ code: 'validation_failed', message: '이름은 1~40자로 적어 주세요.' })
      }
      data.name = name
    }

    if (body.email !== undefined) {
      // 빈 문자열은 «지운다»는 뜻이다. 형식은 최소한만 본다 — 사내 주소 규칙을 모르는
      // 채로 촘촘하게 막으면 정상 주소를 거절한다.
      const email = body.email.trim()
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new UnprocessableEntityException({ code: 'validation_failed', message: '메일 주소 형식이 아닙니다.' })
      }
      data.email = email || null
    }

    if (Object.keys(data).length === 0) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '바꿀 내용이 없습니다.' })
    }

    return this.prisma.user.update({ where: { id: userId }, data, select: { id: true, name: true, email: true } })
  }

  /** `PATCH /api/me/preferences` — 테마·프라이버시 (UserPreference에 저장) */
  async updatePreferences(userId: string, body: { theme?: string; presenceOptOut?: boolean }) {
    const existing = await this.prisma.userPreference.findUnique({ where: { userId } })
    const current = (existing?.notifications as any) ?? {}
    if (body.presenceOptOut !== undefined) current.presenceOptOut = body.presenceOptOut

    const data: any = {}
    if (body.theme !== undefined) {
      // 계약이 세 값으로 못 박혀 있다(`MeResponse.preferences.theme`). 여기서 안 막으면
      // 아무 문자열이나 들어가고, 부팅 응답이 자기 계약을 어기게 된다.
      if (!THEMES.includes(body.theme)) {
        throw new UnprocessableEntityException({ code: 'validation_failed', message: '테마 값이 올바르지 않습니다.' })
      }
      data.theme = body.theme
    }
    data.notifications = current

    const pref = await this.prisma.userPreference.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    })
    
    return { theme: pref.theme, presenceOptOut: (pref.notifications as any)?.presenceOptOut ?? false }
  }

  /** `GET /api/me/notifications` — 알림 구독 목록 */
  async getNotifications(_userId: string) {
    const scheme = await this.prisma.notificationScheme.findFirst()
    const events = ['issue.assigned', 'issue.transitioned', 'issue.commented', 'doc.promoted', 'approval.created']
    const routes = (scheme?.routes as any) ?? {}
    return {
      subscriptions: events.map((e) => ({ event: e, enabled: true, blockedByScheme: !routes[e] })),
    }
  }

  /** `PUT /api/me/home-layout` — 홈 위젯 순서 (대기 제거 불가, UserPreference에 저장) */
  async updateHomeLayout(userId: string, widgets: Array<{ id: string; order: number }>) {
    // 받은 것을 그대로 믿지 않는다. 모르는 섹션 이름이 들어오면 홈이 빈 자리를 그리고,
    // 「대기」가 빠지면 처리 안 한 것이 화면에서 사라진다. 읽을 때와 **같은 함수**로
    // 세운다 — 저장하는 쪽과 읽는 쪽이 다르게 판단하면 그 차이는 화면에서 안 보인다.
    const order = normalizeHomeLayout([...widgets].sort((a, b) => a.order - b.order).map((w) => w.id))

    await this.prisma.userPreference.upsert({
      where: { userId },
      create: { userId, homeLayout: order as any },
      update: { homeLayout: order as any },
    })
    return { widgets: order.map((id, i) => ({ id, order: i })) }
  }
}
