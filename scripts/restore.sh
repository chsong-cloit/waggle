#!/usr/bin/env bash
#
# 복구 — 백업 폴더에서 DB 와 첨부를 되돌린다.
#
# **이 스크립트는 지금 데이터를 덮어씁니다.** 그래서 두 가지를 강제한다:
#   ① 앱 스택이 내려가 있어야 한다 — 도는 중에 밑을 갈면 절반만 바뀐 상태가 된다
#   ② 사람이 폴더 이름을 직접 쳐서 확인해야 한다 — 실수로 부르는 명령이 아니게
#
# 쓰기:
#   ./scripts/restore.sh ./backups/20260828-120000

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
DB_FILE="$ROOT/infra/compose/docker-compose.db.yml"
APP_FILE="$ROOT/infra/compose/docker-compose.yml"
ENV_FILE="$ROOT/infra/compose/.env"

ATTACH_VOLUME="waggle_attachments"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

SRC="${1:-}"
[ -n "$SRC" ] || die "백업 폴더를 지정하세요:  ./scripts/restore.sh ./backups/<날짜>"
[ -d "$SRC" ] || die "그런 폴더가 없습니다: $SRC"
[ -f "$SRC/waggle.dump" ] || die "$SRC 에 waggle.dump 가 없습니다 — 백업 폴더가 맞습니까?"
[ -f "$ENV_FILE" ] || die "infra/compose/.env 가 없습니다. 먼저 세팅하세요(scripts/up.sh)."

POSTGRES_USER="$(grep -E '^POSTGRES_USER=' "$ENV_FILE" | head -1 | cut -d= -f2- || true)"
POSTGRES_USER="${POSTGRES_USER:-waggle}"

cat "$SRC/README.txt" 2>/dev/null || true

say "지금 데이터를 이 백업으로 덮어씁니다. 되돌릴 수 없습니다."
printf '계속하려면 백업 폴더 이름을 그대로 입력하세요 [%s]: ' "$(basename "$SRC")"
read -r typed
[ "$typed" = "$(basename "$SRC")" ] || die "입력이 다릅니다 — 아무것도 하지 않았습니다."

# ── ① 앱을 내린다 ────────────────────────────────────────────────────────
say "① 앱 스택을 내립니다 (DB 는 켜 둔 채로 복구합니다)."
docker compose -f "$APP_FILE" down || true

# ── ② DB ────────────────────────────────────────────────────────────────
say "② DB 를 되돌립니다."
docker compose -f "$DB_FILE" --env-file "$ENV_FILE" up -d
printf '   DB 준비를 기다립니다'
for _ in $(seq 1 60); do
  if docker compose -f "$DB_FILE" --env-file "$ENV_FILE" ps --format '{{.Health}}' 2>/dev/null | grep -q healthy; then
    printf ' — 준비됨\n'; break
  fi
  printf '.'; sleep 2
done

# `--clean --if-exists` 로 기존 객체를 지우고 넣는다. 안 그러면 「이미 있다」로 절반만 들어간다.
docker compose -f "$DB_FILE" --env-file "$ENV_FILE" exec -T postgres \
  pg_restore -U "$POSTGRES_USER" -d waggle --clean --if-exists --no-owner < "$SRC/waggle.dump"

# ── ③ 첨부 ──────────────────────────────────────────────────────────────
if [ -f "$SRC/attachments.tar.gz" ]; then
  say "③ 첨부 파일을 되돌립니다."
  docker volume create "$ATTACH_VOLUME" >/dev/null
  # 먼저 비운다 — 남은 옛 파일이 섞이면 「어느 시점의 상태인지」를 말할 수 없다.
  docker run --rm -v "$ATTACH_VOLUME":/data -w /data alpine sh -c 'rm -rf ./* ./.[!.]* 2>/dev/null || true'
  docker run --rm -i -v "$ATTACH_VOLUME":/data -w /data alpine tar xzf - < "$SRC/attachments.tar.gz"
else
  say "③ 첨부 묶음이 없습니다 — 그 시점에는 첨부가 DB 안에 있었습니다(②에 포함)."
fi

say "복구했습니다. 앱을 다시 띄우세요:  ./scripts/up.sh"
