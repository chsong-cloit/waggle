-- CreateTable
CREATE TABLE "work_item" (
    "id" CHAR(26) NOT NULL,
    "project_id" CHAR(26) NOT NULL,
    "number" INTEGER NOT NULL,
    "kind" VARCHAR(8) NOT NULL,
    "title" VARCHAR(300) NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "status" VARCHAR(24) NOT NULL,
    "draft" BOOLEAN NOT NULL DEFAULT false,
    "points" INTEGER,
    "assignee_id" TEXT,
    "assignee" VARCHAR(80),
    "labels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "parent_id" CHAR(26),
    "sprint_id" CHAR(26),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_item_link" (
    "blocker_id" CHAR(26) NOT NULL,
    "blocked_id" CHAR(26) NOT NULL,

    CONSTRAINT "work_item_link_pkey" PRIMARY KEY ("blocker_id","blocked_id")
);

-- CreateTable
CREATE TABLE "sprint" (
    "id" CHAR(26) NOT NULL,
    "project_id" CHAR(26) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "goal" TEXT NOT NULL DEFAULT '',
    "state" VARCHAR(16) NOT NULL,
    "starts_on" DATE,
    "ends_on" DATE,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sprint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_item_counter" (
    "project_id" CHAR(26) NOT NULL,
    "next" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "work_item_counter_pkey" PRIMARY KEY ("project_id")
);

-- CreateIndex
CREATE INDEX "work_item_project_id_status_idx" ON "work_item"("project_id", "status");

-- CreateIndex
CREATE INDEX "work_item_sprint_id_idx" ON "work_item"("sprint_id");

-- CreateIndex
CREATE INDEX "work_item_assignee_id_idx" ON "work_item"("assignee_id");

-- CreateIndex
CREATE UNIQUE INDEX "work_item_project_id_number_key" ON "work_item"("project_id", "number");

-- CreateIndex
CREATE INDEX "sprint_project_id_state_idx" ON "sprint"("project_id", "state");

-- AddForeignKey
ALTER TABLE "work_item" ADD CONSTRAINT "work_item_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "work_item"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_item" ADD CONSTRAINT "work_item_sprint_id_fkey" FOREIGN KEY ("sprint_id") REFERENCES "sprint"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_item_link" ADD CONSTRAINT "work_item_link_blocker_id_fkey" FOREIGN KEY ("blocker_id") REFERENCES "work_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_item_link" ADD CONSTRAINT "work_item_link_blocked_id_fkey" FOREIGN KEY ("blocked_id") REFERENCES "work_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;
