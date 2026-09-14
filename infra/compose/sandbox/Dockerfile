# 샌드박스 러너 — 파이썬 + 최소 실행기 (AD-13).
#
# alpine(musl) 이 아니라 slim(glibc) 인 이유: matplotlib 은 musllinux 휠을 배포하지 않아
# alpine 에서는 소스 빌드가 필요하고, 그러면 빌드 도구가 실행 이미지에 남는다.
# 샌드박스 이미지에 컴파일러를 두지 않는 편이 낫다.
FROM python:3.13-slim

# 한글 폰트를 같이 넣는다.
#
# 없으면 matplotlib 이 «Glyph 48317 missing from font(s) DejaVu Sans» 를 뱉고,
# 축 라벨과 제목이 전부 **네모 상자**로 나온다. 한국어로 쓰는 팀이 만든 그래프가
# 읽히지 않으면 그 그래프는 없는 것과 같다 — 그리고 그 사실을 만든 사람은
# 결과 그림을 보고서야 안다.
RUN apt-get update && \
    apt-get install -y --no-install-recommends nodejs fonts-nanum && \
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
