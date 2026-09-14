-- 문서 세션에 **데이터 파일**을 붙인다.
--
-- 흐름 F-08 의 5단계는 「데이터 파일 올리고 "정리해줘" → 격리된 곳에서 실행,
-- 표·그래프 반환. **쓴 코드도 같이 보여줌**」이다. 격리 실행기도, 실행 라우트도
-- 이미 있었는데 **파일을 올릴 자리가 없어서** 그 단계가 통째로 비어 있었다.
--
-- 새 표를 만들지 않는다. 첨부는 이미 «내용이 딸린 파일» 을 담는 자리이고
-- (이슈·문서에 붙는다), 세션에 붙는 것도 같은 것이다. 칸 하나를 더 연다.
ALTER TABLE "attachment" ADD COLUMN "session_id" TEXT;
CREATE INDEX "attachment_session_id_idx" ON "attachment"("session_id");

-- 세션이 사라지면 붙어 있던 데이터도 같이 사라진다 — 이슈·문서와 같은 규칙이다.
ALTER TABLE "attachment"
  ADD CONSTRAINT "attachment_session_id_fkey"
  FOREIGN KEY ("session_id") REFERENCES "work_session"("id") ON UPDATE CASCADE ON DELETE CASCADE;
