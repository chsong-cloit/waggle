-- Epic 7 (FR-7·8): AI 초안의 **근거를 영속**하고, 추정은 제안 필드로 분리한다.
--
-- 근거를 도구 인자로만 받고 버리면 승인 화면이 "무엇을 보고 만들었나"를 보여줄 수 없다.
-- 추정을 `points` 에 바로 쓰면 AI 제안이 정본을 덮는다 — 제안은 별도 칸에 앉히고
-- 사람이 수락할 때만 `points` 로 옮긴다.
ALTER TABLE "work_item"
  ADD COLUMN "provenance"          JSONB   NOT NULL DEFAULT '[]',
  ADD COLUMN "origin_run_id"       CHAR(26),
  ADD COLUMN "proposed_points"     INTEGER,
  ADD COLUMN "proposal_provenance" JSONB   NOT NULL DEFAULT '[]';

-- 초안 목록은 프로젝트별 승인 대기 큐다 — 보드 질의와 조회 패턴이 다르므로 별도 인덱스.
CREATE INDEX "work_item_project_id_draft_idx" ON "work_item" ("project_id", "draft");
