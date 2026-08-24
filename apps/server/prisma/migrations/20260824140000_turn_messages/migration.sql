-- 턴에서 오간 메시지를 남긴다.
-- 없으면 매 턴이 system+user 로만 시작해 대화가 이어지지 않는다.
ALTER TABLE "session_turn" ADD COLUMN "messages" JSONB;
ALTER TABLE "session_turn" ADD COLUMN "cleared" BOOLEAN NOT NULL DEFAULT false;
