-- 검색이 항상 500 이던 것.
--
-- `search_history` 만 런타임 롤에 권한이 없었다. 원인은 `init_v2` 의
-- `GRANT ... ON ALL TABLES IN SCHEMA public` 이 **그 시점에 있던 테이블에만** 걸린다는
-- 것이다. 이 테이블은 그 뒤(20260820073600)에 생겼고, 그 마이그레이션은 테이블만 만들었다.
--
-- 8월 20일부터 있던 구멍인데 아무도 안 밟았다 — 이 테이블을 쓰는 코드가 없었기 때문이다.
-- 상단 검색이 붙자마자 「검색만 하면 500」 으로 드러났다.
--
-- ⚠ **새 테이블을 만드는 마이그레이션은 GRANT 를 같이 적는다.** 기본 권한
-- (ALTER DEFAULT PRIVILEGES)으로 한 번에 덮지 않는 이유는 A-7 이다 — 그렇게 두면
-- 앞으로 생길 감사성 테이블까지 자동으로 UPDATE·DELETE 를 받게 되고,
-- 「감사 기록은 앱이 못 고친다」가 조용히 깨진다.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "search_history" TO "waggle_app";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "public" TO "waggle_app";
