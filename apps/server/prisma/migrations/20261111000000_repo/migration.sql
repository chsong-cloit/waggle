-- 코드 저장소 연결 (F-16) — 저장소의 브랜치·커밋·PR 이 이슈 키로 이슈에 붙는다.
-- Waggle 은 저장소를 읽기만 한다(A-17). 토큰과 웹훅 비밀 값은 봉투(secret-box)로만 들어온다.

CREATE TABLE "repo_connection" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "base_url" TEXT NOT NULL,
    "repo" TEXT NOT NULL,
    "default_branch" TEXT,
    "token" TEXT NOT NULL,
    "hook_id" TEXT NOT NULL,
    "hook_secret" TEXT NOT NULL,
    "hook_seen_at" TIMESTAMP(3),
    "on_open" JSONB NOT NULL DEFAULT '{"kind":"auto"}',
    "on_merge" JSONB NOT NULL DEFAULT '{"kind":"auto"}',
    "syncing" BOOLEAN NOT NULL DEFAULT false,
    "tried_at" TIMESTAMP(3),
    "synced_at" TIMESTAMP(3),
    "cursor" TIMESTAMP(3),
    "last_error" TEXT,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "repo_connection_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "code_ref" (
    "id" TEXT NOT NULL,
    "connection_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "state" TEXT,
    "draft" BOOLEAN NOT NULL DEFAULT false,
    "checks" TEXT,
    "branch" TEXT,
    "head_sha" TEXT,
    "author" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "code_ref_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "code_ref_link" (
    "ref_id" TEXT NOT NULL,
    "issue_id" TEXT NOT NULL,
    "via" TEXT NOT NULL,
    "dismissed" BOOLEAN NOT NULL DEFAULT false,
    "move_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "code_ref_link_pkey" PRIMARY KEY ("ref_id","issue_id")
);

CREATE UNIQUE INDEX "repo_connection_hook_id_key" ON "repo_connection"("hook_id");
CREATE UNIQUE INDEX "repo_connection_project_id_provider_base_url_repo_key" ON "repo_connection"("project_id", "provider", "base_url", "repo");
CREATE INDEX "repo_connection_project_id_idx" ON "repo_connection"("project_id");

CREATE UNIQUE INDEX "code_ref_connection_id_kind_external_id_key" ON "code_ref"("connection_id", "kind", "external_id");
CREATE INDEX "code_ref_connection_id_head_sha_idx" ON "code_ref"("connection_id", "head_sha");

CREATE INDEX "code_ref_link_issue_id_idx" ON "code_ref_link"("issue_id");

ALTER TABLE "code_ref" ADD CONSTRAINT "code_ref_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "repo_connection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "code_ref_link" ADD CONSTRAINT "code_ref_link_ref_id_fkey" FOREIGN KEY ("ref_id") REFERENCES "code_ref"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "code_ref_link" ADD CONSTRAINT "code_ref_link_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 새 테이블은 GRANT 를 같이 적는다 — init_v2 의 ON ALL TABLES 는 그 시점의 테이블에만 걸린다.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "repo_connection" TO "waggle_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "code_ref" TO "waggle_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "code_ref_link" TO "waggle_app";
