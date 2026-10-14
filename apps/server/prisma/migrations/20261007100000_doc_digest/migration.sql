-- 팀 문서에 **요약·핵심어**를 붙인다 — 「승인할 때 한 번 읽고, 쓸 때 고른다」.
--
-- 왜: 문서가 늘수록 AI 맥락이 문서 수에 비례해 커졌다. 범위 안의 승인본을 절까지
-- 전부 실었기 때문이다. 창을 넘는 순간 모든 AI 가 한꺼번에 멈췄고, 넘기 전에도
-- 근거 번호가 수백 개로 늘어 인용이 흐려졌다. 검색은 제목만 봤다.
--
-- 승인할 때 한 번 읽어 요약·핵심어·절마다 한 줄을 적어 둔다. 검색은 이것까지 보고,
-- 맥락에는 **요청과 맞는 문서의 맞는 절만** 싣고 나머지는 한 줄 목록으로 둔다.
--
-- 옛 승인본은 비어 있다(`digest_state` NULL). 서버가 뜰 때 하나씩 읽어 채운다.
ALTER TABLE "doc_snapshot" ADD COLUMN IF NOT EXISTS "summary" TEXT;
ALTER TABLE "doc_snapshot" ADD COLUMN IF NOT EXISTS "keywords" TEXT NOT NULL DEFAULT '';
ALTER TABLE "doc_snapshot" ADD COLUMN IF NOT EXISTS "digest_state" TEXT;
ALTER TABLE "doc_snapshot" ADD COLUMN IF NOT EXISTS "digest_by" TEXT;
ALTER TABLE "doc_snapshot" ADD COLUMN IF NOT EXISTS "digested_at" TIMESTAMP(3);
ALTER TABLE "doc_section" ADD COLUMN IF NOT EXISTS "summary" TEXT;

-- 코딩 세션이 열릴 때 에픽의 팀 문서를 **전부** 박아 두던 맥락 행을 걷는다.
--
-- 이제 문서는 턴마다 요청에 맞춰 고르고(목록 + 맞는 절), 사람이 고정한 것만 `doc` 행으로
-- 남는다. 옛 행은 사람이 고른 것이 아니라 자동으로 박힌 것이라 남길 이유가 없다 —
-- 남기면 옛 세션만 문서를 통째로 싣는다. 세션을 연 순간의 판에 묶여 있던 것도 함께 풀린다.
DELETE FROM "context_item" WHERE "kind" = 'doc_snapshot';
