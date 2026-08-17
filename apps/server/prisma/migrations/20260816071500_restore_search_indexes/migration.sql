-- 손으로 쓴 검색 색인 복구 + **재발 방지**.
--
-- 왜 이 마이그레이션이 존재하는가: `doc_section.tsv` 는 `GENERATED ALWAYS` 컬럼이고
-- GIN·트라이그램 색인은 Prisma 모델에 표현이 없었다. 그 상태에서 `migrate diff` 를 돌리면
-- "스키마에 없는 것"으로 판정해 전부 DROP 하는 SQL 을 만들어 낸다 — 실제로 한 번 날아갔다.
--
-- 재발 방지는 이 파일이 아니라 `schema.prisma` 에 있다: `tsv Unsupported("tsvector")?` 와
-- `@@index([...], type: Gin)` 선언이 들어가 diff 가 더 이상 이것들을 낯설어하지 않는다.
-- 아래는 그 선언과 DB 상태를 일치시키는 복구다.

ALTER TABLE "doc_section"
  ADD COLUMN IF NOT EXISTS "tsv" tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce("heading", '')), 'A') ||
    setweight(to_tsvector('simple', coalesce("content", '')), 'B')
  ) STORED;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS "doc_section_tsv_idx"     ON "doc_section" USING GIN ("tsv");
CREATE INDEX IF NOT EXISTS "doc_section_content_idx" ON "doc_section" USING GIN ("content" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "doc_section_heading_idx" ON "doc_section" USING GIN ("heading" gin_trgm_ops);

-- 초안 검토 큐용(Epic 7). 보드 질의와 조회 패턴이 달라 별도 색인이다.
CREATE INDEX IF NOT EXISTS "work_item_project_id_draft_idx" ON "work_item" ("project_id", "draft");
