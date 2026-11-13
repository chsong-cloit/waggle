# 서버 작업 공간 — 사람의 앱 없이 코딩 세션이 도는 자리(T-20).
#
# 격리 실행기(`sandbox`)와 다른 컨테이너다. 저쪽은 망이 없고 파이썬 한 번을 돌린다.
# 이쪽은 저장소 하나를 통째로 받아 놓고 의존성을 설치하고 시험을 돌린다 — 그래서 바깥으로 나가는 길이 열려 있다.
# 대신 **토큰이 들어오지 않는다**: 소스는 worker 가 받아서 넘기고, 올리는 것도 worker 가 한다.
#
# 여기 든 도구(node, pnpm, yarn, git, python3, make, g++)로 못 도는 저장소는 이 파일에 도구를 더해 다시 빌드한다.
# 화면에 그 설정은 없다 — 배포가 정한다(A-18).
FROM node:24-bookworm-slim

RUN apt-get update && \
    apt-get install -y --no-install-recommends git ca-certificates curl procps python3 make g++ && \
    rm -rf /var/lib/apt/lists/* && \
    corepack enable

WORKDIR /app
COPY server.mjs helper.mjs ./

# 루트로 뜬다 — 작업 공간마다 다른 계정으로 내려서 돌리려면 필요하다(`server.mjs` 머리말).
# 권한은 compose 가 좁힌다(cap_drop ALL 뒤에 계정 바꾸기 · 소유 바꾸기 · 프로세스 내리기만 더한다).
EXPOSE 8200
CMD ["node", "server.mjs"]
