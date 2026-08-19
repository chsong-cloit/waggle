-- AI 관여 정책 (FR-37, Epic 16). 프로젝트별 역량→수준 오버라이드.
-- 매트릭스는 명세·노출 계약이라 새 실행 경로를 만들지 않는다 — 이 표는 수준 조정만 저장한다.

CREATE TABLE involvement_policy (
  project_id CHAR(26) PRIMARY KEY REFERENCES project(id) ON DELETE CASCADE,
  levels     JSONB NOT NULL DEFAULT '{}',
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

COMMENT ON TABLE involvement_policy IS 'AI 관여 정책(FR-37). capabilityId→level. 빠진 역량은 카탈로그 기본값';
