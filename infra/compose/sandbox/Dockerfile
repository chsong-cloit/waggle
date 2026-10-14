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
# 문서에서 **글을 뽑는** 라이브러리를 같이 넣는다.
#
# 왜 여기인가: 첨부(pdf·xlsx·docx·pptx)는 남이 준 파일이고, 문서 파서는 취약점이 가장
# 많이 나온 자리다. API 컨테이너 안에서 열면 DB 연결과 세션 비밀을 든 프로세스가 남의
# 파일을 파싱하는 셈이 된다. 망이 끊기고(`internal: true`) 읽기 전용이며 자원 상한이
# 걸린 이 컨테이너가 그 일을 할 자리다.
#
# 넷 다 순수 파이썬 휠이라 `--only-binary` 로 받아진다 — 빌드 도구가 이미지에 남지 않는다.
# 옛 형식(.doc·.xls·.hwp)은 **일부러 없다**: 못 읽거나 반만 읽고, 반만 읽은 글을 요약하면
# 틀린 요약이 확신을 갖고 맥락에 실린다.
RUN apt-get update && \
    apt-get install -y --no-install-recommends nodejs fonts-nanum && \
    rm -rf /var/lib/apt/lists/* && \
    pip install --no-cache-dir --only-binary :all: \
        pandas matplotlib \
        pypdf openpyxl python-docx python-pptx && \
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
