-- 회의 알림 (FR-11·12 → FR-17) — 시작 임박 알림을 한 번만 보내기 위한 발송 표시.
--
-- 표시가 없으면 스윕이 돌 때마다 같은 회의로 알림이 쌓인다. 노티는 "처리 필요"가 아닌
-- 정보성이라 사용자가 지우지 않으므로, 중복은 곧 수신함 오염이다.
ALTER TABLE calendar_event ADD COLUMN reminder_sent_at TIMESTAMPTZ NULL;
COMMENT ON COLUMN calendar_event.reminder_sent_at IS '시작 임박 알림 발송 시각 — 중복 발송 방지';

CREATE INDEX calendar_event_reminder_idx ON calendar_event (starts_at) WHERE reminder_sent_at IS NULL;
