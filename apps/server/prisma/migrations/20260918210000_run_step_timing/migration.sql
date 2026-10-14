-- 단계마다 **시각**을 남긴다.
--
-- 왜: 「질문 하나에 몇 분이나 물고 있는 건지 모르겠다」에 답할 방법이 없었다.
-- `run` 에는 시작·끝이 있어 «이 턴이 20분 걸렸다»까지는 말할 수 있었지만,
-- 그 20분이 검색 열다섯 번에 흩어진 것인지 한 번의 긴 생각인지는 아무 데도 안
-- 남았다. 고칠 자리를 고르려면 그게 먼저다 — 화면도 단계마다 걸린 시간을 적는다.
--
-- 옛 행은 `started_at` 이 백필 시각이고 `ended_at` 은 NULL 이다. 그 둘의 차는
-- 뜻이 없으므로 화면은 **둘 다 있을 때만** 시간을 적는다.
ALTER TABLE "run_step" ADD COLUMN IF NOT EXISTS "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "run_step" ADD COLUMN IF NOT EXISTS "ended_at" TIMESTAMP(3);
