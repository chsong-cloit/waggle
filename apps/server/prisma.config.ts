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
    /**
     * 시드는 **서버 구축 시점 1회**다(A-18: 팀·계정은 발급해서 배포한다).
     * 여기에 배선해 두지 않으면 `prisma db seed` 가 «시드 명령이 없다» 로 끝나고,
     * 배포하는 사람은 계정 만드는 방법을 코드에서 찾아내야 한다.
     *
     * ⚠ 멱등하지 않다 — 이미 시드된 DB 에 다시 돌리면 실패한다. 그게 맞다.
     *
     * `tsx` 가 아니라 `node` 다. tsx 는 esbuild 를 안고 있고 esbuild 는 **CPU 별 바이너리**라,
     * 맥에서 빌드해 리눅스로 보낸 트리에서 그대로 죽는다. Node 24 는 타입만 지우고
     * 실행할 수 있으므로 그 의존이 통째로 없어진다.
     */
    seed: 'node prisma/seed.ts',
  },
  datasource: {
    url: process.env.DATABASE_URL_OWNER ?? process.env.DATABASE_URL ?? '',
  },
})
