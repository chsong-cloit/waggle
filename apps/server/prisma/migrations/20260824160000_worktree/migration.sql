-- 격리 작업 트리. AI 가 사람의 트리를 건드리지 않고 일할 수 있게.
ALTER TABLE "work_session" ADD COLUMN "worktree_branch" TEXT;
ALTER TABLE "work_session" ADD COLUMN "worktree_path" TEXT;
