# 샌드박스 러너 — 파이썬 + 최소 실행기 (AD-13).
#
# alpine(musl) 이 아니라 slim(glibc) 인 이유: matplotlib 은 musllinux 휠을 배포하지 않아
# alpine 에서는 소스 빌드가 필요하고, 그러면 빌드 도구가 실행 이미지에 남는다.
# 샌드박스 이미지에 컴파일러를 두지 않는 편이 낫다.
FROM python:3.13-slim

RUN apt-get update && \
    apt-get install -y --no-install-recommends nodejs && \
    rm -rf /var/lib/apt/lists/* && \
    pip install --no-cache-dir --only-binary :all: pandas matplotlib && \
    useradd -m -u 10001 sandbox

# matplotlib 은 헤드리스 백엔드가 필요하다 — 없으면 차트 저장에서 죽는다.
# OpenBLAS 스레드를 1로 제한 — pandas·matplotlib 로드 시 512MB 제한에서
# 다중 스레드 메모리 할당 실패(OpenBLAS error: Memory allocation failed)를 막는다.
ENV MPLBACKEND=Agg \
    HOME=/home/sandbox \
    PYTHONDONTWRITEBYTECODE=1 \
    OPENBLAS_NUM_THREADS=1 \
    OMP_NUM_THREADS=1

WORKDIR /app
COPY server.mjs ./
# 루트로 돌지 않는다.
USER sandbox
EXPOSE 8100
CMD ["node", "server.mjs"]
