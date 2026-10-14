import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../../prisma.service.js'
import { BrokerHub } from '../broker/broker.hub.js'
import type { BrokerSession } from '../broker/broker.session.js'

/**
 * 코드 인덱스 — **서버는 들고 있지 않고 물어본다.**
 *
 * 예전에는 이 서비스가 파일을 전부 실어 와 심볼과 참조를 뽑고 그 결과를 DB 세 테이블
 * (`code_index` · `code_symbol` · `code_reference`)에 쌓았다. 두 가지가 잘못돼 있었다:
 *
 *  ① **약속과 어긋났다.** 서버는 사용자의 파일 본문을 갖지 않기로 되어 있다(A-14).
 *    그런데 지도는 그 파일들에서 뽑은 것이다 — 본문만 안 남긴 것이지 내용은 건너갔다.
 *  ② **세션마다 한 벌씩 쌓였다.** 같은 저장소로 세션 열 개를 열면 같은 지도가 열 벌,
 *    세션을 닫아도 지워지지 않았다. 실사용 8일에 DB 19MB 중 5.5MB 가 이것이었다.
 *
 * 지금은 앱이 만들어 앱이 들고 있고, 여기서는 브로커로 물어본다. 지도가 **작업 폴더
 * 단위**가 되어 세션이 몇이든 한 벌이고, 파일 옆에 있으니 늘 최신이다.
 *
 * 이 서비스가 남아 있는 이유는 **세션을 폴더로 옮기기** 위해서다 — 화면과 에이전트는
 * 세션을 들고 오고, 브로커는 그 사람의 승인 폴더 하나만 안다.
 */
@Injectable()
export class CodeIndexService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hub: BrokerHub,
  ) {}

  /**
   * 세션 주인의 컴퓨터로 향하는 손잡이 — **그 세션이 승인한 폴더로 묶어서.**
   *
   * 색인은 **주인 기준**이다. 예전에는 서버 설정의 주소 하나로 갔고, 그건 팀원이
   * 여럿이면 남의 저장소를 색인한다는 뜻이었다.
   *
   * 폴더까지 묶는 이유는 지도가 **폴더 단위**이기 때문이다. 사람 기준으로만 가면
   * 「앱이 가장 최근에 연 폴더」의 지도가 돌아온다 — 에픽이 다른 세션을 번갈아 열면
   * 세션 A 의 화면에 저장소 B 의 심볼이 뜬다.
   */
  private async brokerFor(sessionId: string): Promise<BrokerSession> {
    const session = await this.prisma.workSession.findUnique({
      where: { id: sessionId },
      select: { ownerId: true },
    })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    const work = await this.prisma.localGrant.findFirst({
      where: { sessionId, tier: 'work', revokedAt: null },
      select: { path: true },
    })
    return this.hub.for(session.ownerId, work?.path ?? null)
  }

  /**
   * 부른 사람이 그 세션의 주인인가(A-10). 화면에서 오는 자리(컨트롤러)가 먼저 부른다 —
   * 에이전트 루프는 이미 세션 주인 이름으로 돌고 있으므로 다시 묻지 않는다.
   */
  async ownedBy(sessionId: string, userId: string): Promise<void> {
    const session = await this.prisma.workSession.findUnique({ where: { id: sessionId }, select: { ownerId: true } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 조회할 수 있습니다.' })
  }

  /** 앱이 꺼져 있으면 지도를 물어볼 곳이 없다 — 그 사실을 그대로 말한다. */
  private offline(): { state: 'none'; reason: string } {
    return {
      state: 'none',
      reason: '데스크탑 앱이 연결되어 있어야 색인을 만들 수 있습니다.',
    }
  }

  /** `POST /api/sessions/:id/index` — 앱에게 지도를 만들라고 시킨다. */
  async build(sessionId: string) {
    const broker = await this.brokerFor(sessionId)
    if (!broker.available()) return this.offline()
    return broker.indexBuild()
  }

  /** `POST /api/sessions/:id/index/rebuild` — 다시 만든다. 만드는 쪽에서 갈아 끼운다. */
  async rebuild(sessionId: string) {
    return this.build(sessionId)
  }

  /** `GET /api/sessions/:id/index` — 지금 상태. */
  async status(sessionId: string) {
    const broker = await this.brokerFor(sessionId)
    if (!broker.available()) return this.offline()
    return broker.indexStatus()
  }

  /**
   * 저장소의 **뼈대** — 중심부터 몇 개.
   *
   * @param mentioned 대화에 나온 파일·이름 — 그쪽으로 순위가 기운다
   */
  async repoMap(sessionId: string, mentioned: string[] = [], limit = 30) {
    const broker = await this.brokerFor(sessionId)
    if (!broker.available()) return { state: 'none' as const, files: [] }
    return broker.repoMap(mentioned, limit)
  }

  /** `GET /api/sessions/:id/index/symbols?name=` */
  async findSymbols(sessionId: string, name?: string) {
    const broker = await this.brokerFor(sessionId)
    if (!broker.available()) return { symbols: [] }
    return broker.symbols(name)
  }

  /** `GET /api/sessions/:id/index/impact?symbolName=` — 「고치면 어디가 흔들리나」 */
  async impactAnalysis(sessionId: string, symbolName: string) {
    const broker = await this.brokerFor(sessionId)
    if (!broker.available()) {
      return { symbol: symbolName, definitions: [], usedBy: [], tests: [] }
    }
    return broker.impact(symbolName)
  }
}
