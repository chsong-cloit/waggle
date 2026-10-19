import { Logger } from '@nestjs/common'
import pg from 'pg'
import { SIGNAL_CHANNEL } from './relay-rules.js'

type PgClient = InstanceType<typeof pg.Client>

/**
 * 프로세스 사이의 **초인종** — `LISTEN waggle_broker` 를 전용 연결 하나로 들고 있다.
 *
 * 명령·결과는 DB 행으로 오가고, 이건 「행이 생겼다」를 알리는 것뿐이다. 그래서 이 연결이
 * 끊겨도 **잃는 것은 속도뿐**이다 — 교환대의 재확인 주기(`RECHECK_MS`)가 그 사이의 일을 줍는다.
 * 다시 붙으면 `onReady` 로 알려, 끊긴 동안 놓친 것을 그 자리에서 한 번 훑게 한다.
 *
 * 왜 Prisma 연결로 듣지 않나: 풀의 연결은 쿼리마다 바뀌고, LISTEN 은 **그 세션에** 걸린다.
 * 듣는 쪽만 전용이다 — 보내는 쪽(`pg_notify`)은 Prisma 풀로 충분하다.
 */
export class BrokerListener {
  private readonly log = new Logger('broker')
  private client: PgClient | null = null
  private retryTimer: NodeJS.Timeout | null = null
  private backoffMs = 1_000
  private stopped = false

  constructor(
    private readonly connectionString: string,
    private readonly onPayload: (payload: string) => void,
    private readonly onReady: () => void,
  ) {}

  /** 지금 듣고 있는가. 아니어도 교환대는 돈다 — 재확인으로만. */
  get listening(): boolean {
    return this.client !== null
  }

  start(): void {
    this.stopped = false
    void this.connect()
  }

  async stop(): Promise<void> {
    this.stopped = true
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null }
    const client = this.client
    this.client = null
    if (client) await client.end().catch(() => undefined)
  }

  private async connect(): Promise<void> {
    if (this.stopped) return
    const client = new pg.Client({ connectionString: this.connectionString, keepAlive: true })
    let dead = false
    // `error` 와 `end` 는 대개 **둘 다** 온다 — 다시 붙기를 두 번 걸면 리스너가 둘이 된다.
    const lost = (why: string): void => {
      if (dead) return
      dead = true
      if (this.client === client) this.client = null
      client.removeAllListeners('notification')
      void client.end().catch(() => undefined)
      if (this.stopped) return
      this.log.warn({ why, retryInMs: this.backoffMs }, '브로커 알림 연결이 끊겼습니다 — 다시 붙습니다(그동안은 재확인으로만 돕니다)')
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null
        void this.connect()
      }, this.backoffMs)
      this.retryTimer.unref()
      // 30초까지 물러선다 — DB 가 재시작 중이면 1초마다 두드려 봐야 로그만 쌓인다.
      this.backoffMs = Math.min(this.backoffMs * 2, 30_000)
    }

    client.on('notification', (m) => {
      if (m.channel === SIGNAL_CHANNEL && m.payload) this.onPayload(m.payload)
    })
    client.on('error', (e) => lost(e.message))
    client.on('end', () => lost('연결 종료'))

    try {
      await client.connect()
      await client.query(`LISTEN ${SIGNAL_CHANNEL}`)
    } catch (e) {
      lost(e instanceof Error ? e.message : String(e))
      return
    }
    if (dead || this.stopped) {
      if (!dead) await client.end().catch(() => undefined)
      return
    }
    this.client = client
    this.backoffMs = 1_000
    // 끊겨 있던 동안의 알림은 다시 오지 않는다 — 붙자마자 한 번 훑는다.
    this.onReady()
  }
}
