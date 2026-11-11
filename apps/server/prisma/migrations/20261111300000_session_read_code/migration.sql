-- 문서 세션의 «코드 저장소도 읽기» (R-140) — 켜면 물음과 맞는 저장소의 코드가 근거 목록에 실린다.
-- 세션마다 사람이 켠다(기본 꺼짐). 코드 저장소가 연결돼 있을 때만 뜻이 있다.
ALTER TABLE "work_session" ADD COLUMN "read_code" BOOLEAN NOT NULL DEFAULT false;
