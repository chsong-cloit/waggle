#!/usr/bin/env bash
#
# Waggle 을 이 컴퓨터의 모델로 — 설치부터 문서 넣기까지 한 번에.
#
#   bash setup.sh
#
# 필요한 것: Docker(Compose v2) · Ollama. 저장소 · Node · pnpm 은 필요 없다.
# 몇 번을 돌려도 같다 — 설정과 데이터는 그대로 두고, 이미 넣은 문서는 다시 넣지 않는다.
#
# 하는 일
#   ① Ollama 와 모델을 확인한다(없으면 받는다)
#   ② Waggle 을 설치한다(`waggle-install.sh` — 처음이면 계정을 발급한다)
#      묶음에 DB 가 함께 왔으면(`db/waggle.dump`) **처음 설치일 때만** 그것을 넣는다 — 계정 · 이슈 · 문서 · 세션이
#      묶음을 만든 컴퓨터의 것 그대로 선다(비밀번호도 그대로). 이미 쓰던 설치는 덮지 않는다.
#   ③ AI 를 이 컴퓨터의 Ollama 로 돌린다(창을 박은 별칭을 만들고 스택을 다시 띄운다)
#   ④ 함께 온 팀 문서와 팀 컨벤션을 넣는다(DB 를 넣었으면 건너뛴다 — 이미 그 안에 있다)
#   ⑤ 함께 온 도구 폴더를 설치 폴더에 둔다
#
# 고를 수 있는 것(앞에 붙인다):
#   WAGGLE_DIR=/원하는/경로      설치 폴더 (기본 ~/waggle)
#   WAGGLE_RESTORE_DB=1          이미 쓰던 설치에도 함께 온 DB 를 넣는다 — **지금 데이터를 덮어쓴다. 되돌릴 수 없다**
#   WAGGLE_RESTORE_DB=0          처음 설치여도 함께 온 DB 를 넣지 않는다(빈 Waggle 로 시작한다)
#   SEED_PASSWORD='원하는비번'   처음 발급하는 계정의 비밀번호 (기본은 만들어서 보여 준다)
#   WAGGLE_PASSWORD='지금비번'   이미 설치된 곳에 문서를 넣을 때 — 팀장(lead) 계정의 비밀번호
#   LOCAL_LLM_MODEL=다른모델     함께 온 설정(local.env) 대신 쓸 모델

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIR="${WAGGLE_DIR:-$HOME/waggle}"
APP=(-f compose/docker-compose.yml -f compose/docker-compose.deploy.yml -f compose/docker-compose.local.yml)

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

# 함께 온 설정에서 하나 읽기 — 셸 환경이 먼저다.
bundled() {
  local key="$1" value=""
  if [ -n "${!key:-}" ]; then printf '%s' "${!key}"; return; fi
  [ -f "$HERE/local.env" ] && value="$(grep -E "^${key}=" "$HERE/local.env" | head -1 | cut -d= -f2- || true)"
  printf '%s' "$value"
}

command -v docker >/dev/null 2>&1 || die "Docker 가 없습니다. Docker Desktop 을 먼저 설치하고 켜 주세요."
docker compose version >/dev/null 2>&1 || die "docker compose (v2) 가 없습니다."
docker info >/dev/null 2>&1 || die "Docker 가 꺼져 있습니다. Docker Desktop 을 켠 뒤 다시 실행하세요."
command -v curl >/dev/null 2>&1 || die "curl 이 필요합니다."
[ -f "$HERE/waggle-install.sh" ] || die "waggle-install.sh 가 이 스크립트 옆에 없습니다."

# ── 먼저 보는 것 ──────────────────────────────────────────────────────
#
# 모델을 받는 데 한 시간이 걸릴 수 있다. 그 뒤에야 «안 된다» 를 알게 되는 것 둘을 앞에서 본다.
BUNDLED_APP="$HERE/desktop/Waggle.app"
FRESH=0
[ -f "$DIR/compose/.env" ] || FRESH=1

# 함께 온 앱은 묶음을 만든 컴퓨터의 CPU 용이다. 화면은 앱으로만 연다(서버는 화면을 내주지 않는다).
if [ -d "$BUNDLED_APP" ] && command -v file >/dev/null 2>&1; then
  ARCH="$(uname -m)"
  KIND="$(file "$BUNDLED_APP"/Contents/MacOS/* 2>/dev/null || true)"
  case "$KIND" in
    *"$ARCH"*) ;;
    *)
      echo
      echo "⚠ 함께 온 Waggle 앱은 이 컴퓨터의 CPU($ARCH)에서 열리지 않습니다. 서버는 그대로 설치됩니다."
      echo "  이 컴퓨터용 앱을 묶음을 준 사람에게 따로 받아야 화면을 쓸 수 있습니다."
      ;;
  esac
fi

# 서버가 뜰 포트. 함께 온 앱은 빌드할 때 박은 주소만 보므로, 묶음이 정한 포트(local.env 의 API_PORT)로 서야 앱이 닿는다.
# 쓰던 설치는 그 설치의 설정(compose/.env)을 따른다 — 셸에 남은 API_PORT 가 그것과 어긋나면 서버와 확인이 서로 다른 포트를 본다.
APP_PORT="$(grep -E '^API_PORT=' "$HERE/local.env" 2>/dev/null | head -1 | cut -d= -f2 || true)"; APP_PORT="${APP_PORT:-3000}"
if [ "$FRESH" = "1" ]; then
  API_PORT="${API_PORT:-$APP_PORT}"
  case "$API_PORT" in ''|*[!0-9]*) die "API_PORT 는 숫자여야 합니다: $API_PORT" ;; esac
  export API_PORT
  # 처음 설치인데 그 포트를 다른 프로그램이 쓰고 있으면 설치기가 한참 뒤에 알 수 없는 말로 죽는다.
  # 127.0.0.1 과 ::1 을 둘 다 본다 — 개발 서버는 흔히 ::1 에만 붙고, 앱의 `localhost` 는 그쪽을 먼저 본다.
  if [ "${WAGGLE_SKIP_PORT_CHECK:-}" != "1" ]; then
    if (exec 3<>"/dev/tcp/127.0.0.1/$API_PORT") 2>/dev/null || (exec 3<>"/dev/tcp/::1/$API_PORT") 2>/dev/null; then
      die "${API_PORT}번 포트를 다른 프로그램이 쓰고 있습니다. Waggle 서버가 그 자리에 뜹니다.
그 프로그램을 끈 뒤 다시 실행하세요. 무엇이 쓰는지 보려면: lsof -nP -iTCP:${API_PORT} -sTCP:LISTEN"
    fi
  fi
else
  unset API_PORT
fi

# ── ① 모델 ────────────────────────────────────────────────────────────
OLLAMA="$(bundled LOCAL_OLLAMA_API)"; OLLAMA="${OLLAMA:-http://127.0.0.1:11434}"; OLLAMA="${OLLAMA%/}"
MODEL="$(bundled LOCAL_LLM_MODEL)"
[ -n "$MODEL" ] || die "쓸 모델이 정해져 있지 않습니다. LOCAL_LLM_MODEL=<모델> bash setup.sh 로 알려 주세요."

say "① 모델을 확인합니다: $MODEL"
curl -fsS -m 5 "$OLLAMA/api/version" >/dev/null 2>&1 \
  || die "Ollama 가 응답하지 않습니다($OLLAMA). Ollama 를 설치하고 켠 뒤 다시 실행하세요 (https://ollama.com)."
if curl -fsS -m 10 "$OLLAMA/api/tags" | grep -q "\"name\":\"${MODEL}\""; then
  echo "   이미 받아 두었습니다."
else
  command -v ollama >/dev/null 2>&1 || die "모델 $MODEL 이 없습니다. 터미널에서 ollama pull $MODEL 로 받은 뒤 다시 실행하세요."
  echo "   모델을 받습니다(수십 GB 일 수 있습니다). 끊겨도 다시 실행하면 이어 받습니다."
  ollama pull "$MODEL" || die "모델을 받지 못했습니다. 망을 확인하거나, 다른 컴퓨터에서 받은 모델을 옮겨 주세요."
fi

# ── ② 설치 ────────────────────────────────────────────────────────────
if [ "$FRESH" = "1" ]; then
  if command -v openssl >/dev/null 2>&1; then MADE="$(openssl rand -hex 6)"; else MADE="$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n' | cut -c 1-12)"; fi
  SEED_PASSWORD="${SEED_PASSWORD:-$MADE}"
  export SEED_PASSWORD
fi

# 함께 온 DB 를 넣을지. 처음 설치면 넣고, 쓰던 설치면 사람이 그러라고 했을 때만 넣는다 —
# 다시 설치하다가 받는 사람이 그동안 쌓은 것을 지우면 안 된다.
DUMP="$HERE/db/waggle.dump"
RESTORE=0
if [ -f "$DUMP" ]; then
  case "${WAGGLE_RESTORE_DB:-}" in
    1) RESTORE=1 ;;
    0) RESTORE=0 ;;
    *) RESTORE="$FRESH" ;;
  esac
fi

say "② Waggle 을 설치합니다: $DIR"
if [ "$RESTORE" = "1" ]; then
  # 설치기는 빈 DB 를 보고 계정 셋을 발급해 비밀번호를 찍는다. 곧 함께 온 DB 로 덮이므로 그 두 줄은 거짓이 된다 — 가린다.
  # (awk 는 줄마다 내보낸다. 그냥 걸러 내면 진행 표시가 설치가 끝난 뒤에야 한꺼번에 나온다.)
  WAGGLE_DIR="$DIR" bash "$HERE/waggle-install.sh" \
    | awk '!/계정   admin \/ lead \/ member|이 화면에만 나옵니다/ { print; fflush() }'
else
  WAGGLE_DIR="$DIR" bash "$HERE/waggle-install.sh"
fi

# ── ②-1 함께 온 DB ────────────────────────────────────────────────────
#
# 설치기가 만든 것(빈 스키마 + 발급한 계정 셋)을 걷어내고 덤프를 넣는다. `--clean` 으로 하나씩 지우며 넣으면
# 잡 큐의 나눠진 테이블에서 «지울 수 없다» 가 하나 나와, 진짜 오류와 가를 수 없게 된다. 그래서 스키마를 통째로
# 비우고 넣고, 오류가 하나라도 나면 멈춘다. 롤(waggle · waggle_app)은 덤프에 없다 — 이 설치의 것을 그대로 쓴다.
if [ "$RESTORE" = "1" ]; then
  say "②-1 함께 온 DB 를 넣습니다 (계정 · 이슈 · 문서 · 세션이 묶음을 만든 컴퓨터의 것으로 섭니다)."
  [ -f "$HERE/db/README.txt" ] && sed 's/^/   /' "$HERE/db/README.txt" | sed -n '2,4p'
  DBC=(docker compose -f compose/docker-compose.db.yml)
  PGUSER="$(grep -E '^POSTGRES_USER=' "$DIR/compose/.env" | head -1 | cut -d= -f2- || true)"; PGUSER="${PGUSER:-waggle}"
  # `( … ) || die` 안에서는 `set -e` 가 꺼진다 — 중간이 실패해도 끝까지 간다. 그래서 단계마다 `&&` 로 잇는다.
  restore_db() {
    cd "$DIR" || return 1
    # 도는 중에 밑을 갈면 절반만 바뀐 상태가 된다 — 서버를 세우고 넣는다(③이 다시 띄운다).
    docker compose -f compose/docker-compose.yml -f compose/docker-compose.deploy.yml stop api worker >/dev/null 2>&1 || true
    "${DBC[@]}" exec -T postgres psql -U "$PGUSER" -d waggle -q -v ON_ERROR_STOP=1 \
      -c 'set client_min_messages = warning' \
      -c 'drop schema if exists pgboss cascade' -c 'drop schema public cascade' -c 'create schema public' \
    && "${DBC[@]}" exec -T postgres pg_restore -U "$PGUSER" -d waggle --no-owner --exit-on-error < "$DUMP" \
    && "${DBC[@]}" exec -T postgres psql -U "$PGUSER" -d waggle -q -v ON_ERROR_STOP=1 \
      -c "delete from pgboss.job where state in ('created', 'retry', 'active')"
    # ↑ 끝나지 않은 잡은 묶음을 만든 컴퓨터의 일이다 — 여기서 다시 돌지 않게 지운다.
  }
  ( restore_db ) || die "DB 를 넣지 못했습니다. 위의 오류를 본 뒤 다시 넣으려면: WAGGLE_RESTORE_DB=1 bash $HERE/setup.sh"

  if [ -f "$HERE/db/attachments.tar.gz" ]; then
    # 설치기가 이미 받아 둔 이미지로 푼다(따로 내려받지 않는다). 먼저 비운다 — 옛 파일이 섞이지 않게.
    docker volume create waggle_attachments >/dev/null
    docker run --rm -v waggle_attachments:/data -w /data node:24-alpine sh -c 'rm -rf ./* ./.[!.]* 2>/dev/null || true'
    docker run --rm -i -v waggle_attachments:/data -w /data node:24-alpine tar xzf - < "$HERE/db/attachments.tar.gz"
    echo "   첨부 파일을 넣었습니다."
  fi

  USERS="$( cd "$DIR" && "${DBC[@]}" exec -T postgres psql -U "$PGUSER" -d waggle -Atc \
    "select string_agg(login_id, ' / ' order by created_at) from app_user where active" )"
  [ -n "$USERS" ] || die "DB 를 넣었는데 계정이 하나도 없습니다. 묶음을 준 사람에게 알려 주세요."
  echo "   계정: $USERS"
  # 다시 실행할 때 «문서는 이미 DB 로 들어왔다» 를 알게 한다(④).
  : > "$DIR/.db-restored"
elif [ -f "$DUMP" ] && [ "${WAGGLE_RESTORE_DB:-}" != "0" ]; then
  echo
  echo "   함께 온 DB 는 넣지 않았습니다. 이미 쓰던 설치라 지금 데이터를 그대로 둡니다."
  echo "   덮어쓰려면(되돌릴 수 없습니다): WAGGLE_RESTORE_DB=1 bash $HERE/setup.sh"
fi

# ── ③ 로컬 모델 형상 ──────────────────────────────────────────────────
#
# 설치기가 만든 설정(compose/.env)에 함께 온 값을 적는다. 이미 값이 있는 칸은 건드리지 않는다 —
# 받는 사람이 모델을 바꿔 둔 것을 다시 설치하다가 되돌리면 안 된다(셸 환경으로 준 것만 덮는다).
say "③ AI 를 이 컴퓨터의 Ollama 로 돌립니다."
ENV_FILE="$DIR/compose/.env"
for key in LOCAL_LLM_MODEL LOCAL_LLM_MODEL_CODE LOCAL_LLM_MODEL_TEXT LOCAL_LLM_CONTEXT LOCAL_LLM_MAX_TOKENS LOCAL_LLM_REASONING_TEXT LOCAL_LLM_REASONING_CODE; do
  want="$(bundled "$key")"
  [ -n "$want" ] || continue
  have="$(grep -E "^${key}=" "$ENV_FILE" | head -1 | cut -d= -f2- || true)"
  if [ -n "$have" ] && [ -z "${!key:-}" ]; then continue; fi
  grep -vE "^${key}=" "$ENV_FILE" > "$ENV_FILE.tmp" || true
  printf '%s=%s\n' "$key" "$want" >> "$ENV_FILE.tmp"
  mv "$ENV_FILE.tmp" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
done

install -m 0755 "$HERE/local-llm.sh" "$DIR/local-llm.sh"
cat > "$DIR/local-up.sh" <<'UP'
#!/usr/bin/env bash
# 로컬 모델 형상으로 (다시) 띄운다 — 컴퓨터를 껐다 켠 뒤, 모델을 바꾼 뒤(compose/.env 의 LOCAL_LLM_MODEL).
set -euo pipefail
cd "$(dirname "$0")"
WAGGLE_COMPOSE_DIR="$PWD/compose" WAGGLE_COMPOSE_OVERLAYS="docker-compose.deploy.yml" bash ./local-llm.sh up --no-build
UP
chmod +x "$DIR/local-up.sh"
bash "$DIR/local-up.sh"

# ── ④ 문서 ────────────────────────────────────────────────────────────
CONTENT="$HERE/content/waggle-content.json"
# 앞서 이 묶음의 DB 를 넣은 설치를 다시 돌릴 때도 건너뛴다 — 안 그러면 «비밀번호를 모릅니다» 라며
# 필요 없는 일을 시킨다(문서는 이미 DB 와 함께 들어왔다).
if [ "$RESTORE" = "1" ] || { [ -f "$DUMP" ] && [ -f "$DIR/.db-restored" ]; }; then
  say "④ 팀 문서와 팀 컨벤션은 함께 온 DB 에 들어 있어 따로 넣지 않습니다."
elif [ -f "$CONTENT" ]; then
  say "④ 함께 온 팀 문서와 팀 컨벤션을 넣습니다."
  PW="${WAGGLE_PASSWORD:-${SEED_PASSWORD:-}}"
  if [ -z "$PW" ]; then
    echo "   계정이 이미 있어 비밀번호를 모릅니다. 팀장(lead) 계정의 비밀번호로 다시 실행하면 넣습니다:"
    echo "     WAGGLE_PASSWORD='비밀번호' bash $HERE/setup.sh"
  else
    # 받는 컴퓨터에 Node 가 없을 수 있어 api 컨테이너 안에서 돌린다. 스크립트는 인자로, 파일은 표준 입력으로 준다.
    ( cd "$DIR" && docker compose "${APP[@]}" exec -T \
        -e WAGGLE_API=http://127.0.0.1:3000 -e WAGGLE_LOGIN="${WAGGLE_LOGIN:-lead}" -e WAGGLE_PASSWORD="$PW" \
        api node --input-type=module -e "$(cat "$HERE/content-import.mjs")" < "$CONTENT" ) \
      || echo "   ⚠ 일부를 넣지 못했습니다. 위의 사유를 본 뒤 다시 실행하면 빠진 것만 넣습니다."
  fi
fi

# ── ⑤ 도구 ────────────────────────────────────────────────────────────
if [ -d "$HERE/tools" ] && [ -n "$(ls -A "$HERE/tools" 2>/dev/null)" ]; then
  say "⑤ 도구 폴더를 둡니다: $DIR/tools"
  mkdir -p "$DIR/tools"
  cp -R "$HERE/tools/." "$DIR/tools/"
  ls "$DIR/tools" | sed 's/^/   /'
fi

# ── ⑥ 앱 ──────────────────────────────────────────────────────────────
#
# 내려받거나 AirDrop 으로 받은 묶음에는 macOS 가 격리 표식을 붙인다. 서명되지 않은 앱이라 그 표식이 있으면
# «열 수 없습니다» 로 막히고, 요즘 macOS 는 오른쪽 클릭 › 열기로도 풀리지 않는다. 이 묶음의 앱에서만 뗀다.
if [ -d "$BUNDLED_APP" ] && command -v xattr >/dev/null 2>&1; then
  xattr -dr com.apple.quarantine "$BUNDLED_APP" 2>/dev/null || true
fi

PORT="$(grep -E '^API_PORT=' "$ENV_FILE" | cut -d= -f2)"; PORT="${PORT:-3000}"
say "끝났습니다."
echo "  서버      http://localhost:${PORT}   (AI 는 이 컴퓨터의 Ollama: ${MODEL})"
if [ -d "$BUNDLED_APP" ]; then
  echo "  앱        open \"$BUNDLED_APP\""
  echo "            응용 프로그램 폴더로 옮겨 두고 써도 됩니다. 열고 아래 계정으로 로그인합니다."
else
  echo "  앱        Waggle 앱을 열고 로그인합니다. 앱이 없으면 묶음을 준 사람에게 받으세요."
fi
if [ -d "$BUNDLED_APP" ] && [ "$PORT" != "$APP_PORT" ]; then
  echo "            ⚠ 함께 온 앱은 ${APP_PORT}번만 봅니다. 서버가 ${PORT}번이라 앱이 닿지 못합니다."
fi
if [ "$RESTORE" = "1" ]; then
  echo "  계정      ${USERS}"
  echo "            비밀번호는 묶음을 만든 컴퓨터의 것 그대로입니다. 묶음을 준 사람에게 받으세요."
  echo "            바꾸려면 $DIR/set-password.sh '새비밀번호' [아이디…]"
elif [ "$FRESH" = "1" ]; then
  echo "  계정      admin / lead / member      비번  ${SEED_PASSWORD}"
  echo "            ↑ 지금 적어 두세요. 바꾸려면 $DIR/set-password.sh '새비밀번호'"
fi
cat <<MSG
  다시 띄우기  bash $DIR/local-up.sh        (컴퓨터를 껐다 켠 뒤 · 모델을 바꾼 뒤)
  내리기       cd $DIR && docker compose ${APP[*]} down     (데이터는 남습니다)
  백업         $DIR/backup.sh
MSG
if [ -d "$DIR/tools" ]; then
  echo "  도구         $DIR/tools 아래 폴더를 코딩 세션의 작업 폴더로 고릅니다."
fi
echo
