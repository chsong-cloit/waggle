import { Global, Module } from '@nestjs/common'
import { PrismaService } from './prisma.service.js'

/**
 * Prisma 클라이언트를 전역에 노출한다.
 * 모든 모듈이 같은 인스턴스를 주입받는다(A-1 — 모듈 경계는 서비스 단위).
 */
@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
