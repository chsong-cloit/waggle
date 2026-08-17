-- FR-26: 내장 코딩 에이전트 세션.
--
-- Claude Code / Codex 형 세션을 사내 vLLM 위에서 돌린다. 외부 LLM API 가 막힌 환경에서는
-- MCP(FR-3)로 붙일 클라이언트 자체가 없으므로 이것이 개발자에게 AI 를 전달하는 경로다.
-- 작업공간은 샌드박스의 세션 디렉터리(임시)이고, 파일 편집·명령 실행은 승인 게이트를 지난다.

-- CreateTable
CREATE TABLE "coding_session" (
    "id" CHAR(26) NOT NULL,
    "project_id" CHAR(26) NOT NULL,
    "work_item_id" CHAR(26),
    "owner_id" TEXT NOT NULL,
    "owner_name" TEXT NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "state" VARCHAR(12) NOT NULL DEFAULT 'open',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "closed_at" TIMESTAMP(3),

    CONSTRAINT "coding_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coding_turn" (
    "id" CHAR(26) NOT NULL,
    "session_id" CHAR(26) NOT NULL,
    "role" VARCHAR(12) NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "tool_name" VARCHAR(40),
    "tool_input" JSONB NOT NULL DEFAULT '{}',
    "tool_result" JSONB,
    "tool_before" TEXT,
    "approval_request_id" CHAR(26),
    "state" VARCHAR(16) NOT NULL DEFAULT 'done',
    "degraded" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coding_turn_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "coding_session_project_id_owner_id_idx" ON "coding_session"("project_id", "owner_id");

-- CreateIndex
CREATE INDEX "coding_turn_session_id_created_at_idx" ON "coding_turn"("session_id", "created_at");

-- AddForeignKey
ALTER TABLE "coding_turn" ADD CONSTRAINT "coding_turn_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "coding_session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON "coding_session", "coding_turn" TO waggle_app;
