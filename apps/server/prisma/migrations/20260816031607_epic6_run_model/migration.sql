-- CreateTable
CREATE TABLE "run" (
    "id" CHAR(26) NOT NULL,
    "project_id" CHAR(26) NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "origin_kind" VARCHAR(24) NOT NULL,
    "origin_id" CHAR(26),
    "skill_name" VARCHAR(120) NOT NULL,
    "pinned_skill_hash" CHAR(64) NOT NULL,
    "state" VARCHAR(16) NOT NULL,
    "terminal_reason" VARCHAR(32),
    "initiator_id" TEXT NOT NULL,
    "initiator_name" TEXT NOT NULL,
    "initiator_role" VARCHAR(16) NOT NULL,
    "priority_class" VARCHAR(16) NOT NULL,
    "cancel_requested" BOOLEAN NOT NULL DEFAULT false,
    "parent_run_id" CHAR(26),
    "params" JSONB NOT NULL DEFAULT '{}',
    "output" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "run_step" (
    "id" CHAR(26) NOT NULL,
    "run_id" CHAR(26) NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "step_key" VARCHAR(64) NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "mode" VARCHAR(16) NOT NULL,
    "persona" VARCHAR(64),
    "allowed_tools" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "state" VARCHAR(16) NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "output" JSONB,
    "error" TEXT,
    "intent_recorded_at" TIMESTAMP(3),
    "approval_request_id" CHAR(26),
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "run_step_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "run_step_attempt" (
    "id" CHAR(26) NOT NULL,
    "step_id" CHAR(26) NOT NULL,
    "attempt" INTEGER NOT NULL,
    "state" VARCHAR(16) NOT NULL,
    "error" TEXT,
    "output" JSONB,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMP(3),

    CONSTRAINT "run_step_attempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "llm_usage" (
    "id" CHAR(26) NOT NULL,
    "project_id" CHAR(26),
    "priority_class" VARCHAR(16) NOT NULL,
    "model" VARCHAR(80) NOT NULL,
    "prompt_tokens" INTEGER NOT NULL,
    "completion_tokens" INTEGER NOT NULL,
    "latency_ms" INTEGER NOT NULL,
    "outcome" VARCHAR(16) NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "llm_usage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "run_project_id_state_idx" ON "run"("project_id", "state");

-- CreateIndex
CREATE INDEX "run_initiator_id_created_at_idx" ON "run"("initiator_id", "created_at");

-- CreateIndex
CREATE INDEX "run_parent_run_id_idx" ON "run"("parent_run_id");

-- CreateIndex
CREATE INDEX "run_step_run_id_ordinal_idx" ON "run_step"("run_id", "ordinal");

-- CreateIndex
CREATE UNIQUE INDEX "run_step_run_id_step_key_key" ON "run_step"("run_id", "step_key");

-- CreateIndex
CREATE UNIQUE INDEX "run_step_attempt_step_id_attempt_key" ON "run_step_attempt"("step_id", "attempt");

-- CreateIndex
CREATE INDEX "llm_usage_at_idx" ON "llm_usage"("at");

-- CreateIndex
CREATE INDEX "llm_usage_priority_class_at_idx" ON "llm_usage"("priority_class", "at");

-- AddForeignKey
ALTER TABLE "run" ADD CONSTRAINT "run_parent_run_id_fkey" FOREIGN KEY ("parent_run_id") REFERENCES "run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "run_step" ADD CONSTRAINT "run_step_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "run_step_attempt" ADD CONSTRAINT "run_step_attempt_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "run_step"("id") ON DELETE CASCADE ON UPDATE CASCADE;
