-- 보드 설정 (FR-32) — 프로젝트당 1개. Jira 보드 패리티.
-- 스윔레인 기준, 열별 WIP 제한, 퀵필터(저장 필터)를 관리한다.

CREATE TABLE board_config (
  project_id     CHAR(26)     NOT NULL,
  swimlane_field  VARCHAR(16),
  wip_limits      JSON         NOT NULL DEFAULT '{}',
  quick_filters   JSON         NOT NULL DEFAULT '[]',
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id),
  FOREIGN KEY (project_id) REFERENCES project(id) ON DELETE CASCADE
);

COMMENT ON TABLE board_config IS '보드 설정 (FR-32) — Jira 보드 패리티';
COMMENT ON COLUMN board_config.swimlane_field IS '스윔레인 기준 필드: assignee | priority | kind | label. null = 스윔레인 없음';
COMMENT ON COLUMN board_config.wip_limits IS '열별 WIP 제한 — JSON { "backlog": 5, "in_progress": 3, ... }. null = 제한 없음';
COMMENT ON COLUMN board_config.quick_filters IS '퀵필터 목록 — JSON 배열 [{ id, name, assigneeId, priority, label, mine }]';
