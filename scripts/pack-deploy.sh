#!/usr/bin/env bash
#
# 서버로 보낼 **파일 하나**를 만든다. 스스로 풀리는 셸 스크립트다.
#
# 이미지가 아니라 **컴파일된 JS 와 node_modules** 를 싣는다.
# 이 앱에는 CPU 에 묶인 바이너리가 없다 — Prisma 엔진은 WASM 이고, pg·bcryptjs 는
# 순수 JS 다. 그래서 맥에서 만든 트리가 리눅스 amd64 에서 그대로 돈다(확인함).
#
# 예전에는 도커 이미지를 말아 보냈는데, 이미지 안에는 리눅스 userland 가 통째로
# 들어가고 그건 CPU 마다 다르다 — 맥(arm64)에서 만든 것이 서버(amd64)에서 안 돌았다.
# 그 문제는 이 방식에서 **생길 자리가 없다.**
#
# 사용: ./scripts/pack-deploy.sh
set -euo pipefail

cd "$(dirname "$0")/.."
OUT_DIR=dist-deploy
# 이름에 날짜를 넣지 않는다. 매번 새 파일이 쌓이면 보낼 때 이름을 확인해야 하고,
# `*` 로 보내면 예전 것까지 나간다 — 실제로 2GB 가 쌓였다. 늘 같은 이름으로 덮어쓴다.
INSTALLER="${OUT_DIR}/waggle-install.sh"
WORK="${OUT_DIR}/.stage"

rm -rf "$WORK"; mkdir -p "$WORK/payload/compose"

echo "▸ 빌드합니다"
pnpm --filter @waggle/contracts build >/dev/null
pnpm --filter @waggle/server exec prisma generate >/dev/null
pnpm --filter @waggle/server build >/dev/null

echo "▸ 실행 트리를 모읍니다"
APP="$WORK/payload/app"
pnpm --filter @waggle/server deploy --legacy "$APP" >/dev/null

# `deploy` 가 남기지 못하는 두 가지를 직접 채운다(Dockerfile 과 같은 이유):
#  ① 워크스페이스 패키지 — 저장소 밖을 가리키는 깨진 심링크로 남는다.
#  ② Prisma 생성물(.prisma) — 생성물이라 패키지 파일 목록에 없다.
rm -rf "$APP/node_modules/@waggle/contracts"
mkdir -p "$APP/node_modules/@waggle/contracts"
cp packages/contracts/package.json "$APP/node_modules/@waggle/contracts/"
cp -R packages/contracts/dist "$APP/node_modules/@waggle/contracts/dist"
mkdir -p "$APP/node_modules/.prisma"
cp -R apps/server/node_modules/.prisma/. "$APP/node_modules/.prisma/"

# 비밀번호를 바꿀 수단. 앱에는 그 화면이 없다(A-18: 계정은 발급해서 배포한다) —
# 그러면 발급된 비밀번호가 영원히 그 값으로 남는다. 서버에서 바꿀 길은 있어야 한다.
cat > "$APP/set-password.mjs" <<'TOOL'
/** 계정 비밀번호를 바꾼다.  NEW_PASSWORD=... [TARGET_IDS="admin lead"] node set-password.mjs */
import bcrypt from 'bcryptjs'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from './node_modules/.prisma/client/index.js'

const pw = process.env.NEW_PASSWORD
if (!pw || pw.length < 4) {
  console.error('NEW_PASSWORD 가 필요합니다 (4자 이상).')
  process.exit(1)
}
const ids = (process.env.TARGET_IDS ?? '').split(/\s+/).filter(Boolean)

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL_OWNER ?? process.env.DATABASE_URL ?? '',
  }),
})

const hash = await bcrypt.hash(pw, Number(process.env.BCRYPT_ROUNDS ?? 12))
const where = ids.length > 0 ? { loginId: { in: ids } } : {}
const { count } = await prisma.user.updateMany({ where, data: { passwordHash: hash } })
console.log(`${count}개 계정의 비밀번호를 바꿨습니다${ids.length ? ` (${ids.join(', ')})` : ''}.`)
await prisma.$disconnect()
TOOL

# 팀원을 추가하는 수단. 시드가 만드는 3명이 전부였고 **4번째 사람을 넣을 길이
# 어디에도 없었다** — 앱에도, API 에도, 도구에도. A-18 은 「발급해서 배포한다」고
# 적어 두었지만 발급하는 방법을 만들지 않았다. 화면이 생기기 전까지 이 자리가 그 길이다.
cat > "$APP/add-user.mjs" <<'TOOL'
/**
 * 팀원을 추가한다.
 *   LOGIN_ID=jihoon USER_NAME=김지훈 USER_ROLE=member [USER_PASSWORD=...] node add-user.mjs
 * 비밀번호를 주지 않으면 만들어서 찍는다.
 */
import { randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { ulid } from 'ulid'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from './node_modules/.prisma/client/index.js'

const loginId = process.env.LOGIN_ID?.trim()
const name = process.env.USER_NAME?.trim()
const role = (process.env.USER_ROLE ?? 'member').trim()

if (!loginId || !name) {
  console.error('LOGIN_ID 와 USER_NAME 이 필요합니다.')
  process.exit(1)
}
if (!['admin', 'lead', 'member'].includes(role)) {
  console.error(`역할은 admin · lead · member 중 하나여야 합니다 (받은 값: ${role})`)
  process.exit(1)
}

const password = process.env.USER_PASSWORD?.trim() || randomBytes(6).toString('hex')

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL_OWNER ?? process.env.DATABASE_URL ?? '',
  }),
})

if (await prisma.user.findUnique({ where: { loginId } })) {
  console.error(`이미 있는 아이디입니다: ${loginId}`)
  console.error('비밀번호만 바꾸려면 ./set-password.sh 를 쓰세요.')
  process.exit(1)
}

await prisma.user.create({
  data: {
    id: ulid(),
    loginId,
    name,
    role,
    active: true,
    passwordHash: await bcrypt.hash(password, Number(process.env.BCRYPT_ROUNDS ?? 12)),
  },
})

console.log('')
console.log(`  추가했습니다 — ${name} (${loginId}) · ${role}`)
console.log(`  비밀번호  ${password}`)
console.log('  ↑ 이 화면에만 나옵니다. 본인에게 전달하세요.')
console.log('')
await prisma.$disconnect()
TOOL

# 시드 스킬은 `.md` 선언이라 tsc 산출물에 없다(A-17).
cp -R apps/server/src/seed-skills "$APP/dist/seed-skills"

# **맥 전용 바이너리를 덜어낸다.** 이것들만 CPU 에 묶여 있다 —
# 남겨 보내면 리눅스에서 그 자리에서 죽는다. 셋 다 실행에는 쓰이지 않는다.
find "$APP/node_modules/.pnpm" -maxdepth 1 -type d \
  \( -name 'fsevents@*' -o -name 'esbuild@*' -o -name '@esbuild+*' -o -name 'tsx@*' \) \
  -exec rm -rf {} + 2>/dev/null || true
rm -rf "$APP/node_modules/tsx" "$APP/node_modules/esbuild" "$APP/node_modules/.bin/tsx" "$APP/node_modules/.bin/esbuild"
# 소스·테스트는 서버에서 쓰지 않는다.
rm -rf "$APP/src" "$APP/test" "$APP/Dockerfile" "$APP/tsconfig.json" "$APP/tsconfig.build.json"

echo "▸ 설정을 담습니다"
tar -C infra/compose -cf - --exclude='.env' . | tar -C "$WORK/payload/compose" -xf -

cat > "$WORK/payload/backup.sh" <<'BACKUP'
#!/usr/bin/env bash
# 데이터베이스를 파일 하나로 뽑는다. **재배포 전에 돌린다.**
set -euo pipefail
cd "$(dirname "$0")"
OUT="waggle-db-$(date +%Y%m%d-%H%M).sql.gz"
docker compose -f compose/docker-compose.db.yml exec -T postgres \
  pg_dump -U waggle -d waggle --clean --if-exists | gzip > "$OUT"
echo "완료: $OUT ($(du -h "$OUT" | cut -f1))"
echo "되돌리려면:"
echo "  gunzip -c $OUT | docker compose -f compose/docker-compose.db.yml exec -T postgres psql -U waggle -d waggle"
BACKUP
chmod +x "$WORK/payload/backup.sh"

cat > "$WORK/payload/set-password.sh" <<'SETPW'
#!/usr/bin/env bash
# 계정 비밀번호를 바꾼다.
#
#   ./set-password.sh '새비밀번호'              모든 계정
#   ./set-password.sh '새비밀번호' admin        admin 만
set -euo pipefail
cd "$(dirname "$0")"
[[ $# -ge 1 ]] || { echo "사용: ./set-password.sh <새 비밀번호> [아이디...]"; exit 1; }
NEW="$1"; shift
docker compose -f compose/docker-compose.yml -f compose/docker-compose.deploy.yml run --rm \
  -e NEW_PASSWORD="$NEW" -e TARGET_IDS="$*" migrate node set-password.mjs
SETPW
chmod +x "$WORK/payload/set-password.sh"

cat > "$WORK/payload/add-user.sh" <<'ADDUSER'
#!/usr/bin/env bash
# 팀원을 추가한다.
#
#   ./add-user.sh <아이디> <이름> [역할]        역할 기본값 member (admin · lead · member)
#   ./add-user.sh jihoon 김지훈 lead
#
# 비밀번호는 만들어서 찍는다. 직접 정하려면 USER_PASSWORD=... 를 앞에 붙인다.
set -euo pipefail
cd "$(dirname "$0")"
[[ $# -ge 2 ]] || { echo "사용: ./add-user.sh <아이디> <이름> [admin|lead|member]"; exit 1; }
docker compose -f compose/docker-compose.yml -f compose/docker-compose.deploy.yml run --rm \
  -e LOGIN_ID="$1" -e USER_NAME="$2" -e USER_ROLE="${3:-member}" \
  -e USER_PASSWORD="${USER_PASSWORD:-}" migrate node add-user.mjs
ADDUSER
chmod +x "$WORK/payload/add-user.sh"

cat > "$WORK/head.sh" <<'HEAD'
#!/usr/bin/env bash
#
# Waggle 설치.        bash waggle-install-*.sh
#
# 필요한 것은 Docker 와 Compose v2 뿐이다. Node·pnpm·git 은 필요 없다.
# 두 번째부터는 갱신 배포가 된다 — 설정과 데이터는 그대로 두고 앱만 바꾼다.
set -euo pipefail

# `sudo` 로 돌리면 $HOME 이 /root 가 되어, 부른 사람은 자기 홈에서 폴더를 못 찾는다 —
# 실제로 그렇게 잃어버렸다. 부른 사람의 홈을 먼저 본다.
CALLER_HOME=""
[[ -n "${SUDO_USER:-}" ]] && CALLER_HOME=$(getent passwd "$SUDO_USER" 2>/dev/null | cut -d: -f6 || true)
DIR="${WAGGLE_DIR:-${CALLER_HOME:-$HOME}/waggle}"
SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
APP="-f compose/docker-compose.yml -f compose/docker-compose.deploy.yml"
DB="-f compose/docker-compose.db.yml"

command -v docker >/dev/null || { echo "✗ docker 가 없습니다."; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "✗ docker compose (v2) 가 없습니다."; exit 1; }

echo
echo "  설치 위치: $DIR"
echo "  (다른 곳에 두려면: WAGGLE_DIR=/원하는/경로 bash $(basename "$0"))"
echo
mkdir -p "$DIR"
LINE=$(awk '/^__PAYLOAD__$/ { print NR + 1; exit 0; }' "$SELF")
# `.env` 는 덮지 않는다 — 갱신 배포에서 설정이 날아가면 안 된다.
tail -n +"$LINE" "$SELF" | tar xz -C "$DIR" --exclude='compose/.env'
cd "$DIR"

# 앱 스택과 DB 스택은 **따로 뜬다.** 서로를 부르려면 같은 망이 있어야 한다.
docker network inspect waggle-net >/dev/null 2>&1 || docker network create waggle-net >/dev/null

# ── 설정: 없으면 만든다 ───────────────────────────────
rand() {
  if command -v openssl >/dev/null; then openssl rand -hex "$1"
  else head -c "$(( $1 * 2 ))" /dev/urandom | od -An -tx1 | tr -d ' \n' | cut -c "1-$(( $1 * 2 ))"; fi
}

# 계정 비밀번호는 `.env` 와 상관이 없다. 예전에는 `.env` 를 새로 만들 때만 만들어서,
# 설정을 물려받은 설치에서는 **빈 값으로 시드가 돌아** 기본 비밀번호가 박혔다.
# 설치할 때 고를 수 있다:  SEED_PASSWORD='원하는비번' bash waggle-install.sh
ADMIN_PW="${SEED_PASSWORD:-$(rand 8)}"

if [[ -f compose/.env ]]; then
  echo "▸ 기존 설정을 그대로 씁니다 (compose/.env)"
  # 예전 형상(이미지를 실어 보내던 때)이 남긴 줄을 걷어낸다. 그대로 두면 서버가
  # 그때의 **arm64 이미지**를 계속 가리켜 `exec format error` 로 죽는다 — 실제로 그랬다.
  sed -i.bak '/^POSTGRES_IMAGE=/d' compose/.env 2>/dev/null && rm -f compose/.env.bak
else
  echo "▸ 설정을 만듭니다 — 비밀번호는 여기서 임의로 생성합니다"
  PG_PW=$(rand 16); APP_PW=$(rand 16); SECRET=$(rand 32)
  {
    grep -vE '^(POSTGRES_PASSWORD|WAGGLE_APP_PASSWORD|DATABASE_URL_OWNER|DATABASE_URL_APP|SESSION_SECRET|API_PORT)=' compose/.env.example
    # 호스트에 나가는 포트는 처음 설치할 때 고를 수 있다:  API_PORT=3200 bash waggle-install.sh
    # (3000번은 개발하는 사람의 컴퓨터에서 흔히 다른 서버가 쓴다. 쓰던 설치는 `.env` 의 값을 그대로 쓴다.)
    echo "API_PORT=${API_PORT:-3000}"
    echo "POSTGRES_PASSWORD=${PG_PW}"
    echo "WAGGLE_APP_PASSWORD=${APP_PW}"
    echo "DATABASE_URL_OWNER=postgresql://waggle:${PG_PW}@postgres:5432/waggle?schema=public"
    echo "DATABASE_URL_APP=postgresql://waggle_app:${APP_PW}@postgres:5432/waggle?schema=public"
    echo "SESSION_SECRET=${SECRET}"
  } > compose/.env
  chmod 600 compose/.env
  NEW_ENV=1
fi
PORT=$(grep -E '^API_PORT=' compose/.env | cut -d= -f2); PORT=${PORT:-3000}

# **베이스 이미지를 먼저 받아 둔다.**
# 캐시에 다른 아키텍처의 같은 태그가 있으면 컴포즈는 그걸 그냥 쓴다 — 받아 오지 않는다.
# 예전 배포가 남긴 arm64 `postgres:18-alpine` 이 그 자리에 있었고, 컨테이너는
# `exec format error` 로 죽으면서 이유를 화면에 안 남겼다. 여기서 덮어쓴다.
echo "▸ 베이스 이미지를 받습니다"
for img in postgres:18-alpine node:24-alpine; do
  docker pull -q "$img" >/dev/null || { echo "✗ $img 를 받지 못했습니다 — 이 서버에서 도커 레지스트리에 나갈 수 있어야 합니다."; exit 1; }
done

echo "▸ 데이터베이스를 띄웁니다 (앱과 다른 스택입니다)"
# **`--wait` 이 없으면 안 된다.** 스택을 둘로 쪼갠 순간 migrate 는 postgres 를
# depends_on 으로 기다릴 수 없게 됐다. `up -d` 는 «떴다»에서 돌아오므로,
# 처음 만들어지는 DB 가 초기화를 마치기 전에 migrate 가 붙어 그냥 죽는다.
docker compose $DB up -d --wait

echo "▸ 앱을 띄웁니다 (호스트에 나가는 포트는 ${PORT} 하나입니다)"
# `--remove-orphans` — 예전 형상에서 남은 postgres 컨테이너를 걷어낸다.
if ! docker compose $APP up -d --remove-orphans; then
  echo
  echo "✗ 스택이 뜨지 못했습니다. 마지막에 무엇이 죽었는지 그대로 보여 줍니다:"
  echo "──────────────────────────────────────────────────"
  docker compose $APP logs migrate --tail 40 || true
  echo "──────────────────────────────────────────────────"
  exit 1
fi

# ── 계정: 비어 있을 때만 발급 ─────────────────────────
# 테이블 이름은 `app_user` 다. 모델 이름(`User`)이 아니다 — 스키마의 `@@map` 이 그렇게
# 정해 둔다. 예전에는 `"User"` 로 세다가 매번 에러가 났고, 그걸 «계정 0개» 로 읽어
# 이미 시드된 DB 에 시드를 또 돌렸다. 결과는 바뀌지 않았지만 화면에는 실패가 찍혔다.
USERS=$(docker compose $DB exec -T postgres \
  psql -U waggle -d waggle -tAc 'select count(*) from app_user' 2>/dev/null | tr -d '[:space:]' || echo "")
if [[ -n "$USERS" && "$USERS" != "0" ]]; then
  echo "▸ 계정이 이미 있습니다 (${USERS}개) — 건너뜁니다"
else
  # 세어 보지 못했으면(빈 값) **건너뛰지 않는다.** 예전에는 그 자리에서 조용히 넘어가
  # 계정이 하나도 없는 서버가 떴고, 증상은 「아이디 비밀번호가 올바르지 않습니다」였다.
  echo "▸ 계정을 발급합니다"
  if docker compose $APP run --rm -e SEED_PASSWORD="$ADMIN_PW" migrate node prisma/seed.ts >/tmp/waggle-seed.log 2>&1; then
    SEED_DONE=1
  else
    echo "  ✗ 발급하지 못했습니다:"
    tail -6 /tmp/waggle-seed.log | sed 's/^/    /'
  fi
fi

HEALTH=""
for _ in $(seq 1 20); do
  HEALTH=$(curl -fsS "http://127.0.0.1:${PORT}/api/health" 2>/dev/null || true)
  [[ -n "$HEALTH" ]] && break
  sleep 2
done

echo
echo "══════════════════════════════════════════════════"
if [[ -n "$HEALTH" ]]; then
  echo "  설치 완료   $HEALTH"
else
  echo "  ⚠ 응답이 없습니다 — 로그를 보세요:"
  echo "    cd $DIR && docker compose $APP logs api --tail 50"
fi
echo "──────────────────────────────────────────────────"
echo "  주소   http://<이 서버 IP>:${PORT}"
echo "  폴더   $DIR"
if [[ "${SEED_DONE:-0}" == "1" ]]; then
  echo "  계정   admin / lead / member      비번  ${ADMIN_PW}"
  echo "         ↑ 이 화면에만 나옵니다. 지금 적어 두세요."
fi
[[ "${NEW_ENV:-0}" == "1" ]] && echo "  DB 비밀번호는 $DIR/compose/.env 에 있습니다."
echo "══════════════════════════════════════════════════"
echo
echo "  백업       $DIR/backup.sh"
echo "  비번 변경  $DIR/set-password.sh '새비밀번호'"
echo "  팀원 추가  $DIR/add-user.sh <아이디> <이름> [admin|lead|member]"
echo "  상태   cd $DIR && docker compose $APP ps"
echo

exit 0
__PAYLOAD__
HEAD

echo "▸ 하나로 묶습니다"
mkdir -p "$OUT_DIR"
cat "$WORK/head.sh" > "$INSTALLER"
tar -C "$WORK/payload" -czf - . >> "$INSTALLER"
chmod +x "$INSTALLER"
rm -rf "$WORK"
# 날짜가 붙어 있던 시절의 잔해를 치운다.
rm -f "${OUT_DIR}"/waggle-install-*.sh "${OUT_DIR}"/waggle-deploy-*.tar.gz

# ── 만든 것을 열어 본다 ───────────────────────────────
#
# 중단된 빌드가 파일을 반만 쓰고 끝난 적이 있다. 겉보기에는 멀쩡한 크기의 `.sh` 였고,
# 그대로 서버에 올라가 «예전 버전이 도는» 것처럼 보였다 — 원인을 찾는 데 한참 걸렸다.
# 만든 자리에서 풀어 보고, 안 풀리면 여기서 실패한다.
LINE=$(awk '/^__PAYLOAD__$/ { print NR + 1; exit 0; }' "$INSTALLER")
if ! tail -n +"$LINE" "$INSTALLER" | tar tz >/dev/null 2>&1; then
  echo "✗ 만들어진 파일의 payload 를 풀 수 없습니다. 지우고 다시 만드세요: $INSTALLER" >&2
  exit 1
fi
for want in ./app/dist/entry/api.js ./app/node_modules/.prisma ./compose/docker-compose.yml ./add-user.sh; do
  tail -n +"$LINE" "$INSTALLER" | tar tz | grep -q "^${want}" || {
    echo "✗ 들어 있어야 할 것이 없습니다: $want" >&2; exit 1; }
done
echo "▸ payload 확인 완료"

echo
echo "완료: ${INSTALLER}  ($(du -h "$INSTALLER" | cut -f1))"
echo
echo "보내기:"
echo "  rsync -avP ${INSTALLER} <계정>@10.228.197.113:~/"
echo
echo "서버에서:"
echo "  bash $(basename "$INSTALLER")"
