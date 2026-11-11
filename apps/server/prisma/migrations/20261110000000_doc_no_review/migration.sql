-- 문서 승인 절차를 없앤다 — 올릴 때 개인 문서 / 팀 문서를 고르고, 팀 문서는 저장하는 순간 팀에 나간다.
-- 그리고 **파일이 곧 문서**가 된다: 파일로 올린 문서는 그 파일(`attachment.id`)을 가리킨다.

-- ① 파일로 올린 문서의 원본.
ALTER TABLE "doc" ADD COLUMN "file_id" TEXT;

-- ② «검토 중» 은 더는 없는 상태다. 요청 전 자리로 돌린다 —
--    게시본(옛 승인본)이 있으면 팀 문서, 없으면 개인 문서. 검토를 거둘 때 쓰던 규칙 그대로다.
UPDATE "doc"
   SET "state" = CASE WHEN "current_snapshot_id" IS NOT NULL THEN 'team' ELSE 'personal' END
 WHERE "state" = 'review';

-- ③ 열려 있는 승인 요청 줄을 닫는다 — 승인할 것이 없어졌다. 남겨 두면 누를 수 없는 줄이 「나를 기다리는 것」에 남는다.
UPDATE "inbox_item"
   SET "resolved_at" = CURRENT_TIMESTAMP
 WHERE "kind" = 'promotion'
   AND "ref_kind" = 'doc'
   AND "resolved_at" IS NULL;
