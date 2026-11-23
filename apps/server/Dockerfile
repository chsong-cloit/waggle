# Waggle 서버 이미지 — AD-2 "단일 이미지, 진입점 2개"의 그 이미지.
# 지금은 api 만 CMD 로 걸려 있고, worker 는 같은 이미지에서 다른 진입점으로 뜬다.
#
# 빌드 컨텍스트는 **저장소 루트**다 — 서버가 `@waggle/contracts` 워크스페이스 패키지에
# 의존하므로 워크스페이스 밖에서는 설치가 성립하지 않는다.

# **glibc 이미지다(bookworm-slim) — alpine 이 아니다.** Cursor SDK 의 로컬 실행기가 플랫폼별 네이티브 모듈
# (`@cursor/sdk-linux-<arch>` 의 tree-sitter)을 읽는데 glibc 로 묶여 있다. alpine(musl)에서는 첫 턴이
# 「Error loading shared library ld-linux-aarch64.so.1」 로 죽는다 — 서버는 멀쩡히 뜨고, 켠 사람만 밟는다.
# 빌드와 런타임을 같은 libc 로 둔다(설치되는 네이티브 꾸러미가 libc 를 따른다). 마이그레이션 이미지는 그대로 alpine 이다.
FROM node:24-bookworm-slim AS build
RUN corepack enable
WORKDIR /repo

# 매니페스트만 먼저 복사해 의존성 레이어를 캐시한다.
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile --filter @waggle/server...

COPY packages/contracts packages/contracts
COPY apps/server apps/server

# Prisma 클라이언트는 생성물이라 저장소에 없다 — 타입 검사 전에 만들어야 한다.
RUN pnpm --filter @waggle/server exec prisma generate
RUN pnpm --filter @waggle/contracts build && pnpm --filter @waggle/server build
# 시드 스킬은 `.md` 선언이라 tsc 산출물에 포함되지 않는다 — 이미지에 동봉한다(AD-17).
RUN cp -R apps/server/src/seed-skills apps/server/dist/seed-skills

# 평면 런타임 트리로 모은다.
RUN pnpm --filter @waggle/server deploy --prod --legacy /out

# `deploy` 가 남기지 못하는 두 가지를 직접 채운다:
#  ① 워크스페이스 패키지 — 저장소 밖을 가리키는 **깨진 심링크**로 남으므로 실물 복사로 대체한다.
#  ② Prisma 생성물(.prisma) — 생성물이라 패키지 파일 목록에 없다.
RUN rm -rf /out/node_modules/@waggle/contracts && \
    mkdir -p /out/node_modules/@waggle/contracts && \
    cp packages/contracts/package.json /out/node_modules/@waggle/contracts/ && \
    cp -R packages/contracts/dist /out/node_modules/@waggle/contracts/dist && \
    mkdir -p /out/node_modules/.prisma && \
    cp -R apps/server/node_modules/.prisma/. /out/node_modules/.prisma/

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
# 첨부가 놓이는 곳(`ATTACHMENT_DIR`). **이미지 안에 미리 만들어 둔다.**
#
# 여기 볼륨이 붙는데, 마운트 지점이 이미지에 없으면 Docker 가 `root:root` 로 만든다.
# 그런데 프로세스는 `node` 로 돈다 — 그래서 첫 업로드가 `EACCES: mkdir /data/attachments/..`
# 로 죽었다. 새로 설치한 사람은 예외 없이 밟는 길이었고, 증상은 「그림만 올리면 500」이라
# 원인이 권한이라는 단서가 응답에 없다.
#
# 미리 만들고 주인을 정해 두면 Docker 가 그 소유·권한을 볼륨에 그대로 옮긴다.
# `/data/cursor` 도 같은 이유로 만든다 — Cursor 실행기의 대화 기록에 볼륨이 붙는다.
RUN mkdir -p /data/attachments /data/cursor && chown -R node:node /data
# 루트로 돌지 않는다.
USER node
COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /out/dist ./dist
COPY --from=build --chown=node:node /out/package.json ./
# 마이그레이션 실행용(AD-15: api·worker 기동 전 전용 스텝에서 1회).
COPY --from=build --chown=node:node /repo/apps/server/prisma ./prisma
COPY --from=build --chown=node:node /repo/apps/server/prisma.config.ts ./
# Cursor 실행기의 확인 스크립트 — **이 컨테이너에서** 키 · 망 · 모델 · 플랫폼이 되는지 본다(호스트에서 되는 것과 다른 일이다):
#   docker compose exec -e CURSOR_MODEL=… worker node scripts/cursor-probe.mjs
COPY --from=build --chown=node:node /repo/apps/server/scripts ./scripts
EXPOSE 3000
CMD ["node", "dist/entry/api.js"]

# ── 마이그레이션 전용 이미지 ─────────────────────────────────
#
# ⚠ 이 스테이지가 **마지막**이므로 Docker 의 기본 타깃이 된다. compose 의 api·worker 는
#   반드시 `target: runtime` 을 명시해야 한다 — 빼면 서버가 마이그레이션만 돌고 종료한다.
#
# 런타임 이미지와 분리하는 이유: `prisma` CLI 는 devDependency 라 `deploy --prod` 트리에
# 없고, **넣어서도 안 된다** — api·worker 컨테이너가 스키마를 바꿀 수 있으면 "마이그레이션은
# 전용 스텝에서 1회"(AD-15)가 형식만 남는다. 도구를 못 갖게 하는 편이 규칙보다 강하다.
FROM node:24-alpine AS migrate
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=build /repo /repo
WORKDIR /repo/apps/server
CMD ["npx", "prisma", "migrate", "deploy"]
