-- 우선순위 — 보드에서 "무엇부터"를 판단하는 축.
-- 상태(칸반 열)와 직교한다: 리뷰 중인 긴급 건과 백로그의 긴급 건은 다른 문제라
-- 열 이동으로 우선순위를 표현할 수 없다.
ALTER TABLE "work_item" ADD COLUMN "priority" VARCHAR(8) NOT NULL DEFAULT 'normal';
CREATE INDEX "work_item_project_id_priority_idx" ON "work_item" ("project_id", "priority");
