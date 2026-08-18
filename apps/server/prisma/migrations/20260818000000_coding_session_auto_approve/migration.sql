-- 코딩 세션 자동 승인 (AD-21 로컬 실행 평면).
-- 세션 시작 시 1회 동의하면 그 안의 edit_file/run_command 는 자동 승인된다.
-- 감사 로그는 여전히 남는다 — 자동 승인이 무면책이 아니다.

ALTER TABLE coding_session
  ADD COLUMN auto_approved BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN plan_mode     BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN local_workdir  VARCHAR(1024),
  ADD COLUMN broker_url     VARCHAR(256);

COMMENT ON COLUMN coding_session.auto_approved IS '세션 단위 사전 승인 — AI 자율 편집·실행 허용';
COMMENT ON COLUMN coding_session.local_workdir IS '로컬 프로젝트 디렉토리 경로 (데스크톱 브로커 연결 시)';
COMMENT ON COLUMN coding_session.broker_url IS '로컬 브로커 URL — 데스크톱 브로커가 루프백에서 돌고 있으면 그 주소';
