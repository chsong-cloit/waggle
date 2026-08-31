-- 초대 링크로 계정을 준다.
--
-- 예전에는 관리자가 만든 비밀번호가 화면에 한 번 뜨고, 그걸 메신저로 보내는 것이
-- 유일한 전달 경로였다. 그러면 두 가지가 따라온다:
--   ① 관리자가 남의 비밀번호를 아는 상태가 만들어진다
--   ② 비밀번호를 채팅에 붙이는 관행이 **제품 때문에** 생긴다
--
-- 링크를 보내고 비밀번호는 본인이 정하게 하면 둘 다 없어진다.
-- 저장하는 것은 토큰의 **해시**다 — DB 를 봐도 링크를 되살릴 수 없다.
ALTER TABLE "app_user" ADD COLUMN IF NOT EXISTS "invite_hash" TEXT;
ALTER TABLE "app_user" ADD COLUMN IF NOT EXISTS "invite_expires_at" TIMESTAMP(3);
