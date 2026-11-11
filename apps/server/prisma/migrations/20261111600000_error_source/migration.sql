-- 오류 추적 연동 (R-146) — 도구(Sentry · 직접 보내기)가 알린 오류 묶음 하나가 버그 이슈 하나가 된다.

CREATE TABLE "error_source" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hook_id" TEXT NOT NULL,
    "hook_secret" TEXT NOT NULL,
    "min_level" TEXT NOT NULL DEFAULT 'error',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "last_event_at" TIMESTAMP(3),
    "last_error" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "error_source_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "error_source_hook_id_key" ON "error_source"("hook_id");
CREATE INDEX "error_source_project_id_idx" ON "error_source"("project_id");

CREATE TABLE "error_group" (
    "id" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "issue_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "culprit" TEXT,
    "environment" TEXT,
    "url" TEXT,
    "count" INTEGER NOT NULL DEFAULT 1,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "regressed_at" TIMESTAMP(3),

    CONSTRAINT "error_group_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "error_group_source_id_external_id_key" ON "error_group"("source_id", "external_id");
CREATE INDEX "error_group_issue_id_idx" ON "error_group"("issue_id");

ALTER TABLE "error_group" ADD CONSTRAINT "error_group_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "error_source"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 새 테이블은 GRANT 를 같이 적는다 — init_v2 의 ON ALL TABLES 는 그 시점의 테이블에만 걸린다.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "error_source" TO "waggle_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "error_group" TO "waggle_app";
