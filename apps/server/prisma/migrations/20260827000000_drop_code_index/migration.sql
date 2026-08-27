-- 코드 지도를 사용자 컴퓨터로 옮긴다.
--
-- 이 표들은 **파생물**이다 — 원본은 사용자의 파일이고, 앱이 언제든 다시 만든다.
-- 그래서 옮기지 않고 버린다. 세션을 다시 열면 그 자리에서 만들어진다.
--
-- 버리는 이유는 두 가지다:
--  ① 서버는 파일 본문을 갖지 않기로 되어 있는데(A-14) 그 파일의 지도는 갖고 있었다.
--  ② 세션마다 한 벌씩 쌓였고 세션을 닫아도 지워지지 않았다.
DROP TABLE IF EXISTS "code_reference";
DROP TABLE IF EXISTS "code_symbol";
DROP TABLE IF EXISTS "code_index";
