-- `awaiting_approval` 은 17자다. VarChar(16) 은 이 값을 담을 수 없다.
-- 상태 문자열은 앞으로도 길어질 수 있으니 24로 둔다(run/run_step 과 같은 폭).
ALTER TABLE "coding_turn" ALTER COLUMN "state" TYPE VARCHAR(24);
