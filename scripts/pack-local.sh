#!/usr/bin/env bash
#
# 남에게 줄 **로컬 설치 묶음**을 만든다 — 받는 사람은 저장소 없이 `bash setup.sh` 한 줄로 설치한다.
#
# 왜 있나
# ───────
# 로컬 모델 형상(`local:up`)은 저장소에서 빌드해 띄우는 길뿐이었다. 그 길로는 남에게 주려면 저장소를 통째로
# 줘야 하고, 쌓아 둔 팀 문서는 따라가지 않는다. 여기서는 셋을 한 폴더에 모은다:
#   ① 서버 — `pack-deploy.sh` 가 만드는 설치기 그대로(컴파일된 JS · 설정 · 계정 도구)
#   ② 로컬 모델 형상 — 쓸 모델과 창(`local.env`) · 준비 스크립트(`local-llm.sh`)
#   ③ 내용 — 팀 문서와 팀 컨벤션(`docs-export.mjs`) · 함께 쓸 도구 폴더 · 데스크탑 앱
#
# 나가지 않는 것: 소스 저장소 · `.env` · 개인 문서 · 세션 · 이슈 · 계정 · 감사 기록.
# DB 를 통째로 옮기는 것은 `backup.sh` · `restore.sh` 다(그건 «나의 것을 옮기는» 길이고, 이것은 «남에게 주는» 길이다).
#
# **`--with-db` 는 그 선을 넘는다** — 지금 DB 를 통째로 담는다(계정과 비밀번호 · 이슈 · 세션 · 개인 문서 · 감사 기록 · 첨부).
# 받는 쪽의 **빈 설치**에 그대로 들어간다(`setup.sh` — 이미 쓰던 설치는 덮지 않는다). 그래도 빼는 것:
# 로그인 세션 · 개인 접근 토큰 · 앱 연결과 명령 줄(이 컴퓨터에서만 뜻이 있는 자격과 상태다. 해시뿐이어도 남에게 주지 않는다).
# ⚠ 봉투에 든 값(MCP 헤더 · 저장소 토큰 · 채팅방 주소 · 개인 모델 키)은 `SESSION_SECRET` 로 잠겨 있어 받는 쪽에서 열리지 않는다 —
#   그런 줄이 있으면 담기 전에 몇 줄인지 말한다(받는 쪽에서 다시 등록해야 한다).
#
# 쓰기:
#   WAGGLE_PASSWORD=… ./scripts/pack-local.sh [옵션]
#     --api URL          문서를 꺼낼 서버 (기본 http://localhost:${API_PORT} — `.env` 의 값)
#     --login ID         꺼낼 때 쓸 계정 (기본 lead). 비밀번호는 WAGGLE_PASSWORD 로만 받는다
#     --no-content       문서와 컨벤션을 담지 않는다
#     --tools DIR        함께 줄 도구 폴더 (여러 번 줄 수 있다 — 폴더째 `tools/<이름>` 으로 들어간다)
#     --desktop          데스크탑 앱을 패키징해 담는다 (지금 컴퓨터의 OS · CPU 용)
#     --port N           받는 쪽 서버 포트 — 서버가 그 포트로 서고 앱이 그 주소를 본다 (기본 3000)
#     --skip-server      서버 설치기를 다시 만들지 않는다 (dist-deploy/waggle-install.sh 를 그대로 쓴다)
#     --with-db          지금 DB 와 첨부를 통째로 담는다 (계정 · 이슈 · 세션까지 — 위 «선을 넘는다»)
#     --db-only          이미 만든 묶음에 DB 만 (다시) 담는다. 서버 · 앱 · 문서 · 도구는 그대로 둔다
#
# 결과: dist-deploy/waggle-local/  (폴더째로 준다)

set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE="infra/compose/.env"
OUT="dist-deploy/waggle-local"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }
setting() {
  local key="$1" fallback="${2:-}" value=""
  if [ -n "${!key:-}" ]; then printf '%s' "${!key}"; return; fi
  [ -f "$ENV_FILE" ] && value="$(grep -E "^${key}=" "$ENV_FILE" | head -1 | cut -d= -f2- || true)"
  printf '%s' "${value:-$fallback}"
}

API="" LOGIN="lead" CONTENT=1 DESKTOP=0 PORT=3000 SERVER=1 WITH_DB=0 DB_ONLY=0
TOOLS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --api) API="${2:?--api 뒤에 주소가 필요합니다}"; shift 2 ;;
    --login) LOGIN="${2:?--login 뒤에 계정이 필요합니다}"; shift 2 ;;
    --no-content) CONTENT=0; shift ;;
    --tools) [ -d "${2:-}" ] || die "--tools 뒤에는 폴더가 와야 합니다: ${2:-}"; TOOLS+=("$2"); shift 2 ;;
    --desktop) DESKTOP=1; shift ;;
    --port) PORT="${2:?--port 뒤에 번호가 필요합니다}"; shift 2 ;;
    --skip-server) SERVER=0; shift ;;
    --with-db) WITH_DB=1; shift ;;
    --db-only) WITH_DB=1; DB_ONLY=1; shift ;;
    -h|--help) sed -n '2,34p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "모르는 옵션: $1 (--help)" ;;
  esac
done

# ── DB 통째로 (--with-db · --db-only) ─────────────────────────────────
#
# `backup.sh` 와 같은 것을 담되(pg_dump 커스텀 형식 + 첨부 볼륨), 이 컴퓨터에서만 뜻이 있는 줄은 **자료만** 뺀다
# (테이블은 그대로 간다 — 받는 쪽에서 빈 테이블로 선다).
DB_FILE="infra/compose/docker-compose.db.yml"
DB_SKIP_DATA=(auth_session access_token broker_connection broker_command)
psql_db() { docker compose -f "$DB_FILE" exec -T postgres psql -U "$PGUSER" -d waggle -At "$@"; }
pack_db() {
  local skip=() table sealed dumped users
  PGUSER="$(setting POSTGRES_USER waggle)"
  command -v docker >/dev/null 2>&1 || die "docker 가 없습니다."
  docker compose -f "$DB_FILE" ps --format '{{.Health}}' 2>/dev/null | grep -q healthy \
    || die "DB 가 떠 있지 않습니다. 먼저 띄우세요(scripts/local-desktop.sh --server)."

  say "DB 를 통째로 담습니다 → $OUT/db"
  rm -rf "$OUT/db"
  mkdir -p "$OUT/db"

  # 봉투에 든 값은 받는 쪽에서 열리지 않는다(열쇠가 그쪽 `SESSION_SECRET` 이다). 조용히 넘기지 않는다.
  sealed="$(psql_db -c "
    select 'MCP 서버 ' || count(*) from mcp_server where secrets is not null having count(*) > 0
    union all select '코드 저장소 연결 ' || count(*) from repo_connection having count(*) > 0
    union all select '채팅방 ' || count(*) from messenger_channel having count(*) > 0
    union all select '오류 추적 ' || count(*) from error_source having count(*) > 0
    union all select '개인 모델 키 ' || count(*) from app_user where llm_api_key is not null having count(*) > 0" | tr '\n' ',' | sed 's/,$//; s/,/, /g')"
  if [ -n "$sealed" ]; then
    echo "   ⚠ 받는 쪽에서 열리지 않는 값이 있습니다: $sealed"
    echo "     줄은 그대로 가지만 받는 쪽에서 다시 등록해야 합니다."
  fi

  for table in "${DB_SKIP_DATA[@]}"; do skip+=(--exclude-table-data="public.$table"); done
  docker compose -f "$DB_FILE" exec -T postgres pg_dump -U "$PGUSER" -d waggle -Fc "${skip[@]}" > "$OUT/db/waggle.dump"
  # 덤프가 읽히는지 그 자리에서 본다 — 끊긴 덤프는 받는 쪽에서야 드러난다.
  dumped="$(docker compose -f "$DB_FILE" exec -T postgres pg_restore -l < "$OUT/db/waggle.dump" | grep -c 'TABLE DATA' || true)"
  [ "${dumped:-0}" -gt 10 ] || die "덤프가 이상합니다(자료가 든 테이블 ${dumped:-0}개). 다시 실행하세요."
  echo "   waggle.dump ($(du -h "$OUT/db/waggle.dump" | cut -f1), 자료가 든 테이블 ${dumped}개)"

  if docker volume inspect waggle_attachments >/dev/null 2>&1; then
    docker run --rm -v waggle_attachments:/data:ro -w /data node:24-alpine tar czf - . > "$OUT/db/attachments.tar.gz"
    echo "   attachments.tar.gz ($(du -h "$OUT/db/attachments.tar.gz" | cut -f1))"
  fi

  users="$(psql_db -c "select login_id || '(' || role || ')' from app_user where active order by created_at" | tr '\n' ' ')"
  {
    echo "waggle db (통째로)"
    echo "만든 시각: $(date '+%Y-%m-%d %H:%M:%S %z')"
    echo "계정: $users"
    echo "마지막 마이그레이션: $(psql_db -c "select max(migration_name) from _prisma_migrations")"
    echo "자료를 뺀 테이블: ${DB_SKIP_DATA[*]}"
    [ -n "$sealed" ] && echo "받는 쪽에서 열리지 않는 값: $sealed"
    echo
    echo "비밀번호는 묶음을 만든 컴퓨터의 것 그대로다. 받은 뒤 바꾸려면 set-password.sh."
  } > "$OUT/db/README.txt"
  echo "   계정: $users"
}

if [ "$DB_ONLY" = "1" ]; then
  [ -f "$OUT/waggle-install.sh" ] || die "$OUT 에 묶음이 없습니다. --db-only 는 이미 만든 묶음에 DB 만 다시 담습니다. 처음이면 --with-db 로 만드세요."
  pack_db
  # 받는 쪽에서 DB 를 넣는 것은 setup.sh 다 — 옛 묶음의 것은 그 길을 모른다.
  install -m 0755 infra/bundle/setup.sh "$OUT/setup.sh"
  # 포트는 이미 만든 묶음의 것을 따른다 — 앱이 그 주소를 박고 있다.
  PORT="$(grep -E '^API_PORT=' "$OUT/local.env" 2>/dev/null | head -1 | cut -d= -f2)"; PORT="${PORT:-3000}"
  sed "s/__PORT__/$PORT/g" infra/bundle/README.md > "$OUT/README.md"
  say "DB 를 다시 담았습니다: $OUT ($(du -sh "$OUT" | cut -f1))"
  ls "$OUT" | sed 's/^/   /'
  exit 0
fi

case "$PORT" in ''|*[!0-9]*) die "--port 뒤에는 숫자가 와야 합니다: $PORT" ;; esac
MODEL="$(setting LOCAL_LLM_MODEL)"
[ -n "$MODEL" ] || die "쓸 모델이 정해져 있지 않습니다. $ENV_FILE 의 LOCAL_LLM_MODEL 을 채우거나 LOCAL_LLM_MODEL=<모델> 을 앞에 붙이세요."
if [ "$CONTENT" = "1" ] && [ -z "${WAGGLE_PASSWORD:-}" ]; then
  die "문서를 꺼내려면 $LOGIN 계정의 비밀번호가 필요합니다: WAGGLE_PASSWORD=… ./scripts/pack-local.sh  (문서 없이 만들려면 --no-content)"
fi

# ── ① 서버 ────────────────────────────────────────────────────────────
if [ "$SERVER" = "1" ]; then
  say "① 서버 설치기를 만듭니다 (pack-deploy.sh)"
  ./scripts/pack-deploy.sh
fi
[ -f dist-deploy/waggle-install.sh ] || die "dist-deploy/waggle-install.sh 가 없습니다. --skip-server 없이 다시 실행하세요."

rm -rf "$OUT"
mkdir -p "$OUT"
cp dist-deploy/waggle-install.sh "$OUT/waggle-install.sh"
install -m 0755 infra/bundle/setup.sh "$OUT/setup.sh"
install -m 0755 scripts/local-llm.sh "$OUT/local-llm.sh"
install -m 0644 infra/bundle/content-import.mjs "$OUT/content-import.mjs"
# README 의 포트 자리는 이 묶음의 포트로 채운다(앱이 박고 있는 주소와 같아야 한다).
sed "s/__PORT__/$PORT/g" infra/bundle/README.md > "$OUT/README.md"

# ── ② 로컬 모델 형상 ──────────────────────────────────────────────────
#
# 지금 이 컴퓨터에서 쓰는 값을 그대로 준다 — 모델과 창은 짝이라(별칭에 창을 박는다) 한쪽만 주지 않는다.
say "② 로컬 모델 설정을 담습니다: $MODEL"
{
  echo "# 묶음을 만든 컴퓨터에서 쓰던 값. 받는 쪽 compose/.env 의 빈 칸에만 적힌다(setup.sh)."
  for key in LOCAL_LLM_MODEL LOCAL_LLM_MODEL_CODE LOCAL_LLM_MODEL_TEXT LOCAL_LLM_CONTEXT LOCAL_LLM_MAX_TOKENS LOCAL_LLM_REASONING_TEXT LOCAL_LLM_REASONING_CODE; do
    value="$(setting "$key")"
    [ -n "$value" ] && echo "${key}=${value}"
  done
  # 서버가 뜰 포트. 함께 가는 앱이 이 주소를 박고 있어, 받는 쪽 설치도 같은 포트로 선다(setup.sh).
  echo "API_PORT=${PORT}"
} > "$OUT/local.env"
sed 's/^/   /' "$OUT/local.env" | grep -v '^   #'

# ── ③ 내용 ────────────────────────────────────────────────────────────
if [ "$CONTENT" = "1" ]; then
  [ -n "$API" ] || API="http://localhost:$(setting API_PORT 3000)"
  say "③ 팀 문서와 팀 컨벤션을 꺼냅니다: $API"
  mkdir -p "$OUT/content"
  node scripts/docs-export.mjs --api "$API" --login "$LOGIN" --out "$OUT/content/waggle-content.json" | sed 's/^/   /'
fi

if [ "${#TOOLS[@]}" -gt 0 ]; then
  say "도구 폴더를 담습니다"
  mkdir -p "$OUT/tools"
  for dir in "${TOOLS[@]}"; do
    name="$(basename "$dir")"
    cp -R "$dir" "$OUT/tools/$name"
    echo "   tools/$name ($(find "$OUT/tools/$name" -type f | wc -l | tr -d ' ')개 파일)"
  done
fi

if [ "$DESKTOP" = "1" ]; then
  say "데스크탑 앱을 패키징합니다 (서버 주소 http://localhost:$PORT)"
  # `apps/desktop/release` 에 짓지 않는다 — 거기 앱은 이 컴퓨터에서 쓰는 것이다(`local-desktop.sh --app` · 다른 포트를 본다).
  # 전에는 거기에 지어서, 열려 있는 앱의 파일을 받는 쪽 포트의 빌드로 덮었다. 묶음용은 따로 짓는다.
  PACK_RELEASE="$PWD/dist-deploy/.desktop-release"
  rm -rf "$PACK_RELEASE"
  pnpm ensure:electron >/dev/null
  ( cd apps/desktop \
      && WAGGLE_SERVER_URL="http://localhost:$PORT" pnpm exec electron-vite build >/dev/null \
      && pnpm exec electron-builder --dir -c.directories.output="$PACK_RELEASE" >/dev/null )
  app="$(find "$PACK_RELEASE" -maxdepth 2 -name 'Waggle.app' -type d | head -1)"
  [ -n "$app" ] || die "패키징한 앱을 찾지 못했습니다($PACK_RELEASE). macOS 가 아니면 그 폴더의 결과를 손으로 담으세요."
  mkdir -p "$OUT/desktop"
  # `cp -R` 은 앱 묶음 안의 심볼릭 링크와 확장 속성을 깨뜨린다 — ditto 가 그대로 옮긴다.
  ditto "$app" "$OUT/desktop/Waggle.app"
  echo "   desktop/Waggle.app ($(du -sh "$OUT/desktop/Waggle.app" | cut -f1))"
fi

[ "$WITH_DB" = "1" ] && pack_db

say "만들었습니다: $OUT ($(du -sh "$OUT" | cut -f1))"
ls "$OUT" | sed 's/^/   /'
cat <<MSG

  이 폴더를 통째로 줍니다. 받는 사람은 그 안에서:  bash setup.sh
  모델($MODEL)은 들어 있지 않습니다 — 받는 쪽에서 받습니다(망이 없으면 Ollama 의 모델 폴더를 따로 옮깁니다).
MSG
