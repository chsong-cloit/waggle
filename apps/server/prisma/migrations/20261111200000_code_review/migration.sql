-- PR 을 팀 문서에 비춰 보기 (R-139) — 결과는 Waggle 안에만 남는다(저장소에 쓰지 않는다 — A-17).

CREATE TABLE "code_review" (
    "id" TEXT NOT NULL,
    "ref_id" TEXT NOT NULL,
    "issue_id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "head_sha" TEXT,
    "summary" TEXT NOT NULL DEFAULT '',
    "findings" JSONB NOT NULL DEFAULT '[]',
    "dropped" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    "partial" BOOLEAN NOT NULL DEFAULT false,
    "skipped" JSONB NOT NULL DEFAULT '[]',
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "code_review_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "code_review_ref_id_issue_id_key" ON "code_review"("ref_id", "issue_id");

ALTER TABLE "code_review" ADD CONSTRAINT "code_review_ref_id_fkey" FOREIGN KEY ("ref_id") REFERENCES "code_ref"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 새 테이블은 GRANT 를 같이 적는다 — init_v2 의 ON ALL TABLES 는 그 시점의 테이블에만 걸린다.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "code_review" TO "waggle_app";
