-- 사용자별 LLM API 키.
--
-- 백필하지 않는다. 값이 NULL 이면 `{login_id}-waggle` 를 계산해서 쓰고,
-- 값이 있다는 것은 «사람이 직접 바꿨다»는 뜻이다. 기본값을 적재해 두면 그 둘을
-- 구별할 수 없어, 화면이 「기본값」과 「직접 넣은 키」를 같은 것으로 보여 준다.
ALTER TABLE "app_user" ADD COLUMN "llm_api_key" TEXT;
