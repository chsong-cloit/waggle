-- CreateTable
CREATE TABLE "team" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "singleton" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_user" (
    "id" TEXT NOT NULL,
    "login_id" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "role" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_session" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "status" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "order" INTEGER NOT NULL,

    CONSTRAINT "status_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transition" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "from_status_id" TEXT NOT NULL,
    "to_status_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "conditions" JSONB NOT NULL DEFAULT '[]',
    "validators" JSONB NOT NULL DEFAULT '[]',
    "post_functions" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "transition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "issue_type_def" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "icon" TEXT NOT NULL DEFAULT '',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "builtin" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "issue_type_def_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_field_def" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "options" JSONB NOT NULL DEFAULT '[]',
    "required" BOOLEAN NOT NULL DEFAULT false,
    "applies_to" JSONB NOT NULL DEFAULT '[]',
    "default_value" JSONB,

    CONSTRAINT "custom_field_def_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "screen_layout" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "type_key" TEXT NOT NULL,
    "layout" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "screen_layout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "board_config" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "swimlane_by" TEXT NOT NULL DEFAULT 'epic',
    "wip_limits" JSONB NOT NULL DEFAULT '{}',
    "quick_filters" JSONB NOT NULL DEFAULT '[]',
    "card_fields" JSONB NOT NULL DEFAULT '[]',
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "board_config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "issue_counter" (
    "project_id" TEXT NOT NULL,
    "next" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "issue_counter_pkey" PRIMARY KEY ("project_id")
);

-- CreateTable
CREATE TABLE "issue" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "type_key" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "dod" JSONB NOT NULL DEFAULT '[]',
    "status_id" TEXT,
    "assignee_id" TEXT,
    "reporter_id" TEXT NOT NULL,
    "epic_id" TEXT,
    "parent_id" TEXT,
    "sprint_id" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "size" INTEGER,
    "labels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "starts_on" DATE,
    "due_on" DATE,
    "epic_starts_on" DATE,
    "epic_ends_on" DATE,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "done_at" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "issue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "epic_dependency" (
    "id" TEXT NOT NULL,
    "epic_id" TEXT NOT NULL,
    "depends_on" TEXT NOT NULL,

    CONSTRAINT "epic_dependency_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "issue_link" (
    "id" TEXT NOT NULL,
    "src_id" TEXT NOT NULL,
    "dst_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "issue_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comment" (
    "id" TEXT NOT NULL,
    "issue_id" TEXT NOT NULL,
    "author_id" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "mentions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "edited_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attachment" (
    "id" TEXT NOT NULL,
    "issue_id" TEXT,
    "doc_id" TEXT,
    "comment_id" TEXT,
    "filename" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "storage_key" TEXT NOT NULL,
    "uploader_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity" (
    "id" TEXT NOT NULL,
    "issue_id" TEXT NOT NULL,
    "actor_kind" TEXT NOT NULL,
    "actor_id" TEXT,
    "actor_label" TEXT,
    "field" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "ref_run_id" TEXT,
    "ref_rule_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "watch" (
    "issue_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,

    CONSTRAINT "watch_pkey" PRIMARY KEY ("issue_id","user_id")
);

-- CreateTable
CREATE TABLE "vote" (
    "issue_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,

    CONSTRAINT "vote_pkey" PRIMARY KEY ("issue_id","user_id")
);

-- CreateTable
CREATE TABLE "custom_field_value" (
    "field_id" TEXT NOT NULL,
    "issue_id" TEXT NOT NULL,
    "value" JSONB NOT NULL,

    CONSTRAINT "custom_field_value_pkey" PRIMARY KEY ("field_id","issue_id")
);

-- CreateTable
CREATE TABLE "sprint" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "goal" TEXT NOT NULL DEFAULT '',
    "state" TEXT NOT NULL DEFAULT 'planned',
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "closed_at" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "sprint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "component" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "default_assignee" TEXT,

    CONSTRAINT "component_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "issue_component" (
    "issue_id" TEXT NOT NULL,
    "component_id" TEXT NOT NULL,

    CONSTRAINT "issue_component_pkey" PRIMARY KEY ("issue_id","component_id")
);

-- CreateTable
CREATE TABLE "release_version" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'planned',
    "due_on" DATE,
    "released_at" TIMESTAMP(3),
    "notes" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "release_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "issue_version" (
    "issue_id" TEXT NOT NULL,
    "version_id" TEXT NOT NULL,

    CONSTRAINT "issue_version_pkey" PRIMARY KEY ("issue_id","version_id")
);

-- CreateTable
CREATE TABLE "saved_query" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "where" JSONB NOT NULL,
    "shared" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_query_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_query_subscription" (
    "query_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,

    CONSTRAINT "saved_query_subscription_pkey" PRIMARY KEY ("query_id","user_id")
);

-- CreateTable
CREATE TABLE "permission_scheme" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "grants" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "permission_scheme_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_scheme" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "routes" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "notification_scheme_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rule" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "trigger" JSONB NOT NULL,
    "condition" JSONB NOT NULL DEFAULT '[]',
    "actions" JSONB NOT NULL DEFAULT '[]',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "draft_run_id" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rule_execution" (
    "id" TEXT NOT NULL,
    "rule_id" TEXT NOT NULL,
    "trigger_issue_id" TEXT,
    "result" TEXT NOT NULL,
    "detail" JSONB,
    "duration_ms" INTEGER NOT NULL,
    "run_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rule_execution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doc" (
    "id" TEXT NOT NULL,
    "epic_id" TEXT,
    "author_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "state" TEXT NOT NULL DEFAULT 'personal',
    "current_snapshot_id" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "doc_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doc_snapshot" (
    "id" TEXT NOT NULL,
    "doc_id" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "content_hash" TEXT NOT NULL,
    "approved_by" TEXT NOT NULL,
    "approved_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "doc_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doc_section" (
    "id" TEXT NOT NULL,
    "snapshot_id" TEXT NOT NULL,
    "anchor" TEXT NOT NULL,
    "heading" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "order" INTEGER NOT NULL,

    CONSTRAINT "doc_section_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "convention" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "ref_id" TEXT,
    "rule" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "convention_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "skill" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "published" BOOLEAN NOT NULL DEFAULT false,
    "published_by" TEXT,
    "current_version_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "skill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "skill_version" (
    "id" TEXT NOT NULL,
    "skill_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "steps" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "skill_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_session" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "epic_id" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "auto_approve" BOOLEAN NOT NULL DEFAULT false,
    "plan_mode" BOOLEAN NOT NULL DEFAULT false,
    "resume_note" TEXT NOT NULL DEFAULT '',
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "work_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session_turn" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "input" TEXT NOT NULL,
    "run_id" TEXT,
    "state" TEXT NOT NULL DEFAULT 'running',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_turn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "context_item" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "ref_id" TEXT NOT NULL,
    "included_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "excluded" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "context_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "local_grant" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "tier" TEXT NOT NULL,
    "granted_by" TEXT NOT NULL,
    "granted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "local_grant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "grant_exclusion" (
    "id" TEXT NOT NULL,
    "session_id" TEXT,
    "pattern" TEXT NOT NULL,
    "builtin" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "grant_exclusion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "denied_access" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "denied_access_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checkpoint" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "turn_id" TEXT NOT NULL,
    "files" JSONB NOT NULL DEFAULT '[]',
    "reverted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "checkpoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "long_process" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "command" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'running',
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stopped_at" TIMESTAMP(3),

    CONSTRAINT "long_process_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "code_index" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "root_path" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'building',
    "symbol_count" INTEGER NOT NULL DEFAULT 0,
    "file_count" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "code_index_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "code_symbol" (
    "id" TEXT NOT NULL,
    "index_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "line" INTEGER NOT NULL,

    CONSTRAINT "code_symbol_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "code_reference" (
    "id" TEXT NOT NULL,
    "symbol_id" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "line" INTEGER NOT NULL,
    "is_test" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "code_reference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "run" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "origin_kind" TEXT NOT NULL,
    "origin_id" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "skill_version_id" TEXT,
    "state" TEXT NOT NULL DEFAULT 'queued',
    "terminal_reason" TEXT,
    "input" JSONB,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMP(3),

    CONSTRAINT "run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "run_step" (
    "id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'queued',
    "detail" JSONB,

    CONSTRAINT "run_step_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "run_attempt" (
    "id" TEXT NOT NULL,
    "step_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "tool_calls" JSONB NOT NULL DEFAULT '[]',
    "output" JSONB,
    "error" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMP(3),

    CONSTRAINT "run_attempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "artifact" (
    "id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "accepted" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "artifact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provenance" (
    "id" TEXT NOT NULL,
    "artifact_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "ref_id" TEXT NOT NULL,
    "quote" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "provenance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "immune" BOOLEAN NOT NULL DEFAULT false,
    "requester_id" TEXT NOT NULL,
    "approver_id" TEXT,
    "target_kind" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "payload" JSONB,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "reason" TEXT,
    "auto_approved" BOOLEAN NOT NULL DEFAULT false,
    "auto_approved_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),

    CONSTRAINT "approval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_event" (
    "id" TEXT NOT NULL,
    "actor_kind" TEXT NOT NULL,
    "actor_id" TEXT,
    "action" TEXT NOT NULL,
    "target_kind" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "run_id" TEXT,
    "step_id" TEXT,
    "skill_version_id" TEXT,
    "detail" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inbox_item" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "deep_link" TEXT NOT NULL,
    "notice" TEXT,
    "ref_kind" TEXT NOT NULL,
    "ref_id" TEXT NOT NULL,
    "read_at" TIMESTAMP(3),
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inbox_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calendar_event" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3),
    "all_day" BOOLEAN NOT NULL DEFAULT false,
    "attendees" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "description" TEXT NOT NULL DEFAULT '',
    "generated_by" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "calendar_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calendar_link" (
    "event_id" TEXT NOT NULL,
    "ref_kind" TEXT NOT NULL,
    "ref_id" TEXT NOT NULL,

    CONSTRAINT "calendar_link_pkey" PRIMARY KEY ("event_id","ref_kind","ref_id")
);

-- CreateTable
CREATE TABLE "llm_usage" (
    "id" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "run_id" TEXT,
    "actor_id" TEXT,
    "prompt_tokens" INTEGER NOT NULL,
    "output_tokens" INTEGER NOT NULL,
    "duration_ms" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "llm_usage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sse_outbox" (
    "id" BIGSERIAL NOT NULL,
    "user_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sse_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_preference" (
    "user_id" TEXT NOT NULL,
    "theme" TEXT NOT NULL DEFAULT 'system',
    "home_layout" JSONB NOT NULL DEFAULT '[]',
    "list_layout" JSONB NOT NULL DEFAULT '{}',
    "notifications" JSONB NOT NULL DEFAULT '{}',
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_preference_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "team_singleton_key" ON "team"("singleton");

-- CreateIndex
CREATE UNIQUE INDEX "app_user_login_id_key" ON "app_user"("login_id");

-- CreateIndex
CREATE UNIQUE INDEX "auth_session_token_hash_key" ON "auth_session"("token_hash");

-- CreateIndex
CREATE INDEX "auth_session_user_id_idx" ON "auth_session"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_key_key" ON "project"("key");

-- CreateIndex
CREATE INDEX "status_project_id_order_idx" ON "status"("project_id", "order");

-- CreateIndex
CREATE UNIQUE INDEX "status_project_id_name_key" ON "status"("project_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "transition_project_id_from_status_id_to_status_id_key" ON "transition"("project_id", "from_status_id", "to_status_id");

-- CreateIndex
CREATE UNIQUE INDEX "issue_type_def_project_id_key_key" ON "issue_type_def"("project_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "screen_layout_project_id_type_key_key" ON "screen_layout"("project_id", "type_key");

-- CreateIndex
CREATE UNIQUE INDEX "board_config_project_id_key" ON "board_config"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "issue_key_key" ON "issue"("key");

-- CreateIndex
CREATE INDEX "issue_project_id_status_id_idx" ON "issue"("project_id", "status_id");

-- CreateIndex
CREATE INDEX "issue_project_id_epic_id_idx" ON "issue"("project_id", "epic_id");

-- CreateIndex
CREATE INDEX "issue_project_id_sprint_id_idx" ON "issue"("project_id", "sprint_id");

-- CreateIndex
CREATE INDEX "issue_assignee_id_idx" ON "issue"("assignee_id");

-- CreateIndex
CREATE INDEX "issue_due_on_idx" ON "issue"("due_on");

-- CreateIndex
CREATE UNIQUE INDEX "epic_dependency_epic_id_depends_on_key" ON "epic_dependency"("epic_id", "depends_on");

-- CreateIndex
CREATE UNIQUE INDEX "issue_link_src_id_dst_id_kind_key" ON "issue_link"("src_id", "dst_id", "kind");

-- CreateIndex
CREATE INDEX "comment_issue_id_created_at_idx" ON "comment"("issue_id", "created_at");

-- CreateIndex
CREATE INDEX "attachment_issue_id_idx" ON "attachment"("issue_id");

-- CreateIndex
CREATE INDEX "attachment_doc_id_idx" ON "attachment"("doc_id");

-- CreateIndex
CREATE INDEX "activity_issue_id_created_at_idx" ON "activity"("issue_id", "created_at");

-- CreateIndex
CREATE INDEX "sprint_project_id_state_idx" ON "sprint"("project_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "component_project_id_name_key" ON "component"("project_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "release_version_project_id_name_key" ON "release_version"("project_id", "name");

-- CreateIndex
CREATE INDEX "saved_query_owner_id_idx" ON "saved_query"("owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "permission_scheme_project_id_key" ON "permission_scheme"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_scheme_project_id_key" ON "notification_scheme"("project_id");

-- CreateIndex
CREATE INDEX "rule_execution_rule_id_created_at_idx" ON "rule_execution"("rule_id", "created_at");

-- CreateIndex
CREATE INDEX "doc_state_idx" ON "doc"("state");

-- CreateIndex
CREATE INDEX "doc_epic_id_idx" ON "doc"("epic_id");

-- CreateIndex
CREATE INDEX "doc_snapshot_doc_id_approved_at_idx" ON "doc_snapshot"("doc_id", "approved_at");

-- CreateIndex
CREATE INDEX "doc_section_snapshot_id_order_idx" ON "doc_section"("snapshot_id", "order");

-- CreateIndex
CREATE INDEX "skill_published_idx" ON "skill"("published");

-- CreateIndex
CREATE UNIQUE INDEX "skill_version_skill_id_seq_key" ON "skill_version"("skill_id", "seq");

-- CreateIndex
CREATE INDEX "work_session_owner_id_epic_id_idx" ON "work_session"("owner_id", "epic_id");

-- CreateIndex
CREATE UNIQUE INDEX "session_turn_session_id_seq_key" ON "session_turn"("session_id", "seq");

-- CreateIndex
CREATE INDEX "context_item_session_id_kind_idx" ON "context_item"("session_id", "kind");

-- CreateIndex
CREATE INDEX "local_grant_session_id_idx" ON "local_grant"("session_id");

-- CreateIndex
CREATE INDEX "denied_access_session_id_created_at_idx" ON "denied_access"("session_id", "created_at");

-- CreateIndex
CREATE INDEX "checkpoint_session_id_created_at_idx" ON "checkpoint"("session_id", "created_at");

-- CreateIndex
CREATE INDEX "long_process_session_id_state_idx" ON "long_process"("session_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "code_index_session_id_key" ON "code_index"("session_id");

-- CreateIndex
CREATE INDEX "code_symbol_index_id_name_idx" ON "code_symbol"("index_id", "name");

-- CreateIndex
CREATE INDEX "code_reference_symbol_id_idx" ON "code_reference"("symbol_id");

-- CreateIndex
CREATE INDEX "run_actor_id_started_at_idx" ON "run"("actor_id", "started_at");

-- CreateIndex
CREATE INDEX "run_origin_kind_origin_id_idx" ON "run"("origin_kind", "origin_id");

-- CreateIndex
CREATE UNIQUE INDEX "run_step_run_id_seq_key" ON "run_step"("run_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "run_attempt_step_id_seq_key" ON "run_attempt"("step_id", "seq");

-- CreateIndex
CREATE INDEX "artifact_run_id_idx" ON "artifact"("run_id");

-- CreateIndex
CREATE INDEX "provenance_artifact_id_idx" ON "provenance"("artifact_id");

-- CreateIndex
CREATE INDEX "approval_approver_id_state_idx" ON "approval"("approver_id", "state");

-- CreateIndex
CREATE INDEX "approval_target_kind_target_id_idx" ON "approval"("target_kind", "target_id");

-- CreateIndex
CREATE INDEX "audit_event_actor_id_created_at_idx" ON "audit_event"("actor_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_event_target_kind_target_id_idx" ON "audit_event"("target_kind", "target_id");

-- CreateIndex
CREATE INDEX "audit_event_run_id_idx" ON "audit_event"("run_id");

-- CreateIndex
CREATE INDEX "inbox_item_user_id_resolved_at_created_at_idx" ON "inbox_item"("user_id", "resolved_at", "created_at");

-- CreateIndex
CREATE INDEX "calendar_event_starts_at_idx" ON "calendar_event"("starts_at");

-- CreateIndex
CREATE INDEX "llm_usage_created_at_idx" ON "llm_usage"("created_at");

-- CreateIndex
CREATE INDEX "sse_outbox_user_id_id_idx" ON "sse_outbox"("user_id", "id");

-- AddForeignKey
ALTER TABLE "auth_session" ADD CONSTRAINT "auth_session_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "status" ADD CONSTRAINT "status_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transition" ADD CONSTRAINT "transition_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transition" ADD CONSTRAINT "transition_from_status_id_fkey" FOREIGN KEY ("from_status_id") REFERENCES "status"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transition" ADD CONSTRAINT "transition_to_status_id_fkey" FOREIGN KEY ("to_status_id") REFERENCES "status"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_type_def" ADD CONSTRAINT "issue_type_def_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_field_def" ADD CONSTRAINT "custom_field_def_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "screen_layout" ADD CONSTRAINT "screen_layout_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue" ADD CONSTRAINT "issue_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "issue"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_link" ADD CONSTRAINT "issue_link_src_id_fkey" FOREIGN KEY ("src_id") REFERENCES "issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_link" ADD CONSTRAINT "issue_link_dst_id_fkey" FOREIGN KEY ("dst_id") REFERENCES "issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comment" ADD CONSTRAINT "comment_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity" ADD CONSTRAINT "activity_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "watch" ADD CONSTRAINT "watch_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vote" ADD CONSTRAINT "vote_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_field_value" ADD CONSTRAINT "custom_field_value_field_id_fkey" FOREIGN KEY ("field_id") REFERENCES "custom_field_def"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_field_value" ADD CONSTRAINT "custom_field_value_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sprint" ADD CONSTRAINT "sprint_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "component" ADD CONSTRAINT "component_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_component" ADD CONSTRAINT "issue_component_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_component" ADD CONSTRAINT "issue_component_component_id_fkey" FOREIGN KEY ("component_id") REFERENCES "component"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "release_version" ADD CONSTRAINT "release_version_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_version" ADD CONSTRAINT "issue_version_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_version" ADD CONSTRAINT "issue_version_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "release_version"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_query_subscription" ADD CONSTRAINT "saved_query_subscription_query_id_fkey" FOREIGN KEY ("query_id") REFERENCES "saved_query"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rule" ADD CONSTRAINT "rule_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rule_execution" ADD CONSTRAINT "rule_execution_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "rule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doc_snapshot" ADD CONSTRAINT "doc_snapshot_doc_id_fkey" FOREIGN KEY ("doc_id") REFERENCES "doc"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doc_section" ADD CONSTRAINT "doc_section_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "doc_snapshot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skill_version" ADD CONSTRAINT "skill_version_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "skill"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_turn" ADD CONSTRAINT "session_turn_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "work_session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "context_item" ADD CONSTRAINT "context_item_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "work_session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "local_grant" ADD CONSTRAINT "local_grant_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "work_session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkpoint" ADD CONSTRAINT "checkpoint_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "work_session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "long_process" ADD CONSTRAINT "long_process_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "work_session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "code_symbol" ADD CONSTRAINT "code_symbol_index_id_fkey" FOREIGN KEY ("index_id") REFERENCES "code_index"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "code_reference" ADD CONSTRAINT "code_reference_symbol_id_fkey" FOREIGN KEY ("symbol_id") REFERENCES "code_symbol"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "run_step" ADD CONSTRAINT "run_step_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "run_attempt" ADD CONSTRAINT "run_attempt_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "run_step"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "artifact" ADD CONSTRAINT "artifact_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provenance" ADD CONSTRAINT "provenance_artifact_id_fkey" FOREIGN KEY ("artifact_id") REFERENCES "artifact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calendar_link" ADD CONSTRAINT "calendar_link_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "calendar_event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ───────────────────────────────────── A-7: 감사 롤 권한 설정
-- waggle_app 은 감사 로그(audit_event)에 INSERT·SELECT 만 가능하다.
-- UPDATE·DELETE 권한을 주지 않는다 — 코드가 아니라 DB가 강제한다(A-7).
GRANT CONNECT ON DATABASE "waggle" TO "waggle_app";
GRANT USAGE ON SCHEMA "public" TO "waggle_app";

-- 모든 테이블: 기본 CRUD
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "public" TO "waggle_app";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "public" TO "waggle_app";

-- 감사 로그: UPDATE·DELETE 회수 (A-7)
REVOKE UPDATE, DELETE ON TABLE "audit_event" FROM "waggle_app";
GRANT SELECT, INSERT ON TABLE "audit_event" TO "waggle_app";

-- _prisma_migrations: 마이그레이션은 소유자 롤만
REVOKE ALL ON TABLE "_prisma_migrations" FROM "waggle_app";
