-- 메신저 연동 (R-145) — 프로젝트에 건 채팅방(Slack · Teams 수신 웹훅). 고른 일이 생기면 그 방에 한 줄이 올라간다.

CREATE TABLE "messenger_channel" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "events" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "last_ok_at" TIMESTAMP(3),
    "last_error" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messenger_channel_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "messenger_channel_project_id_idx" ON "messenger_channel"("project_id");

-- 새 테이블은 GRANT 를 같이 적는다 — init_v2 의 ON ALL TABLES 는 그 시점의 테이블에만 걸린다.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "messenger_channel" TO "waggle_app";
