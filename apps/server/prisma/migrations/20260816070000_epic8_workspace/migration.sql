-- Epic 8 (FR-18·19): 비개발자 워크스페이스 — 채팅 세션 + 코드인터프리터.
--
-- 세션은 개인 스코프이고, 코드 실행은 `planned → approved → running → succeeded|failed` 로
-- 상태가 갈린다. `planned` 와 실행 상태를 나누는 것이 "승인 전 미실행"(AD-13)의 표현이다.
--
-- 이 파일은 **테이블 생성만** 한다. 한때 `prisma migrate diff` 가 만들어 낸 DROP INDEX /
-- DROP COLUMN 구문들이 여기 섞여 있었는데, 그것들은 진짜 스키마 변경이 아니라 diff 가
-- 손으로 쓴 FTS·트라이그램 인덱스를 "스키마에 없는 것"으로 오판한 결과였다.
-- 빈 DB 에서는 그 인덱스가 존재한 적이 없어 마이그레이션 자체가 실패한다.

-- CreateTable
CREATE TABLE "chat_session" (
    "id" CHAR(26) NOT NULL,
    "project_id" CHAR(26) NOT NULL,
    "owner_id" TEXT NOT NULL,
    "owner_name" TEXT NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "chat_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_message" (
    "id" CHAR(26) NOT NULL,
    "session_id" CHAR(26) NOT NULL,
    "role" VARCHAR(12) NOT NULL,
    "content" TEXT NOT NULL,
    "degraded" BOOLEAN NOT NULL DEFAULT false,
    "provenance" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_session_doc" (
    "session_id" CHAR(26) NOT NULL,
    "doc_id" CHAR(26) NOT NULL,
    "revision" INTEGER NOT NULL,
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_session_doc_pkey" PRIMARY KEY ("session_id","doc_id")
);

-- CreateTable
CREATE TABLE "code_execution" (
    "id" CHAR(26) NOT NULL,
    "session_id" CHAR(26) NOT NULL,
    "project_id" CHAR(26) NOT NULL,
    "requested_by" TEXT NOT NULL,
    "plan" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "state" VARCHAR(16) NOT NULL,
    "approval_request_id" CHAR(26),
    "stdout" TEXT NOT NULL DEFAULT '',
    "stderr" TEXT NOT NULL DEFAULT '',
    "exit_code" INTEGER,
    "artifacts" JSONB NOT NULL DEFAULT '[]',
    "duration_ms" INTEGER,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "code_execution_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "chat_session_project_id_owner_id_idx" ON "chat_session"("project_id", "owner_id");

-- CreateIndex
CREATE INDEX "chat_message_session_id_created_at_idx" ON "chat_message"("session_id", "created_at");

-- CreateIndex
CREATE INDEX "code_execution_session_id_created_at_idx" ON "code_execution"("session_id", "created_at");

-- AddForeignKey
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "chat_session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_session_doc" ADD CONSTRAINT "chat_session_doc_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "chat_session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "code_execution" ADD CONSTRAINT "code_execution_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "chat_session"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 런타임 앱 롤에 권한 부여(감사 로그와 달리 이 테이블들은 앱이 관리한다).
GRANT SELECT, INSERT, UPDATE, DELETE ON "chat_session", "chat_message", "chat_session_doc", "code_execution" TO waggle_app;
