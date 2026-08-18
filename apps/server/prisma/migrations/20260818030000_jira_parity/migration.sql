-- FR-29~35: Jira 패리티 — 이슈 모델 확장·구조화 질의·워크플로·릴리스·컴포넌트

-- FR-31: 이슈 링크 (blocks/relates/duplicates/clones)
CREATE TABLE issue_link (
  id         CHAR(26)     NOT NULL,
  source_id  CHAR(26)     NOT NULL,
  target_id  CHAR(26)     NOT NULL,
  type       VARCHAR(16)  NOT NULL,
  created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  FOREIGN KEY (source_id) REFERENCES work_item(id) ON DELETE CASCADE,
  FOREIGN KEY (target_id) REFERENCES work_item(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX issue_link_source_target_type_uidx ON issue_link (source_id, target_id, type);
CREATE INDEX issue_link_source_idx ON issue_link (source_id);
CREATE INDEX issue_link_target_idx ON issue_link (target_id);

-- FR-31: 활동 이력
CREATE TABLE activity_log (
  id           CHAR(26)     NOT NULL,
  work_item_id CHAR(26)     NOT NULL,
  actor_id     VARCHAR(120) NOT NULL,
  actor_kind   VARCHAR(8)   NOT NULL,
  actor_label  VARCHAR(120) NOT NULL,
  changes      JSON         NOT NULL DEFAULT '[]',
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  FOREIGN KEY (work_item_id) REFERENCES work_item(id) ON DELETE CASCADE
);
CREATE INDEX activity_log_item_date_idx ON activity_log (work_item_id, created_at);

-- FR-31: 워치
CREATE TABLE watch (
  work_item_id CHAR(26)    NOT NULL,
  user_id      VARCHAR(120) NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (work_item_id, user_id),
  FOREIGN KEY (work_item_id) REFERENCES work_item(id) ON DELETE CASCADE
);

-- FR-31: 투표
CREATE TABLE vote (
  work_item_id CHAR(26)    NOT NULL,
  user_id      VARCHAR(120) NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (work_item_id, user_id),
  FOREIGN KEY (work_item_id) REFERENCES work_item(id) ON DELETE CASCADE
);

-- FR-31: 커스텀 필드 정의
CREATE TABLE custom_field_def (
  id               CHAR(26)     NOT NULL,
  project_id       CHAR(26)     NOT NULL,
  name             VARCHAR(80)  NOT NULL,
  type             VARCHAR(16)  NOT NULL,
  options          TEXT[]       NOT NULL DEFAULT '{}',
  applicable_kinds TEXT[]       NOT NULL DEFAULT ARRAY['epic','story','task'],
  created_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  FOREIGN KEY (project_id) REFERENCES project(id) ON DELETE CASCADE
);
CREATE INDEX custom_field_def_project_idx ON custom_field_def (project_id);

-- FR-31: 커스텀 필드 값
CREATE TABLE custom_field_value (
  id            CHAR(26)    NOT NULL,
  field_id      CHAR(26)    NOT NULL,
  work_item_id  CHAR(26)    NOT NULL,
  value         JSON        NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  FOREIGN KEY (field_id) REFERENCES custom_field_def(id) ON DELETE CASCADE,
  FOREIGN KEY (work_item_id) REFERENCES work_item(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX custom_field_value_field_item_uidx ON custom_field_value (field_id, work_item_id);
CREATE INDEX custom_field_value_item_idx ON custom_field_value (work_item_id);

-- FR-29: 저장 필터
CREATE TABLE saved_filter (
  id         CHAR(26)     NOT NULL,
  project_id CHAR(26)     NOT NULL,
  name       VARCHAR(120) NOT NULL,
  conditions JSON         NOT NULL DEFAULT '[]',
  shared     BOOLEAN      NOT NULL DEFAULT FALSE,
  created_by VARCHAR(120) NOT NULL,
  created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  FOREIGN KEY (project_id) REFERENCES project(id) ON DELETE CASCADE
);
CREATE INDEX saved_filter_project_idx ON saved_filter (project_id);

-- FR-30: 워크플로 설정
CREATE TABLE workflow_config (
  project_id CHAR(26)    NOT NULL,
  transitions JSON       NOT NULL DEFAULT '[]',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id),
  FOREIGN KEY (project_id) REFERENCES project(id) ON DELETE CASCADE
);

-- FR-35: 릴리스
CREATE TABLE release (
  id           CHAR(26)     NOT NULL,
  project_id   CHAR(26)     NOT NULL,
  name         VARCHAR(120) NOT NULL,
  description  VARCHAR(2000) NOT NULL DEFAULT '',
  state        VARCHAR(16)  NOT NULL DEFAULT 'planned',
  release_date DATE,
  item_ids     TEXT[]       NOT NULL DEFAULT '{}',
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  FOREIGN KEY (project_id) REFERENCES project(id) ON DELETE CASCADE
);
CREATE INDEX release_project_idx ON release (project_id);

-- FR-35: 컴포넌트
CREATE TABLE component (
  id          CHAR(26)     NOT NULL,
  project_id  CHAR(26)     NOT NULL,
  name        VARCHAR(120) NOT NULL,
  description VARCHAR(2000) NOT NULL DEFAULT '',
  lead_id     VARCHAR(120),
  lead_name   VARCHAR(80),
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  FOREIGN KEY (project_id) REFERENCES project(id) ON DELETE CASCADE
);
CREATE INDEX component_project_idx ON component (project_id);

COMMENT ON TABLE issue_link IS '이슈 링크 — blocks/relates/duplicates/clones (FR-31)';
COMMENT ON TABLE activity_log IS '활동 이력 — 이슈의 모든 필드 변경 (FR-31)';
COMMENT ON TABLE watch IS '워치 — 이슈 변경 알림 구독 (FR-31)';
COMMENT ON TABLE vote IS '투표 — 이슈에 투표 (FR-31)';
COMMENT ON TABLE custom_field_def IS '커스텀 필드 정의 — 프로젝트별 (FR-31)';
COMMENT ON TABLE custom_field_value IS '커스텀 필드 값 — 워크 아이템별 (FR-31)';
COMMENT ON TABLE saved_filter IS '저장 필터 — JQL 상당의 구조화 질의 저장 (FR-29)';
COMMENT ON TABLE workflow_config IS '워크플로 설정 — 프로젝트당 1개 (FR-30)';
COMMENT ON TABLE release IS '릴리스(버전) — 워크 아이템 배정 (FR-35)';
COMMENT ON TABLE component IS '컴포넌트 — 프로젝트 구획 (FR-35)';
