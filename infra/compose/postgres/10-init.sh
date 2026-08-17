#!/bin/bash
# Postgres 최초 초기화 훅. 데이터 볼륨이 비어 있을 때만 1회 실행된다.
set -euo pipefail

# Keycloak 은 자기 스키마를 자기 DB에 만든다. Waggle 도메인 데이터와 섞지 않기 위해
# 같은 인스턴스 안에서 데이터베이스를 분리한다(운영에서 인스턴스를 쪼갤 여지를 남긴다).
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-'EOSQL'
	CREATE DATABASE keycloak;
EOSQL

# AD-7: 감사 로그는 append-only 이고 **앱 DB 롤에 UPDATE/DELETE 권한을 부여하지 않는다.**
# 그래서 런타임 롤(waggle_app)과 스키마 소유자 롤(POSTGRES_USER)을 분리한다 —
# 마이그레이션은 소유자로, 애플리케이션은 waggle_app 으로 붙는다.
# 실제 GRANT/REVOKE 는 Prisma 마이그레이션이 적용한다(테이블이 생긴 뒤여야 하므로).
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
	DO \$\$ BEGIN
	  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'waggle_app') THEN
	    CREATE ROLE waggle_app LOGIN PASSWORD '${WAGGLE_APP_PASSWORD:-waggle_app_dev_only}';
	  END IF;
	END \$\$;
EOSQL
