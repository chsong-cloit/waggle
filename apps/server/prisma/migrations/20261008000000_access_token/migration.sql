-- 바깥 도구가 MCP 로 팀 문서를 읽고 쓸 때 쓰는 **개인 토큰**.
--
-- 로그인 세션 토큰을 바깥 도구 설정 파일에 넣게 하지 않는다 — 세션은 사라지는 것이고,
-- 설정 파일에 들어가는 열쇠는 오래 살고 · 이름이 있고 · 권한이 좁고 · 하나만 끊을 수 있어야 한다.
-- 원문은 만들 때 한 번만 보여 주고 해시만 둔다.

CREATE TABLE "access_token" (
  "id"           TEXT PRIMARY KEY,
  "user_id"      TEXT NOT NULL REFERENCES "app_user"("id") ON DELETE CASCADE,
  "name"         TEXT NOT NULL,
  "scope"        TEXT NOT NULL,
  "token_hash"   TEXT NOT NULL,
  "prefix"       TEXT NOT NULL,
  "last_used_at" TIMESTAMP(3),
  "revoked_at"   TIMESTAMP(3),
  "created_at"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "access_token_token_hash_key" ON "access_token"("token_hash");
CREATE INDEX "access_token_user_id_idx" ON "access_token"("user_id");

-- ⚠ 새 테이블은 **런타임 롤 권한을 같이 적는다**(`20260831000000_search_history_grant` 참고).
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "access_token" TO "waggle_app";
