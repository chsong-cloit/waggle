-- 스킬 실행 산출물 provenance (Story 14.2, AD-17).
-- 스킬 런이 만든 초안 문서에 실행 출처(런 ID·스킬 스냅샷 해시)를 기록한다.
-- provenance-chip이 "이 팀 문서를 무엇이 만들었나"를 재구성한다(NFR-5).

ALTER TABLE doc ADD COLUMN origin_run_id    CHAR(26) NULL;
ALTER TABLE doc ADD COLUMN origin_skill_hash CHAR(64) NULL;

COMMENT ON COLUMN doc.origin_run_id IS '스킬 실행 산출물인 경우 런 ID — provenance-chip이 실행 출처를 표시한다(AD-17)';
COMMENT ON COLUMN doc.origin_skill_hash IS '스킬 실행 산출물인 경우 스킬 스냅샷 해시 — 실행 중 재승인이 지시를 바꾸지 않는다';
