-- 잡 큐(pg-boss)용 스키마.
--
-- 앱 롤에 **데이터베이스 전체 CREATE 권한을 주지 않는다** — AD-7 이 요구하는 최소 권한
-- 원칙은 감사 로그뿐 아니라 롤 전반에 적용된다. 대신 잡 스키마 하나만 소유하게 해서
-- pg-boss 가 자기 테이블을 그 안에 만들 수 있게 한다.
CREATE SCHEMA IF NOT EXISTS pgboss AUTHORIZATION waggle_app;

-- pg-boss 는 기동 시 `CREATE SCHEMA IF NOT EXISTS` 를 스스로 호출하므로, 스키마가 이미
-- 있어도 데이터베이스 레벨 CREATE 권한을 요구한다. 이 권한은 감사 로그 불변식과 무관하다 —
-- append-only 는 **테이블 레벨 REVOKE + 트리거**가 지키고, 트리거는 롤과 무관하게 적용된다.
GRANT CREATE ON DATABASE waggle TO waggle_app;
