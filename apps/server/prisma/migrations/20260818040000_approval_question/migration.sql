-- input 스텝 질문·응답 저장 (Story 14.3, AD-23).
-- 스킬 input 스텝이 사람에게 질문하고 응답을 받는 경로.
-- APPROVAL_REQUEST kind=question 으로 노티 수신함에 도착한다(FR-17).

ALTER TABLE approval_request ADD COLUMN prompt          TEXT NULL;
ALTER TABLE approval_request ADD COLUMN response_schema VARCHAR(120) NULL;
ALTER TABLE approval_request ADD COLUMN response_payload JSON NULL;

COMMENT ON COLUMN approval_request.prompt IS 'input 스텝 질문 프롬프트 — kind=question 일 때 사용(AD-23)';
COMMENT ON COLUMN approval_request.response_schema IS 'input 스텝 응답 schema 이름 — kind=question 일 때 사용(AD-23)';
COMMENT ON COLUMN approval_request.response_payload IS 'input 스텝 응답 데이터 — kind=question 해결 시 저장(AD-23)';
