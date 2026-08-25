-- 도는 중에 사람이 끼어든 말을 담는다. 루프가 도구 호출 경계에서 집어 간다.
ALTER TABLE "session_turn" ADD COLUMN "steer" JSONB;
