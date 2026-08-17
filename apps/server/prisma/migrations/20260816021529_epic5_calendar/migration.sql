-- CreateTable
CREATE TABLE "calendar_event" (
    "id" CHAR(26) NOT NULL,
    "project_id" CHAR(26),
    "owner_id" TEXT NOT NULL,
    "owner_name" TEXT NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "visibility" VARCHAR(16) NOT NULL,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "calendar_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calendar_link" (
    "event_id" CHAR(26) NOT NULL,
    "work_item_id" CHAR(26) NOT NULL,

    CONSTRAINT "calendar_link_pkey" PRIMARY KEY ("event_id","work_item_id")
);

-- CreateIndex
CREATE INDEX "calendar_event_owner_id_starts_at_idx" ON "calendar_event"("owner_id", "starts_at");

-- CreateIndex
CREATE INDEX "calendar_event_project_id_starts_at_idx" ON "calendar_event"("project_id", "starts_at");

-- CreateIndex
CREATE INDEX "calendar_link_work_item_id_idx" ON "calendar_link"("work_item_id");

-- AddForeignKey
ALTER TABLE "calendar_link" ADD CONSTRAINT "calendar_link_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "calendar_event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
