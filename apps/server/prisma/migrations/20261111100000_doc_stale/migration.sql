-- 문서 낡음 감지 (F-11 · R-138) — 팀 문서가 가리키는 코드가 저장소에서 바뀌면 «낡았을 수 있습니다» 가 선다.

ALTER TABLE "repo_connection" ADD COLUMN "head_sha" TEXT;

CREATE TABLE "doc_stale" (
    "id" TEXT NOT NULL,
    "doc_id" TEXT NOT NULL,
    "snapshot_id" TEXT NOT NULL,
    "paths" JSONB NOT NULL DEFAULT '[]',
    "repo" TEXT NOT NULL,
    "sha" TEXT,
    "url" TEXT,
    "detected_at" TIMESTAMP(3) NOT NULL,
    "confirmed_at" TIMESTAMP(3),
    "confirmed_by" TEXT,

    CONSTRAINT "doc_stale_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "doc_stale_doc_id_snapshot_id_key" ON "doc_stale"("doc_id", "snapshot_id");

ALTER TABLE "doc_stale" ADD CONSTRAINT "doc_stale_doc_id_fkey" FOREIGN KEY ("doc_id") REFERENCES "doc"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 새 테이블은 GRANT 를 같이 적는다 — init_v2 의 ON ALL TABLES 는 그 시점의 테이블에만 걸린다.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "doc_stale" TO "waggle_app";
