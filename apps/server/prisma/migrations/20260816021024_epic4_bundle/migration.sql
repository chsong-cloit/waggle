-- CreateTable
CREATE TABLE "bundle" (
    "id" CHAR(26) NOT NULL,
    "project_id" CHAR(26) NOT NULL,
    "work_item_id" CHAR(26) NOT NULL,
    "scope" VARCHAR(8) NOT NULL,
    "built_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bundle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bundle_item" (
    "id" CHAR(26) NOT NULL,
    "bundle_id" CHAR(26) NOT NULL,
    "section" VARCHAR(24) NOT NULL,
    "title" TEXT NOT NULL,
    "provenance_kind" VARCHAR(16) NOT NULL,
    "provenance_ref" TEXT NOT NULL,
    "signal" VARCHAR(32) NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "unfit_reason" VARCHAR(16),
    "unfit_by" TEXT,
    "unfit_at" TIMESTAMP(3),

    CONSTRAINT "bundle_item_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bundle_work_item_id_key" ON "bundle"("work_item_id");

-- CreateIndex
CREATE INDEX "bundle_project_id_idx" ON "bundle"("project_id");

-- CreateIndex
CREATE INDEX "bundle_item_bundle_id_section_idx" ON "bundle_item"("bundle_id", "section");

-- AddForeignKey
ALTER TABLE "bundle_item" ADD CONSTRAINT "bundle_item_bundle_id_fkey" FOREIGN KEY ("bundle_id") REFERENCES "bundle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
