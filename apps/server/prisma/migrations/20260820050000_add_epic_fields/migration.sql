-- 에픽 전용 필드 추가 — goal, scope
ALTER TABLE "issue" ADD COLUMN "goal" TEXT NOT NULL DEFAULT '';
ALTER TABLE "issue" ADD COLUMN "scope" TEXT NOT NULL DEFAULT '';
