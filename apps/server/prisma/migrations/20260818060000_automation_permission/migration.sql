-- FR-34: 자동화 규칙 + FR-36: 권한·알림 스킴

-- FR-34: 자동화 규칙
CREATE TABLE automation_rule (
  id            CHAR(26)      NOT NULL,
  project_id    CHAR(26)      NOT NULL,
  name          VARCHAR(120)  NOT NULL,
  trigger       VARCHAR(32)   NOT NULL,
  conditions    JSON          NOT NULL DEFAULT '[]',
  action        VARCHAR(32)   NOT NULL,
  action_params JSON          NOT NULL DEFAULT '{}',
  enabled       BOOLEAN       NOT NULL DEFAULT TRUE,
  draft         BOOLEAN       NOT NULL DEFAULT FALSE,
  created_by    VARCHAR(120)  NOT NULL,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  FOREIGN KEY (project_id) REFERENCES project(id) ON DELETE CASCADE
);
CREATE INDEX automation_rule_project_idx ON automation_rule (project_id);

-- FR-34: 자동화 실행 이력
CREATE TABLE automation_execution (
  id            CHAR(26)      NOT NULL,
  rule_id       CHAR(26)      NOT NULL,
  project_id    CHAR(26)      NOT NULL,
  work_item_id  CHAR(26),
  state         VARCHAR(16)   NOT NULL,
  result        VARCHAR(500),
  gate_passed   BOOLEAN       NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  completed_at  TIMESTAMPTZ,
  PRIMARY KEY (id),
  FOREIGN KEY (rule_id) REFERENCES automation_rule(id) ON DELETE CASCADE
);
CREATE INDEX automation_execution_rule_idx ON automation_execution (rule_id);
CREATE INDEX automation_execution_project_idx ON automation_execution (project_id);

-- FR-36: 권한 스킴
CREATE TABLE permission_scheme (
  project_id       CHAR(26)    NOT NULL,
  role_permissions JSON        NOT NULL DEFAULT '{}',
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id),
  FOREIGN KEY (project_id) REFERENCES project(id) ON DELETE CASCADE
);

-- FR-36: 알림 스킴
CREATE TABLE notification_scheme (
  project_id CHAR(26)    NOT NULL,
  rules      JSON        NOT NULL DEFAULT '[]',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id),
  FOREIGN KEY (project_id) REFERENCES project(id) ON DELETE CASCADE
);

COMMENT ON TABLE automation_rule IS '자동화 규칙 — 트리거-조건-액션 (FR-34)';
COMMENT ON TABLE automation_execution IS '자동화 실행 이력 (FR-34)';
COMMENT ON TABLE permission_scheme IS '권한 스킴 — 역할→권한 매핑 (FR-36)';
COMMENT ON TABLE notification_scheme IS '알림 스킴 — 이벤트→수신자 매핑 (FR-36)';
