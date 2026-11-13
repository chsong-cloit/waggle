-- 이슈를 AI에게 맡기기 (R-148 · T-20)
--
-- 저장소 연결에 **쓰기 토큰** 칸이 하나 는다(읽기 토큰과 따로 · 봉투). 맡긴 것은 `delegation` 한 줄이다 —
-- 맡긴 사람의 코딩 세션이 서버 작업 공간에서 돌고, 바뀐 것이 `waggle/` 가지와 PR 로 올라간다.

ALTER TABLE "repo_connection" ADD COLUMN "write_token" TEXT;

CREATE TABLE "delegation" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "issue_id" TEXT NOT NULL,
    "connection_id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "session_id" TEXT,
    "state" TEXT NOT NULL DEFAULT 'preparing',
    "branch" TEXT NOT NULL,
    "base_branch" TEXT NOT NULL,
    "base_sha" TEXT,
    "head_sha" TEXT,
    "push_count" INTEGER NOT NULL DEFAULT 0,
    "pr_number" INTEGER,
    "pr_url" TEXT,
    "note" TEXT,
    "workspace" TEXT NOT NULL,
    "workspace_gone_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "delegation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "delegation_issue_id_created_at_idx" ON "delegation"("issue_id", "created_at");
CREATE INDEX "delegation_project_id_state_idx" ON "delegation"("project_id", "state");
CREATE INDEX "delegation_session_id_idx" ON "delegation"("session_id");

-- 한 이슈에 끝나지 않은 맡김은 하나다 — 두 사람이 같은 순간에 눌러도 하나만 선다.
CREATE UNIQUE INDEX "delegation_issue_live_key" ON "delegation"("issue_id") WHERE "state" IN ('preparing', 'working');

ALTER TABLE "delegation" ADD CONSTRAINT "delegation_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "repo_connection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 새 테이블은 GRANT 를 같이 적는다 — init_v2 의 ON ALL TABLES 는 그 시점의 테이블에만 걸린다.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "delegation" TO "waggle_app";
