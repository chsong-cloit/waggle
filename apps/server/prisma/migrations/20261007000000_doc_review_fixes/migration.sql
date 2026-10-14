-- 팀 문서 결함이 남긴 **데이터**를 바로잡는다. 코드만 고치면 이미 망가진 행은 그대로다.
--
-- ① 개정본을 반려당해 개인 문서로 떨어진 팀 문서를 되돌린다.
--
-- 반려는 무조건 `personal` 로 돌리고 있었다. 승인본(`current_snapshot_id`)이 있는
-- 개인 문서는 이 결함 말고는 생길 길이 없다 — 승인은 `team` 으로만 가고, 개인으로
-- 돌리는 경로는 반려 하나뿐이었다. 그래서 «승인본 있는 개인 문서» = «잘못 떨어진 팀 문서» 다.
UPDATE "doc"
   SET "state" = 'team'
 WHERE "state" = 'personal'
   AND "current_snapshot_id" IS NOT NULL;

-- ② 지울 수 없게 된 승인 요청 줄을 닫는다.
--
-- 승인 요청은 팀장·관리자 전원에게 가는데, 한 사람이 처리해도 나머지 줄은 열려 있었다.
-- 그 줄은 누르면 실패하고, 실패하면 닫히지 않는다. 문서가 더는 검토 중이 아니거나
-- 지워졌으면 그 요청은 끝난 것이다.
UPDATE "inbox_item" AS i
   SET "resolved_at" = CURRENT_TIMESTAMP
 WHERE i."kind" = 'promotion'
   AND i."ref_kind" = 'doc'
   AND i."resolved_at" IS NULL
   AND NOT EXISTS (
         SELECT 1 FROM "doc" d
          WHERE d."id" = i."ref_id"
            AND d."state" = 'review'
       );
