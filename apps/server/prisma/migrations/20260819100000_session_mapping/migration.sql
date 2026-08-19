-- 세션↔워크 아이템 매핑 (FR-38, Epic 15).
--
-- Claude Desktop 등 MCP 클라이언트가 스토리 컨텍스트로 세션을 시작한 사실만 기록한다.
-- 세션 대화 내용은 저장하지 않는다(§8 프라이버시) — 매핑 메타데이터뿐이다.

CREATE TABLE session_mapping (
  id           CHAR(26) PRIMARY KEY,
  project_id   CHAR(26) NOT NULL,
  work_item_id CHAR(26) NOT NULL REFERENCES work_item(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL,
  client       VARCHAR(80) NOT NULL,
  session_key  VARCHAR(120) NOT NULL,
  note         VARCHAR(500) NOT NULL DEFAULT '',
  created_at   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

COMMENT ON TABLE session_mapping IS '세션↔워크 아이템 매핑(FR-38). 대화 내용이 아니라 귀속 메타만 저장';

CREATE INDEX session_mapping_work_item_id_idx ON session_mapping (work_item_id);
CREATE INDEX session_mapping_user_id_idx ON session_mapping (user_id);
