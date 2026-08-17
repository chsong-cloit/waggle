-- Epic 9 (FR-24): 팀 문서 승인 스냅샷의 **절 단위 전문 색인**.
--
-- 임베딩을 쓰지 않는다(AD-14). 근거는 "이 절이 이 질문의 어휘를 포함한다"는 결정적 신호여야
-- 하며, 벡터 유사도는 왜 그 절이 인용됐는지를 사람이 재구성할 수 없게 만든다.

CREATE TABLE "doc_section" (
  "id"         CHAR(26)     PRIMARY KEY,
  "doc_id"     CHAR(26)     NOT NULL REFERENCES "doc"("id") ON DELETE CASCADE,
  "project_id" CHAR(26)     NOT NULL,
  "revision"   INTEGER      NOT NULL,
  "ordinal"    INTEGER      NOT NULL,
  "anchor"     VARCHAR(200) NOT NULL,
  "heading"    VARCHAR(300) NOT NULL,
  "content"    TEXT         NOT NULL
);

CREATE UNIQUE INDEX "doc_section_doc_id_ordinal_key" ON "doc_section" ("doc_id", "ordinal");
CREATE INDEX "doc_section_project_id_idx" ON "doc_section" ("project_id");

-- `simple` 사전을 쓴다. 한국어 형태소 사전은 이 이미지에 없고, 있더라도 어간 추출은
-- "왜 이 절이 걸렸나"를 흐린다 — 토큰 일치는 사람이 검증 가능한 신호다.
-- 제목 가중치 A, 본문 B: 같은 어휘라도 절 제목에 있으면 그 절이 주제라는 뜻이다.
ALTER TABLE "doc_section"
  ADD COLUMN "tsv" tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce("heading", '')), 'A') ||
    setweight(to_tsvector('simple', coalesce("content", '')), 'B')
  ) STORED;

CREATE INDEX "doc_section_tsv_idx" ON "doc_section" USING GIN ("tsv");

-- 한국어는 조사가 붙어 토큰 경계가 어긋난다("결제를" vs "결제"). FTS 가 비면 부분 문자열로
-- 되짚는 폴백 경로가 필요하고, 그 경로가 순차 스캔이 되지 않도록 트라이그램 색인을 둔다.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX "doc_section_content_idx" ON "doc_section" USING GIN ("content" gin_trgm_ops);
CREATE INDEX "doc_section_heading_idx" ON "doc_section" USING GIN ("heading" gin_trgm_ops);

GRANT SELECT, INSERT, UPDATE, DELETE ON "doc_section" TO waggle_app;
