-- 프로젝트 역할 (FR-36 권한 스킴의 행 축).
--
-- 지금까지 프로젝트 권한은 **이진 판정**이었다 — `assertMember` 하나로 "구성원이냐 아니냐"만
-- 봤고, 관리 화면의 역할×권한 매트릭스는 저장은 되지만 아무도 읽지 않았다. 역할 컬럼이
-- 없었기 때문이다. 이 마이그레이션이 그 컬럼을 세운다.

-- ── 1. 구성원 역할 ────────────────────────────────────────────────────────
ALTER TABLE project_member ADD COLUMN role VARCHAR(8) NOT NULL DEFAULT 'member';
COMMENT ON COLUMN project_member.role IS 'owner | admin | member | viewer — 권한 스킴이 권한 집합으로 푼다. 전역 realm role 과 다른 축';

-- ── 2. 프로젝트 생성자 ────────────────────────────────────────────────────
-- 현재 소유자가 아니라 생성 사실의 기록이다 — 소유권은 project_member.role 이 정한다.
ALTER TABLE project ADD COLUMN created_by TEXT NOT NULL DEFAULT '';
COMMENT ON COLUMN project.created_by IS '만든 사람. 현재 소유자는 project_member.role = owner 가 정한다';

-- ── 3. 백필 ───────────────────────────────────────────────────────────────
-- 정책: **기존 구성원은 아무도 권한을 잃지 않는다.**
--
-- 이 마이그레이션 전까지 구성원이면 프로젝트의 모든 변이를 할 수 있었다. 전원을 기본값
-- 'member' 로 두면 업그레이드 한 번에 스프린트·릴리스·워크플로가 잠긴다 — 기능을 켜는
-- 마이그레이션이 조용히 사람들의 작업을 막는 셈이다. 그래서 기존 구성원은 'admin' 으로
-- 올린다(기본 스킴에서 admin 은 project_admin 만 빼고 전부 가진다).
--
-- 생성자는 'owner' 다. `ProjectService.create` 가 프로젝트와 첫 구성원을 같은 트랜잭션에서
-- 만들어 왔으므로 **가장 먼저 합류한 구성원이 생성자**다. joined_at 동률은 user_id 로 깬다.
--
-- 새로 추가되는 구성원은 컬럼 기본값 'member' 를 받는다 — 좁히기는 여기서부터 시작한다.
UPDATE project_member SET role = 'admin';

WITH first_member AS (
  SELECT DISTINCT ON (project_id) project_id, user_id
  FROM project_member
  ORDER BY project_id, joined_at ASC, user_id ASC
)
UPDATE project_member m
SET role = 'owner'
FROM first_member f
WHERE m.project_id = f.project_id AND m.user_id = f.user_id;

WITH first_member AS (
  SELECT DISTINCT ON (project_id) project_id, user_id
  FROM project_member
  ORDER BY project_id, joined_at ASC, user_id ASC
)
UPDATE project p
SET created_by = f.user_id
FROM first_member f
WHERE p.id = f.project_id;

-- 백필이 끝났으므로 기본값을 뗀다 — 앞으로는 생성 경로가 반드시 값을 준다.
ALTER TABLE project ALTER COLUMN created_by DROP DEFAULT;

CREATE INDEX project_member_project_role_idx ON project_member (project_id, role);

-- ── 4. 보고자 ─────────────────────────────────────────────────────────────
-- 알림 스킴에 `recipientType: 'reporter'` 규칙이 있는데 워크 아이템에 보고자가 없었다.
-- 컬럼이 없으면 그 규칙은 저장은 되지만 영원히 발화하지 않는다 — FR-36 이 고치려던
-- "저장만 되고 아무도 안 읽는 설정" 문제 그 자체다.
--
-- 기존 이슈의 보고자는 복원할 수 없다(감사 로그로 유추하는 것은 근거가 약하다). null 로 둔다 —
-- 가짜값을 채우지 않는다(컨벤션).
ALTER TABLE work_item ADD COLUMN reporter_id TEXT NULL;
ALTER TABLE work_item ADD COLUMN reporter VARCHAR(80) NULL;
COMMENT ON COLUMN work_item.reporter_id IS '보고자 — 만든 사람. 마이그레이션 이전 이슈는 null';
