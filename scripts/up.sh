#!/usr/bin/env bash
#
# 스택을 띄운다 — 망 · DB · 앱 순서로.
#
# 왜 스크립트인가
# ───────────────
# README 에는 한 줄만 적혀 있었는데 실제로는 셋을 순서대로 해야 했다:
#   ① `docker network create waggle-net`  ② DB 스택  ③ 앱 스택
# 순서를 모르면 첫 명령이 「network waggle-net declared as external, but could not
# be found」로 죽는다. **도입을 검토하는 사람이 가장 먼저 치는 명령이 그것이었다.**
# 순서를 사람이 외우게 하지 않는다.
#
# 쓰기:
#   ./scripts/up.sh              사내 vLLM 을 보는 형상 (LLM 스텁 없음)
#   ./scripts/up.sh --stub       개발용 LLM 스텁을 함께 띄운다
#   ./scripts/up.sh --local      이 컴퓨터의 Ollama 를 보는 형상 (사내망 없이 전부 로컬)
#   ./scripts/up.sh --no-build   이미지를 다시 빌드하지 않는다 (망이 없을 때 — 빌드는 내려받기를 한다)
#   ./scripts/up.sh --seed       띄운 뒤 최초 1회 시드까지 (팀·계정·프로젝트)
#   ./scripts/up.sh --down       앱 스택만 내린다 (DB 는 그대로 둔다)
#
# 몇 번을 실행해도 같은 결과가 되게 썼다 — 이미 있는 망을 다시 만들지 않고,
# 이미 도는 컨테이너는 그대로 둔다.
#
# --local 은 형상을 «바꾸는» 것이다: 같은 스택 · 같은 DB 에서 AI 주소만 Ollama 로 돌린다.
# 옵션 없이 다시 실행하면 사내 vLLM 형상으로 돌아간다. 쓸 모델은 `.env` 의 LOCAL_LLM_MODEL 로 정한다.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
COMPOSE_DIR="$ROOT/infra/compose"
DB_FILE="$COMPOSE_DIR/docker-compose.db.yml"
APP_FILE="$COMPOSE_DIR/docker-compose.yml"
LOCAL_FILE="$COMPOSE_DIR/docker-compose.local.yml"
ENV_FILE="$COMPOSE_DIR/.env"
ENV_EXAMPLE="$COMPOSE_DIR/.env.example"
NETWORK="waggle-net"

STUB=0
LOCAL=0
BUILD=1
SEED=0
DOWN=0
for arg in "$@"; do
  case "$arg" in
    --stub) STUB=1 ;;
    --local) LOCAL=1 ;;
    --no-build) BUILD=0 ;;
    --seed) SEED=1 ;;
    --down) DOWN=1 ;;
    -h|--help) sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "모르는 옵션: $arg (--stub · --local · --no-build · --seed · --down)"; exit 2 ;;
  esac
done

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

command -v docker >/dev/null 2>&1 || die "docker 가 없습니다. Docker 를 먼저 설치하세요."
docker compose version >/dev/null 2>&1 || die "docker compose (v2) 가 필요합니다."

[ "$STUB" = "1" ] && [ "$LOCAL" = "1" ] && die "--stub 과 --local 은 함께 쓸 수 없습니다. AI 는 스텁이거나 Ollama 이거나 둘 중 하나입니다."

if [ "$DOWN" = "1" ]; then
  say "앱 스택을 내립니다 — DB 와 데이터는 그대로 둡니다."
  docker compose -f "$APP_FILE" down
  echo "DB 까지 내리려면: docker compose -f $DB_FILE down"
  echo "데이터까지 지우려면 볼륨을 지워야 합니다: docker volume rm waggle_pgdata  ← 되돌릴 수 없습니다"
  exit 0
fi

# ── 0. 설정 파일 ─────────────────────────────────────────────────────────
if [ ! -f "$ENV_FILE" ]; then
  say "설정 파일이 없어 예시를 복사합니다 → infra/compose/.env"
  cp "$ENV_EXAMPLE" "$ENV_FILE"
  die "$(cat <<'MSG'
값을 채운 뒤 다시 실행하세요. 반드시 채워야 하는 것 셋:

  POSTGRES_PASSWORD      DB 소유자 비밀번호
  WAGGLE_APP_PASSWORD    런타임 롤 비밀번호
  SESSION_SECRET         32자 이상 — 짧으면 서버가 기동을 거부합니다

  그리고 DATABASE_URL_OWNER · DATABASE_URL_APP 안의 <…> 자리에 위 비밀번호를 넣으세요.

  키 만들기:  openssl rand -hex 32
MSG
)"
fi

# 채우지 않고 실행하는 사고를 여기서 막는다 — 안 막으면 컨테이너가 뜬 뒤에
# 알 수 없는 이유로 죽고, 원인은 로그 깊은 곳의 zod 오류 한 줄이다.
missing=""
for key in POSTGRES_PASSWORD WAGGLE_APP_PASSWORD SESSION_SECRET; do
  value="$(grep -E "^${key}=" "$ENV_FILE" | head -1 | cut -d= -f2- || true)"
  [ -z "$value" ] && missing="$missing $key"
done
[ -n "$missing" ] && die "infra/compose/.env 에서 아직 비어 있습니다:$missing"

secret="$(grep -E '^SESSION_SECRET=' "$ENV_FILE" | head -1 | cut -d= -f2-)"
[ "${#secret}" -lt 32 ] && die "SESSION_SECRET 이 ${#secret}자입니다. 32자 이상이어야 서버가 뜹니다 — openssl rand -hex 32"

if grep -q '<POSTGRES_PASSWORD>\|<WAGGLE_APP_PASSWORD>' "$ENV_FILE"; then
  die "DATABASE_URL_OWNER · DATABASE_URL_APP 안의 <…> 자리를 실제 비밀번호로 바꿔 주세요."
fi

# ── 로컬 모델 (--local) ──────────────────────────────────────────────────
#
# 스택을 띄우기 «전에» 본다(Ollama · 모델 · 창을 박은 별칭) — 하는 일은 `local-llm.sh` 머리말에 있다.
if [ "$LOCAL" = "1" ]; then
  bash "$HERE/local-llm.sh" prepare
fi

# ── 1. 망 ────────────────────────────────────────────────────────────────
if docker network inspect "$NETWORK" >/dev/null 2>&1; then
  say "① 망 $NETWORK — 이미 있습니다."
else
  say "① 망 $NETWORK 을 만듭니다."
  docker network create "$NETWORK" >/dev/null
fi

# ── 2. DB 스택 ───────────────────────────────────────────────────────────
say "② DB 스택을 띄웁니다 (앱과 수명이 다릅니다 — 앱을 다시 배포해도 여기는 그대로)."
docker compose -f "$DB_FILE" --env-file "$ENV_FILE" up -d

printf '   DB 가 준비되기를 기다립니다'
for _ in $(seq 1 60); do
  if docker compose -f "$DB_FILE" --env-file "$ENV_FILE" ps --format '{{.Health}}' 2>/dev/null | grep -q healthy; then
    printf ' — 준비됨\n'; break
  fi
  printf '.'; sleep 2
done

# ── 3. 앱 스택 ───────────────────────────────────────────────────────────
say "③ 앱 스택을 띄웁니다 (migrate → api → worker 순서가 강제됩니다)."
COMPOSE=(docker compose -f "$APP_FILE")
if [ "$LOCAL" = "1" ]; then
  echo "   AI 는 이 컴퓨터의 Ollama 를 봅니다 — 사내 vLLM 형상으로 돌아가려면 --local 을 빼고 다시 실행하세요."
  COMPOSE+=(-f "$LOCAL_FILE")
fi
if [ "$STUB" = "1" ]; then
  echo "   개발용 LLM 스텁을 함께 띄웁니다 — 사내 vLLM 형상이면 --stub 를 빼세요."
  COMPOSE+=(--profile stub)
fi
UP=(up -d)
if [ "$BUILD" = "1" ]; then
  UP+=(--build)
else
  # 빌드는 기반 이미지 · npm · apt 를 내려받는다 — 망이 없거나 느린 곳에서는 여기서 멈춘다.
  echo "   이미지를 다시 빌드하지 않습니다 — 소스를 고쳤다면 반영되지 않습니다."
  UP+=(--no-build)
fi
"${COMPOSE[@]}" "${UP[@]}"

# ── 4. 확인 ──────────────────────────────────────────────────────────────
API_PORT="$(grep -E '^API_PORT=' "$ENV_FILE" | head -1 | cut -d= -f2- || true)"
API_PORT="${API_PORT:-3000}"

printf '\n   API 가 healthy 가 되기를 기다립니다'
ok=0
for _ in $(seq 1 60); do
  if curl -fsS "http://localhost:${API_PORT}/api/health" >/dev/null 2>&1; then ok=1; printf ' — 응답합니다\n'; break; fi
  printf '.'; sleep 2
done
[ "$ok" = "0" ] && die "$(printf 'API 가 응답하지 않습니다.\n로그를 보세요: docker compose -f %s logs api --tail 50' "$APP_FILE")"

# 호스트에서 Ollama 가 보이는 것과 «컨테이너에서» 보이는 것은 다른 일이다 — 서버가 부르는 자리에서 한 번 본다.
if [ "$LOCAL" = "1" ]; then
  bash "$HERE/local-llm.sh" verify
fi

# ── 5. 시드 ──────────────────────────────────────────────────────────────
if [ "$SEED" = "1" ]; then
  say "④ 최초 1회 시드 — 팀·계정·프로젝트를 발급합니다."
  echo "   운영이면 비밀번호를 주입하세요: SEED_PASSWORD=… ./scripts/up.sh --seed"
  docker compose -f "$APP_FILE" --env-file "$ENV_FILE" run --rm \
    ${SEED_PASSWORD:+-e SEED_PASSWORD="$SEED_PASSWORD"} \
    migrate npx prisma db seed
fi

say "떴습니다."
cat <<MSG
  API        http://localhost:${API_PORT}/api/health
  화면(개발)  pnpm dev  →  http://localhost:5273
  데스크탑    pnpm dev:desktop

  아직 계정이 없으면:  ./scripts/up.sh --seed
  내릴 때:            ./scripts/up.sh --down
MSG
