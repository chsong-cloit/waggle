-- 첨부에 **요약**을 붙인다 — 「붙일 때 한 번 읽고, 쓸 때 펼친다」.
--
-- 왜: 지금까지 첨부는 두 극단 중 하나였다.
--   · 팀 문서 첨부 — AI 가 아예 안 읽었다(화면에도 「AI 는 읽지 않습니다」라고 적혀 있었다).
--   · 문서 세션 데이터 — 매 턴 앞 2000자를 통째로 실었다. png 를 올리면 깨진 글자가 실렸다.
-- 둘 다 같은 잘못을 반대 방향으로 한 것이다: **첨부를 언제 읽을지 정하지 않았다.**
--
-- 시점을 둘로 나눈다. 붙일 때 한 번 읽어 요약을 여기 적고, 맥락에는 그 요약만 싣는다.
-- 원문은 모델이 「요약만으로는 모르겠다」고 말한 턴에서만 실린다.
--
-- 옛 행은 전부 NULL 이다 — 요약이 없는 첨부는 «요약 없음» 으로 실리고, 사람이
-- 「다시 읽기」(`POST /api/attachments/:id/digest`)를 누르면 그때 채워진다.
ALTER TABLE "attachment" ADD COLUMN IF NOT EXISTS "summary" TEXT;
ALTER TABLE "attachment" ADD COLUMN IF NOT EXISTS "summary_state" TEXT;
ALTER TABLE "attachment" ADD COLUMN IF NOT EXISTS "summary_by" TEXT;
ALTER TABLE "attachment" ADD COLUMN IF NOT EXISTS "summarized_at" TIMESTAMP(3);
