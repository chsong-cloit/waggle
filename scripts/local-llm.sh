#!/usr/bin/env bash
#
# 로컬 모델(Ollama) 형상 — 사내 vLLM 없이 이 컴퓨터 안에서 AI 까지 돌린다.
#
# 왜 스크립트인가
# ───────────────
# 주소만 Ollama 로 돌리면 «되는 것처럼» 보인다. 그런데 Ollama 는 창(맥락 크기)을 컴퓨터의 메모리를 보고
# 스스로 정하고(작으면 4k), 넘치는 프롬프트를 거절하지 않고 **앞에서부터 조용히 자른다** — 잘리는 것은
# 컨벤션 · 도구 설명 · 팀 문서다. 서버는 그 사실을 모른다(`/v1/models` 가 창을 말해 주지 않는다).
# 그래서 창을 박은 별칭을 Ollama 에 만들고, 서버에 같은 값을 준다. 그 둘을 사람이 따로 맞추게 하지 않는다.
#
# 쓰기:
#   scripts/local-llm.sh up              준비 → 스택 띄우기 → 서버에서 모델이 보이는지 확인   (pnpm local:up)
#   scripts/local-llm.sh up --no-build   이미지를 다시 빌드하지 않는다 (망이 없을 때 — 빌드는 내려받기를 한다)
#   scripts/local-llm.sh prepare         Ollama 확인 · 모델 확인 · 별칭 만들기까지만
#   scripts/local-llm.sh verify          떠 있는 스택의 서버(컨테이너)에서 모델이 보이는지만
#
# 쓸 모델은 `infra/compose/.env` 의 LOCAL_LLM_MODEL 로 정한다(`.env.example` 의 «로컬 모델» 절).
# 사내 vLLM 형상으로 돌아가려면 오버레이 없이 다시 띄운다:
#   docker compose -f infra/compose/docker-compose.yml up -d

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
# 설치 묶음(`pack-local.sh`)은 저장소 없이 이 스크립트를 쓴다 — 구성 파일이 `<설치 폴더>/compose` 에 있고,
# 앱은 `docker-compose.deploy.yml` 을 낀 채로 뜬다. 그 둘만 바깥에서 받는다(기본값은 저장소의 자리).
COMPOSE_DIR="${WAGGLE_COMPOSE_DIR:-$ROOT/infra/compose}"
APP_FILE="$COMPOSE_DIR/docker-compose.yml"
LOCAL_FILE="$COMPOSE_DIR/docker-compose.local.yml"
ENV_FILE="$COMPOSE_DIR/.env"
COMPOSE=(docker compose -f "$APP_FILE")
# 사이에 낄 오버레이의 파일 이름(공백으로 여럿). 로컬 오버레이는 늘 맨 뒤다 — `LLM_*` 를 마지막에 덮어야 한다.
for extra in ${WAGGLE_COMPOSE_OVERLAYS:-}; do COMPOSE+=(-f "$COMPOSE_DIR/$extra"); done
COMPOSE+=(-f "$LOCAL_FILE")

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

# 설정 하나 읽기 — 셸 환경이 먼저, 다음이 `.env`, 없으면 기본값. compose 가 `${…}` 를 푸는 순서와 같다.
# 기본값은 `docker-compose.local.yml` 의 것과 **같아야 한다** — 다르면 별칭의 창과 서버가 아는 창이 어긋난다.
setting() {
  local key="$1" fallback="${2:-}" value=""
  if [ -n "${!key:-}" ]; then printf '%s' "${!key}"; return; fi
  if [ -f "$ENV_FILE" ]; then
    value="$(grep -E "^${key}=" "$ENV_FILE" | head -1 | cut -d= -f2- || true)"
  fi
  printf '%s' "${value:-$fallback}"
}

# ── 준비: Ollama · 모델 · 별칭 ───────────────────────────────────────────
#
# 스택을 띄우기 «전에» 본다 — 띄운 뒤에 알면 화면은 멀쩡한데 첫 턴이 「LLM 호출 실패 404」 로 죽는다.
prepare() {
  command -v curl >/dev/null 2>&1 || die "curl 이 필요합니다."
  local api model code_from text_from context max_tokens pulled list from pair alias_name made
  api="$(setting LOCAL_OLLAMA_API http://127.0.0.1:11434)"
  api="${api%/}"

  say "로컬 모델: Ollama($api)를 확인합니다."
  curl -fsS -m 5 "$api/api/version" >/dev/null 2>&1 \
    || die "Ollama 가 응답하지 않습니다($api). Ollama 를 켠 뒤 다시 실행하세요. 다른 주소면 LOCAL_OLLAMA_API 로 알려 주세요."

  model="$(setting LOCAL_LLM_MODEL)"
  code_from="$(setting LOCAL_LLM_MODEL_CODE "$model")"
  text_from="$(setting LOCAL_LLM_MODEL_TEXT "$model")"
  if [ -z "$code_from" ] || [ -z "$text_from" ]; then
    pulled="$(curl -fsS -m 5 "$api/api/tags" 2>/dev/null | grep -oE '"name":"[^"]+"' | cut -d'"' -f4 | grep -vE '^waggle-(code|text)(:|$)' || true)"
    list="$(printf '%s\n' "$pulled" | sed '/^$/d; s/^/  /')"
    [ -z "$list" ] && list="  (없음: ollama pull <모델 태그> 로 먼저 받으세요)"
    die "$(printf '쓸 모델을 정하지 않았습니다. infra/compose/.env 에 한 줄을 넣으세요:\n\n  LOCAL_LLM_MODEL=<모델 태그>\n\nOllama 에 받아 둔 모델:\n%s' "$list")"
  fi

  # 따옴표를 두른 값(`"65536"`)도 여기서 걸린다 — compose 는 따옴표를 벗겨 읽어서, 받아 주면 두 쪽의 값이 달라진다.
  context="$(setting LOCAL_LLM_CONTEXT 32768)"
  case "$context" in ''|*[!0-9]*) die "LOCAL_LLM_CONTEXT 는 따옴표 없는 숫자여야 합니다(지금: $context)." ;; esac
  max_tokens="$(setting LOCAL_LLM_MAX_TOKENS 8000)"
  case "$max_tokens" in ''|*[!0-9]*) die "LOCAL_LLM_MAX_TOKENS 는 따옴표 없는 숫자여야 합니다(지금: $max_tokens)." ;; esac
  # 입력 자리는 «창 − 답 몫» 이다. 답 몫이 창의 절반을 넘으면 문서 · 컨벤션을 실을 자리가 없다.
  [ $((max_tokens * 2)) -gt "$context" ] \
    && die "LOCAL_LLM_MAX_TOKENS($max_tokens)가 창($context)의 절반을 넘습니다. 창을 키우거나 답 몫을 줄이세요."

  # 생각하는 정도 — 틀린 값이면 서버가 설정 검증에서 죽는다(로그 깊은 곳의 zod 오류 한 줄). 여기서 먼저 말한다.
  local key effort
  for key in LOCAL_LLM_REASONING_CODE LOCAL_LLM_REASONING_TEXT; do
    effort="$(setting "$key")"
    case "$effort" in
      ''|none|low|medium|high) ;;
      *) die "$key 는 none · low · medium · high 가운데 하나여야 합니다(지금: $effort). 비우면 기본을 따릅니다." ;;
    esac
  done

  # 모델이 할 줄 아는 것(`capabilities`) — 받아 두지 않은 모델이면 빈 글이 돌아온다.
  # 답을 변수에 받아 놓고 본다: `… | grep -q` 는 먼저 끝나면서 앞 명령을 끊고, pipefail 이 그걸 실패로 읽는다.
  capabilities_of() {
    local shown
    shown="$(curl -sS -m 10 "$api/api/show" -d "{\"model\":\"$1\"}" 2>/dev/null || true)"
    printf '%s' "$shown" | grep -oE '"capabilities":\[[^]]*\]' || true
  }

  for from in "$code_from" "$text_from"; do
    # 이름은 JSON 에 그대로 들어간다 — 태그에 올 수 있는 글자만 받는다.
    [[ "$from" =~ ^[A-Za-z0-9._:/-]+$ ]] || die "모델 태그가 이상합니다: $from"
    [ -n "$(capabilities_of "$from")" ] \
      || die "$(printf 'Ollama 에 %s 이(가) 없습니다. 망이 닿는 곳에서 먼저 받으세요:\n\n  ollama pull %s' "$from" "$from")"
  done
  # 코딩 세션은 도구 호출로 돈다 — 못 하는 모델이면 턴마다 400 으로 죽는다.
  case "$(capabilities_of "$code_from")" in
    *'"tools"'*) ;;
    *) die "$code_from 은(는) 도구 호출을 하지 못합니다. 코딩 세션이 돌지 않습니다. LOCAL_LLM_MODEL_CODE 로 도구 호출이 되는 모델을 고르세요." ;;
  esac

  # 별칭에 창을 박는다. 같은 모델에서 온 별칭 둘은 메모리에 한 번만 올라간다(무게를 나눠 쓴다).
  # 이름은 `docker-compose.local.yml` 의 `LLM_MODEL_CODE` · `LLM_MODEL_TEXT` 와 같아야 한다.
  for pair in "waggle-code=$code_from" "waggle-text=$text_from"; do
    alias_name="${pair%%=*}"; from="${pair#*=}"
    made="$(curl -sS -m 120 "$api/api/create" \
      -d "{\"model\":\"$alias_name\",\"from\":\"$from\",\"parameters\":{\"num_ctx\":$context},\"stream\":false}" 2>&1 || true)"
    case "$made" in
      *'"status":"success"'*) echo "   $alias_name ← $from (창 $context · 답 몫 $max_tokens)" ;;
      *) die "별칭 $alias_name 을 만들지 못했습니다: $made" ;;
    esac
  done
}

# ── 확인: 서버가 부르는 자리에서 보이는가 ────────────────────────────────
#
# 호스트에서 Ollama 가 보이는 것과 «컨테이너에서» 보이는 것은 다른 일이다. 서버가 실제로 받은 설정
# (`LLM_BASE_URL` · `LLM_MODEL_CODE`)으로 묻는다 — 오버레이가 안 먹었으면(사내 vLLM 을 보고 있으면) 여기서 걸린다.
verify() {
  local probe='fetch(process.env.LLM_BASE_URL+"/models",{signal:AbortSignal.timeout(5000)}).then(r=>r.json()).then(d=>process.exit(d.data.some(m=>m.id.split(":")[0]===process.env.LLM_MODEL_CODE)?0:1)).catch(()=>process.exit(1))'
  printf '   서버에서 로컬 모델이 보이는지 확인합니다'
  # api 컨테이너가 막 다시 만들어지는 중일 수 있다 — 잠깐 기다려 준다.
  for _ in $(seq 1 15); do
    if "${COMPOSE[@]}" exec -T api node -e "$probe" >/dev/null 2>&1; then
      printf ': 보입니다\n'
      return 0
    fi
    printf '.'; sleep 2
  done
  die "$(cat <<'MSG'
서버(컨테이너)에서 로컬 모델이 보이지 않습니다. 스택은 떴어도 AI 는 돌지 않습니다.

  macOS · Windows   Docker Desktop 이면 그대로 닿습니다. Ollama 가 켜져 있는지 보세요.
  리눅스            Ollama 가 127.0.0.1 에서만 듣습니다. OLLAMA_HOST=0.0.0.0 으로 다시 띄우세요.
  다른 주소         LOCAL_LLM_URL=http://<주소>:11434/v1 (컨테이너에서 보는 주소입니다)
  오버레이 없이 띄웠다면  scripts/local-llm.sh up 으로 다시 띄우세요.
MSG
)"
}

up() {
  local build=1 arg
  for arg in "$@"; do
    case "$arg" in
      --no-build) build=0 ;;
      *) die "모르는 옵션: $arg (--no-build)" ;;
    esac
  done
  command -v docker >/dev/null 2>&1 || die "docker 가 없습니다. Docker 를 먼저 설치하세요."

  prepare

  say "스택을 로컬 모델 형상으로 띄웁니다 (같은 스택 · 같은 DB, AI 주소만 바뀝니다)."
  if [ "$build" = "1" ]; then
    "${COMPOSE[@]}" up -d --build
  else
    # 빌드는 기반 이미지 · npm · apt 를 내려받는다 — 망이 없거나 느린 곳에서는 거기서 멈춘다.
    echo "   이미지를 다시 빌드하지 않습니다. 소스를 고쳤다면 반영되지 않습니다."
    "${COMPOSE[@]}" up -d --no-build
  fi

  verify

  say "떴습니다. AI 는 이 컴퓨터의 Ollama 가 답합니다."
  # 설치 묶음에서 불렀으면 뒤의 안내(pnpm · 저장소 경로)는 맞지 않는다 — 부른 쪽이 제 안내를 한다.
  [ -n "${WAGGLE_COMPOSE_DIR:-}" ] && return 0
  cat <<MSG
  화면(개발)  pnpm dev  →  http://localhost:5273
  데스크탑    pnpm dev:desktop

  사내 vLLM 형상으로 되돌리기:
    docker compose -f infra/compose/docker-compose.yml up -d
MSG
}

case "${1:-}" in
  up) shift; up "$@" ;;
  prepare) prepare ;;
  verify) verify ;;
  -h|--help|'') sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) die "모르는 명령: $1 (up · prepare · verify)" ;;
esac
