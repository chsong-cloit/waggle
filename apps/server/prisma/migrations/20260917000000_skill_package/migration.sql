-- 스킬 묶음: 본문 · 딸린 파일 · 출처
--
-- 단계 칸만으로는 밖에서 온 스킬(Claude 스킬 · BMAD)을 담을 수 없었다 — 절차는 본문에
-- 있고, 본문이 가리키는 파일은 옆에 있다. 둘 다 빠지면 이름만 남는다.

ALTER TABLE "skill" ADD COLUMN "origin" TEXT;

ALTER TABLE "skill_version" ADD COLUMN "body" TEXT NOT NULL DEFAULT '';
ALTER TABLE "skill_version" ADD COLUMN "files" JSONB NOT NULL DEFAULT '{}';
