import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../node_modules/.prisma/client/index.js'
import { loadConfig } from './config.js'

/**
 * Prisma 클라이언트. Prisma 7 부터 런타임 연결은 **드라이버 어댑터**가 소유한다.
 *
 * 연결 롤은 `waggle_app` 이며 감사 로그에 UPDATE/DELETE 권한이 없다(AD-7) —
 * 즉 감사 기록을 지우려는 코드는 컴파일이 아니라 **DB 가** 막는다.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super({ adapter: new PrismaPg({ connectionString: loadConfig().DATABASE_URL }) })
  }

  async onModuleInit(): Promise<void> {
    await this.$connect()
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect()
  }
}
