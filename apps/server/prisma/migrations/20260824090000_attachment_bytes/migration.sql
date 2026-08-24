-- 첨부 내용을 실제로 보관한다.
-- 이전에는 storage_key 만 적고 바이트를 둘 곳이 없어, 올린 파일이 이름만 남고 사라졌다.
ALTER TABLE "attachment" ADD COLUMN "data" BYTEA;
ALTER TABLE "attachment" ALTER COLUMN "storage_key" DROP NOT NULL;
