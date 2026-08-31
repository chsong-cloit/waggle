#!/usr/bin/env bash
#
# 백업 — DB 와 첨부 파일을 한 폴더에 담는다.
#
# 왜 있나
# ───────
# 이 제품의 기록은 **설계상 지워지지 않는다**(감사·실행 이력·승인 스냅샷).
# 지워지지 않는 것을 쌓는 제품에서 백업은 선택이 아니라 전제인데, 저장소에
# 백업 절차가 한 줄도 없었다. 없으면 「3개월 뒤 디스크가 차는 방식」으로 발견된다.
#
# 무엇을 담나
#   ① DB 전체 (pg_dump — 커스텀 형식, 압축됨)
#   ② 첨부 파일 볼륨 (tar.gz)
#   ③ 만든 시각과 이미지 태그를 적은 메모
#
# 담지 않는 것: `.env`. **비밀이 백업 파일에 섞이면 백업을 옮기는 것 자체가 사고**가 된다.
# `.env` 는 비밀 관리 쪽에 따로 둔다.
#
# 쓰기:
#   ./scripts/backup.sh                    ./backups/<날짜> 에 담는다
#   ./scripts/backup.sh /mnt/nas/waggle    거기에 담는다

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
DB_FILE="$ROOT/infra/compose/docker-compose.db.yml"
ENV_FILE="$ROOT/infra/compose/.env"

STAMP="$(date +%Y%m%d-%H%M%S)"
DEST="${1:-$ROOT/backups}/$STAMP"

ATTACH_VOLUME="waggle_attachments"
PG_VOLUME="waggle_pgdata"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

command -v docker >/dev/null 2>&1 || die "docker 가 없습니다."
[ -f "$ENV_FILE" ] || die "infra/compose/.env 가 없습니다 — 아직 세팅되지 않은 서버입니다."

POSTGRES_USER="$(grep -E '^POSTGRES_USER=' "$ENV_FILE" | head -1 | cut -d= -f2- || true)"
POSTGRES_USER="${POSTGRES_USER:-waggle}"

mkdir -p "$DEST"

# ── ① DB ────────────────────────────────────────────────────────────────
say "① DB 를 담습니다 → $DEST/waggle.dump"
docker compose -f "$DB_FILE" --env-file "$ENV_FILE" exec -T postgres \
  pg_dump -U "$POSTGRES_USER" -d waggle -Fc > "$DEST/waggle.dump"

size_db="$(du -h "$DEST/waggle.dump" | cut -f1)"
echo "   $size_db"

# ── ② 첨부 ──────────────────────────────────────────────────────────────
if docker volume inspect "$ATTACH_VOLUME" >/dev/null 2>&1; then
  say "② 첨부 파일을 담습니다 → $DEST/attachments.tar.gz"
  # 볼륨을 읽기 전용으로 붙인 임시 컨테이너에서 tar 로 뜬다.
  docker run --rm -v "$ATTACH_VOLUME":/data:ro -w /data alpine \
    tar czf - . > "$DEST/attachments.tar.gz"
  echo "   $(du -h "$DEST/attachments.tar.gz" | cut -f1)"
else
  say "② 첨부 볼륨($ATTACH_VOLUME)이 없습니다 — 아직 첨부가 파일로 옮겨지기 전이거나 첨부가 없습니다."
  echo "   이 경우 첨부는 DB 안에 있으므로 ①에 함께 담겼습니다."
fi

# ── ③ 메모 ──────────────────────────────────────────────────────────────
{
  echo "waggle backup"
  echo "만든 시각: $(date -Iseconds)"
  echo "호스트: $(hostname)"
  echo "DB 볼륨: $PG_VOLUME"
  echo "첨부 볼륨: $ATTACH_VOLUME"
  echo
  echo "되돌리기: ./scripts/restore.sh $DEST"
  echo
  echo "담기지 않은 것: infra/compose/.env (비밀). 따로 보관하세요."
} > "$DEST/README.txt"

say "끝났습니다 → $DEST"
ls -la "$DEST"
cat <<'MSG'

  주의 — 백업은 «되돌려 본 적 있는 것»만 백업입니다.
  분기에 한 번은 빈 서버에 restore.sh 를 돌려 실제로 뜨는지 확인하세요.
MSG
