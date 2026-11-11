-- 코딩 세션의 «권한 무시» 모드 — 파일 쓰기·명령·MCP 호출·프로세스를 승인 카드 없이 바로 한다.
-- 세션마다 사람이 켠다(기본 꺼짐). `deny` 규칙·제외 경로·승인 폴더 밖은 이 모드에서도 막는다.
ALTER TABLE "work_session" ADD COLUMN "bypass_permissions" BOOLEAN NOT NULL DEFAULT false;
