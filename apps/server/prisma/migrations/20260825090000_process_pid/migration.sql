-- 장기 프로세스가 실제로 돌기 시작한다. pid 가 없으면 띄우지 못한 것이다.
ALTER TABLE "long_process" ADD COLUMN "pid" INTEGER;
ALTER TABLE "long_process" ADD COLUMN "exit_code" INTEGER;
