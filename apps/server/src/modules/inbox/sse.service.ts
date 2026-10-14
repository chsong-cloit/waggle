import { Injectable, Logger } from '@nestjs/common'
import type { FastifyReply } from 'fastify'
import type { OutgoingHttpHeaders } from 'node:http'
import { PrismaService } from '../../prisma.service.js'

/**
 * SSE 단일 스트림 — 사용자당 1개(A-16).
 *
 * 재연결 시 커서(`last-event-id`)로 리플레이한다.
 * 변이는 REST만 쓴다. 이벤트 payload 에는 **버전 필드가 없다** — 화면은 payload 를
 * «다시 불러올 이유»로만 쓰고(`use-stream.ts`), 그래서 바꿀 때는 필드를 **더하기만**
 * 한다(additive-only). 이름을 바꾸거나 빼면 그걸 읽는 화면이 조용히 틀린다.
 */

/** 새 이벤트를 보러 가는 간격. */
const POLL_MS = 2_000
/** 빈 줄을 보내는 간격 — 프록시가 조용한 연결을 끊지 않게. */
const HEARTBEAT_MS = 15_000
/**
 * 붙은 뒤에도 **세션이 아직 살아 있나** 다시 보는 간격.
 * 폴링마다 보면 연결 수만큼 쿼리가 두 배가 된다 — 끊기는 데 30초 늦는 쪽을 택한다.
 */
const RECHECK_MS = 30_000
/**
 * 이벤트 줄을 들고 있는 기간. 줄은 «끊겼다 다시 붙을 때 놓친 것»을 위해서만 있다 —
 * 화면은 열 때 어차피 새로 불러온다. 주말 동안 덮어 둔 노트북이 월요일에 이어 받을
 * 만큼만 둔다. 지우는 곳이 없어서 예전에는 끝없이 쌓였다.
 */
const RETAIN_MS = 7 * 24 * 3_600_000
/** 지난 줄을 지우는 간격 — 프로세스에서 한 번. */
const PRUNE_EVERY_MS = 3_600_000

export interface SubscribeOptions {
  /**
   * 연결이 열려 있는 동안 **이 연결의 세션이 아직 유효한가.** `false` 면 스트림을 닫는다.
   *
   * 붙을 때 한 번 본 것으로 끝내면, 로그아웃·비밀번호 변경·계정 비활성화 뒤에도
   * 열린 연결로 이벤트가 계속 나간다. 닫히면 화면은 다시 붙으려다 401 을 받고
   * 로그인 화면으로 간다(`ui/lib/stream.ts`).
   */
  stillValid?: () => Promise<boolean>
}

@Injectable()
export class SseService {
  private readonly logger = new Logger(SseService.name)
  /**
   * 마지막으로 지난 줄을 지운 시각. 서비스가 프로세스에 하나라 연결이 여럿이어도
   * 지우는 일은 한 번만 돈다 — 연결마다 하면 사람 수만큼 같은 DELETE 가 나간다.
   */
  private lastPrunedAt = 0

  constructor(private readonly prisma: PrismaService) {}

  /**
   * 사용자 스트림 구독 — `GET /api/stream`.
   *
   * 1. 커서를 정한다 — `last-event-id` 가 있으면 그 뒤부터, **없으면 지금부터.**
   * 2. 폴링으로 새 이벤트를 보낸다. 앞 폴링이 끝나야 다음 폴링이 잡힌다.
   */
  async subscribe(userId: string, reply: FastifyReply, lastEventId?: string, opts: SubscribeOptions = {}): Promise<void> {
    /**
     * **첫 접속은 지금부터다.** 커서가 없을 때 그 사람의 줄을 처음부터 다 보냈었다 —
     * 새로 고칠 때마다 몇 주치 이벤트가 50개씩 쏟아지고, 화면은 그 하나하나에
     * 다시 불러오기를 했다. 화면은 열 때 이미 불러왔으므로 지난 것을 다시 볼 이유가 없다.
     *
     * 정한 커서는 여는 줄에 `id:` 로 실어 보낸다. 그래야 첫 이벤트가 오기 전에 끊겨도
     * 클라이언트가 «여기부터» 를 들고 다시 붙는다 — 안 그러면 그 사이 것을 놓친다.
     */
    let cursor: bigint = parseCursor(lastEventId) ?? (await this.latestId(userId))

    /**
     * **Fastify 가 이 요청에 붙여 둔 헤더를 같이 보낸다.** `@fastify/cors` 는 요청 훅에서
     * `reply.header()` 로 CORS 헤더를 얹어 두고 `reply.send()` 때 내보낸다. 여기는
     * `send` 를 안 거치고 `raw.writeHead` 로 바로 쓰므로, 옮기지 않으면 그 헤더가 빠진다 —
     * 교차 오리진인 패키징 데스크탑(`waggle-app://desktop`)에서 **스트림만** CORS 로 막혔다.
     * 헤더를 새로 짓지 않고 옮기므로 규칙은 `CORS_ORIGINS` 와 저절로 같다.
     */
    // 키는 소문자로 쓴다 — 옮겨 온 헤더(Fastify 는 소문자로 든다)와 겹치면 이쪽이 이기게.
    reply.raw.writeHead(200, {
      ...pendingHeaders(reply),
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    // **헤더를 지금 내보낸다.** `writeHead` 는 헤더를 «정할» 뿐이고, Node 는 첫 본문
    // 바이트가 나갈 때까지 들고 있는다. 여기서 첫 쓰기는 15초 뒤 하트비트라,
    // 붙는 쪽은 그때까지 연결이 열린 줄 모른다 — 4초쯤에서 포기하는 클라이언트에게는
    // 그냥 «안 붙는 스트림» 이다. 여는 주석 한 줄을 같이 보내 프록시의 버퍼도 민다.
    reply.raw.flushHeaders()
    reply.raw.write(`: open\nid: ${cursor}\n\n`)

    let closed = false
    let pollTimer: NodeJS.Timeout | undefined

    // 하트비트 — 15초마다 빈 줄 전송 (프록시 타임아웃 방지)
    const heartbeat = setInterval(() => {
      if (closed) return
      try {
        reply.raw.write(': heartbeat\n\n')
      } catch {
        cleanup()
      }
    }, HEARTBEAT_MS)

    function cleanup(): void {
      closed = true
      clearInterval(heartbeat)
      if (pollTimer) clearTimeout(pollTimer)
    }
    const end = () => {
      if (closed) return
      cleanup()
      reply.raw.end()
    }

    /**
     * 폴링 — `setInterval` 이 아니라 **끝나면 다음을 잡는다.**
     *
     * `setInterval` 은 앞 조회가 2초를 넘겨도 다음 조회를 띄운다. 둘이 같은 커서로
     * 같은 줄을 읽어 **같은 이벤트가 두 번** 나가고, DB 가 느릴수록 겹침이 늘어
     * 더 느려진다.
     */
    let checkedAt = Date.now()
    const tick = async () => {
      try {
        if (opts.stillValid && Date.now() - checkedAt >= RECHECK_MS) {
          checkedAt = Date.now()
          if (!(await opts.stillValid())) {
            end()
            return
          }
        }

        const events = await this.prisma.sseOutbox.findMany({
          where: { userId, id: { gt: cursor } },
          orderBy: { id: 'asc' },
          take: 50,
        })
        for (const e of events) {
          if (closed) return
          reply.raw.write(`id: ${e.id}\nevent: ${e.type}\ndata: ${JSON.stringify(e.payload)}\n\n`)
          cursor = e.id
        }

        void this.pruneIfDue()
      } catch (err) {
        // 재검증·조회가 잠깐 실패한 것으로 연결을 끊지 않는다 — 다음 차례에 다시 본다.
        this.logger.warn(`SSE 폴링 실패: ${String(err)}`)
      } finally {
        if (!closed) pollTimer = setTimeout(() => void tick(), POLL_MS)
      }
    }
    pollTimer = setTimeout(() => void tick(), POLL_MS)

    // 연결 종료 시 정리. 끊긴 소켓에 쓰다 난 오류가 프로세스로 올라가지 않게 받아 둔다.
    reply.raw.on('close', cleanup)
    reply.raw.on('error', cleanup)
  }

  /**
   * 이벤트 적재 — 다른 모듈이 호출.
   *
   * 실패해도 **부르는 쪽을 실패시키지 않는다**(`broadcast` 와 같은 규칙). 부르는 쪽은
   * 이미 자기 쓰기(수신함 줄·댓글·턴)를 끝낸 뒤라, 여기서 던지면 「저장은 됐는데
   * 요청은 500」이 된다 — 사람은 실패한 줄 알고 다시 누르고, 같은 것이 두 번 생긴다.
   * 알림이 하나 안 가는 것은 화면을 열 때 새로 불러오는 것으로 메워진다.
   */
  async emit(userId: string, type: string, payload: Record<string, unknown>): Promise<void> {
    try {
      await this.prisma.sseOutbox.create({
        data: { userId, type, payload: payload as unknown as Record<string, never> },
      })
    } catch (err) {
      this.logger.warn(`SSE 적재 실패 (${type} → ${userId}): ${String(err)}`)
    }
  }

  /**
   * **팀이 함께 보는 것이 바뀌었을 때** 전원에게 알린다 — 보드·이슈·스프린트.
   *
   * 왜 필요한가: 판은 팀의 화면인데 남이 카드를 옮겨도 내 화면은 그대로였다.
   * 스탠드업에서 두 사람이 서로 다른 보드를 보면서 둘 다 자기가 맞다고 생각하게 된다.
   *
   * 왜 사람 수만큼 줄을 쓰나: 스트림이 사용자당 하나이고(A-16) 커서도 사용자별이라,
   * 「놓친 것을 이어 받는다」가 성립하려면 각자의 줄에 남아 있어야 한다. 팀 하나짜리
   * 서버라 사람 수가 두 자리를 넘지 않는다 — 이 값에서 한 줄씩 쓰는 편이 단순하다.
   *
   * 실패해도 **부르는 쪽을 실패시키지 않는다.** 알림이 안 갔다고 이슈 이동을 되돌리면
   * 사람은 「왜 안 옮겨지지」만 겪고 원인은 알림이다.
   */
  async broadcast(type: string, payload: Record<string, unknown>, exceptUserId?: string): Promise<void> {
    try {
      const users = await this.prisma.user.findMany({
        where: { active: true, ...(exceptUserId ? { id: { not: exceptUserId } } : {}) },
        select: { id: true },
      })
      if (users.length === 0) return
      await this.prisma.sseOutbox.createMany({
        data: users.map((u) => ({ userId: u.id, type, payload: payload as unknown as Record<string, never> })),
      })
    } catch (err) {
      this.logger.warn(`SSE 브로드캐스트 실패: ${String(err)}`)
    }
  }

  /** 그 사람 줄의 마지막 id. 줄이 하나도 없으면 0 — 그 뒤에 쌓이는 것은 전부 받는다. */
  private async latestId(userId: string): Promise<bigint> {
    const last = await this.prisma.sseOutbox.findFirst({
      where: { userId },
      orderBy: { id: 'desc' },
      select: { id: true },
    })
    return last?.id ?? 0n
  }

  /** 보존 기한이 지난 줄을 지운다. 시각을 먼저 적어 두므로 동시에 들어온 폴링은 건너뛴다. */
  private async pruneIfDue(now = Date.now()): Promise<void> {
    if (now - this.lastPrunedAt < PRUNE_EVERY_MS) return
    this.lastPrunedAt = now
    try {
      const gone = await this.prisma.sseOutbox.deleteMany({ where: { createdAt: { lt: new Date(now - RETAIN_MS) } } })
      if (gone.count > 0) this.logger.log(`보존 기한이 지난 이벤트 ${gone.count}줄을 지웠습니다`)
    } catch (err) {
      this.logger.warn(`SSE 보존 정리 실패: ${String(err)}`)
    }
  }
}

/** `last-event-id` 를 커서로. 숫자가 아니면 없는 것으로 본다(첫 접속과 같다). */
export function parseCursor(raw: string | undefined): bigint | null {
  if (!raw || !/^\d+$/.test(raw.trim())) return null
  return BigInt(raw.trim())
}

/** Fastify 가 응답에 얹어 둔(아직 안 나간) 헤더 — CORS 가 여기 있다. */
function pendingHeaders(reply: FastifyReply): OutgoingHttpHeaders {
  const out: OutgoingHttpHeaders = {}
  for (const [k, v] of Object.entries(reply.getHeaders())) {
    if (v !== undefined) out[k] = v
  }
  return out
}
