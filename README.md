# Waggle

개발팀용 AI 통합 플랫폼 — 팀이 승인한 문서만 모든 팀원의 AI에 유통하는 **팀 컨텍스트 유통망**과, 그 위에 올라가는 AI 네이티브 스프린트 도구.

이 저장소는 제품 코드를 담습니다. 기획 산출물(PRD·UX 스파인·아키텍처 스파인·SPEC 커널)은 `claude-code-im` 저장소의 `_bmad-output/`에 있습니다 — SPEC Constraints에 따라 **claude-code-im은 패턴 학습·참고 전용**이며 코드를 복사하지 않습니다.

## 현재 상태 — MVP 에픽 전부 완료 (Epic 1–9)

문서를 만들고 → 승인 게이트를 통과시키면 → 팀 문서가 되고 → MCP로 팀원 AI에 유통되고 →
보드·번들·캘린더가 그 위에서 돌고 → AI 런이 초안을 만들면 사람이 승인해 정본에 넣습니다.
**모든 결정이 감사에 남고, AI가 죽어도 각 기능은 저하된 형태로 계속 동작합니다.**

| 에픽 | FR | 상태 |
| --- | --- | --- |
| 1 프로젝트·팀 문서 유통망 | FR-1·2·5·17·22·23·25 | ✅ |
| 2 MCP 컨텍스트 서버 | FR-3 | ✅ |
| 3 스프린트 보드 | FR-6 | ✅ |
| 4 컨텍스트 번들 | FR-4 | ✅ |
| 5 캘린더·회의 연동 | FR-11·12 | ✅ |
| 6 AI 실행 레일 | FR-16 | ✅ |
| 7 AI 분해·추정 | FR-7·8 | ✅ |
| 8 비개발자 워크스페이스 | FR-18·19 | ✅ |
| 9 팀 문서 자연어 질의 | FR-24 | ✅ |
| 10–13 (DoD 검증 · 파티모드 · 코딩 에이전트 · 컨텍스트 메시) | FR-9·10·13·14·15·20·21·26 | v1.x |

8 서피스 전부 **실데이터**입니다 — 픽스처 파일은 삭제했습니다.

### AI 없이 되는 것 / AI가 불안정할 때

MVP 설계의 축입니다. AI를 꺼도 **문서 유통망·보드·번들·캘린더·MCP 배포**는 그대로 동작하고,
AI 계층은 실패할 때 기능을 끄는 대신 **저하된 형태**로 내려갑니다.

| 기능 | AI 불가 시 |
| --- | --- |
| 문서 질의 (FR-24) | 검색은 그대로 — 요약만 포기하고 원문 절을 인용과 함께 보여줍니다 (`state: degraded`) |
| 워크스페이스 채팅 (FR-18) | 사용자 메시지는 **LLM 호출 전에 확정** — 장애로 사라지지 않고, 답변에 저하 표시가 남습니다 |
| 코드인터프리터 (FR-19) | 계획 생성만 실패 — 사용자가 코드를 직접 채워 승인하면 실행됩니다 |
| 분해·추정 (FR-7·8) | 런이 실패로 종결되고 보드는 영향받지 않습니다. 재시도는 `failed` 에만 열립니다 |
| 보드·번들·캘린더 | LLM을 호출하지 않습니다 — 결정적 신호만 씁니다(AD-14) |

네트워크가 끊기면 각 화면은 **마지막으로 받은 데이터를 지우지 않고** 오프라인 배지를 답니다 —
비면 "할 일이 없다"로 오독되기 때문입니다.

### 검증

```bash
pnpm check              # 타입 + 배선 + 화면 도달성 + 용어. 스택 없이 돕니다
```

| 검사 | 무엇을 잡나 |
|---|---|
| `typecheck` | 4 패키지 |
| `check:wiring` | **서버에만 있고 화면이 안 부르는 API.** v1 의 실패("API 는 있고 버튼이 없었다")가 v2 에 재발한 자리를 기계가 본다 — 새 구멍이 생기면 실패한다(래칫) |
| `check:screens` | 화면이 셸에 등록되어 있고 **가는 길이 있는가**(R-82). 단축키 충돌도 본다 |
| `check:terms` | 화면 이름과 용어표가 갈라졌는가. 버린 말이 화면에 다시 나타났는가 |

스택이 필요한 것:

```bash
pnpm e2e:up && pnpm test:e2e    # v2 스모크 (test/v2-core.e2e.mjs)
pnpm test:unit                  # 스택 없이 도는 단위 시험 12개
```

> **v1 E2E 19개는 `test/_v1/` 로 옮겼습니다 — 돌지 않습니다.**
> Keycloak 렐름·JWT 클레임·없어진 라우트(`/api/approvals`)를 향해 있어 토큰만 바꿔서는
> 고칠 수 없습니다. 목록에 남겨 두면 「18스위트 통과」 같은 문장이 문서에 적히므로
> 러너에서 뺐고, 단언은 참고 자료로 남겼습니다(`test/_v1/README.md`).

E2E 는 기능 목록이 아니라 **깨지면 제품이 거짓말을 하게 되는 것**을 잽니다: 인증이 실제로
막는가, 승인 안 된 문서가 근거로 새지 않는가, 남의 개인 문서가 검색에 안 나오는가, 올린
첨부가 그대로 내려오는가, 승인 요청이 승인자에게 실제로 도착하는가, 이벤트 스트림이 붙는가.

## 실행

```bash
pnpm install && pnpm dev
```

`http://localhost:5273` — 데스크톱은 `pnpm dev:desktop`.

기타 스크립트: `pnpm typecheck`(워크스페이스 전체), `pnpm build`, `pnpm build:desktop`, `pnpm package:desktop`.

> **Electron 바이너리**: `pnpm install` 의 `allowBuilds` 는 스토어의 평문 키에는 postinstall 을
> 돌리지만 peer 로 해석된 사본에는 돌지 않을 때가 있고, `apps/desktop` 이 링크하는 것은 후자입니다.
> 그러면 설치는 성공했는데 `electron-vite dev` 만 `Error: Electron uninstall` 로 죽습니다 —
> 메시지가 원인을 전혀 가리키지 않습니다. `pnpm dev:desktop` 이 실행 전에
> `scripts/ensure-electron.mjs` 로 확인하고 없으면 받아 오므로 보통은 신경 쓸 일이 없습니다.
> 사내망에서 내려받기가 막히면 `ELECTRON_MIRROR` 를 설정하세요.

## 스택 띄우기

```bash
./scripts/up.sh --stub --seed
```

**한 줄로 되지 않습니다 — 그래서 스크립트가 있습니다.** 실제로는 셋을 순서대로 해야 합니다.

| # | 무엇 | 왜 |
|---|---|---|
| ① | `docker network create waggle-net` | 두 스택이 서로를 부르려면 같은 망이어야 하고, 그 망은 어느 한쪽 소유가 아니어야 합니다 |
| ② | DB 스택 (`docker-compose.db.yml`) | **앱과 수명이 다릅니다.** 앱을 다시 배포해도 DB 는 그 자리에 있습니다 |
| ③ | 앱 스택 (`docker-compose.yml`) | migrate → api(healthy) → worker 순서가 강제됩니다 |

①을 건너뛰면 첫 명령이 `network waggle-net declared as external, but could not be found`
로 죽습니다. 순서를 사람이 외우게 하지 않으려고 `scripts/up.sh` 가 셋을 묶습니다 —
몇 번을 실행해도 같은 결과가 됩니다.

설정은 `infra/compose/.env` 이고, 없으면 스크립트가 `.env.example` 을 복사해 주고
**채워야 할 값 셋**을 알려 줍니다(`POSTGRES_PASSWORD` · `WAGGLE_APP_PASSWORD` · `SESSION_SECRET`).

- `--stub` — 개발용 LLM 스텁을 함께 띄웁니다. 사내 vLLM 을 보는 형상이면 **빼세요.**
- `--seed` — 최초 1회 팀·계정·프로젝트를 발급합니다.
- `--down` — 앱 스택만 내립니다. DB 와 첨부 볼륨은 그대로 둡니다.
- `--local` — AI 를 이 컴퓨터의 Ollama 로 돌립니다(아래).
- `--no-build` — 이미지를 다시 빌드하지 않습니다. 망이 없을 때 씁니다.

**Keycloak 은 없습니다** — v2 인증은 서버 발급 계정 + 세션 토큰입니다(A-18).

### 사내망 없이 — 로컬 모델(Ollama)

인증 · DB · 격리 실행 · 화면은 원래 이 컴퓨터 안에서 돕니다. 바깥에 기대는 것은 **AI 주소(사내 vLLM) 하나**이고,
그것을 이 컴퓨터의 [Ollama](https://ollama.com) 로 돌리면 사내망이 닿지 않는 곳에서도 전부 돕니다.

```bash
ollama pull <모델 태그>                 # 망이 닿는 곳에서 미리 — 도구 호출이 되는 모델이어야 코딩 세션이 돕니다
echo 'LOCAL_LLM_MODEL=<모델 태그>' >> infra/compose/.env
pnpm local:up                           # 망이 없으면: pnpm local:up --no-build
```

데스크탑 앱으로 쓸 때는 `scripts/local-desktop.sh` 하나로 Docker · Ollama · 서버 · 앱까지 켜고, `scripts/local-desktop.sh status` 로
무엇이 안 되는지 봅니다. 상황별 대처는 [`docs-v3/LOCAL-DESKTOP.md`](docs-v3/LOCAL-DESKTOP.md).

같은 스택 · 같은 DB 에서 api · worker 의 AI 주소만 바뀝니다(`docker-compose.local.yml`). 되돌릴 때는 오버레이 없이
다시 띄웁니다: `docker compose -f infra/compose/docker-compose.yml up -d`. `scripts/up.sh` 로 띄우는 형상이면 `--local` 을 붙입니다.

- **창을 박은 별칭을 만듭니다.** Ollama 는 창을 컴퓨터의 메모리를 보고 스스로 정하고, 넘치는 프롬프트를 거절하지 않고
  앞에서부터 조용히 자릅니다. 스크립트가 `LOCAL_LLM_CONTEXT`(기본 32768)로 별칭 `waggle-code` · `waggle-text` 를 만들고
  서버에 같은 값을 줍니다. 메모리가 넉넉하면 65536 을 권합니다.
- **용도별로 다른 모델**을 쓰려면 `LOCAL_LLM_MODEL_CODE` · `LOCAL_LLM_MODEL_TEXT`. 서로 다른 모델 둘은 메모리에 따로 올라갑니다.
- **글 만들기는 생각을 끈 채로 돕니다**(`LOCAL_LLM_REASONING_TEXT`, 기본 `none`). 켜면 문서 세션의 첫 글자가 분 단위로 늦습니다.
  코드 짓기는 모델의 기본을 따릅니다(`LOCAL_LLM_REASONING_CODE`).
- **어떤 모델을 쓸지**는 `AGENTS.md` 「로컬 모델」 의 재 본 표를 보세요. 48GB 맥에서는 `qwen3.6` 하나로 두 용도를 다 맡기는 것이
  가장 빨랐고, 9.5GB 급(e4b)은 코딩 세션을 끝까지 하지 못했습니다.
- **망이 없는 곳에 가기 전에** 해 둘 것: 모델 받기 · 이미지 빌드(`pnpm local:up` 한 번) · `pnpm install`.
  빌드는 기반 이미지 · npm · apt 를 내려받으므로, 가서는 `--no-build` 로 띄웁니다.
- 로컬이 아닌 채로 남는 것: 「AI에게 맡기기」(팀의 저장소와 의존성 설치) · 코드 저장소 · 메신저 · 오류 추적 연동.
  바깥 서비스를 부르는 기능이라 그 서비스에 닿아야 합니다.

### 백업

기록은 **설계상 지워지지 않습니다**(감사·실행 이력·승인 스냅샷). 지워지지 않는 것을 쌓는
제품에서 백업은 선택이 아니라 전제입니다.

```bash
./scripts/backup.sh                 # DB 덤프 + 첨부 볼륨을 ./backups/<날짜> 에
./scripts/restore.sh ./backups/…    # 되돌리기 (지금 데이터를 덮어씁니다)
```

`.env` 는 **담기지 않습니다** — 비밀이 백업 파일에 섞이면 백업을 옮기는 것 자체가 사고가 됩니다.
백업은 「되돌려 본 적 있는 것」만 백업입니다. 분기에 한 번은 빈 서버에 복구해 보세요.

- **마이그레이션은 전용 `migrate` 스텝에서 1회 실행되고, 성공해야 api 가 뜹니다**(A-15).
  api·worker 가 각자 돌리면 동시 기동 시 경합하고, 런타임 이미지에는 `prisma` CLI 를 아예
  넣지 않아 스키마를 바꿀 도구 자체가 없습니다.
- **api 는 `/api/health` 가 200 이 되어야 healthy 가 되고, worker 는 그 뒤에 뜹니다.**
  이 프로브는 DB 왕복까지 포함합니다 — 프로세스만 살아 있는 상태를 healthy 로 보고하면
  `docker compose ps` 가 배포한 사람을 속입니다.
- `--profile stub` 은 **개발용 LLM 스텁**을 함께 띄웁니다. 사내 vLLM 을 보는 형상
  (`infra/compose/.env` 의 `LLM_BASE_URL`)이면 붙이지 마세요. api 는 llm 에 의존하지
  않으므로 스텁 없이도 정상 기동합니다.

최초 1회, 팀·계정·프로젝트를 발급합니다(A-18 — 앱에는 계정 만드는 화면이 없습니다):

```bash
docker compose -f infra/compose/docker-compose.yml run --rm migrate npx prisma db seed
```

그다음 별도 터미널에서 `pnpm dev`.

| | 주소 |
| --- | --- |
| SPA (Vite dev) | http://localhost:5273 |
| 데스크탑 dev renderer | http://localhost:5274 |
| API | http://localhost:${API_PORT} (`infra/compose/.env`, 기본 3000) |

### 계정 — 발급해서 배포합니다

| 로그인 아이디 | 이름 | 역할 | 기본 권한 |
| --- | --- | --- | --- |
| `admin` | 홍길동 | admin | `*` |
| `lead` | 김서연 | lead | 이슈 생성·편집·전이 + 스프린트·워크플로 관리 |
| `member` | 박도현 | member | 이슈 생성·편집·전이 |

비밀번호는 셋 다 `waggle-dev` 입니다 — **로컬 개발 전용**. 운영 시드는 비밀번호를 주입하세요:

```bash
docker compose -f infra/compose/docker-compose.yml run --rm -e SEED_PASSWORD='...' migrate npx prisma db seed
```

권한 표는 역할 기본값이고, DB 에 권한 스킴(`PermissionScheme`)이 있으면 그쪽이 이깁니다.

**시드 이후에 늘어나는 계정은 초대 링크로 줍니다.** 관리자가 조직 설정에서 계정을 만들면
비밀번호가 아니라 **1회용 링크**가 나오고, 비밀번호는 받은 사람이 정합니다(72시간·1회).

예전에는 관리자가 만든 비밀번호가 화면에 한 번 뜨고 그걸 메신저로 보내는 것이 유일한
전달 경로였습니다. 그러면 **관리자가 남의 비밀번호를 아는 상태**가 만들어지고, 무엇보다
비밀번호를 채팅에 붙이는 관행이 제품 때문에 생깁니다. 잊어버렸을 때도 같은 길입니다 —
「초대 링크 다시 만들기」이지 「비밀번호 재발급」이 아닙니다.

## 로그인

v2 에는 외부 인증 발급 주체가 없습니다. **서버가 계정을 갖고 세션 토큰을 발급합니다.**

```
아이디·비밀번호 ──▶ POST /api/auth/login ──▶ 토큰 ──▶ Bearer ──▶ GET /api/me
                     (bcrypt 검증)            (SESSION_TTL_HOURS)
```

토큰은 `sessionStorage` 에 두고 부팅 때 `/api/me` 로 확인합니다 — 유효하면 로그인 화면을
렌더하지 않습니다. **연결이 안 될 때는 토큰을 버리지 않습니다**: 서버가 잠깐 죽었다고
다시 로그인시키면 돌아왔을 때 사용자는 이유를 모른 채 쫓겨나 있습니다.

> v1 의 Keycloak · Authorization Code + PKCE 경로는 없어졌습니다. main 프로세스에 남아 있는
> 루프백 콜백 리스너와 `waggle://` 딥링크는 그 시절 배선이고, 지금 로그인 경로는 쓰지 않습니다.

### 권한

역할은 3단입니다 — `admin` · `lead` · `member`. 권한 없는 탭은 비활성이 아니라
**렌더 자체가 없습니다**(EXPERIENCE.md permission-denied 기본 규칙).

## 배포

### 서버 — 단일 호스트 Compose 스택 하나 (A-18)

빌드 컨텍스트가 저장소 루트(`context: ../..`)라 **호스트에 저장소 전체가 있어야** 합니다 —
서버가 `@waggle/contracts` 워크스페이스에 의존하기 때문입니다.

1. `infra/compose/.env` 를 만듭니다(저장소에 없습니다 — `.gitignore`).

   ```
   POSTGRES_PASSWORD=…
   WAGGLE_APP_PASSWORD=…
   DATABASE_URL_OWNER=postgresql://waggle:<POSTGRES_PASSWORD>@postgres:5432/waggle?schema=public
   DATABASE_URL_APP=postgresql://waggle_app:<WAGGLE_APP_PASSWORD>@postgres:5432/waggle?schema=public
   SESSION_SECRET=<32자 이상>
   CORS_ORIGINS=waggle-app://desktop,https://waggle.사내주소
   API_PORT=3000
   LLM_BASE_URL=http://<사내 vLLM>/v1
   LLM_MODEL_CODE=…
   LLM_MODEL_TEXT=…
   LLM_API_KEY=…
   ```

   - `SESSION_SECRET` 이 32자 미만이면 **기동을 거부합니다**(`config.ts` 의 zod 검증).
   - `WAGGLE_APP_PASSWORD` 는 pgdata 볼륨이 빈 **최초 1회만** 반영됩니다. 나중에 바꾸려면
     `ALTER ROLE waggle_app PASSWORD …` 를 직접 해야 합니다.
   - `CORS_ORIGINS` 에 **데스크탑 앱 오리진(`waggle-app://desktop`)** 이 반드시 들어갑니다 —
     빠지면 앱이 로그인 프리플라이트부터 막히고, 증상은 「서버에 연결할 수 없습니다」입니다.

2. 띄웁니다. `migrate` → `api`(healthy) → `worker` 순서가 강제됩니다.

   ```bash
   docker compose -f infra/compose/docker-compose.yml up -d --build
   ```

3. 최초 1회만 시드합니다(위 「계정」 참조).

4. 확인합니다.

   ```bash
   curl -s http://localhost:3000/api/health
   ```

5. 갱신 배포는 `git pull` 후 2번을 다시 돌리면 됩니다. 마이그레이션은 **forward-only** 이고,
   롤백은 이전 이미지 태그입니다.

### 데스크탑 앱 — 서버 주소는 빌드 시점에 박습니다

A-18 상 서버 주소는 **배포 형상이 정하고 사용자에게 묻지 않습니다.** 그래서 패키징할 때
`WAGGLE_SERVER_URL` 을 주입합니다 — 이 값 하나가 renderer 의 API 주소(`VITE_API_BASE`)와
main 의 CSP `connect-src` · 항해 허용 목록을 동시에 채웁니다.

```bash
WAGGLE_SERVER_URL=https://waggle.사내주소 pnpm package:desktop
```

산출물은 `apps/desktop/release/` 입니다. `package:desktop` 은 `electron-builder --dir` 이라
**언팩 디렉터리**만 만듭니다. 설치 파일은 `--dir` 없이 만듭니다(크로스 빌드는 안 됩니다 —
dmg 는 macOS 에서, nsis 는 Windows 에서):

```bash
WAGGLE_SERVER_URL=https://waggle.사내주소 pnpm --filter @waggle/desktop exec electron-builder --mac dmg
```

- `WAGGLE_SERVER_URL` 없이 빌드하면 빌드가 경고하고, 그렇게 만든 앱은 창에
  **「서버 주소가 없는 빌드입니다」** 를 띄웁니다 — 흰 화면으로 끝나지 않습니다.
- **서명·공증 설정이 없고 아이콘 리소스도 없습니다.** 지금 산출물은 서명되지 않은 기본 아이콘
  앱이라 Gatekeeper·SmartScreen 경고가 그대로 뜹니다.
- 자동 업데이트 채널은 없습니다(`electron-builder.yml` 의 `publish: null`).

### 웹 SPA

서버는 정적 파일을 서빙하지 않습니다. 브라우저로 쓰려면 따로 빌드해 정적 호스트에 올리고,
그 오리진을 `CORS_ORIGINS` 에 넣습니다.

```bash
VITE_API_BASE=https://waggle.사내주소 pnpm build
```

라우팅이 해시 기반이라 SPA rewrite 규칙은 필요 없습니다.

## 데스크톱 셸 (`apps/desktop`)

AD-10: 서버가 유일한 진실이고 이 셸은 **씬 셸**입니다. renderer는 `packages/ui`를 그대로 빌드하므로 데스크톱 전용 renderer 소스가 없습니다 — 브라우저와 Electron이 SPA 단일 코드베이스를 공유합니다.

**하드닝** — `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webviewTag: false`, 세션 CSP, 외부 링크는 전부 시스템 브라우저로, 허용 오리진 밖 항해 차단, 단일 인스턴스 락.

### 로컬 실행 평면 — 앱이 서버로 «나가서» 붙습니다

코딩 세션은 사용자 컴퓨터의 파일을 읽고 쓰고 명령을 실행합니다. 서버는 컨테이너 안에
있으므로 그 파일에 직접 닿을 수 없고, 앱이 중간에 섭니다.

**방향이 핵심입니다.** 예전에는 서버가 사용자 컴퓨터로 전화를 걸었고(`BROKER_URL`),
그래서 세 가지가 동시에 깨져 있었습니다:

| 무엇이 | 어떻게 |
| --- | --- |
| 팀 배포가 성립하지 않음 | 서버 설정의 브로커 주소가 **하나**라, 팀원 전원의 요청이 그 한 대로 갔습니다. 오류도 없이 **남의 컴퓨터 파일을 읽고 썼습니다** |
| 사용자 PC 포트가 열림 | 컨테이너에서 닿으려면 루프백으로는 안 되어 `0.0.0.0:4823` 에 열어야 했습니다 |
| 열쇠가 고정 문자열 | 화면 코드에 박혀 있어 앱을 받은 사람은 누구나 알았고, 모두가 같은 값을 썼습니다 |

지금은 **앱이 서버로 연결을 걸어 두고 서버가 그 줄로 명령을 내려보냅니다**
(`POST /api/broker/hello` · `…/commands` 롱폴 · `…/results`). 결과적으로:

- **주소가 등장하지 않습니다.** 「누구의 컴퓨터인가」는 그 연결의 **로그인 세션 토큰**이
  정하므로 섞일 수가 없습니다. 서버 한 대에 팀원 N 명이 각자 자기 파일로 붙습니다.
- **열어 둘 포트가 없습니다.** 나가는 연결만 씁니다 — 방화벽·NAT·바뀌는 IP 어느 것도
  문제가 되지 않습니다.
- **브로커 전용 열쇠가 없습니다.** 세션 토큰이 그 역할을 합니다.
- 서버가 재시작해 연결 표를 잊으면 롱폴이 `reconnect` 를 돌려주고 앱이 다시 인사합니다 —
  조용히 죽어 있지 않습니다.

승인한 폴더 밖으로 나가지 않는 검사는 여전히 **앱 쪽**에 있습니다(경로 정규화 후 검사).

**패키징된 renderer 는 `waggle-app://desktop` 에서 돕니다** — `file://` 이 아닙니다.
`file://` 페이지의 오리진은 불투명(`null`)이라, 원격 API 로 나가는 요청의 `Origin` 이 `null` 로
찍힙니다. 서버는 그걸 허용 목록에 올릴 수 없고(올리면 아무 로컬 페이지에나 문을 여는 셈입니다)
프리플라이트에서 막힙니다. 전용 스킴은 **진짜 오리진**을 주므로 서버의 `CORS_ORIGINS` 에
문자열 하나만 넣으면 끝납니다. 스킴 핸들러는 패키징된 renderer 디렉터리 밖으로 나가는 경로를
거부하고, CSP 는 `applyCsp()` 한 곳에서 이 스킴의 응답까지 덮습니다.

**preload 브리지가 노출하는 것은 OS 통합뿐입니다** — `openExternal` / `notify` / `setNotificationsEnabled` / `setBadgeCount` / `onDeepLink` / `onUpdateStatus` + `platform` · `version`. `ipcRenderer`나 Node API는 노출하지 않습니다. OS 알림은 **기본 꺼짐(opt-in)이며 켜져도 포커스를 훔치지 않습니다**(`silent: true`, 클릭했을 때만 창을 올림) — 무간섭 계약이 우선이고 앱 내 노티 벨 + 토스트 1회가 주 경로입니다.

## 8 서피스

EXPERIENCE.md Information Architecture 그대로입니다.

| # | 서피스 | 실현 FR |
| --- | --- | --- |
| 1 | 스프린트 보드 | FR-6·7·8 |
| 2 | 워크 아이템 상세 (+컨텍스트 번들 패널) | FR-4·5·8·12 |
| 3 | 문서 허브 | FR-1·2·3·5 |
| 4 | 워크스페이스 | FR-18·19 |
| 5 | 캘린더 | FR-11·12 |
| 6 | 노티 수신함 | FR-17 |
| 7 | 잡 센터 | FR-16 |
| 8 | 관리 · 감사 로그 | FR-22·23 |

v1.x 기능(파티 3종·DoD 검증·메시·전이 제안)은 **렌더되지 않는 빈 슬롯**으로 남겨 MVP 화면을 오염시키지 않습니다.

## 토큰 레이어

`src/styles/tokens.css` 가 단일 출처입니다. 픽스처와 컴포넌트는 raw hex를 들고 다니지 않고 **토큰 변수 이름만** 주고받습니다.

구조는 `팔레트`(DESIGN.md 값 그대로) + `표면 역할` 간접층입니다. 역할 간접층이 라이트/다크의 표면 배치 반전을 흡수합니다:

| 역할 | light | dark | 쓰임 |
| --- | --- | --- | --- |
| `canvas` | base | base | 메인 콘텐츠 배경 |
| `panel` | raised | sunken | 내비 레일·사이드 패널·컬럼 컨테이너·테이블 |
| `card` | base | base | 패널 안에 놓이는 아이템 카드 |
| `inset` | sunken | raised | 칩·호버 채움·아바타 |

## 시안 대비 편차

구현 원본은 `Waggle 전체 화면.dc.html`(Claude Design)이고, 계약 문서는 DESIGN.md(시각)·EXPERIENCE.md(행동)입니다. 두 문서는 "충돌 시 스파인이 이긴다"를 명시하지만, 아래 항목들은 **시안과 스파인이 실제로 어긋나는 지점**입니다. 어느 쪽을 따랐는지와 이유를 남깁니다.

### 시안을 따른 것 (스파인 갱신 필요)

1. **파선 테두리의 용도 — ⚠ 하드 룰 충돌.** DESIGN.md Shapes는 "AI 초안 카드만 파선을 쓴다"를 색각 무관 이중 부호화의 근거로 하드 룰로 둡니다. 그런데 시안은 보드의 "+ 워크 아이템 추가" 어포던스에도 파선을 씁니다. 시안을 따랐으나 **파선=초안 신호가 약해지므로 둘 중 하나를 고쳐야 합니다.** (`src/screens/sprint-board.tsx`에 인라인 표시)
2. **ai-draft-card 배경.** DESIGN.md는 `ai-draft-surface` 배경을 계약하나 시안은 `card` 배경 + 파선 `ai-border`입니다. 초안 카드 3장이 나란히 놓이는 자리에서 전면 바이올렛은 과하므로 시안이 낫다고 판단했습니다.
3. **button-secondary 배경.** DESIGN.md는 `surface-raised`, 시안은 `transparent`입니다.
4. **헤어라인 색.** DESIGN.md `border-dark`는 `#334155`인데 시안의 카드·구분선은 `#1E293B`를 씁니다 → `--w-border-subtle` 토큰을 신설해 3단 램프(subtle < border < strong)로 만들었습니다.

### 스파인을 따른 것

5. **반경 스케일.** 시안은 카드 8px·섹션 10px을 쓰지만 DESIGN.md Shapes(`sm 4 / md 6 / lg 10`)로 정규화했습니다 — 2px 차이라 지각되지 않고, 스케일 일관성이 더 큽니다.
6. **job-status-chip 6종.** DESIGN.md는 5종을 계약하나 AD-18이 이를 대체해 `승인 대기`를 추가했습니다(승인 대기를 "실행"으로 표기하면 잡 센터에서 행동 가능 항목을 식별할 수 없기 때문). 여기에 오프라인 저하 중의 `상태 미상`까지 7종을 렌더합니다.

### 양쪽에 없어 신설한 토큰

7. **`--w-accent-hover`.** DESIGN.md에 버튼 호버 색이 없습니다. `accent-strong`은 "밝은 표면 위 앰버 **텍스트**"용(대비 7.09:1)이라 호버로 전용하면 라이트 모드에서 버튼이 갈색으로 어두워집니다.
8. **`--w-accent-surface`.** AD-18이 요구하는 `승인 대기` 칩의 accent 계열 틴트 표면이 없습니다.
9. **`--w-solid-*`.** 2px 상태 바·7px 도트처럼 텍스트가 얹히지 않는 소면적 색 신호 전용. 대비 규칙의 적용 대상이 아니므로 두 모드에서 채도를 유지합니다 — 시안이 다크에서도 채도 높은 값을 그대로 씁니다.

### 범위 밖

10. **라이트 모드는 파생본입니다.** 시안은 다크 전용이고, DESIGN.md가 라이트 팔레트를 실측 대비까지 명시하고 있어 토큰 레이어에 함께 넣었습니다. 동작하고 정합하지만 **설계·검증된 것은 아닙니다** — 라이트를 출시하려면 별도 디자인 패스가 필요합니다. 기본값은 시안대로 다크(`<html class="dark">`)입니다.
11. ~~offline-badge 미구현~~ → **전 화면에 구현.** 저하 동작(NFR-4)의 표면 신호입니다.
12b. **캘린더는 7열입니다.** 시안은 평일 5열이지만 그대로 두면 **주말 일정이 화면에서 사라집니다** —
    조회 범위에는 들어오는데 렌더할 칸이 없어 조용히 빠지고 사용자는 일정이 없다고 읽습니다.
    빈 칸 두 개를 감수하는 편이 낫습니다.
12. ~~데이터는 정적 픽스처~~ → **전 화면 실데이터.** 픽스처 파일은 삭제했고, 화면 전용 타입만
    `src/lib/view-types.ts`로 옮겼습니다(픽스처를 타입 출처로 두면 지울 수 없습니다).
13. **로그인 화면은 시안에 없습니다.** 시안 8 화면에 로그인이 없어 DESIGN.md·EXPERIENCE.md 계약(중��� 슬레이트, 서피스당 주 버튼 1개, 합니다체, 장식 절제)에 맞춰 새로 그렸습니다.

## 미해결 — 착수 전 처리 필요

1. **⚠ 코드인터프리터 샌드박스는 프로세스 격리이지 커널 격리가 아닙니다.** `sandbox-runner`는
   `internal: true` 컴포즈 네트워크에만 붙어 이그레스 경로가 구조적으로 없고, 파이썬 레벨에서도
   소켓·프로세스 실행을 봉인하며, CPU·메모리·파일 크기·벽시계 상한과 실행별 작업 디렉터리를
   강제합니다. 하지만 **컨테이너 탈출을 막는 것은 이 코드가 아니라 배포 형상**입니다 —
   v1의 위협 모델은 "사내 사용자의 실수·폭주"이고, 적대적 사용자를 상정한다면 gVisor·Firecracker
   같은 커널 격리 런타임 위에 올려야 합니다.
2. **Electron의 `sessionStorage`는 앱 재시작 후에도 남습니다.** 브라우저와 수명이 다릅니다 — 현재 대역 인증이 여기 의존하므로, 실제 세션·토큰 처리를 붙일 때 이 차이를 전제로 설계해야 합니다.
3. **자동 업데이트는 채널만 있고 배선 전입니다.** `waggle:update-status`가 `'none'`만 보냅니다. electron-updater 도입 시 사내 릴리스 채널이 필요합니다(`electron-builder.yml`의 `publish: null`).
4. **트레이 아이콘 없이 배지만 있습니다.** `app.setBadgeCount`로 잡 인디케이터를 투영합니다. 트레이 메뉴가 필요하면 아이콘 에셋과 함께 추가합니다.
5. ~~`DesktopBridge` 타입이 두 곳에 있습니다~~ → **해결.** `packages/contracts/src/desktop-bridge.ts`가 단일 출처이고, preload는 `@waggle/contracts/desktop`에서 import합니다.
6. ~~코드 세션은 서버와 데스크탑이 같은 호스트일 때만 성립합니다~~ → **해결.**
   앱이 서버로 나가서 붙는 방향으로 뒤집었습니다(아래 「로컬 실행 평면」 참조).
7. **코드 서명·공증·아이콘이 없습니다.** 사내 배포라도 macOS 는 Gatekeeper 경고를 띄웁니다.
   서명 인증서와 `apps/desktop/build/` 아이콘 에셋이 붙어야 «받아서 그냥 여는» 경로가 됩니다.
8. ~~E2E 스위트가 v1 Keycloak 배선입니다~~ → **정리했습니다.** v1 스위트 19개는 `test/_v1/`
   로 옮겨 러너에서 뺐고, v2 형상을 향한 스모크(`test/v2-core.e2e.mjs`)를 새로 썼습니다.
   ⚠ 이 스모크는 **아직 실제 스택에 대고 돌려 보지 않았습니다** — 스택을 띄울 수 있는
   곳에서 `pnpm e2e:up && pnpm test:e2e` 로 한 번 확인해야 합니다.
9. **기존 이슈를 Jira 에서 옮겨 오는 경로가 없습니다.** 「완전 대체, 임포트 없음」이 확정
   결정이므로 도구를 만들지 않았습니다. 대신 **도입 방식으로** 답합니다 —
   진행 중인 이슈는 Jira 에 두고 **새로 생기는 일부터 여기서** 시작합니다. 두 도구를
   한 스프린트쯤 함께 쓰고, 그 스프린트가 끝나면 Jira 는 읽기 전용 기록으로 남깁니다.
   옮기지 않는 이유는 게으름이 아닙니다: 코멘트·첨부·이력이 빠진 채 옮겨진 이슈는
   **옮겨졌다는 사실 때문에 완전해 보이고**, 그게 데이터를 못 믿게 만듭니다.
10. **첨부의 옛 행은 아직 DB 안에 있습니다.** 새 업로드는 볼륨 파일로 나가지만, 이전 행은
   `data` 열에 남아 있습니다. 옮기려면 한 번 돌리세요:
   `docker compose -f infra/compose/docker-compose.yml run --rm api node prisma/migrate-attachments.mjs`
   (파일이 잘 읽히는지 확인한 뒤 `--purge` 로 DB 쪽을 비웁니다.)

## 툴체인

아키텍처 스파인 Stack 표 대비 실제 설치 버전입니다.

| | 계약 | 실제 | |
| --- | --- | --- | --- |
| React | 19.2.x | 19.2.8 | ✅ |
| Vite | 7.x | 7.3.6 | ✅ |
| Tailwind CSS | 4.3.x | 4.3.3 | ✅ |
| Electron | 43.x | 43.4.0 | ✅ |
| electron-vite | 5.0.x | 5.0.0 | ✅ |
| electron-builder | 26.15.x | 26.15.3 | ✅ |
| Node.js | 24 (Active LTS) | 26.7.0 | ⚠ 상위 |
| pnpm | 11.x | 11.21.0 | ✅ |
| TypeScript | 7.0(typecheck) + 6.x(emit) | 5.9.3 | ⚠ 하위 |
| NestJS | 11.x | 11.2.0 | ✅ |
| Prisma | 7.x | 7.9.1 | ✅ |
| PostgreSQL | 18 | 18-alpine | ✅ |
| ~~Keycloak~~ | — | 없음 | v2에서 제거 — 서버 발급 계정 |
| pg-boss | 12.x | 12.27.0 | ✅ |

TypeScript 이중 툴체인은 NestJS 빌드 파이프라인 때문에 계약된 것이라 서버 패키지 착수 시점에 맞추면 됩니다. `packages/ui`는 Vite(esbuild)가 트랜스파일하고 `tsc --noEmit`이 타입만 검사하므로 현재 구성으로 충분합니다.
