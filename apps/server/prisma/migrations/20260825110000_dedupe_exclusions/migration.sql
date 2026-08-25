-- 같은 무늬가 여러 줄 쌓여 있던 것을 하나로 줄인다.
-- 검사가 없어서 실제로 `/etc/*` 가 네 줄이었다. 목록이 어지러우면 아무도 안 읽는다.
DELETE FROM "grant_exclusion" a
USING "grant_exclusion" b
WHERE a.pattern = b.pattern
  AND a.session_id IS NOT DISTINCT FROM b.session_id
  AND a.id > b.id;

-- 다시 쌓이지 않게 못을 박는다. 전역(session_id NULL)과 세션별을 따로 본다.
CREATE UNIQUE INDEX IF NOT EXISTS "grant_exclusion_global_pattern"
  ON "grant_exclusion" (pattern) WHERE session_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "grant_exclusion_session_pattern"
  ON "grant_exclusion" (session_id, pattern) WHERE session_id IS NOT NULL;
