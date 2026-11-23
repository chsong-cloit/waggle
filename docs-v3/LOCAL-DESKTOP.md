# 로컬 모델로 데스크탑 앱 쓰기

사내 vLLM 없이, 이 컴퓨터의 Ollama(예: `qwen3.6`)가 AI 를 맡고 Waggle 데스크탑 앱으로 쓰는 법입니다.
명령은 하나입니다. 안 될 때는 `status` 가 무엇이 안 되는지와 할 일을 같이 말합니다.

```bash
scripts/local-desktop.sh            # 켜기 (Docker · Ollama · 서버 · 앱)
scripts/local-desktop.sh status     # 점검 (아무것도 바꾸지 않습니다)
```

---

## 1. 어떻게 이어져 있나

```
Waggle 데스크탑 앱
   │  http://localhost:<API_PORT>            (이 컴퓨터는 3200, infra/compose/.env 의 API_PORT)
   ▼
api · worker 컨테이너 (Docker, 프로젝트 이름 waggle)
   │  POST /v1/chat/completions             OpenAI 호환 길. 스트리밍, 도구 호출, 생각 끄기가 같은 모양
   ▼
http://host.docker.internal:11434/v1       컨테이너에서 본 이 컴퓨터의 Ollama
   ▼
Ollama 별칭 waggle-code / waggle-text      창 크기(num_ctx)를 박아 둔 이름
   ▼
qwen3.6:latest                             실제 모델. Mac 의 GPU 로 돈다(컨테이너 밖)
```

- 서버는 모델 이름을 `qwen3.6` 이 아니라 **별칭**으로 부릅니다. 코드 짓기는 `waggle-code`, 글 만들기는 `waggle-text` 입니다.
  둘이 같은 모델을 가리키면 메모리에는 한 번만 올라갑니다.
- 별칭을 쓰는 이유: Ollama 는 창을 메모리를 보고 스스로 정하고(작으면 4k), 넘치는 프롬프트를 거절하지 않고
  **앞에서부터 조용히 자릅니다**. 거기에 팀 컨벤션과 도구 설명이 있습니다. 그래서 창을 박은 별칭을 만들고, 서버에도
  같은 값(`LLM_CONTEXT_TOKENS`)을 줍니다. 둘은 `LOCAL_LLM_CONTEXT` 한 칸에서 나옵니다.
- **별도 스택이 아닙니다.** DB, 계정, 이슈, 문서는 그대로이고 api · worker 의 AI 주소만 바뀝니다
  (`infra/compose/docker-compose.local.yml`).

---

## 2. 처음 한 번

| 순서 | 할 일 | 명령 / 비고 |
| --- | --- | --- |
| 1 | Docker Desktop 설치 | Settings › General 의 "Start Docker Desktop when you sign in" 을 켜 두면 재부팅 뒤가 편합니다 |
| 2 | Ollama 설치 | https://ollama.com |
| 3 | 모델 받기 | `ollama pull qwen3.6:latest` (23GB, 망이 닿는 곳에서) |
| 4 | 의존성 | 저장소 폴더에서 `pnpm install` |
| 5 | 설정 | `infra/compose/.env` 에 아래 두 줄 |
| 6 | 처음 띄우기 | `scripts/local-desktop.sh --build` (이미지 빌드, 몇 분, 인터넷 필요) |
| 7 | 계정 | DB 가 비어 있으면 시드 (아래) |

`infra/compose/.env`:

```bash
LOCAL_LLM_MODEL=qwen3.6:latest
LOCAL_LLM_CONTEXT=32768
```

계정이 없을 때(DB 를 처음 만들었을 때) 한 번:

```bash
docker compose -f infra/compose/docker-compose.yml run --rm migrate npx prisma db seed
```

개발 시드의 계정은 `admin` · `lead` · `member`, 비밀번호는 셋 다 `waggle-dev` 입니다(로컬 개발 전용).

---

## 3. 매일 쓰기

### 명령

| 명령 | 하는 일 |
| --- | --- |
| `scripts/local-desktop.sh` | Docker 켜기 → Ollama 켜기 → 망 · DB → 별칭 → 서버(로컬 모델 형상) → **앱(개발 모드)** |
| `scripts/local-desktop.sh --app` | 위와 같고, 마지막에 **패키징한 Waggle.app** 을 엽니다. 앱이 없거나 보는 주소가 다르면 다시 만듭니다(20초 안팎) |
| `scripts/local-desktop.sh --server` | 서버까지만. 앱은 이미 떠 있을 때 |
| `scripts/local-desktop.sh --build` | 서버 이미지를 다시 빌드합니다. 처음, pull 이나 브랜치를 바꾼 뒤, 서버 코드를 고친 뒤 |
| `scripts/local-desktop.sh status` | 점검만. 안 되는 것(✗)과 살펴볼 것(!)마다 할 일(→)을 말합니다 |
| `scripts/local-desktop.sh stop` | 앱 스택을 내리고 모델을 메모리에서 내립니다. DB, 데이터, 받은 모델은 그대로 |

옵션은 섞어 씁니다: `scripts/local-desktop.sh --app --build`.

이미 떠 있는 것은 건드리지 않습니다. 떠 있는 서버에서 다시 실행하면 컨테이너를 새로 만들지 않고 3초쯤에 끝납니다.

### 개발 모드와 패키징한 앱 중 무엇을 쓰나

| | 개발 모드 (옵션 없이) | 패키징한 앱 (`--app`) |
| --- | --- | --- |
| 화면 코드를 고치면 | 바로 반영 | 다시 패키징해야 반영 (`rm apps/desktop/release/.waggle-server-url` 후 `--app`) |
| 터미널 | 열어 두어야 합니다. 닫으면 앱도 닫힙니다 | 필요 없습니다 |
| 서버 주소 | 화면 서버(5274)가 `/api` 를 `API_PORT` 로 넘깁니다 | 빌드할 때 `http://localhost:<API_PORT>` 를 박습니다 |
| 이럴 때 | Waggle 을 고치면서 쓸 때 | 쓰기만 할 때 |

**둘을 동시에 띄울 수 없습니다.** 앱은 한 번에 하나만 뜹니다. 하나가 떠 있으면 다른 하나는
「이미 실행 중인 창이 있어 새로 띄우지 않았습니다」 를 남기고 바로 꺼집니다. 스크립트가 서버를 띄우기 전에 이걸 보고 멈춥니다.

### 앱에서

1. `lead`(또는 받은 계정)로 로그인합니다.
2. 코딩 세션: 시작 화면의 «작업 폴더» 에서 폴더를 고르고 말을 겁니다. 앱이 그 폴더를 열고 서버에 붙습니다(로컬 실행 평면).
3. 문서 세션: 바로 물으면 됩니다. 글 만들기는 생각을 끈 채로 돌아서 몇 초 안에 첫 글자가 나옵니다.
4. 첫 요청은 모델을 메모리에 올리느라 10~30초 더 걸립니다. Ollama 는 5분 동안 안 쓰면 모델을 내립니다.

### 컴퓨터를 껐다 켠 뒤

컨테이너는 `restart: unless-stopped` 라서 Docker Desktop 이 뜨면 **로컬 모델 형상 그대로** 다시 뜹니다.
Ollama 만 켜져 있으면 됩니다. 확실하게 하려면 그냥 `scripts/local-desktop.sh` 를 실행합니다(꺼진 것만 켭니다).

---

## 4. 설정 바꾸기

전부 `infra/compose/.env` 에 적고 `scripts/local-desktop.sh --server` 로 다시 띄웁니다. **별칭과 서버를 한쪽만 손으로 고치지 않습니다.**

| 바꿀 것 | 칸 | 비고 |
| --- | --- | --- |
| 모델 | `LOCAL_LLM_MODEL` | 먼저 `ollama pull <태그>`. 코드 짓기 모델은 도구 호출을 할 줄 알아야 합니다(스크립트가 확인) |
| 용도별 모델 | `LOCAL_LLM_MODEL_CODE` · `LOCAL_LLM_MODEL_TEXT` | 다른 모델 둘은 메모리에 따로 올라갑니다. 48GB 에서 둘을 같이 올릴 자리는 없습니다 |
| 창 크기 | `LOCAL_LLM_CONTEXT` (기본 32768) | 메모리가 넉넉하면 65536. 따옴표 없이 숫자만 |
| 답 몫 | `LOCAL_LLM_MAX_TOKENS` (기본 8000) | 창의 절반을 넘으면 스크립트가 막습니다 |
| 생각 (글) | `LOCAL_LLM_REASONING_TEXT` (기본 `none`) | 켜면 문서 세션 첫 글자가 분 단위로 늦습니다 |
| 생각 (코드) | `LOCAL_LLM_REASONING_CODE` (기본 비움 = 모델 기본) | `none` · `low` · `medium` · `high` |
| 서버 포트 | `API_PORT` | 바꾸면 `--app` 이 앱을 다시 만듭니다. 개발 모드는 그대로 따라갑니다 |
| Ollama 주소 | `LOCAL_OLLAMA_API`(이 컴퓨터에서) · `LOCAL_LLM_URL`(컨테이너에서) | 다른 컴퓨터의 Ollama 를 쓸 때만 |

**사내 vLLM 으로 되돌리기**: 오버레이 없이 다시 띄웁니다.

```bash
docker compose -f infra/compose/docker-compose.yml up -d
```

로컬 모델로 다시 가려면 `scripts/local-desktop.sh --server`.

---

## 5. 상황별 대처

먼저 `scripts/local-desktop.sh status` 를 돌립니다. 대부분은 거기 나온 → 를 따라 하면 끝납니다.
아래는 증상으로 찾는 표입니다.

### 켜기 단계

| 증상 | 원인 | 할 일 |
| --- | --- | --- |
| 「Docker 가 2분 안에 뜨지 않았습니다」 | Docker Desktop 이 업데이트 중이거나 멈춤 | Docker Desktop 을 직접 열고 고래 아이콘이 멈춘 뒤 다시 실행 |
| 「Ollama 가 응답하지 않습니다」 | Ollama 가 꺼져 있음 | 메뉴 막대의 Ollama 아이콘 확인. 없으면 응용 프로그램에서 Ollama 열기, 또는 터미널에서 `ollama serve` |
| 「쓸 모델을 정하지 않았습니다」 | `.env` 에 `LOCAL_LLM_MODEL` 없음 | `LOCAL_LLM_MODEL=qwen3.6:latest` 한 줄 |
| 「Ollama 에 … 이(가) 없습니다」 | 모델을 안 받음, 태그 오타 | `ollama list` 로 이름 확인, 없으면 `ollama pull <태그>` |
| 「… 은(는) 도구 호출을 하지 못합니다」 | 코드 짓기 모델이 tools 를 지원하지 않음 | `LOCAL_LLM_MODEL_CODE` 를 도구 호출이 되는 모델로 (qwen3.6 은 됩니다) |
| 「LOCAL_LLM_MAX_TOKENS 가 창의 절반을 넘습니다」 | 답 몫이 너무 큼 | 창을 키우거나 답 몫을 줄임 |
| 「LOCAL_LLM_CONTEXT 는 따옴표 없는 숫자여야 합니다」 | `"65536"` 처럼 적음 | 따옴표를 뺍니다 |
| 「별칭 … 을 만들지 못했습니다」 | Ollama 가 오래돼 `/api/create` 의 `from` 을 모름, 또는 디스크 부족 | Ollama 업데이트, 디스크 확인 |
| 「서버 이미지가 아직 없어 빌드합니다」 후 오래 멈춤 | 빌드가 기반 이미지 · npm · apt 를 내려받는 중 | 망이 닿는지 확인. **망이 없는 곳에 가기 전에** 한 번 `--build` 해 둡니다 |
| 「DB 가 2분 안에 준비되지 않았습니다」 | DB 컨테이너가 죽음(디스크 부족, 볼륨 문제) | `docker compose -f infra/compose/docker-compose.db.yml logs postgres --tail 50` |
| 「서버(컨테이너)에서 로컬 모델이 보이지 않습니다」 | 컨테이너에서 Ollama 에 못 닿음 | Ollama 가 켜져 있는지. 리눅스면 `OLLAMA_HOST=0.0.0.0` 으로 Ollama 를 다시 띄웁니다 |
| 「API 가 응답하지 않습니다」 | 포트를 다른 프로그램이 씀, api 가 죽음 | `lsof -nP -iTCP:3200` 으로 누가 쓰는지. 아니면 `docker compose -f infra/compose/docker-compose.yml logs api --tail 80` |
| `up.sh` 가 「.env 에서 아직 비어 있습니다: POSTGRES_PASSWORD …」 | `up.sh` 는 운영용 문이라 개발용 기본값을 막습니다 | 이 컴퓨터에서는 `up.sh` 대신 `scripts/local-desktop.sh` 를 씁니다 |

### 앱 단계

| 증상 | 원인 | 할 일 |
| --- | --- | --- |
| 개발 모드 창이 안 뜨고 「이미 실행 중인 창이 있어 새로 띄우지 않았습니다」 | 패키징한 앱이 떠 있음(한 번에 하나) | 그 앱을 쓰거나 ⌘Q 로 끄고 다시 실행 |
| `--app` 으로 열었는데 개발 모드 창이 앞으로 옴 | 개발 모드가 떠 있음 | 개발 모드 터미널에서 Ctrl+C 후 다시 `--app` |
| 개발 모드가 「Error: Electron uninstall」 로 죽음 | Electron 바이너리가 안 받아짐 | `pnpm ensure:electron` (첫 회는 망 필요) |
| 개발 모드 창이 빈 화면 | 5274 포트를 다른 것이 씀 | `lsof -nP -iTCP:5274` 로 찾아 끄고 다시 실행 |
| 앱 첫 화면에 «서버 주소 없이 빌드» 안내 | `WAGGLE_SERVER_URL` 없이 패키징한 앱 | `scripts/local-desktop.sh --app` (주소를 박아 다시 만듭니다) |
| 「서버에 연결할 수 없습니다」 | 서버가 꺼짐, 또는 앱이 다른 포트를 봄 | `status`. 서버가 꺼졌으면 `--server`, 앱 주소가 다르면 `--app` |
| 로그인 실패 | 계정 없음(DB 를 새로 만듦), 비밀번호 틀림 | 시드(2절). 개발 시드 비밀번호는 `waggle-dev` |
| 로그인이 「잠시 뒤 다시」 로 막힘 (429) | 틀린 로그인을 짧은 시간에 여러 번 | 안내된 시간만큼 기다립니다. 서버를 다시 띄우면 풀립니다 |
| 패키징한 앱만 로그인이 안 되고 개발 모드는 됨 | `CORS_ORIGINS` 에 `waggle-app://desktop` 이 빠짐 | `.env` 의 `CORS_ORIGINS` 에 더하고 `--server` (`status` 가 알려 줍니다) |
| 다른 컴퓨터로 옮긴 앱이 «확인되지 않은 개발자» 로 막힘 | 서명하지 않은 앱 | Finder 에서 오른쪽 클릭 «열기», 그래도 막히면 `xattr -dr com.apple.quarantine /Applications/Waggle.app` |
| 코딩 세션 「작업 폴더 없음」 | 폴더를 안 고름 | 입력 위 띠에서 폴더를 고릅니다. 고르기 전에는 보내기가 꺼져 있습니다 |
| 코딩 세션 「앱이 꺼져 있습니다」 | 앱의 연결이 끊김(잠자기 뒤 등) | 몇 초 기다립니다(최대 5초 늦게 붙습니다). 계속되면 앱을 다시 엽니다 |

### AI 단계

| 증상 | 원인 | 할 일 |
| --- | --- | --- |
| 첫 답만 10~30초 늦음 | 모델을 메모리에 올리는 중 | 정상입니다. 5분 안 쓰면 다시 내려갑니다 |
| 전부 몇 배로 느림 | 메모리가 모자라 스왑이 참 | `status` 의 «스왑». `ollama ps` 로 다른 모델이 올라와 있으면 `ollama stop <모델>`. 쓰지 않는 컨테이너(E2E 스택 등)를 멈춥니다: `docker compose -p waggle-e2e stop` (`pnpm e2e:down` 은 데이터까지 지웁니다) |
| 문서 세션 답이 분 단위로 늦음 | 글 만들기의 생각이 켜짐 | `LOCAL_LLM_REASONING_TEXT=none` 후 `--server` |
| 턴이 「LLM 호출 실패 404」 로 죽음 | 별칭이 없음(Ollama 를 다시 설치함 등) | `scripts/local-desktop.sh --server` (별칭을 다시 만듭니다) |
| 답이 팀 컨벤션 · 도구를 잊은 것처럼 굶 | 창이 어긋나 프롬프트 앞이 잘림 | `status` 의 «창» 줄 확인 → `--server` |
| 긴 문서 · 큰 저장소에서 답이 엉뚱함 | 창이 작음 | `LOCAL_LLM_CONTEXT=65536` 후 `--server` (메모리 확인) |
| 코딩 세션이 「수정하겠습니다」 만 하고 끝남 | 작은 모델(e4b 급) | qwen3.6 을 씁니다. 그래도 그러면 「계속」 이라고 이어 말합니다 |
| 「서버가 다시 시작되어 멈췄습니다」 로 턴이 닫힘 | 턴 중에 worker 가 재시작됨 | 다시 보냅니다. 반쯤 된 편집을 두 번 내보내지 않으려고 이어 가지 않습니다 |
| 서버가 사내 vLLM 을 보고 있음 (`status` 의 «로컬 모델이 아닌 곳») | 누가 오버레이 없이 `up -d` 함 | `scripts/local-desktop.sh --server` |
| 덮개를 닫은 사이 일이 멈춤 | 잠자기 | 오래 걸리는 일은 깨어 있을 때 돌립니다 |

### 코드를 바꾼 뒤

| 증상 | 원인 | 할 일 |
| --- | --- | --- |
| 서버의 새 기능이 안 보임 | 기본이 빌드 생략이라 옛 이미지로 돎 | `scripts/local-desktop.sh --server --build`. `status` 가 «이미지가 마지막 커밋보다 먼저» 로 알려 줍니다(커밋하지 않은 수정은 못 잡습니다) |
| 화면의 새 기능이 패키징한 앱에 안 보임 | 앱은 빌드 시점의 화면 코드 | `rm apps/desktop/release/.waggle-server-url` 후 `--app`, 또는 개발 모드로 |
| contracts 를 고쳤더니 개발 모드가 깨짐 | contracts 빌드 전 | `pnpm dev:desktop` 이 먼저 `build:contracts` 를 돌립니다. 스크립트로 다시 실행 |

### 로컬로 안 되는 것 (정상)

「AI에게 맡기기」(팀의 저장소와 의존성 설치), 코드 저장소 연동, 메신저, 오류 추적은 바깥 서비스를 부르므로 그 서비스에 닿아야 합니다.

---

## 6. 내리기와 지우기

| 할 일 | 명령 | 되돌릴 수 있나 |
| --- | --- | --- |
| 앱 스택 내리기 + 모델 메모리에서 내리기 | `scripts/local-desktop.sh stop` | 예. 다시 켜면 그대로 |
| DB 까지 내리기 | `docker compose -f infra/compose/docker-compose.db.yml down` | 예. 데이터는 볼륨에 남습니다 |
| 데이터 지우기 | `docker volume rm waggle_pgdata` | **아니요.** 감사 기록, 이슈, 문서가 전부 사라집니다. 먼저 `scripts/backup.sh` |
| 받은 모델 지우기 | `ollama rm qwen3.6:latest` | 다시 받으면 됩니다(23GB) |

---

## 7. 손으로 확인하기

서버와 같은 방식으로 모델에 직접 묻기(이 컴퓨터에서):

```bash
curl -s http://127.0.0.1:11434/v1/chat/completions -H 'Content-Type: application/json' -d '{"model":"waggle-text","messages":[{"role":"user","content":"안녕"}],"reasoning_effort":"none"}'
```

별칭의 창 크기:

```bash
curl -s http://127.0.0.1:11434/api/show -d '{"model":"waggle-code"}' | grep -oE 'num_ctx +[0-9]+'
```

서버가 실제로 받은 AI 설정:

```bash
docker compose -f infra/compose/docker-compose.yml exec api sh -c 'echo $LLM_BASE_URL $LLM_MODEL_CODE $LLM_CONTEXT_TOKENS $LLM_MAX_TOKENS'
```

지금 메모리에 올라온 모델:

```bash
ollama ps
```

로그:

```bash
docker compose -f infra/compose/docker-compose.yml logs api worker --tail 100
```

---

관련: `scripts/local-desktop.sh`(이 문서의 명령) · `scripts/local-llm.sh`(별칭과 오버레이, `pnpm local:up`) ·
`infra/compose/docker-compose.local.yml` · `AGENTS.md` 「로컬 모델」(모델별로 재 본 표) · `README.md` 「사내망 없이」.
