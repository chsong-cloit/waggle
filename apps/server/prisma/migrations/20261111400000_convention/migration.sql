-- 팀 컨벤션 (R-144) — 프로젝트의 코딩 세션이 늘 따르는 한 줄 규칙과, 되풀이한 정정에서 올라오는 후보.
-- `convention` 표는 처음부터 있었지만 아무도 쓰지 않았다(프로젝트도 적은 사람도 없었다).

ALTER TABLE "convention" ADD COLUMN "project_id" TEXT;
ALTER TABLE "convention" ADD COLUMN "created_by" TEXT;
ALTER TABLE "convention" ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "convention_project_id_created_at_idx" ON "convention"("project_id", "created_at");

CREATE TABLE "convention_candidate" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "terms" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "evidence" JSONB NOT NULL DEFAULT '[]',
    "sessions" INTEGER NOT NULL DEFAULT 0,
    "state" TEXT NOT NULL DEFAULT 'suggested',
    "proposed_at" TIMESTAMP(3),
    "decided_by" TEXT,
    "decided_at" TIMESTAMP(3),
    "convention_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "convention_candidate_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "convention_candidate_owner_id_state_idx" ON "convention_candidate"("owner_id", "state");
CREATE INDEX "convention_candidate_project_id_state_idx" ON "convention_candidate"("project_id", "state");

ALTER TABLE "convention_candidate" ADD CONSTRAINT "convention_candidate_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 새 테이블은 GRANT 를 같이 적는다 — init_v2 의 ON ALL TABLES 는 그 시점의 테이블에만 걸린다.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "convention_candidate" TO "waggle_app";
