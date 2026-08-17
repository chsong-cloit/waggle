-- `awaiting_approval` 이 17자라 VarChar(16) 에 들어가지 않는다.
-- 런 상태 6종 중 가장 긴 값을 기준으로 여유를 둔다.
ALTER TABLE "run" ALTER COLUMN "state" TYPE VARCHAR(24);
ALTER TABLE "run_step" ALTER COLUMN "state" TYPE VARCHAR(24);
ALTER TABLE "run_step_attempt" ALTER COLUMN "state" TYPE VARCHAR(24);
