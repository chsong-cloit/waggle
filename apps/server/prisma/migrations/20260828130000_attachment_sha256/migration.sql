-- 첨부 내용을 DB 밖으로 — 해시만 남긴다.
--
-- 왜: 첨부가 DB 안에 있으면 pg_dump 용량이 첨부 용량과 같이 커지고, 미리보기 한 번에
-- DB 를 읽는다. 이 제품은 기록을 지우지 않으므로 단조 증가가 전제인데, 그 위에서
-- 파일까지 DB 에 넣으면 백업이 제일 먼저 감당하지 못한다.
--
-- 여기서는 **열만 만든다.** 기존 행의 내용을 파일로 옮기는 것은 별도 단계다:
--   docker compose -f infra/compose/docker-compose.yml run --rm api node scripts/migrate-attachments.mjs
-- 옮기기 전까지 `data` 가 그대로 읽히므로 **내려받기는 계속 된다** — 멈추는 구간이 없다.
ALTER TABLE "attachment" ADD COLUMN IF NOT EXISTS "sha256" TEXT;
CREATE INDEX IF NOT EXISTS "attachment_sha256_idx" ON "attachment" ("sha256");
