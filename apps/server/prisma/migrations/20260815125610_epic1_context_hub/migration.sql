-- CreateTable
CREATE TABLE "project" (
    "id" CHAR(26) NOT NULL,
    "key" VARCHAR(10) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_member" (
    "project_id" CHAR(26) NOT NULL,
    "user_id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_member_pkey" PRIMARY KEY ("project_id","user_id")
);

-- CreateTable
CREATE TABLE "doc" (
    "id" CHAR(26) NOT NULL,
    "project_id" CHAR(26) NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "visibility" VARCHAR(16) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "owner_id" TEXT NOT NULL,
    "owner_name" TEXT NOT NULL,
    "head_revision" INTEGER NOT NULL,
    "approved_revision" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "doc_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doc_version" (
    "id" CHAR(26) NOT NULL,
    "doc_id" CHAR(26) NOT NULL,
    "revision" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "frontmatter" JSONB NOT NULL DEFAULT '{}',
    "content_hash" CHAR(64) NOT NULL,
    "author_id" TEXT NOT NULL,
    "author_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_at" TIMESTAMP(3),
    "approved_by" TEXT,
    "restored_from" INTEGER,

    CONSTRAINT "doc_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_request" (
    "id" CHAR(26) NOT NULL,
    "project_id" CHAR(26) NOT NULL,
    "kind" VARCHAR(24) NOT NULL,
    "action_type" VARCHAR(64) NOT NULL,
    "subject_type" VARCHAR(24) NOT NULL,
    "subject_id" CHAR(26) NOT NULL,
    "subject_label" TEXT NOT NULL,
    "subject_revision" INTEGER,
    "requester_id" TEXT NOT NULL,
    "requester_name" TEXT NOT NULL,
    "requester_kind" VARCHAR(16) NOT NULL,
    "reviewer_id" TEXT,
    "state" VARCHAR(16) NOT NULL,
    "reason" TEXT,
    "void_reason" VARCHAR(32),
    "immune" BOOLEAN NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),

    CONSTRAINT "approval_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_event" (
    "id" CHAR(26) NOT NULL,
    "project_id" CHAR(26),
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_kind" VARCHAR(16) NOT NULL,
    "actor_user_id" TEXT,
    "actor_label" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "action_type" VARCHAR(64),
    "decision" VARCHAR(16),
    "subject_type" VARCHAR(24),
    "subject_id" CHAR(26),
    "evidence" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "audit_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification" (
    "id" CHAR(26) NOT NULL,
    "user_id" TEXT NOT NULL,
    "project_id" CHAR(26),
    "kind" VARCHAR(32) NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "deep_link" TEXT NOT NULL,
    "action_required" BOOLEAN NOT NULL,
    "read_at" TIMESTAMP(3),
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sse_outbox" (
    "seq" BIGSERIAL NOT NULL,
    "user_id" TEXT NOT NULL,
    "type" VARCHAR(64) NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sse_outbox_pkey" PRIMARY KEY ("seq")
);

-- CreateIndex
CREATE UNIQUE INDEX "project_key_key" ON "project"("key");

-- CreateIndex
CREATE INDEX "project_member_user_id_idx" ON "project_member"("user_id");

-- CreateIndex
CREATE INDEX "doc_project_id_status_idx" ON "doc"("project_id", "status");

-- CreateIndex
CREATE INDEX "doc_owner_id_idx" ON "doc"("owner_id");

-- CreateIndex
CREATE INDEX "doc_version_content_hash_idx" ON "doc_version"("content_hash");

-- CreateIndex
CREATE UNIQUE INDEX "doc_version_doc_id_revision_key" ON "doc_version"("doc_id", "revision");

-- CreateIndex
CREATE INDEX "approval_request_project_id_state_idx" ON "approval_request"("project_id", "state");

-- CreateIndex
CREATE INDEX "approval_request_subject_type_subject_id_idx" ON "approval_request"("subject_type", "subject_id");

-- CreateIndex
CREATE INDEX "approval_request_reviewer_id_state_idx" ON "approval_request"("reviewer_id", "state");

-- CreateIndex
CREATE INDEX "audit_event_project_id_at_idx" ON "audit_event"("project_id", "at");

-- CreateIndex
CREATE INDEX "audit_event_actor_user_id_at_idx" ON "audit_event"("actor_user_id", "at");

-- CreateIndex
CREATE INDEX "audit_event_action_type_at_idx" ON "audit_event"("action_type", "at");

-- CreateIndex
CREATE INDEX "notification_user_id_created_at_idx" ON "notification"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "notification_user_id_resolved_at_idx" ON "notification"("user_id", "resolved_at");

-- CreateIndex
CREATE INDEX "sse_outbox_user_id_seq_idx" ON "sse_outbox"("user_id", "seq");

-- CreateIndex
CREATE INDEX "sse_outbox_created_at_idx" ON "sse_outbox"("created_at");

-- AddForeignKey
ALTER TABLE "project_member" ADD CONSTRAINT "project_member_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doc_version" ADD CONSTRAINT "doc_version_doc_id_fkey" FOREIGN KEY ("doc_id") REFERENCES "doc"("id") ON DELETE CASCADE ON UPDATE CASCADE;
