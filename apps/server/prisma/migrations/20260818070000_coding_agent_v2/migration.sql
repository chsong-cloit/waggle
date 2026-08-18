-- 코딩 에이전트 모듈 고도화 (기획서 coding-env-spec.md + coding-ui-spec.md)
-- 1. ProjectCodingConfig: brokerUrl, brokerApiKey, approvalMode, commandAllowlist, topK, repetitionPenalty, mcpServers 추가
-- 2. CodingSession: worktreeBranch 추가

-- ProjectCodingConfig 새 컬럼 추가
ALTER TABLE "project_coding_config"
  ADD COLUMN "broker_url" VARCHAR(256),
  ADD COLUMN "broker_api_key" VARCHAR(256),
  ADD COLUMN "approval_mode" VARCHAR(8) NOT NULL DEFAULT 'smart',
  ADD COLUMN "command_allowlist" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "top_k" INTEGER,
  ADD COLUMN "repetition_penalty" DOUBLE PRECISION,
  ADD COLUMN "effort" TEXT,
  ADD COLUMN "mcp_servers" JSONB NOT NULL DEFAULT '[]'::JSONB;

-- CodingSession: worktreeBranch 추가
ALTER TABLE "coding_session"
  ADD COLUMN "worktree_branch" VARCHAR(200);
