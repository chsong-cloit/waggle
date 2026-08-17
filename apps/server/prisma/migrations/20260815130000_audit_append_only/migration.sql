-- AD-7: 감사 로그 append-only 강제.
--
-- 두 겹으로 막는다:
--   ① 권한 — 앱 런타임 롤(waggle_app)에 audit_event 의 UPDATE/DELETE 를 주지 않는다.
--   ② 트리거 — 소유자 롤로 붙어도 UPDATE/DELETE/TRUNCATE 가 실패한다(심층 방어).
-- ②가 있는 이유: 마이그레이션·운영 작업이 소유자 롤로 도는데, 그 경로로도 감사 기록이
-- 지워지면 "수정·삭제할 수 없다"는 계약이 실제로는 성립하지 않기 때문이다.

-- ── ① 런타임 롤 권한 ──────────────────────────────────────
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'waggle_app') THEN
    -- 로컬에서 Prisma 만 단독 실행하는 경우를 위한 안전망. compose 초기화 훅이 이미 만들었으면 건너뛴다.
    CREATE ROLE waggle_app LOGIN PASSWORD 'waggle_app_dev_only';
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO waggle_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO waggle_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO waggle_app;

-- 이후 마이그레이션이 만드는 테이블에도 같은 기본값이 적용되게 한다.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO waggle_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO waggle_app;

-- 감사 로그만 예외: 읽기와 추가만 허용한다.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_event FROM waggle_app;

-- ── ② 트리거 (심층 방어) ──────────────────────────────────
CREATE OR REPLACE FUNCTION audit_event_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '감사 로그는 append-only 입니다 (AD-7) — % 는 허용되지 않습니다', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_event_no_mutation ON audit_event;
CREATE TRIGGER audit_event_no_mutation
  BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_event
  FOR EACH STATEMENT EXECUTE FUNCTION audit_event_append_only();
