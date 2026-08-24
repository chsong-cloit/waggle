-- 백로그 순서를 담을 자리.
-- 이전 구현은 순서 번호를 priority 에 덮어써서 우선순위를 파괴했다.
ALTER TABLE "issue" ADD COLUMN "rank" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX "issue_project_id_rank_idx" ON "issue"("project_id", "rank");
