#!/usr/bin/env bash
#
# 데스크탑 앱으로 Waggle 을 쓴다. AI 는 이 컴퓨터의 Ollama(로컬 모델)가 답한다.
#
# 왜 스크립트인가
# ───────────────
# 하루를 시작할 때 할 일이 다섯이다: Docker 켜기 · Ollama 켜기 · 창을 박은 별칭 확인 · 서버를 로컬 모델 형상으로 ·
# 앱 열기. 하나라도 빠지면 증상이 원인을 가리키지 않는다(Ollama 가 꺼져 있으면 화면은 멀쩡하고 첫 턴만 죽는다,
# 앱을 옛 주소로 패키징했으면 「서버에 연결할 수 없습니다」 만 뜬다). 순서를 사람이 외우게 하지 않는다.
# 서버를 띄우는 일 자체는 `local-llm.sh up`(= pnpm local:up)이 하고, 이 스크립트는 그 앞뒤(켜기 · 망과 DB · 앱 · 점검)만 맡는다.
#
# 쓰기:
#   scripts/local-desktop.sh              Docker · Ollama 확인 → 서버(로컬 모델 형상) → 데스크탑 앱(개발 모드)
#   scripts/local-desktop.sh --app        개발 모드 대신 패키징한 Waggle.app 을 연다(주소가 다르면 다시 만든다)
#   scripts/local-desktop.sh --build      서버 이미지를 다시 빌드한다(처음 · 소스를 고쳤을 때 · 브랜치를 바꿨을 때)
#   scripts/local-desktop.sh --server     서버만 띄운다(앱은 열지 않는다)
#   scripts/local-desktop.sh status       지금 무엇이 되고 무엇이 안 되는지 본다(아무것도 바꾸지 않는다)
#   scripts/local-desktop.sh stop         앱 스택을 내리고 모델을 메모리에서 내린다(DB · 데이터 · 받은 모델은 그대로)
#
# 쓸 모델은 `infra/compose/.env` 의 LOCAL_LLM_MODEL. 상황별 대처는 `docs-v3/LOCAL-DESKTOP.md`.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
COMPOSE_DIR="$ROOT/infra/compose"
APP_FILE="$COMPOSE_DIR/docker-compose.yml"
DB_FILE="$COMPOSE_DIR/docker-compose.db.yml"
LOCAL_FILE="$COMPOSE_DIR/docker-compose.local.yml"
ENV_FILE="$COMPOSE_DIR/.env"
RELEASE_DIR="$ROOT/apps/desktop/release"
# 패키징할 때 박은 서버 주소를 적어 두는 자리. 앱 안을 열어 보지 않고도 «이 앱이 어디를 보는지» 안다.
APP_STAMP="$RELEASE_DIR/.waggle-server-url"
DEV_PORT=5274

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

# 설정 하나 읽기. 셸 환경이 먼저, 다음이 `.env`, 없으면 기본값(`local-llm.sh` 와 같은 순서 · 같은 기본값).
setting() {
  local key="$1" fallback="${2:-}" value=""
  if [ -n "${!key:-}" ]; then printf '%s' "${!key}"; return; fi
  if [ -f "$ENV_FILE" ]; then
    value="$(grep -E "^${key}=" "$ENV_FILE" | head -1 | cut -d= -f2- || true)"
  fi
  printf '%s' "${value:-$fallback}"
}

API_PORT="$(setting API_PORT 3000)"
API_URL="http://localhost:$API_PORT"
OLLAMA="$(setting LOCAL_OLLAMA_API http://127.0.0.1:11434)"; OLLAMA="${OLLAMA%/}"

docker_up() { docker info >/dev/null 2>&1; }
ollama_up() { curl -fsS -m 3 "$OLLAMA/api/version" >/dev/null 2>&1; }
listening() { lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

# 기다리기. 조건 함수 이름 · 최대 초 · 무엇을 기다리는지.
wait_for() {
  local check="$1" seconds="$2" what="$3" i
  printf '   %s' "$what"
  for i in $(seq 1 "$seconds"); do
    if "$check"; then printf ': 됐습니다\n'; return 0; fi
    [ $((i % 3)) -eq 0 ] && printf '.'
    sleep 1
  done
  printf '\n'
  return 1
}

# ── 켜기: Docker · Ollama ───────────────────────────────────────────────

ensure_docker() {
  command -v docker >/dev/null 2>&1 || die "docker 가 없습니다. Docker Desktop 을 설치하세요 (https://www.docker.com/products/docker-desktop)."
  docker_up && return 0
  say "Docker 가 꺼져 있어 켭니다."
  if [ "$(uname)" = "Darwin" ] && [ -d /Applications/Docker.app ]; then
    open -a Docker || true
  fi
  wait_for docker_up 120 "Docker 가 뜨기를 기다립니다" \
    || die "Docker 가 2분 안에 뜨지 않았습니다. Docker Desktop 을 직접 켜고, 고래 아이콘이 멈춘 뒤 다시 실행하세요."
}

ensure_ollama() {
  ollama_up && return 0
  say "Ollama 가 꺼져 있어 켭니다 ($OLLAMA)."
  if [ "$(uname)" = "Darwin" ] && [ -d /Applications/Ollama.app ]; then
    open -a Ollama || true
  elif command -v ollama >/dev/null 2>&1; then
    # 앱이 없는 설치(명령줄만)면 직접 띄운다. 로그는 남겨 둔다. 무엇이 안 됐는지 볼 자리가 있어야 한다.
    nohup ollama serve >"${TMPDIR:-/tmp}/waggle-ollama.log" 2>&1 &
  else
    die "Ollama 가 없습니다. https://ollama.com 에서 설치하고 켠 뒤 다시 실행하세요."
  fi
  wait_for ollama_up 45 "Ollama 가 뜨기를 기다립니다" \
    || die "Ollama 가 응답하지 않습니다($OLLAMA). 메뉴 막대의 Ollama 아이콘을 확인하거나 터미널에서 ollama serve 를 실행해 보세요."
}

# ── 서버 ────────────────────────────────────────────────────────────────

images_ready() {
  local svc
  for svc in migrate api worker sandbox workspace; do
    docker image inspect "waggle-$svc:latest" >/dev/null 2>&1 || return 1
  done
}

db_healthy() {
  docker compose -f "$DB_FILE" ps --format '{{.Health}}' 2>/dev/null | grep -q healthy
}
api_healthy() {
  local health
  health="$(curl -fsS -m 3 "$API_URL/api/health" 2>/dev/null || true)"
  case "$health" in *'"db":"ok"'*) return 0 ;; *) return 1 ;; esac
}

# `up.sh --local` 을 부르지 않는다. 그것은 운영 형상의 문이라 `.env` 에 비밀번호 셋이 없으면 막는데,
# 개발 컴퓨터는 compose 의 개발용 기본값으로 돈다(그 셋을 비워 둔다). 그래서 망과 DB 만 여기서 챙기고,
# 별칭 · 앱 스택 · 컨테이너에서 모델이 보이는지는 `local-llm.sh up`(= pnpm local:up)에 맡긴다.
start_server() {
  local args=()
  if [ "$BUILD" = "0" ]; then
    if images_ready; then
      args+=(--no-build)
    else
      echo "   서버 이미지가 아직 없어 빌드합니다(처음 한 번은 몇 분 걸리고, 인터넷이 필요합니다)."
    fi
  fi

  say "망과 DB 를 확인합니다 (앱과 수명이 달라 이미 떠 있으면 그대로 둡니다)."
  docker network inspect waggle-net >/dev/null 2>&1 || docker network create waggle-net >/dev/null
  if db_healthy; then
    echo "   DB: 떠 있습니다"
  else
    docker compose -f "$DB_FILE" up -d
    wait_for db_healthy 120 "DB 가 준비되기를 기다립니다" \
      || die "DB 가 2분 안에 준비되지 않았습니다: docker compose -f infra/compose/docker-compose.db.yml logs postgres --tail 50"
  fi

  bash "$HERE/local-llm.sh" up ${args[@]+"${args[@]}"}

  wait_for api_healthy 120 "API($API_URL)가 응답하기를 기다립니다" \
    || die "API 가 응답하지 않습니다($API_URL): docker compose -f infra/compose/docker-compose.yml logs api --tail 80"
}

# ── 데스크탑 앱 ─────────────────────────────────────────────────────────

find_app() { find "$RELEASE_DIR" -maxdepth 2 -name 'Waggle.app' -type d 2>/dev/null | head -1; }

# 앱은 한 번에 하나만 뜬다(`requestSingleInstanceLock` — 패키징한 앱과 개발 모드가 같은 잠금을 쓴다).
# 하나가 떠 있으면 다른 하나는 「이미 실행 중인 창이 있어」 를 남기고 바로 꺼진다. 개발 모드는 화면 서버까지 함께 내려간다.
packaged_running() { pgrep -f 'Waggle\.app/Contents/MacOS/Waggle' >/dev/null 2>&1; }

# 서버를 띄우기 «전에» 본다. 다 띄운 뒤 마지막에 앱만 안 뜨면 무엇이 문제인지 알기 어렵다.
check_app_conflict() {
  case "$MODE" in
    dev)
      [ -d "$ROOT/node_modules" ] || die "의존성이 없습니다. 저장소 폴더에서 pnpm install 을 먼저 실행하세요."
      packaged_running && die "패키징한 Waggle 앱이 떠 있습니다. 앱은 한 번에 하나만 떠서 개발 모드 창은 뜨지 않습니다.
그 앱을 그대로 쓰거나(scripts/local-desktop.sh --server 로 서버만 챙기면 됩니다), 앱을 종료(⌘Q)한 뒤 다시 실행하세요."
      ;;
    app)
      [ "$(uname)" = "Darwin" ] || die "--app 은 macOS 에서만 씁니다. 다른 OS 는 개발 모드(옵션 없이)로 여세요."
      listening "$DEV_PORT" && die "데스크탑 개발 모드가 떠 있습니다(포트 $DEV_PORT). 앱은 한 번에 하나만 떠서 패키징한 앱은 그 창을 앞으로 가져오고 꺼집니다.
개발 모드 창을 쓰거나, 그 터미널에서 Ctrl+C 로 끈 뒤 다시 실행하세요."
      ;;
  esac
  return 0
}

open_packaged_app() {
  local app built=""
  app="$(find_app)"
  [ -f "$APP_STAMP" ] && built="$(cat "$APP_STAMP")"
  if [ -z "$app" ] || [ "$built" != "$API_URL" ]; then
    if [ -z "$app" ]; then
      say "패키징한 앱이 없어 만듭니다 (서버 주소 $API_URL)."
    else
      say "앱이 보는 주소(${built:-모름})가 지금 서버($API_URL)와 달라 다시 만듭니다."
    fi
    # 앱은 서버 주소를 빌드할 때 박는다(A-18). 포트를 바꾸면 앱도 다시 만들어야 한다.
    ( cd "$ROOT" && WAGGLE_SERVER_URL="$API_URL" pnpm package:desktop ) \
      || die "앱을 만들지 못했습니다. 위 오류를 보세요. 개발 모드(옵션 없이)는 패키징 없이 뜹니다."
    printf '%s' "$API_URL" > "$APP_STAMP"
    app="$(find_app)"
    [ -n "$app" ] || die "패키징은 끝났는데 Waggle.app 을 찾지 못했습니다: $RELEASE_DIR"
  fi
  say "앱을 엽니다: $app"
  open "$app"
}

open_dev_app() {
  if listening "$DEV_PORT"; then
    say "데스크탑 개발 모드가 이미 떠 있습니다(포트 $DEV_PORT). 그 창을 쓰세요."
    echo "   창이 안 보이면 그 터미널에서 Ctrl+C 로 끄고 다시 실행하세요."
    return 0
  fi
  say "데스크탑 앱을 개발 모드로 엽니다. 이 터미널을 닫으면 앱도 닫힙니다(끌 때는 Ctrl+C)."
  cd "$ROOT"
  exec pnpm dev:desktop
}

# ── 점검 ────────────────────────────────────────────────────────────────
#
# 무엇이 안 되는지와 그때 할 일을 같이 말한다. 아무것도 바꾸지 않는다.

FAILS=0
WARNS=0
pass() { printf '  \033[32m✓\033[0m %s\n' "$1"; }
fail() { printf '  \033[31m✗\033[0m %s\n      → %s\n' "$1" "$2"; FAILS=$((FAILS + 1)); }
warn() { printf '  \033[33m!\033[0m %s\n      → %s\n' "$1" "$2"; WARNS=$((WARNS + 1)); }

# `docker compose ps` 에서 서비스 하나의 상태(running · healthy 등)를 한 줄로.
service_state() {
  local file="$1" svc="$2"
  docker compose -f "$file" ps -a --format '{{.Service}} {{.State}} {{.Health}}' 2>/dev/null \
    | awk -v s="$svc" '$1 == s { print $2 ($3 ? " " $3 : "") }' | head -1
}

status() {
  local model code_from text_from context alias shown ctx loaded others tags seen="" m swap svc state env_line want_code health t0 t1 reply
  model="$(setting LOCAL_LLM_MODEL)"
  code_from="$(setting LOCAL_LLM_MODEL_CODE "$model")"
  text_from="$(setting LOCAL_LLM_MODEL_TEXT "$model")"
  context="$(setting LOCAL_LLM_CONTEXT 32768)"

  say "설정"
  if [ -f "$ENV_FILE" ]; then pass "infra/compose/.env 있음 (API 포트 $API_PORT)"
  else fail "infra/compose/.env 가 없습니다" "./scripts/up.sh 를 한 번 실행하면 예시를 복사해 줍니다. 값을 채운 뒤 다시 실행하세요."; fi
  if [ -n "$model" ]; then pass "쓸 모델: $model (코드 짓기 $code_from · 글 만들기 $text_from · 창 $context)"
  else fail "LOCAL_LLM_MODEL 이 비어 있습니다" "infra/compose/.env 에 LOCAL_LLM_MODEL=qwen3.6:latest 처럼 한 줄을 넣으세요."; fi

  say "Docker"
  if docker_up; then pass "Docker 가 켜져 있습니다"
  else fail "Docker 가 꺼져 있습니다" "Docker Desktop 을 켜거나 scripts/local-desktop.sh 를 실행하세요(켜 줍니다)."; fi

  say "Ollama"
  if ollama_up; then
    pass "Ollama 가 응답합니다 ($OLLAMA, $(curl -fsS -m 3 "$OLLAMA/api/version" | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' || echo '?'))"
    # 답을 변수에 받아 놓고 본다. `curl | grep -q` 는 grep 이 먼저 끝나며 curl 을 끊고, pipefail 이 그걸 «없음» 으로 읽는다.
    tags="$(curl -fsS -m 5 "$OLLAMA/api/tags" 2>/dev/null || true)"
    for m in $code_from $text_from; do
      [ -n "$m" ] || continue
      [ "$m" = "${seen:-}" ] && continue   # 두 용도가 같은 모델이면 한 번만
      seen="$m"
      case "$tags" in
        *"\"name\":\"$m\""*) pass "모델 $m 을 받아 두었습니다" ;;
        *) fail "모델 $m 이 없습니다" "망이 닿는 곳에서 ollama pull $m" ;;
      esac
    done
    for alias in waggle-code waggle-text; do
      shown="$(curl -sS -m 10 "$OLLAMA/api/show" -d "{\"model\":\"$alias\"}" 2>/dev/null || true)"
      ctx="$(printf '%s' "$shown" | grep -oE 'num_ctx +[0-9]+' | grep -oE '[0-9]+' | head -1 || true)"
      if [ -z "$ctx" ]; then
        fail "별칭 $alias 이 없습니다" "scripts/local-llm.sh prepare (scripts/local-desktop.sh 를 실행해도 만듭니다)"
      elif [ "$ctx" != "$context" ]; then
        fail "별칭 $alias 의 창($ctx)이 설정($context)과 다릅니다" "scripts/local-llm.sh prepare 후 scripts/local-desktop.sh 로 다시 띄우세요. 한쪽만 손으로 고치면 프롬프트 앞이 잘립니다."
      else
        pass "별칭 $alias: 창 $ctx"
      fi
    done
    loaded="$(curl -fsS -m 5 "$OLLAMA/api/ps" 2>/dev/null | grep -oE '"name":"[^"]+"' | cut -d'"' -f4 | tr '\n' ' ' || true)"
    others=""
    for m in $loaded; do
      case "$m" in waggle-code|waggle-code:*|waggle-text|waggle-text:*) ;; *) others="$others $m" ;; esac
    done
    if [ -z "$loaded" ]; then
      pass "메모리에 올라온 모델 없음 (첫 요청 때 올라옵니다. 10~30초 걸립니다)"
    elif [ -n "$others" ]; then
      warn "Waggle 이 쓰지 않는 모델이 메모리에 함께 올라와 있습니다:$others" "메모리가 모자라면 스왑이 차서 5~7배 느려집니다. ollama stop <모델> 로 내리세요."
    else
      pass "메모리에 올라온 모델: $loaded"
    fi
  else
    fail "Ollama 가 응답하지 않습니다 ($OLLAMA)" "Ollama 앱을 켜거나(메뉴 막대 아이콘) 터미널에서 ollama serve. scripts/local-desktop.sh 가 켜 줍니다."
  fi

  if docker_up; then
    say "서버 (Docker)"
    state="$(service_state "$DB_FILE" postgres)"
    case "$state" in
      *healthy*) pass "DB: $state" ;;
      '') fail "DB 컨테이너가 없습니다" "./scripts/up.sh --local (DB 스택부터 띄웁니다)" ;;
      *) fail "DB: $state" "./scripts/up.sh --local. 계속되면 docker compose -f infra/compose/docker-compose.db.yml logs postgres --tail 50" ;;
    esac
    for svc in api worker sandbox workspace; do
      state="$(service_state "$APP_FILE" "$svc")"
      case "$state" in
        *unhealthy*) fail "$svc: $state" "docker compose -f infra/compose/docker-compose.yml logs $svc --tail 80 로 사유를 보세요" ;;
        running*) pass "$svc: $state" ;;
        '') fail "$svc 컨테이너가 없습니다" "scripts/local-desktop.sh --server" ;;
        *) fail "$svc: $state" "scripts/local-desktop.sh --server. 계속되면 docker compose -f infra/compose/docker-compose.yml logs $svc --tail 80" ;;
      esac
    done
    state="$(service_state "$APP_FILE" migrate)"
    case "$state" in
      ''|exited*) ;;
      *) warn "migrate: $state" "마이그레이션이 아직 돌고 있거나 실패했습니다. docker compose -f infra/compose/docker-compose.yml logs migrate --tail 50" ;;
    esac

    env_line="$(docker compose -f "$APP_FILE" exec -T api sh -c 'printf "%s|%s|%s|%s" "$LLM_BASE_URL" "$LLM_MODEL_CODE" "$LLM_CONTEXT_TOKENS" "$CORS_ORIGINS"' 2>/dev/null || true)"
    if [ -n "$env_line" ]; then
      want_code="$(printf '%s' "$env_line" | cut -d'|' -f2)"
      if [ "$want_code" = "waggle-code" ]; then
        pass "서버가 로컬 모델을 봅니다 ($(printf '%s' "$env_line" | cut -d'|' -f1))"
      else
        fail "서버가 로컬 모델이 아닌 곳을 봅니다 ($(printf '%s' "$env_line" | cut -d'|' -f1), 모델 $want_code)" "오버레이 없이 떠 있습니다. scripts/local-desktop.sh --server 로 다시 띄우세요."
      fi
      ctx="$(printf '%s' "$env_line" | cut -d'|' -f3)"
      [ "$want_code" = "waggle-code" ] && [ "$ctx" != "$context" ] \
        && fail "서버가 아는 창($ctx)이 설정($context)과 다릅니다" "설정을 바꾼 뒤 다시 띄우지 않았습니다. scripts/local-desktop.sh --server"
      case "$(printf '%s' "$env_line" | cut -d'|' -f4)" in
        *waggle-app://desktop*) ;;
        *) warn "CORS_ORIGINS 에 waggle-app://desktop 이 없습니다" "패키징한 앱(--app)은 로그인하지 못합니다. .env 의 CORS_ORIGINS 에 더하고 다시 띄우세요. 개발 모드는 상관없습니다." ;;
      esac
      if docker compose -f "$APP_FILE" exec -T api node -e 'fetch(process.env.LLM_BASE_URL+"/models",{signal:AbortSignal.timeout(5000)}).then(r=>r.json()).then(d=>process.exit(d.data.some(m=>m.id.split(":")[0]===process.env.LLM_MODEL_CODE)?0:1)).catch(()=>process.exit(1))' >/dev/null 2>&1; then
        pass "컨테이너 안에서 모델이 보입니다"
      else
        fail "컨테이너 안에서 모델이 보이지 않습니다" "Ollama 가 켜져 있는지, 별칭이 있는지 보세요. 리눅스면 OLLAMA_HOST=0.0.0.0 으로 Ollama 를 띄워야 합니다."
      fi
    fi

    # 빌드를 건너뛰는 것이 기본이라, 소스가 이미지보다 새로워도 서버는 옛 코드로 돈다(새 기능이 «안 보인다»).
    # 커밋한 것만 견준다. 커밋하지 않은 수정은 여기서 잡히지 않는다.
    local built_at changed_at
    built_at="$(docker image inspect -f '{{.Created}}' waggle-api:latest 2>/dev/null || true)"
    changed_at="$(git -C "$ROOT" log -1 --format=%ct -- apps/server packages/contracts infra/compose 2>/dev/null || true)"
    if [ -n "$built_at" ] && [ -n "$changed_at" ] && command -v node >/dev/null 2>&1; then
      built_at="$(node -e 'console.log(Math.floor(Date.parse(process.argv[1])/1000))' "$built_at" 2>/dev/null || true)"
      if [ -n "$built_at" ] && [ "$changed_at" -gt "$built_at" ]; then
        warn "서버 이미지가 마지막 서버 커밋보다 먼저 빌드됐습니다(그 커밋이 이미지에 없을 수 있습니다)" "scripts/local-desktop.sh --server --build (몇 분 걸리고, 인터넷이 필요합니다)"
      else
        pass "서버 이미지가 마지막 커밋 뒤에 빌드됐습니다"
      fi
    fi

    health="$(curl -fsS -m 5 "$API_URL/api/health" 2>/dev/null || true)"
    case "$health" in
      *'"db":"ok"'*) pass "API 가 응답합니다 ($API_URL)" ;;
      '') fail "API 가 응답하지 않습니다 ($API_URL)" "포트 $API_PORT 를 다른 프로그램이 쓰는지 보세요(lsof -nP -iTCP:$API_PORT). 아니면 docker compose -f infra/compose/docker-compose.yml logs api --tail 80" ;;
      *) fail "API 는 떴는데 DB 가 이상합니다: $health" "DB 컨테이너를 보세요(위)." ;;
    esac
  fi

  tags="$(curl -fsS -m 5 "$OLLAMA/api/tags" 2>/dev/null || true)"
  if case "$tags" in *'"name":"waggle-text'*) true ;; *) false ;; esac; then
    say "모델 응답 (waggle-text, 한 마디)"
    t0=$(date +%s)
    reply="$(curl -sS -m 180 "$OLLAMA/v1/chat/completions" -H 'Content-Type: application/json' \
      -d '{"model":"waggle-text","messages":[{"role":"user","content":"한 단어로만 답하세요: 하늘의 색"}],"max_tokens":20,"reasoning_effort":"none"}' 2>&1 || true)"
    t1=$(date +%s)
    if printf '%s' "$reply" | grep -q '"content"'; then
      pass "응답했습니다 ($((t1 - t0))초): $(printf '%s' "$reply" | grep -oE '"content":"[^"]*"' | head -1 | cut -d'"' -f4)"
      [ $((t1 - t0)) -gt 60 ] && warn "한 마디에 $((t1 - t0))초가 걸렸습니다" "모델을 처음 올렸으면 정상입니다. 계속 느리면 메모리(아래 스왑)를 보세요."
    else
      fail "모델이 답하지 않았습니다" "$(printf '%s' "$reply" | head -c 200)"
    fi
  fi

  say "이 컴퓨터"
  swap="$(sysctl -n vm.swapusage 2>/dev/null | grep -oE 'used = [0-9.]+M' | grep -oE '[0-9.]+' || true)"
  if [ -n "$swap" ]; then
    if [ "${swap%.*}" -gt 2048 ]; then
      warn "스왑을 ${swap%.*}MB 쓰고 있습니다" "메모리가 모자랍니다. 다른 모델(ollama ps), 쓰지 않는 컨테이너(E2E 스택: pnpm e2e:down 은 데이터를 지웁니다. docker compose -p waggle-e2e stop 이면 멈추기만 합니다)를 내리세요."
    else
      pass "스왑 ${swap%.*}MB"
    fi
  fi

  say "데스크탑 앱"
  if listening "$DEV_PORT"; then pass "개발 모드가 떠 있습니다 (포트 $DEV_PORT)"
  else printf '  - 개발 모드는 떠 있지 않습니다 (scripts/local-desktop.sh 로 엽니다)\n'; fi
  if packaged_running; then pass "패키징한 앱이 떠 있습니다 (그동안 개발 모드는 뜨지 않습니다. 앱은 한 번에 하나)"; fi
  local app built=""
  app="$(find_app)"
  [ -f "$APP_STAMP" ] && built="$(cat "$APP_STAMP")"
  if [ -z "$app" ]; then
    printf '  - 패키징한 앱이 없습니다 (scripts/local-desktop.sh --app 이 만듭니다)\n'
  elif [ "$built" = "$API_URL" ]; then
    pass "패키징한 앱이 이 서버($API_URL)를 봅니다: $app"
  else
    warn "패키징한 앱이 보는 주소를 모르거나 다릅니다 (${built:-기록 없음})" "scripts/local-desktop.sh --app 이 다시 만듭니다. 옛 앱으로 열면 「서버에 연결할 수 없습니다」 가 뜹니다."
  fi

  printf '\n'
  if [ "$FAILS" -gt 0 ]; then
    printf '\033[31m안 되는 것 %s개\033[0m, 살펴볼 것 %s개. 위의 → 를 차례로 따라 하세요.\n' "$FAILS" "$WARNS"
    return 1
  fi
  if [ "$WARNS" -gt 0 ]; then
    printf '\033[33m돌기는 합니다. 살펴볼 것 %s개.\033[0m\n' "$WARNS"
  else
    printf '\033[32m전부 됩니다.\033[0m\n'
  fi
}

# ── 내리기 ──────────────────────────────────────────────────────────────

stop() {
  if docker_up; then
    bash "$HERE/up.sh" --down
  else
    echo "Docker 가 꺼져 있어 내릴 컨테이너가 없습니다."
  fi
  if ollama_up; then
    say "모델을 메모리에서 내립니다(받아 둔 모델은 그대로입니다)."
    for alias in waggle-code waggle-text; do
      curl -fsS -m 30 "$OLLAMA/api/generate" -d "{\"model\":\"$alias\",\"keep_alive\":0}" >/dev/null 2>&1 || true
    done
    echo "   됐습니다. 다시 쓸 때: scripts/local-desktop.sh"
  fi
}

# ── 진입 ────────────────────────────────────────────────────────────────

BUILD=0
MODE=dev
case "${1:-}" in
  status) status; exit $? ;;
  stop) stop; exit 0 ;;
  -h|--help) sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
esac
for arg in "$@"; do
  case "$arg" in
    --app) MODE=app ;;
    --server) MODE=server ;;
    --build) BUILD=1 ;;
    *) die "모르는 옵션: $arg (--app · --server · --build · status · stop · --help)" ;;
  esac
done

check_app_conflict
ensure_docker
ensure_ollama
start_server

case "$MODE" in
  server)
    say "서버만 띄웠습니다. 앱은 scripts/local-desktop.sh 또는 --app 으로 엽니다."
    ;;
  app) open_packaged_app ;;
  dev) open_dev_app ;;
esac
