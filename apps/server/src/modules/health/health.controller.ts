import { Controller, Get, ServiceUnavailableException } from '@nestjs/common'
import { PrismaService } from '../../prisma.service.js'
import { Public } from '../auth/public.decorator.js'

/**
 * `GET /api/health` — 배포가 «떴는지»가 아니라 «일할 수 있는지»를 답한다.
 *
 * 프로세스가 살아 있다는 것만 보고 200 을 주면, DB 가 끊긴 서버를 compose 는
 * healthy 로, 배포한 사람은 정상으로 본다 — 그러면 첫 증상이 로그인 실패로 나오고
 * 그 말은 원인을 전혀 가리키지 않는다. 그래서 **DB 왕복 1회**를 포함한다.
 *
 * 인증을 요구하지 않는다(@Public). 헬스 프로브는 세션을 들고 다니지 않고,
 * 여기서 새는 정보는 «DB 에 닿는가»뿐이다.
 */
@Controller('api/health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 이 서버가 어느 빌드인가.
   *
   * 앱은 사람마다 버전이 갈린다(자동 업데이트가 없다). 그래서 「서버만 올렸는데
   * 구버전 앱이 붙어 나는 오류」가 생기는데, 화면이 두 버전을 말하지 않으면
   * 지원하는 쪽이 그 상황을 재현할 수 없다. 배포 때 `WAGGLE_BUILD` 를 넣는다.
   */
  private readonly build = process.env.WAGGLE_BUILD?.trim() || 'dev'

  @Public()
  @Get()
  async health(): Promise<{ status: 'ok'; db: 'ok'; uptimeSeconds: number; build: string }> {
    try {
      await this.prisma.$queryRaw`SELECT 1`
    } catch (error) {
      // 503 이어야 한다 — 200 으로 «degraded» 를 돌려주면 프로브가 통과해 버린다.
      throw new ServiceUnavailableException({
        code: 'unreachable',
        message: '데이터베이스에 연결할 수 없습니다.',
        detail: error instanceof Error ? error.message : String(error),
      })
    }
    return { status: 'ok', db: 'ok', uptimeSeconds: Math.round(process.uptime()), build: this.build }
  }
}
