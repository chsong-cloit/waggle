-- DoD 검증(FR-9)과 신호 기반 전이 제안(FR-10) — Epic 10.

-- DoD 검증 결과 — 완료 선언 시 수용 기준을 대조한 기준별 판정. 참고 정보(전이를 막지 않음).
CREATE TABLE dod_check (
  id           CHAR(26) PRIMARY KEY,
  work_item_id CHAR(26) NOT NULL REFERENCES work_item(id) ON DELETE CASCADE,
  project_id   CHAR(26) NOT NULL,
  results      JSONB NOT NULL DEFAULT '[]',
  summary      VARCHAR(200) NOT NULL,
  created_by   TEXT NOT NULL,
  created_at   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX dod_check_work_item_id_idx ON dod_check (work_item_id);
COMMENT ON TABLE dod_check IS 'DoD 검증 결과(FR-9). 기준별 판정, 참고 정보이며 전이를 강제하지 않음';

-- 신호 기반 전이 제안 — git/CI 신호를 근거로 한 전이 제안. 자동 확정하지 않는다.
CREATE TABLE transition_suggestion (
  id           CHAR(26) PRIMARY KEY,
  work_item_id CHAR(26) NOT NULL REFERENCES work_item(id) ON DELETE CASCADE,
  project_id   CHAR(26) NOT NULL,
  to_status    VARCHAR(40) NOT NULL,
  signal_type  VARCHAR(20) NOT NULL,
  evidence     VARCHAR(500) NOT NULL,
  applied      BOOLEAN NOT NULL DEFAULT FALSE,
  created_at   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX transition_suggestion_work_item_id_idx ON transition_suggestion (work_item_id);
COMMENT ON TABLE transition_suggestion IS '신호 기반 전이 제안(FR-10). 담당자 확인 후 적용';
