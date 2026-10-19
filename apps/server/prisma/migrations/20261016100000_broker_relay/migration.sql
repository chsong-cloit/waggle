-- 로컬 브로커 교환대를 **프로세스 밖으로** 옮긴다.
--
-- 예전에는 연결·명령 줄·결과 대기가 전부 api 프로세스 메모리에 있었다. 그래서
--  ① worker 같은 다른 프로세스는 데스크탑 앱에 명령을 걸 수 없었고,
--  ② 같은 사람이 앱 두 대를 켜면 연결 키가 사용자 id 하나라 한 줄을 나눠 가져갔고,
--     인사(`hello`)가 서로의 폴더 목록을 덮었고, `bye` 하나가 둘 다 끊었다.
-- 이제 연결은 앱 한 대에 한 줄이고, 명령은 행 하나다. 프로세스끼리는 `waggle_broker`
-- 채널(LISTEN/NOTIFY)로 서로를 깨우고, 알림을 놓쳐도 짧은 주기 재확인이 줍는다.
--
-- 둘 다 오래 사는 기록이 아니다 — 연결은 앱이 떠나면 지우고, 명령은 건 쪽이 결과를
-- 가져가면 지운다. 사용자 FK 를 걸지 않는 것은 모듈 경계 규칙(soft reference)이다.

CREATE TABLE "broker_connection" (
  "user_id"      TEXT NOT NULL,
  "id"           TEXT NOT NULL,
  "workdirs"     TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "last_poll_at" TIMESTAMP(3) NOT NULL,
  "created_at"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "broker_connection_pkey" PRIMARY KEY ("user_id", "id")
);

-- `args`·`result` 는 봉투(`secret-box`)다 — MCP 환경값(복호화된 비밀)과 파일 내용이 실린다.
-- 평문으로 두면 `mcp_server` 가 봉투에 넣어 둔 비밀이 이 테이블과 백업에서 풀려 나온다.
CREATE TABLE "broker_command" (
  "call_id"       TEXT NOT NULL,
  "user_id"       TEXT NOT NULL,
  "connection_id" TEXT NOT NULL,
  "root"          TEXT,
  "op"            TEXT NOT NULL,
  "args"          TEXT NOT NULL,
  "state"         TEXT NOT NULL,
  "result"        TEXT,
  "error"         TEXT,
  "created_at"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deadline"      TIMESTAMP(3) NOT NULL,
  "delivered_at"  TIMESTAMP(3),
  CONSTRAINT "broker_command_pkey" PRIMARY KEY ("call_id")
);

-- 폴이 «내 줄에 선 것» 을 찾는 자리, 그리고 청소가 «마감 지난 것» 을 찾는 자리.
CREATE INDEX "broker_command_user_id_connection_id_state_idx" ON "broker_command"("user_id", "connection_id", "state");
CREATE INDEX "broker_command_deadline_idx" ON "broker_command"("deadline");

-- ⚠ 새 테이블은 **런타임 롤 권한을 같이 적는다**(`20260831000000_search_history_grant` 참고).
-- 빠뜨리면 증상은 「데스크탑 앱이 붙지 않는다」이고 원인은 마이그레이션 로그 어디에도 안 남는다.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "broker_connection" TO "waggle_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "broker_command" TO "waggle_app";
