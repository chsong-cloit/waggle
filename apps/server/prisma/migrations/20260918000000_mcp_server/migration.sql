-- 바깥 도구(MCP) 를 **화면에서** 붙인다.
--
-- 전에는 서버 환경변수 `MCP_SERVERS` 뿐이었다 — 도구 하나 붙이는 데 배포가 필요했고,
-- 개인이 자기 도구를 붙일 길은 없었다. 그 설정은 그대로 살아 있고 여기 적힌 것이 더해진다.

CREATE TABLE "mcp_server" (
  "id"          TEXT PRIMARY KEY,
  "scope"       TEXT NOT NULL,
  "project_id"  TEXT,
  "owner_id"    TEXT,
  "name"        TEXT NOT NULL,
  "transport"   TEXT NOT NULL,
  "url"         TEXT,
  "command"     TEXT,
  "args"        JSONB NOT NULL DEFAULT '[]',
  "secrets"     TEXT,
  "secret_keys" JSONB NOT NULL DEFAULT '{}',
  "enabled"     BOOLEAN NOT NULL DEFAULT true,
  "auto_approve" BOOLEAN NOT NULL DEFAULT false,
  "created_by"  TEXT NOT NULL,
  "created_at"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"  TIMESTAMP(3) NOT NULL
);

CREATE INDEX "mcp_server_scope_project_id_idx" ON "mcp_server"("scope", "project_id");
CREATE INDEX "mcp_server_scope_owner_id_idx" ON "mcp_server"("scope", "owner_id");

-- 이름은 도구 이름(`mcp_{name}_{tool}`)이 되므로 **그 자리 안에서 하나뿐이어야 한다.**
-- `NULL` 은 서로 다른 값으로 취급되므로 복합 유니크로는 못 막는다 — 부분 인덱스로 건다.
CREATE UNIQUE INDEX "mcp_server_project_name_key" ON "mcp_server"("project_id", "name") WHERE "scope" = 'project';
CREATE UNIQUE INDEX "mcp_server_user_name_key" ON "mcp_server"("owner_id", "name") WHERE "scope" = 'user';

-- ⚠ 새 테이블은 **런타임 롤 권한을 같이 적는다**(`20260831000000_search_history_grant` 참고).
-- `init_v2` 의 `ON ALL TABLES` 는 그 시점에 있던 테이블에만 걸린다 — 빠뜨리면 증상은
-- 「그 화면만 500」이고, 원인은 마이그레이션 로그 어디에도 안 남는다.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "mcp_server" TO "waggle_app";
