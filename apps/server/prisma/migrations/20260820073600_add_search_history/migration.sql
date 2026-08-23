-- SearchHistory 모델 추가

CREATE TABLE "search_history" (
    "id"        TEXT NOT NULL,
    "user_id"   TEXT NOT NULL,
    "query"     TEXT NOT NULL,
    "types"     TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "search_history_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "search_history_user_id_created_at_idx" ON "search_history"("user_id", "created_at");

ALTER TABLE "search_history" ADD CONSTRAINT "search_history_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE;
