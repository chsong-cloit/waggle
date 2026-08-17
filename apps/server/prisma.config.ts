import { defineConfig } from 'prisma/config'

/**
 * Prisma 7 부터 마이그레이션 연결은 여기서 소유한다(스키마의 `url` 은 폐지).
 *
 * 마이그레이션은 **스키마 소유자 롤**로 돈다. 런타임은 권한이 좁은 앱 롤로 붙어
 * 감사 로그에 UPDATE/DELETE 를 할 수 없다(AD-7) — 두 연결 문자열이 다른 이유다.
 *
 * AD-15: 마이그레이션은 api·worker 기동 **전** 전용 스텝으로 1회 실행하고 forward-only 다
 * (롤백은 이전 이미지 태그).
 */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: process.env.DATABASE_URL_OWNER ?? process.env.DATABASE_URL ?? '',
  },
})
