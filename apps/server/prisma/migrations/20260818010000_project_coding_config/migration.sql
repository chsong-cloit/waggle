-- 프로젝트 단위 코딩 설정 — 세션이 아닌 프로젝트에 영구적으로 물린다 (AD-21).
-- 세션 시작 시 이 설정을 자동으로 읽어 적용한다.

CREATE TABLE project_coding_config (
  project_id   CHAR(26)    NOT NULL,
  local_workdir VARCHAR(1024),
  auto_approved BOOLEAN     NOT NULL DEFAULT FALSE,
  temperature   REAL,
  max_tokens    INTEGER,
  top_p         REAL,
  auto_context  BOOLEAN     NOT NULL DEFAULT TRUE,
  system_prompt VARCHAR(4000) NOT NULL DEFAULT '',
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id),
  FOREIGN KEY (project_id) REFERENCES project(id) ON DELETE CASCADE
);

COMMENT ON TABLE project_coding_config IS '프로젝트 단위 코딩 설정 (AD-21)';
COMMENT ON COLUMN project_coding_config.local_workdir IS '로컬 프로젝트 디렉토리 경로 — 데스크톱 브로커가 이 경로의 파일을 직접 읽고 쓴다';
COMMENT ON COLUMN project_coding_config.auto_approved IS '세션 단위 자동 승인 — AI 자율 편집·실행 허용';
COMMENT ON COLUMN project_coding_config.temperature IS '모델 effort 설정 — 프로젝트별 temperature';
COMMENT ON COLUMN project_coding_config.max_tokens IS '모델 effort 설정 — 프로젝트별 max_tokens';
COMMENT ON COLUMN project_coding_config.top_p IS '모델 effort 설정 — 프로젝트별 top_p';
COMMENT ON COLUMN project_coding_config.auto_context IS '세션 시작 시 자동 컨텍스트 수집 — git status, 트리, README';
COMMENT ON COLUMN project_coding_config.system_prompt IS '시스템 프롬프트 추가 지시 — 프로젝트 특화 지침';
