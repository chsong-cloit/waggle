-- 워크 그래프 재편: 이슈 타입 5종 3레벨, 프로젝트별 워크플로 상태, 에픽 스코프.
--
-- 계층 규칙이 바뀐다: 이전 `task` 는 story 의 하위 레벨이었으나, 이제 story·task·bug 가
-- 같은 표준 레벨이고 그 아래 `subtask` 가 새로 선다(FR-31 — 레벨은 3단 고정, 타입만 는다).

-- ── 1. 이슈 타입 ──────────────────────────────────────────────────────────
-- 타입 이름이 길어진다(subtask=7). 여유를 둔다.
ALTER TABLE work_item ALTER COLUMN kind TYPE VARCHAR(16);

-- 기존 `task` 중 **스토리에 매달린 것**은 의미상 하위 태스크였다. 새 모델의 subtask 로 옮긴다.
-- 부모가 없거나 에픽에 붙은 task 는 표준 레벨이 맞으므로 그대로 둔다.
UPDATE work_item c
SET kind = 'subtask'
FROM work_item p
WHERE c.parent_id = p.id
  AND c.kind = 'task'
  AND p.kind = 'story';

-- ── 2. 에픽 역참조 ────────────────────────────────────────────────────────
ALTER TABLE work_item ADD COLUMN epic_id CHAR(26) NULL;
COMMENT ON COLUMN work_item.epic_id IS '소속 에픽 — parent 체인에서 유도한 역정규화 값. 쓰기는 WorkItemService 단독';

-- 표준 레벨: 부모가 에픽이면 그 에픽.
UPDATE work_item c
SET epic_id = p.id
FROM work_item p
WHERE c.parent_id = p.id AND p.kind = 'epic';

-- 하위 태스크: 부모(표준 이슈)의 에픽을 물려받는다. 위 갱신 뒤라야 값이 채워져 있다.
UPDATE work_item c
SET epic_id = p.epic_id
FROM work_item p
WHERE c.parent_id = p.id AND p.epic_id IS NOT NULL AND c.epic_id IS NULL;

CREATE INDEX work_item_epic_idx ON work_item (epic_id);
CREATE INDEX work_item_project_kind_idx ON work_item (project_id, kind);

-- ── 3. 스프린트 주기 ──────────────────────────────────────────────────────
ALTER TABLE sprint ADD COLUMN cadence VARCHAR(16) NOT NULL DEFAULT 'biweekly';
COMMENT ON COLUMN sprint.cadence IS 'weekly | biweekly | custom — 종료일 자동 계산의 근거';

-- 이미 기간이 잡힌 스프린트는 실제 길이로 주기를 되맞춘다. 7·14일이 아니면 custom.
UPDATE sprint SET cadence = CASE
  WHEN starts_on IS NULL OR ends_on IS NULL THEN 'biweekly'
  WHEN (ends_on - starts_on) = 7  THEN 'weekly'
  WHEN (ends_on - starts_on) = 14 THEN 'biweekly'
  ELSE 'custom'
END;

-- ── 4. 워크플로 상태 집합 ─────────────────────────────────────────────────
-- 지금까지 상태는 코드에 박힌 4종이었다. 프로젝트가 소유하는 데이터로 옮긴다(FR-30).
ALTER TABLE workflow_config ADD COLUMN states JSONB NOT NULL DEFAULT '[]'::jsonb;
COMMENT ON COLUMN workflow_config.states IS '프로젝트가 정의한 상태 집합 = 보드 열. [{id,name,category,order}]';

-- 기존 4상태를 기본 워크플로로 시드한다. 이미 있는 데이터의 status 값이 그대로 유효해야
-- 하므로 ID 는 바꾸지 않는다. 설정 행이 없던 프로젝트도 여기서 생긴다.
INSERT INTO workflow_config (project_id, states, transitions, updated_at)
SELECT p.id,
       '[{"id":"backlog","name":"할 일","category":"todo","order":0},
         {"id":"in_progress","name":"진행 중","category":"in_progress","order":1},
         {"id":"review","name":"리뷰","category":"in_progress","order":2},
         {"id":"done","name":"완료","category":"done","order":3}]'::jsonb,
       '[]'::jsonb,
       now()
FROM project p
ON CONFLICT (project_id) DO UPDATE
SET states = EXCLUDED.states
WHERE workflow_config.states = '[]'::jsonb;

-- ── 5. 에픽 스코프 — 문서·코딩 세션 ───────────────────────────────────────
ALTER TABLE doc ADD COLUMN epic_id CHAR(26) NULL;
COMMENT ON COLUMN doc.epic_id IS '소속 에픽 — 에픽 단위 컨텍스트의 묶음 축. 가시성과 직교';
CREATE INDEX doc_epic_idx ON doc (epic_id);

ALTER TABLE coding_session ADD COLUMN epic_id CHAR(26) NULL;
COMMENT ON COLUMN coding_session.epic_id IS '에픽 스코프 — 이 에픽의 팀 문서와 하위 이슈가 세션 컨텍스트로 로드된다';

-- ── 6. 팀/개인 대화 ───────────────────────────────────────────────────────
-- 개인 대화는 프로젝트 밖에 산다. project_id 의 NOT NULL 을 푼다.
ALTER TABLE chat_session ADD COLUMN scope VARCHAR(16) NOT NULL DEFAULT 'team';
ALTER TABLE chat_session ADD COLUMN epic_id CHAR(26) NULL;
ALTER TABLE chat_session ALTER COLUMN project_id DROP NOT NULL;
COMMENT ON COLUMN chat_session.scope IS 'team | personal. personal 은 프로젝트 밖 개인 대화';

CREATE INDEX chat_session_owner_scope_idx ON chat_session (owner_id, scope);
