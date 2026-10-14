/**
 * 로그인 시도 제한 — **프로세스 메모리**로 센다.
 *
 * 왜 필요한가: 막는 것이 없으면 아이디 하나에 비밀번호를 끝없이 넣어 볼 수 있다.
 * bcrypt 가 한 번에 수백 ms 를 쓰게 만들 뿐, 횟수를 줄이지는 않는다.
 *
 * 왜 메모리인가: 서버가 한 대다(A-18). 재시작하면 숫자가 지워지지만, 막는 창이
 * 몇 분이라 그 손실이 지키는 것을 크게 무르게 하지 않는다 — 저장소를 새로 들이지 않는다.
 *
 * 두 가지를 따로 센다.
 * - **아이디마다** — 한 계정을 노리는 것. 주소를 바꿔 가며 넣어도 여기서 걸린다.
 * - **주소마다** — 한 곳에서 여러 아이디를 번갈아 넣어 보는 것.
 *
 * **시도를 «결과를 보기 전에» 센다.** 실패를 나중에 세면 동시에 백 번을 보낸 쪽은
 * 백 번 모두 검사를 통과한 뒤에야 걸린다. 맞았으면 그때 되돌린다(`settle`).
 *
 * 이 파일은 의존이 없다 — 판정만 하고, 시험(`test/login-throttle.unit.ts`)이 그대로 부른다.
 */

export interface ThrottleRule {
  /** 창 안에서 허용하는 시도 수. 이만큼 쌓이면 창이 끝날 때까지 막는다. */
  max: number
  windowMs: number
}

export interface LoginRules {
  id: ThrottleRule
  ip: ThrottleRule
}

/**
 * 기본값 — **짧은 창**이다.
 *
 * 아이디는 5번이면 5분. 길게 막으면 남의 아이디를 일부러 틀려 그 사람을 못 들어오게
 * 하는 일이 쉬워진다 — 짧은 창은 그 피해를 5분으로 묶는다.
 * 주소는 넉넉하게 둔다. 사무실이 프록시 하나로 나가면 팀 전체가 한 주소다.
 */
export const LOGIN_RULES: LoginRules = {
  id: { max: 5, windowMs: 5 * 60_000 },
  ip: { max: 30, windowMs: 5 * 60_000 },
}

/** 누가 어디서 들어오려 하나. 주소를 모르면(`undefined`) 아이디로만 센다. */
export interface LoginAttempt {
  loginId: string
  ip?: string
}

interface Bucket {
  count: number
  resetAt: number
}

export class LoginThrottle {
  private readonly buckets = new Map<string, Bucket>()
  private readonly rules: LoginRules
  /**
   * 들고 있는 칸 수 상한. 주소는 지어낼 수 있어서(`X-Forwarded-For`) 칸이 끝없이
   * 늘 수 있다 — 넘으면 끝난 창부터, 그래도 넘으면 오래된 것부터 버린다.
   */
  private readonly maxKeys: number

  constructor(rules: LoginRules = LOGIN_RULES, maxKeys = 10_000) {
    this.rules = rules
    this.maxKeys = maxKeys
  }

  /**
   * 시도 하나를 **센다**. 이미 막혀 있으면 세지 않고 풀릴 때까지 남은 ms 를 돌려준다.
   * 통과면 0.
   */
  take(who: LoginAttempt, now = Date.now()): number {
    const keys = this.keys(who)

    let wait = 0
    for (const [key, rule] of keys) {
      const b = this.live(key, now)
      if (b && b.count >= rule.max) wait = Math.max(wait, b.resetAt - now)
    }
    if (wait > 0) return wait

    for (const [key, rule] of keys) {
      const b = this.live(key, now)
      if (b) b.count += 1
      else this.buckets.set(key, { count: 1, resetAt: now + rule.windowMs })
    }
    this.sweep(now)
    return 0
  }

  /**
   * 결과를 알게 됐을 때 부른다. **맞았으면** 그 아이디의 숫자를 지우고, 주소에서는
   * 방금 센 한 번을 되돌린다 — 주소 칸은 실패만 쌓여야 한다. 성공까지 세면 한 프록시
   * 뒤의 팀이 아침에 다 같이 로그인하는 것만으로 막힌다.
   *
   * 틀렸으면 할 일이 없다 — `take` 가 이미 셌다.
   */
  settle(who: LoginAttempt, ok: boolean, now = Date.now()): void {
    if (!ok) return
    this.buckets.delete(idKey(who.loginId))
    if (who.ip) {
      const b = this.live(ipKey(who.ip), now)
      if (b) b.count = Math.max(0, b.count - 1)
    }
  }

  /** 지금 들고 있는 칸 수 — 시험용. */
  get size(): number {
    return this.buckets.size
  }

  private keys(who: LoginAttempt): Array<[string, ThrottleRule]> {
    const out: Array<[string, ThrottleRule]> = [[idKey(who.loginId), this.rules.id]]
    if (who.ip) out.push([ipKey(who.ip), this.rules.ip])
    return out
  }

  /** 창이 끝난 칸은 없는 것으로 본다(그 자리에서 지운다). */
  private live(key: string, now: number): Bucket | undefined {
    const b = this.buckets.get(key)
    if (!b) return undefined
    if (b.resetAt <= now) {
      this.buckets.delete(key)
      return undefined
    }
    return b
  }

  private sweep(now: number): void {
    if (this.buckets.size <= this.maxKeys) return
    for (const [key, b] of this.buckets) if (b.resetAt <= now) this.buckets.delete(key)
    // 그래도 넘치면 오래된 것부터 — `Map` 은 넣은 차례를 지킨다.
    for (const key of this.buckets.keys()) {
      if (this.buckets.size <= this.maxKeys) break
      this.buckets.delete(key)
    }
  }
}

/**
 * 아이디는 **대소문자·앞뒤 공백을 지우고** 센다. 계정은 소문자로 발급되는데
 * (`createMember`), 「Admin」 「admin 」 을 다른 칸으로 세면 넣어 보는 횟수가 그만큼 는다.
 */
function idKey(loginId: string): string {
  return `id:${loginId.trim().toLowerCase()}`
}

function ipKey(ip: string): string {
  return `ip:${ip}`
}
