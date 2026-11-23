# AGENTS.md — Waggle 개발 에이전트 가이드

> 개발팀용 AI 통합 플랫폼. 팀 컨텍스트 유통망. pnpm 모노레포.

## 빌드 & 검증

```bash
pnpm build:contracts          # contracts 빌드 (선행 필요 — 다른 패키지가 dist를 import)
pnpm typecheck                # 전체 typecheck (contracts 빌드 후 4패키지)
pnpm build                    # UI 빌드
pnpm build:desktop            # 데스크톱 빌드
pnpm e2e:up                   # E2E 전용 스택 기동 (스텁 LLM, 포트 53000/58080)
pnpm test:e2e                 # v2 스모크 (test/v2-core.e2e.mjs) — 위 스택을 향해 실행
pnpm test:unit                # 스택 없이 도는 단위 시험 (apps/server/test/*.unit.ts)
pnpm --filter @waggle/server exec node test/run-all.mjs repo.e2e   # E2E 스위트 하나만 (이름의 일부)
pnpm check                    # 타입 + 배선 + 화면 도달성 + 용어 (스택 불필요)
pnpm e2e:down                 # E2E 스택 정리 (볼륨까지)
pnpm local:up                 # 기본 스택의 AI 를 이 컴퓨터의 Ollama 로 (사내망 없이 — 아래 「로컬 모델」)
CURSOR_API_KEY=… pnpm cursor:probe   # Cursor 실행기가 이 키 · 이 망 · 이 모델로 되는지 (아래 「Cursor 실행기」 — 요금이 붙는다)
pnpm --filter @waggle/contracts test  # contracts 단위 테스트 (node --test)
pnpm --filter @waggle/desktop test:browser   # 공유 브라우저 연기 시험 (진짜 Electron·창이 잠깐 뜬다)
```

**Prisma client 생성** (clone 후 1회):
```bash
cd apps/server && npx prisma generate
```

**typecheck가 실패하면 먼저 `pnpm build:contracts` 실행** — contracts의 dist가 없으면 import 에러.

## 모노레포 구조

```
packages/
  contracts/     # zod 스키마 단일 출처 (서버·UI 공유)
  ui/            # React 19 + Vite 7 + Tailwind 4 (SPA)
apps/
  server/        # NestJS 모듈러 모놀리스 (진입점 2개: api / worker)
  desktop/       # Electron 43 씬 셸 (비즈니스 로직 없음)
```

## 패키지별 역할

### @waggle/contracts (`packages/contracts/`)
- zod 스키마의 **단일 출처**. 서버와 UI가 같은 스키마로 파싱.
- 모든 객체는 `.strict()` — 닫힌 DSL 위반이 별도 검사 없이 파싱 실패로 떨어짐.
- 수정 후 `pnpm build:contracts` 해야 다른 패키지가 인식.
- 테스트: `node --test test/` (예: `skill-manifest.test.mjs`)

### @waggle/server (`apps/server/`)
- NestJS 모듈러 모놀리스 + 헥사고날. 단일 이미지, 진입점 2개.
- `src/entry/api.ts` — HTTP API 서버
- `src/entry/worker.ts` — 잡 워커. 같은 `AppModule` 을 `runAsWorker()` 로 올려 **pg-boss 잡을 받아 돌린다**
  (`modules/jobs/`). worker 로 간 것: 코딩 세션 턴 · 문서 세션 턴 · 첨부 요약 · 팀 문서 색인 · 자동화 규칙 · 코드 저장소 끌어오기.
  api 는 넣기만 한다. 사람이 응답을 기다리는 동기 호출(이슈 AI·자연어 질의·다시 읽기·격리 실행·승인된
  제안 내보내기)은 api 에 남는다 — 목록은 `entry/api.ts` 머리. **worker 가 없으면 턴은 서지만 돌지 않는다**
  (로컬은 `pnpm --filter @waggle/server dev:worker`). api·worker 는 메모리를 나누지 않는다 —
  화면이 읽을 것·멈춤·끼어들기는 전부 DB 칸이다.
  - 턴 잡은 턴·실행과 **같은 트랜잭션**으로 넣고 id 만 싣는다. 재시도 0 · exclusive 키(턴 id)로 두 번 돌지 않는다.
  - 복구 판정은 순수 함수 `jobs/recovery.ts` — worker 가 뜰 때와 1분마다. 산 잡 없는 `running` 턴은 2분 뒤
    사유(「서버가 다시 시작되어 멈췄습니다」 등)와 함께 닫고, `pending` 요약은 다시 넣되 3번 실패하면 `failed`.
  - pg-boss 스키마는 마이그레이션 `20261016200000_jobs` 가 고정한다(런타임 `migrate:false`, 판만 확인 —
    판이 다르면 api·worker 가 뜨지 않는다). **pg-boss 를 올리면 마이그레이션을 같이 쓴다.**
- 모듈 목록 (`src/modules/`):

| 모듈 | 역할 | 상태 |
|------|------|------|
| `auth` | 인증·권한·세션 (3역할: admin/lead/member) | 구현 |
| `work` | 에픽·이슈·스프린트·상태·전이·워크플로·보드 | 구현 (14 service, 5 controller) |
| `knowledge` | 문서(개인 문서 · 팀 문서)·불변 게시본 스냅샷·파일 문서·딸린 파일 | 구현 |
| `attachment` | **첨부 요약** — 붙일 때 한 번 읽고(그림·글·pdf·오피스), 쓸 때 펼친다 | 구현 |
| `code-session` | 코딩 세션·에이전트·코드 인덱스·브로커 클라이언트 | 구현 |
| `skill` | 스킬 파싱·검사·배포·**묶음 가져오기**·실행 계획 전개 | 구현 |
| `mcp` | MCP 서버 등록(프로젝트·개인)·클라이언트(http · stdio) | 구현 |
| `session` | 일반 세션·맥락 적재·개인 소유 강제 | 구현 |
| `llm` | vLLM 단일 포트·용도별 모델 라우팅·동시성 예산 | 구현 |
| `inbox` | 홈·대기 항목·SSE 단일 스트림 | 구현 |
| `calendar` | 팀 일정·스프린트 이벤트 자동 등록·이슈 연결 | 구현 |
| `search` | 통합 검색 (권한 범위 필터 서버 강제) · **낱말로 찾고 점수로 줄 세운다** · 비슷한 이슈 | 구현 |
| `insight` | 리포트 지표·실행 이력·릴리스·회고 초안 | 구현 |
| `automation` | 트리거 구독→조건→액션 실행·루프 차단 | 구현 |
| `repo` | **코드 저장소** — GitHub · GitLab 읽기 전용 어댑터 · 웹훅 · 주기 동기화 · 이슈 키로 붙이기 · PR 사건 → 이슈 전이 | 구현 |
| `broker` | 로컬 실행 평면 — 데스크탑 브로커 연결 (전역). 연결·명령 줄은 DB, 프로세스 사이는 LISTEN/NOTIFY | 구현 |
| `health` | 운영 표면 (헬스체크) | 구현 |
| `run` | 실행 트리·재개·취소·상태 전이 | 골격 |
| `safety` | 감사 기록 `AuditService`(@Global, append-only) · 권한 게이트 | 감사 구현 · 게이트 골격 |
| `agent` | 에이전트 루프·도구 레지스트리·승인 훅 | 골격 |
| `jobs` | 잡 큐 (pg-boss) — worker 실행·재시작 복구 | 구현 |
| `messenger` | 채팅방(Slack · Teams)에 소식 올리기 — 나가기만 한다 | 구현 |
| `error-source` | 오류 추적 도구(Sentry · 직접 보내기)의 오류 → 버그 이슈 — 받기만 한다 | 구현 |
| `sandbox` | 격리 실행 (네트워크 차단) — 코드 실행 · **첨부에서 글 뽑기** | 구현 |
| `code-index` | 코드 인덱스 (별도 모듈) | 골격 |
| `grant` | 로컬 접근 승인·제외 경로 | 골격 |
| `verify` | 결정적 검사 (완료 대조) | 골격 |
| `convention` | 팀 컨벤션 — 코딩 세션이 늘 따르는 규칙 · 되풀이한 정정에서 올라오는 후보 | 구현 |
| `delegation` | **이슈를 AI에게 맡기기** — 맡긴 사람의 코딩 세션이 서버 작업 공간에서 돌고, 바뀐 것이 `waggle/` 브랜치와 PR 로 올라간다 | 구현 |
| `workspace` | 서버 작업 공간 컨테이너에 말을 거는 길(@Global) — 소스 넘기기 · 명령 · 바뀐 파일 | 구현 |

- Prisma 스키마: `prisma/schema.prisma` (55개+ 모델, forward-only)
- E2E: `test/v2-core.e2e.mjs` · `test/repo.e2e.mjs`(코드 저장소 — 가짜 호스트를 스스로 띄운다) · `test/delegation.e2e.mjs`(이슈를 AI에게 맡기기 — 가짜 호스트 + 서버 작업 공간) — 러너는 `test/run-all.mjs` (`test/` **바로 아래만** 본다)
- ⚠ v1 스위트 19개는 `test/_v1/` 에 있고 **돌지 않는다** — Keycloak·JWT 클레임·없어진 라우트.
  목록에 남겨 두면 「18스위트 통과」 같은 문장이 문서에 적힌다(실제로 그랬다).
- 단위 테스트: `test/*.unit.ts` (`context.unit.ts`, `grounding.unit.ts`, `repo-*.unit.ts` …)

### @waggle/ui (`packages/ui/`)
- React 19 + Vite 7 + Tailwind 4. shadcn/ui 패턴.
- `src/screens/` — 14 화면 (admin, backlog, board, code-session, craft-session, epics, flow, issue, issues, knowledge, my-settings, settings-tabs, trace, workflow-editor) + 설정 탭 부품(`mcp-servers` · `code-repos`)
- `src/components/` — icon, primitives, markdown, slash-skills, split-candidate, theme-switch
- `src/lib/` — api.ts, stream.ts, auth.ts, use-*.ts, stick-to-bottom.ts, theme.ts
- 디자인 토큰: `src/styles/tokens.css` (canvas/panel/card/inset 표면 역할, 라이트/다크)

### @waggle/desktop (`apps/desktop/`)
- Electron 43 씬 셸. `src/main/`, `src/preload/`.
- contextIsolation, sandbox, CSP 하드닝.
- 비즈니스 로직 없음 — 서버에 위임.
- 로컬 브로커: `src/main/broker-agent.ts` — 파일 읽기·쓰기 / 명령 실행 (코딩 세션 전용). 승인 폴더가 `~` 로 시작하면
  **앱이 홈으로 펴서** 루트로 쓴다(`expandHome`) — 전에는 `~/…` 가 «앱이 뜬 자리/~/…» 로 풀렸다.
  **명령은 사람의 셸 PATH 로 띄운다**(`src/main/shell-env.ts`, 2026-11-20) — 앱을 Finder · Dock 으로 열면 PATH 가 `/usr/bin:/bin:/usr/sbin:/sbin` 뿐이라
  `pnpm` · `npx` · `node`(Homebrew · `~/.local/bin` · nvm)가 전부 「command not found」 였다. 로그인 셸을 한 번 띄워(`$SHELL -ilc`) **그 셸의 환경값을 거의 그대로** 가져온다(사용자 결정 — 「내 셸을 그대로 쓰게」: `JAVA_HOME` · `DOCKER_HOST` · 팀이 정한 값들).
  **비밀처럼 생긴 이름만 뺀다**(`isSecretName` — TOKEN · SECRET · PASSWORD · KEY · CREDENTIAL · AUTH. 셸 설정에 `export` 해 둔 토큰이 모델이 낸 `env` 한 줄로 대화 기록에 남지 않게).
  별칭 · 셸 함수는 오지 않는다(대화형 셸 안에서만 산다). 실행 · 오래 도는 프로세스 · 검색 · 개인 stdio MCP 가 같은 PATH 를 쓴다.
  ⚠ 터미널에서 앱을 띄우면 그 터미널의 PATH 를 물려받아 멀쩡하다 — 이 결함은 Finder 로 연 앱에서만 보인다.
  저장소가 아닌 작업 폴더의 검색은 `rg` 가 있으면 그것으로 한다(grep 은 저장소 여럿을 품은 폴더에서 한 번에 30초~1분이 걸렸다).
- 공유 브라우저: `src/main/browser-view.ts` + `src/preload/browser-probe.ts` (브로커 op `browser`)

## 아키텍처 불변식 (A-1~A-18)

문서: `docs-v2/03-architecture/ARCHITECTURE.md`

| A | 규칙 | 코드 위치 |
|---|------|-----------|
| A-1 | 모듈 경계 — 교차 모듈 읽기는 query port로만, 핸들러 역전 | 각 모듈의 `*.module.ts` |
| A-2 | 두 프로세스 — api + worker 분리, api에서 무거운 AI 실행 금지 | `entry/api.ts`, `entry/worker.ts` |
| A-3 | LLM 단일 포트 — 용도 2종(코드 짓기/글 만들기), 모델명 하드코딩 금지 | `llm/llm.module.ts` |
| A-4 | 에이전트 루프 단일화 — 항상 하나의 실행 스텝 안에서 | `agent/agent.module.ts` |
| A-5 | 실행 = 스텝 트리, 잡은 슬롯 — 스텝 4종 (step/fanout/ask/check) | `run/run.module.ts`, `jobs/jobs.module.ts` |
| A-6 | 승인 파이프라인 — 면역→자가승인, 면역 목록 폐쇄 enum(계획 승인·비가역 명령·공유 상태 변경). **2026-11-10 개정**: 문서 승인 폐지로 «팀장 승인» 단계와 면역 «팀 지식 승격» 이 빠졌다 | `safety/`, `grant/` |
| A-7 | 기록 append-only — 기록 실패 = 행위 실패, 동기 기록 | `safety/audit.service.ts` |
| A-8 | 지식 = 불변 게시본 스냅샷 — 적재 계층은 스냅샷만 소비. **2026-11-10 개정**: 스냅샷은 «승인본» 이 아니라 «게시본»(팀 문서를 올리거나 저장한 판)이고, 파일이 곧 문서가 될 수 있다 | `knowledge/doc.service.ts` |
| A-9 | 맥락 경계는 에픽 — 적재는 정확히 3종 (팀 문서 스냅샷·이슈·개인 메모) | `session/general-session.service.ts` |
| A-10 | 세션은 개인 소유 — 타인 조회 경로 없음 | `session/general-session.service.ts` |
| A-11 | 공유 상태는 사람이 «되돌릴 수 있게» 바뀐다 — 코딩 세션은 자기 이슈를 스스로 세우고 옮긴다(기록에 남는다 · 2026-11-10 개정). 바깥 도구(MCP)·팀 문서는 여전히 사람만 | `work/transition.service.ts` · `code-session/placement.ts` |
| A-12 | 근거 없는 AI 산출물 금지 — 근거 필수 (최소 1개) | 산출 스키마 전역 |
| A-13 | 워크플로는 프로젝트가 소유 — 상태·전이 리터럴 하드코딩 금지 | `work/workflow.service.ts` |
| A-13.1 | 권한 스킴은 승인 파이프라인의 선행 평가자 — 스킴→승인 순서 고정 | `safety/`, `work/` |
| A-14 | 로컬 실행 평면 — 앱→서버 한 방향, 보고 실패 = 실행 실패. **2026-11-13 확장**: 맡긴 세션의 작업 폴더는 서버 작업 공간이다 | `broker/`, `apps/desktop/`, `workspace/` |
| A-15 | 격리 실행 — 일반 세션 코드 실행은 네트워크 차단 컨테이너. 서버 작업 공간은 다른 컨테이너다(망이 열려 있고 토큰이 없다) | `sandbox/` |
| A-16 | 단일 이벤트 스트림 — 사용자당 SSE 1개, additive-only | `inbox/sse.service.ts` |
| A-17 | 외부 연동은 읽기 전용 어댑터 — M365 · **코드 저장소**(2026-11-11) 읽기 전용. **2026-11-13 개정**: 코드 저장소에 쓰는 길이 둘 생겼다(「AI에게 맡기기」 만 — `waggle/` 브랜치에 커밋 · PR 열기) | `calendar/` · `repo/` · `repo/host-write.ts` |
| A-18 | 배포 봉투 — 단일 호스트, 서버 구축 시점 고정, 앱에 설정 UI 없음 | `infra/compose/` |

> **A-17·A-18 과 MCP.** 배포가 정하는 것(AI 엔드포인트·인증)은 그대로 서버 설정이다.
> 팀이 **자기 도구를 붙이는 것**은 운영 중에 바뀌는 일이라 화면에서 등록한다 — 프로젝트 설정
> 「MCP」(팀장·관리자)와 내 설정 「내 MCP 서버」(본인). `MCP_SERVERS` 로 들어온 것은 목록에
> «서버 설정» 으로 **보이되 고쳐지지 않는다.** 결정 기록: `docs-v3/TERMS.md` §4.1 (T-3).

## 워크 그래프

- **레벨은 3단 고정, 타입만 는다** — `epic` / `standard`(story·task·bug) / `subtask`.
  타입 추가는 `contracts/src/issue.ts` 의 `IssueType` 과 `TYPE_LEVEL` **두 곳만** 고친다(에픽은 `TYPE_LEVEL` 에
  없고 `EpicService` 로만 생긴다).
  계층 검증은 `canBeChildOf` 하나를 경유하므로 타입별 분기를 새로 만들지 않는다.
- **상태는 폐쇄 enum 이 아니다** — 프로젝트가 `WorkflowConfig.states` 로 소유한다.
  보드 열·상태 드롭다운·리포트 축은 전부 이 집합에서 온다. **상태 리터럴을 새로 하드코딩하지 말 것.**
  완료 판정은 상태 이름이 아니라 `StatusCategory`(todo/doing/done)로 한다.
- **에픽 스코프** — `Issue.epicId` 는 parent 체인에서 유도한 역정규화 값이고 쓰기 주체는
  `IssueService` 단독이다. 문서·코딩 세션·팀 대화가 이 축으로 묶인다.
- **세션 스코프** — `WorkSession.ownerId` 필수. 개인 소유 강제. 타인 조회 경로 없음.

## E2E 스택

**스택이 둘이다. E2E 는 반드시 전용 스택을 향해 돌린다.**

| 스택 | 프로젝트 | 포트 (api/kc/pg/llm) | LLM |
|------|----------|----------------------|-----|
| 기본 (앱·데스크톱) | `waggle` | 3000 / 8080 / 5432 / 8000 | `infra/compose/.env` 의 사내 vLLM |
| E2E | `waggle-e2e` | 53000 / 58080 / 55432 / 58000 | llm-stub (결정적) |

```bash
pnpm e2e:up && pnpm test:e2e      # 기본 스택은 건드리지 않는다
```

**왜 나눴나.** E2E 는 llm-stub 의 `[[TOOL:name]]` 지시자로 특정 도구 호출을 강제하는 방식으로
쓰여 있다. 실제 모델은 그 지시자를 따를 의무가 없다 — 도구가 부적절하다고 판단하면 무시하고
다른 도구를 부르거나 텍스트로 답한다. 스텁은 정확히 이걸 막으려고 있다.

- 오버레이는 `infra/compose/docker-compose.e2e.yml`.
- **`LLM_*` 는 일부러 하드코딩**한다 — `${LLM_BASE_URL:-...}` 로 두면 같은 디렉터리의 `.env` 가
  주입돼 다시 실제 모델을 본다.
- **`ports` 에는 `!override` 가 필수** — 리스트는 기본이 병합이라 기본 스택 포트까지 바인딩하려다 충돌한다.
- 대상 스택은 `WAGGLE_E2E_API`·`WAGGLE_E2E_KC` 로 바꾼다(미지정 시 E2E 스택).
- 테스트 프로젝트 키는 **난수 접미사**다. 초 단위 시각을 쓰면 같은 초에 두 번 돌릴 때
  키가 겹쳐 500 이 난다 — 반복 실행으로 플레이키를 판별할 수 없게 된다.
- ⚠ **`e2e:down` 은 볼륨까지 지운다 — 다시 올리면 계정이 없다.** 시드를 한 번 넣는다:
  `docker compose --profile stub -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.e2e.yml -p waggle-e2e run --rm migrate node prisma/seed.ts`
  (안 넣으면 첫 단언 뒤 「로그인 실패 (admin) 401」로 끝난다.)
- ⚠ **llm-stub 을 고쳤으면 컨테이너를 새로 띄운다.** 파일은 붙어 있지만 이미지(`node:24-alpine`)가
  그대로라 `e2e:up` 이 컨테이너를 다시 만들지 않고, 떠 있는 프로세스는 **옛 코드**를 돈다.
  `docker restart waggle-e2e-llm-1` 이면 된다(bind mount). `compose up --force-recreate llm` 은 옛 `waggle-e2e_default`
  망 잔재 때문에 실패하고 스텁을 내린 채로 둔다 — 그랬으면 `docker start waggle-e2e-llm-1`.
- E2E 스택에는 **서버 작업 공간**(`workspace`)이 켜져 있다(오버레이가 `WORKSPACE_KEY` 를 준다) — 코딩 세션의 턴이 앱 없이 끝까지 도는 유일한 시험 길이다
  (`delegation.e2e.mjs`). `infra/compose/workspace/` 를 고쳤으면 `pnpm e2e:up` 이 이미지를 다시 빌드한다.
- 스텁은 프롬프트의 `형식: {…}` 견본을 **중첩까지** 채운다(에픽 초안·쪼개기·하위 이슈·스프린트 쪼개기의 성공 경로가 돈다).
  평평한 견본은 예전 답 그대로. 자세한 규칙은 `packages/ui/e2e/README.md` 「스텁 모델」.

**화면 시험** (`packages/ui/e2e/`, Playwright — 같은 E2E 스택을 본다)

```bash
pnpm test:ui                                   # setup → ui(병렬) → global(전역 잠금) — 실행기 e2e/run.ts
pnpm test:ui entry.spec.ts admin.global.spec.ts   # 필터에 걸린 것만 (전역 시험도)
pnpm test:ui:frozen [파일…]                    # 작업 트리를 빌드해 preview 로 — 남이 src/ 를 고쳐도 새로 고쳐지지 않는다
```

- 전역 시험(`*.global.spec.ts`)은 같은 컴퓨터·같은 스택에서 한 번에 한 실행만 돈다(`e2e/global-lock.ts`).
- 결과는 실행마다 `e2e/.results/<실행 id>/`, 보고서 `e2e/.report/<실행 id>/` — 동시에 돌려도 겹치지 않는다.
- 공유 세션으로 로그아웃 금지 · 틀린 로그인 늘리지 않기(주소당 5분 30회) · 모두 한 프로젝트를 나눠 쓴다 — README 「함정」.

## 로컬 모델 (Ollama)

- **바깥에 기대는 것은 AI 주소 하나다.** 인증 · DB · 격리 실행 · 화면은 원래 이 컴퓨터 안에서 돈다. `pnpm local:up`
  (`scripts/local-llm.sh up`)이 기본 스택에 `infra/compose/docker-compose.local.yml` 을 겹쳐 api · worker 의 `LLM_*` 만
  이 컴퓨터의 Ollama 로 돌린다 — **별도 스택이 아니다**(같은 프로젝트 이름 · 같은 DB · 같은 포트). 되돌리기는 오버레이 없이 `up -d`.
  `scripts/up.sh --local` 은 같은 준비 · 확인을 부른다.
- **오버레이는 `LLM_*` 를 `.env` 에서 받지 않는다**(E2E 오버레이와 같은 이유 — `.env` 의 사내 vLLM 이 다시 주입된다).
  이 형상의 값은 `LOCAL_LLM_*` 로만 받는다. 쓸 모델은 `LOCAL_LLM_MODEL`(용도별로는 `_CODE` · `_TEXT`) — **스크립트에 기본 모델이 없다**(A-3).
- **창은 별칭에 박는다.** Ollama 의 `/v1/models` 는 `max_model_len` 을 주지 않아 서버는 창을 32k 로 어림하는데, 실제 창은
  Ollama 가 메모리를 보고 정하고(작으면 4k) 넘치면 거절 없이 **앞에서부터 자른다**(컨벤션 · 도구 설명이 먼저 사라진다).
  그래서 스크립트가 `num_ctx` 를 박은 별칭 `waggle-code` · `waggle-text` 를 만들고(`POST /api/create`) 서버에 같은 값
  (`LLM_CONTEXT_TOKENS` ← `LOCAL_LLM_CONTEXT`)을 준다. **한쪽만 손으로 고치지 않는다** — 값을 바꾸면 스크립트를 다시 돌린다.
  기본값(창 32768 · 답 몫 8000)은 스크립트와 오버레이 두 곳에 있다 — 같이 고친다.
- 준비 단계가 스택을 띄우기 **전에** 막는 것: Ollama 가 안 떠 있음 · 모델을 안 받았음 · 코드 짓기 모델이 도구 호출을 못 함 ·
  답 몫이 창의 절반을 넘음. 띄운 뒤에는 **api 컨테이너에서** 모델이 보이는지 본다(호스트에서 보이는 것과 다른 일이다).
- Ollama 의 OpenAI 호환 길은 스트리밍 · 도구 호출 · 사용량(`stream_options`) · 생각(`reasoning`)을 같은 모양으로 준다 — 호출부는 그대로다.
  그림은 `LLM_VISION=auto` 의 떠보기로 정해진다. 로컬 모델로 돌려 보고 서버에 더한 것은 셋이다.
  - **생각하는 정도**(`llm/reasoning.ts` · `LLM_REASONING_CODE` · `LLM_REASONING_TEXT` — none · low · medium · high, 비우면 안 보낸다).
    사람 컴퓨터의 모델은 초당 수십 토큰이라 생각이 켜져 있으면 글 만들기가 분 단위로 늘어진다(같은 물음: 92초 → 5초, 답은 같았다).
    로컬 오버레이는 **글 만들기를 기본으로 끈다**(`LOCAL_LLM_REASONING_TEXT`, 기본 `none`). 코드 짓기는 모델의 기본을 따른다.
  - **문서 세션의 규칙에서 `cites` 문장을 뺐다**(`GROUND_RULE`). 그 자리는 자유 글로 답을 받아 `cites` 칸이 없는데,
    규칙을 글자 그대로 따르는 모델이 답 끝에 `cites: [3]` 을 적었다. JSON 으로 받는 자리(`CITE_RULE`)는 그대로다.
  - **맡긴 일의 첫 턴이 아무것도 바꾸지 않고 끝내려 하면 한 번 되묻는다**(`AgentService` 의 `unattended` · `ACTING_TOOLS`).
    작은 모델은 파일을 읽고 「수정하겠습니다」 라고만 하고 끝낸다 — 앞에 「계속」 이라고 해 줄 사람이 없다. 말투를 보지 않고
    «바꾸거나 남긴 것이 없다» 는 사실만 본다. 사람이 이어 말을 건 턴에는 걸리지 않는다.
  - **돌릴 명령은 도구로 내라고 시스템 프롬프트가 말한다**(`systemPrompt` — 계획 모드에는 없다). 「명령을 직접 돌릴 수 없습니다」 만 있을 때
    로컬 모델은 `ssh 호스트 명령` 을 «내게 없는 도구» 로 읽고 사람에게 터미널에서 돌려 달라고 했다. `propose_command` 의 설명에는
    «입력을 받지 못한다 · 인증 값을 지어내지 않는다» 를 적었다 — 한 모델이 비밀번호를 지어내 `sshpass -p …` 를 제안했다.
  - **사람이 승인한 명령의 출력은 앞과 끝을 함께, 6,000자까지 넘긴다**(`OUTCOME_COMMAND_CHARS` · `cutEnds`). 그 한 줄이 모델이 결과를 보는
    유일한 길인데 앞 1,200자만 남겨서, `xrandr` 처럼 긴 조회는 첫 항목만 보였다(모니터 넷 중 하나).
  - **한 줄로 쓴 명령에 인자 칸까지 준 것을 가른다**(`command.ts` 의 `normalizeCommand`). 로컬 모델이 `{command:'bash a.sh 10.0.0.1', args:['10.0.0.1']}` 처럼
    줬고, 카드에는 줄 전체가 보이는데 실제로는 `bash 10.0.0.1` 이 돌았다(카드의 첫 낱말 + 인자 칸). 인자가 줄 안에 이미 있으면 줄만 쓰고, 아니면 잇는다.
    경로로 준 프로그램(`/Applications/My App/…`)은 건드리지 않는다.
- **남에게 줄 묶음은 `scripts/pack-local.sh`** — 받는 사람은 저장소 없이 `bash setup.sh` 한 줄로 설치한다(`dist-deploy/waggle-local/`).
  서버는 `pack-deploy.sh` 의 설치기를 그대로 쓰고(컴파일된 JS · CPU 에 묶이지 않는다), 그 위에 셋을 얹는다:
  쓰던 모델과 창(`local.env`) · 팀 문서와 팀 컨벤션(`docs-export.mjs` → 받는 쪽 `infra/bundle/content-import.mjs`) · 도구 폴더(`--tools`)와 데스크탑 앱(`--desktop`).
  - **나가는 것은 팀 문서와 컨벤션뿐이다.** 개인 문서 · 세션 · 이슈 · 계정 · 감사 기록 · `.env` 는 담지 않는다. DB 를 통째로 옮기는 것은 `backup.sh` · `restore.sh` 다.
  - **`--with-db` 는 그 선을 넘는다** — 지금 DB 와 첨부를 통째로 담는다(계정과 비밀번호 · 이슈 · 세션 · 개인 문서 · 감사 기록). 받는 쪽 `setup.sh` 는
    **처음 설치일 때만** 넣는다(쓰던 설치는 `WAGGLE_RESTORE_DB=1` 일 때만 덮는다). 로그인 세션 · 개인 접근 토큰 · 앱 연결은 자료를 뺀다.
    봉투에 든 값은 받는 쪽에서 열리지 않는다(`SESSION_SECRET` 이 다르다). 이미 만든 묶음에 DB 만 다시 담는 것은 `--db-only`.
    ⚠ 옵션 없이 다시 만들면 묶음 폴더를 지우고 시작해 `db/` 가 빠진다. 보낼 파일은 `dist-deploy/waggle-local.zip` — 묶음을 고치면 다시 묶는다.
  - 받는 쪽 `setup.sh` 는 모델을 받기 **전에** 둘을 본다 — 앱의 CPU 가 이 컴퓨터와 맞는지(다르면 알리고 간다) · 처음 설치인데 묶음의 포트를 누가 쓰는지(멈춘다).
    끝에 함께 온 앱의 격리 표식을 뗀다(요즘 macOS 는 「오른쪽 클릭 › 열기」 로 풀리지 않는다). **서버는 화면을 내주지 않는다 — 화면은 앱으로만 연다.**
  - **예행연습은 분리된 Docker 로 한다**(2026-11-20) — 이 컴퓨터에서 그냥 돌리면 프로젝트 · 볼륨 이름이 겹쳐 쓰던 스택과 DB 를 덮는다.
    `docker:dind` 컨테이너를 하나 띄우고(설치 폴더를 **같은 절대 경로**로 붙인다 · 3000번을 내보낸다) `DOCKER_HOST` 를 그쪽으로 준 채
    macOS 에서 `setup.sh` 를 돌린다 — 스크립트는 진짜 macOS(bash 3.2 · BSD 도구)에서, 컨테이너만 분리된 곳에서 돈다. `PATH` 앞에
    «그 주소가 아니면 거절하는 `docker`» 를 둔다. 그렇게 본 것: 처음 설치 · DB 강제로 다시 넣기 · 다시 실행(데이터가 남는다) · 껐다 켠 뒤 `local-up.sh` ·
    두 계정 로그인 · 문서 세션의 AI 답 · 앱의 격리 표식.
    ⚠ 그 환경에서만 나는 것 둘: 안쪽 컨테이너는 `host.docker.internal` 을 모른다(`LOCAL_LLM_URL` 로 중계 주소를 준다) ·
    설치기가 파일을 다시 푼 뒤 dind 의 폴더 연결이 **옛 심볼릭 링크를 기억해** 마이그레이션이 `MODULE_NOT_FOUND` 로 죽는다(dind 를 껐다 켜면 풀린다.
    Docker Desktop 에 바로 붙인 컨테이너에서는 나지 않는 것을 따로 확인했다).
  - ⚠ 그래도 못 본 것: 모델을 실제로 내려받는 길(`ollama pull`) · 3000번을 다른 프로그램이 쓰는 컴퓨터에서의 전체 흐름(확인 한 줄만 따로 시험했다) ·
    앱을 받는 쪽 Gatekeeper 아래에서 여는 것 · Apple Silicon 이 아닌 Mac · 메모리가 작은 Mac.
  - 넣기는 **api 컨테이너 안에서** 돈다(받는 컴퓨터에 Node 가 없을 수 있다) · 같은 제목의 문서와 같은 문장의 컨벤션은 다시 넣지 않는다.
  - 받는 쪽은 `local-llm.sh` 를 그대로 쓴다 — 구성 파일의 자리와 낄 오버레이만 바깥에서 받는다(`WAGGLE_COMPOSE_DIR` · `WAGGLE_COMPOSE_OVERLAYS`).
  - 문서를 읽을 때의 본문 칸은 `body`, 쓸 때는 `content` 다(`GET /api/docs/:id` ↔ `POST · PATCH`).
  - ⚠ 데스크탑 앱은 서명되지 않는다 — 받는 쪽에서 「오른쪽 클릭 › 열기」 가 한 번 필요하다. 앱은 빌드할 때 박은 주소(`--port`, 기본 3000)만 본다.
    **`--port` 는 서버도 함께 옮긴다**(2026-11-20) — 묶음의 `local.env` 에 `API_PORT` 로 실려 가고, 받는 쪽 `setup.sh` 가 처음 설치할 때 그 포트로 세운다
    (설치기는 `.env` 를 만들 때만 `API_PORT` 를 받는다. 쓰던 설치는 자기 `.env` 를 따른다). 3000번은 개발하는 사람의 컴퓨터에서 흔히 막혀 있어, 보낸 묶음은 3200번이다.
- ⚠ 빌드는 내려받기를 한다(기반 이미지 · npm · apt). 망이 없는 곳에서는 `--no-build` — 떠나기 전에 한 번 빌드해 둔다.
- **재 본 것**(2026-11-17 · MacBook Pro M5 Pro 48GB · Ollama 0.40 · 창 32768 · E2E 스택에 오버레이를 겹쳐 Waggle 의 실제 길로).
  글은 문서 세션의 근거 있는 물음과 에픽 쪼개기(JSON), 코딩은 「AI에게 맡기기」 로 가짜 호스트의 저장소를 고치게 하고 올라온 것에
  숨은 시험을 돌렸다(쉬운 과제: 파일 하나 · 어려운 과제: 파일 셋에 걸친 버그 둘과 기능 하나).

  | 모델 | 글(생각 끔) | 쉬운 코딩 | 어려운 코딩 | 코멘트 · 상태 이동 |
  |---|---|---|---|---|
  | `qwen3.6:latest`(35b-a3b · 23GB) | 6초 · 11초 | 15초 · 7/7 | 82초 · 8/8 | 2/3 |
  | `qwen3.8:27b-mlx`(18GB) | 67초 · 98초 | 158초 · 7/7 | 197초 · 8/8 | 2/2 |
  | `gemma4:26b-mlx`(18GB) | 6초 · 16초 | 26초 · 7/7 | 243초 · 8/8 | 0/3 |
  | `gemma4:latest`(e4b · 9.5GB) | 5초 · 9초 | 되물은 뒤 6/7 | 바꾼 것 없이 끝남 | 0/3 |

  - 프롬프트 9천 토큰을 읽는 속도는 MoE 둘(`qwen3.6` · `gemma4:26b`)이 초당 2,300, dense 인 `qwen3.8:27b` 가 초당 360 이다.
    코딩 세션은 왕복마다 도구 설명만 7천 토큰을 싣는다 — 그 차이가 그대로 체감이다.
  - `gemma4:26b` 는 코드는 맞게 고쳤지만 생각이 길고(한 왕복이 답 몫 8,000 에 닿았다) 코멘트와 상태 이동을 한 번도 하지 않았다.
  - e4b 는 코딩 세션에 쓰지 않는다. 글 만들기에는 쓸 만하다.
  - ⚠ 칸마다 한두 번 돌린 것이다. 같은 컴퓨터에서 다른 세션이 모델을 함께 올려 스왑이 차면 같은 과제가 5~7배 늦었다
    (`qwen3.6` 어려운 과제: 82초 ↔ 548초). **모델 둘을 동시에 올릴 메모리는 없다** — 용도별로 다른 모델을 쓰면 번갈아 올리고 내린다.

## Cursor 실행기

- **코딩 세션의 턴을 Cursor SDK 로 돌릴 수 있다**(`CODE_ENGINE=cursor` · 기본은 꺼짐 · 2026-11-23). 모델과 «다음에 무엇을 할지» 는 Cursor 가,
  **도구의 실행은 Waggle 이** 한다 — 승인 카드 · 권한 규칙 · 브로커 · 실행 단계 · 감사 기록은 그대로다. 전체는 `docs-v3/CURSOR-ENGINE.md`.
- **SDK 는 모델 API 가 아니라 에이전트다**(채팅 완성 주소를 주지 않는다). 그래서 `LLM_*` 에 넣지 못하고, `AgentService.callLlmWith` 의 머리에서 갈린다.
  Cursor 의 자체 도구는 끄고(`tools: ['mcp']`) Waggle 의 도구를 `customTools` 로 내준 뒤, **그 콜백을 멈춰 세운다** — 모델이 도구를 부르면 콜백은
  답하지 않고 기다리고, 그 호출이 Waggle 의 루프에 «모델이 이 도구를 불렀다» 로 나온다. 다음 왕복이 결과를 실어 오면 그때 답한다(`code-session/cursor-turn.ts`).
- **끼운 자리는 둘뿐이다** — `runTurn` 머리(턴의 범위: 끝나면 도는 Cursor 실행을 끊는다) · `callLlmWith` 머리. 루프 · 도구 · 승인은 손대지 않았다.
  어느 대화로 보낼지는 **도구 호출 id** 로 가린다(`CursorRouter`): 기다리는 id 가 실려 왔으면 그 대화, 아니면 턴의 본 대화, 본 대화가 서 있으면(갈래 조사) 곁가지.
- **추론은 Cursor 의 서버에서 돈다.** 코드와 요청이 바깥으로 나가고 요금이 붙는다. 키는 서버에 하나(`CURSOR_API_KEY`) — 모두의 코딩 턴이 그 키로 나간다.
  모델은 `CURSOR_MODEL`(기본값 없음 · A-3 — 계정마다 목록이 다르다, `pnpm cursor:probe` 가 보여 준다).
- **`LLM_*` 는 그대로 필요하다** — 문서 세션 · 이슈 AI · 자리 정하기 · 첨부 요약 · 코딩 세션의 짧은 판정은 여전히 그 주소로 간다.
- 대화는 Cursor 에이전트가 든다(세션마다 id `waggle-<세션 id>` · worker 의 볼륨 `cursor_state`). Waggle 은 창이 찼다고 접지 않는다(`promptTokens: 0`).
  볼륨이 비면 세션의 지난 대화를 글로 옮겨 새로 연다(도구 결과는 옮기지 않는다). Waggle 의 시스템 프롬프트는 턴마다 첫 글 앞에 붙인다.
- **턴의 첫 장은 «하던 일을 이어서 하라» 고 말하지 않는다**(2026-11-23 · `ledger.ts`). 첫 장에 실리는 것은 전부 지난 턴의 것(바로잡은 말 · 남은 할 일)인데
  그 위에 「하던 일을 이어서 하세요」 가 붙어 있었다 — 서버에 배포하던 권한 무시 세션에 「너의 모델은 뭐야」 를 묻자 모델이 답하지 않고 배포 명령을 다시 돌렸다
  (지난 꾸중 「배포 가이드대로 배포하라」 가 «다시 어기지 마세요» 아래 실려 있었다. 망이 끊겨 서버에는 닿지 못했다). 첫 장은 「지금 받은 말에 답하라 · 묻는 말이면 답만」 으로 열고,
  바로잡은 말에는 «이 말만 보고 지금 요청에 없는 일을 시작하지 않는다» 를 붙인다. 시스템 프롬프트에도 같은 규칙과 **도는 모델의 이름**(서버 설정에서 읽는다)을 넣었다.
  Cursor 로 가는 첫 글은 지난 대화에 «이미 지나간 일» 이라 적고 지금 받은 요청에 이름표를 붙인다(`openingPrompt`).
- **«일의 상태»(원장)는 Cursor 실행기에서 턴의 첫 왕복에만 싣는다**(`runTurn` 의 `attach`). 그 글은 왕복마다 새로 지어 붙이는 사본인데,
  Cursor 는 받은 글을 자기 대화에 쌓는다 — 매번 실으면 도구 결과 뒤에 한 장씩 겹쳐 남는다.
- **E2E 스택은 `.env` 의 `CODE_ENGINE` 을 받지 않는다**(스텁 · 요금 없음). 그 길을 스텁으로 돌려 볼 때만 `E2E_CODE_ENGINE=cursor-loopback` —
  `cursor-loopback.ts` 는 Cursor 대신 `LLM_*` 모델로 같은 길을 도는 **시험용 대역**이다. 운영에 쓰지 않는다.
- SDK 의 오류는 `e.name` 으로 가린다 — 클래스 이름은 묶음에서 줄여져 있다(`constructor.name` 이 `f` · `h`).
- ⚠ `cursor-turn.ts` · `cursor-loopback.ts` 는 상대 경로 런타임 import 를 하지 않는다 — 단위 시험(`cursor-turn.unit.ts`)이 바로 읽는다. SDK 를 아는 파일은 `cursor-sdk.ts` 하나다.
- **서버 이미지는 glibc 다**(`node:24-bookworm-slim` · 2026-11-23). SDK 의 로컬 실행기가 glibc 로 묶인 네이티브 모듈(tree-sitter)을 읽는다 —
  alpine 에서는 서버가 뜨고 키 확인까지 되지만 첫 턴이 `Error loading shared library ld-linux-aarch64.so.1` 로 죽는다. alpine 으로 되돌리지 말 것.
- **모델이 낸 인자를 도구의 모양에 맞춰 바로잡는다**(`cursor-turn.ts` 의 `repairArgs`). Cursor 의 모델은 모양을 어기고도 호출이 넘어온다 —
  `composer-2.5` 가 `edit_file` 을 `{ path, search, replace }` 로 불렀고(모양은 `edits: [{…}]`) Waggle 은 «편집 0곳 적용» 으로 답했다.
  평평하게 온 원소의 칸은 배열로 묶고, JSON 글자로 온 배열은 푼다. 못 바로잡으면 실행하지 않고 모양을 알려 돌려보낸다.
  ⚠ `builtin` 의 `edit_file` 은 지금도 빈 `edits` 를 «적용됨» 으로 답한다(이 자리는 손대지 않았다).
- **진짜 Cursor 로 돌려 본 것**(2026-11-23 · `composer-2.5` · 격리 스택): `pnpm cursor:probe` 의 넷(호스트와 worker 컨테이너) · 「AI에게 맡기기」 두 턴
  (21초 + 18초 · 커밋 2 · PR 1 · 숨은 시험 4/4 · 같은 세션의 에이전트가 이어 붙음). 확인 스크립트는 이미지에 들어 있다 —
  켠 뒤 `docker compose exec worker node scripts/cursor-probe.mjs` 로 **컨테이너 안에서** 한 번 더 본다.
  쓰는 스택에서 사람의 앱이 붙은 세션도 봤다 — 「매번 묻기」 로 카드가 서고, 「반영」 · 「실행」 뒤에 열린 턴이 같은 Cursor 대화를 이었다.
  100초짜리 명령을 기다리는 동안에도 Cursor 쪽 실행이 버텼다(턴 111초).
- ⚠ 못 본 것: 긴 턴(왕복 수십 번) · 큰 저장소 · 갈래 조사 · 끼어들기 · 2분을 넘겨 끊기는 명령 · 중국 망.

## 알려진 결함

- **재시작하면 도던 턴은 이어지지 않고 닫힌다** — worker 가 죽으면 그 턴은 복구 스윕이 2분 뒤 사유와 함께
  닫는다(다시 돌리지 않는다 — 반쯤 반영된 편집을 두 번 내보낼 수 있어서). api 쪽 동기 실행(이슈 AI 등)이
  api 재시작으로 `running` 에 남는 것은 복구 대상이 아니다. 취소는 홉 경계에서 멈춘다 — 이미 도는 도구 하나는 끊지 못한다.
- **브로커 깨우기 알림이 끊기면 최대 5초 늦다** — 그동안 다른 프로세스의 `online()` 이 «앱이 꺼져 있습니다» 로
  잘못 말할 수 있다(놓친 알림은 2초 재확인·5초 그림 갱신이 메운다).
- **효과 없는 설정 칸이 남아 있다(남은 과제)** — 문서 승인을 없앤 뒤에도(2026-11-10) 프로젝트 설정 권한 표의
  「팀 문서 승격 승인」(`doc_approve`)과 알림 표의 「문서 승격 요청」·「문서 승격 결과」
  (`doc.promotion_requested`·`doc.promoted`) 칸이 화면에 그대로 있다. 바꿔도 아무 일도 일어나지 않는다 — 지우지는 않았다.
  홈의 인라인 «승인»·«반려» 단추도 코드에 남아 있지만, 그 단추가 붙던 문서 승인 요청(`promotion`)이 더는 생기지 않는다
  (열려 있던 줄은 마이그레이션 `20261110000000_doc_no_review` 가 닫았다).

## 문서 체인

```
docs-v2/
  00-discovery/       → 유저 플로우·v1 포스트모템
  01-product/          → 요구사항·용어집·AI 코딩·Jira 대조·하네스
  02-ux/               → 표면(17종)·디자인 시스템·가이드·백엔드 대조
  03-architecture/     → 아키텍처(A-1~A-18)·API 계약 대응표
  04-spec/             → API 리뷰
  05-delivery/         → 착수 순서·작업 계획·재사용 대조·잔여 과제
  06-screens/          → 표면별 기획서·진행 상황
```

폴더 번호가 생산 순서이자 참조 방향. 하위 문서가 상위 문서를 참조.

## 개발 상태

2026-11-11 기준. 브랜치 `feat/git-host-integration`(`feat/mcp-shared-browser-skill-package` 위에 섰다).

- **구현 완료 모듈**: auth, work, knowledge, attachment, code-session, skill, mcp, mcp-host, repo, session, llm, inbox, calendar, search, insight, automation, broker, health, jobs, sandbox, safety(감사 기록), convention, messenger, error-source, delegation, workspace
- **골격 모듈**: run, agent, code-index, grant, verify, safety(권한 게이트)
- 2026-10 구조 변경(T-3X): AI 실행 worker 이전(pg-boss) · 브로커 DB 이전(앱마다 연결 id) · 감사 기록 전면 · MCP 연결 시점 주소 검사 · stdio 명령 첫 확인
- 2026-11-11 **확장 묶음 ①~⑤** — 코드 저장소 연동 · 문서 낡음 감지 · 팀 문서에 비춰 보기 · 코드에 묻기 · 낱말로 찾기 · 비슷한 이슈 ·
  세션 인계 · 팀 컨벤션 · 메신저 연동 · 오류 추적 연동 · 스탠드업 초안(아래 절마다).
  순서와 진행은 `docs-v3/EXPANSION.md`, 결정은 `docs-v3/TERMS.md` §4.6~§4.15 (T-9~T-18).
  ⚠ 바깥과 닿는 것(GitHub · GitLab · Slack · Teams · Sentry)은 전부 흉내로만 확인했다 — 실제로 붙여 본 적이 없다.
- 2026-11-13 **이슈를 AI에게 맡기기**(T-20) — 보류했던 것을 사용자가 「서버 작업 공간」 으로 정했다. 아래 「이슈를 AI에게 맡기기」.
  **서버가 팀의 저장소에 쓰는 유일한 자리다.** 배포가 `WORKSPACE_KEY` 를 줘야 켜진다(기본은 꺼짐).
- 2026-11-10 제품 결정 둘: **문서 승인 폐지**(개인 문서 / 팀 문서 · 파일이 곧 문서 — 아래 「팀 문서 맥락」) ·
  **코딩 세션은 폴더를 먼저 고르고, 승인이 끝나면 AI 가 이어 간다**(아래 「코딩 세션」). 결정 기록: `docs-v3/TERMS.md` §4 (T-5 · T-6)
- 최근 커밋 흐름: code-session 하네스 검증 + desktop 브로커 안정화 (T-2H ~ T-2Q 시리즈)

에픽 상세: `docs-v2/05-delivery/DELIVERY.md` · `docs-v2/05-delivery/BUILD-PLAN.md`

## 코드 컨벤션

- **ESM** (`"type": "module"`) — import 시 `.js` 확장자 필수 (NodeNext)
- **zod 스키마는 contracts 패키지가 단일 출처** — 서버·UI에서 스키마 중복 정의 금지
- **모든 zod 객체는 `.strict()`** — 닫힌 DSL 위반은 파싱 실패로 처리
- **한국어 주석** — 코드 주석·에러 메시지는 한국어
- **화면 문구에 줄표(—) · 가운데점(·) · 겹화살괄호(« »)를 쓰지 않는다**(T-19, 2026-11-11 사용자 결정) — 문장은 나누고, 이름표와 값은 쌍점,
  나열은 쉼표, 인용은 작은따옴표(`'이름'을`). 화면 소스뿐 아니라 **서버가 내려주는 사유 · 이름표 · 계약의 검증 문구**도 같다.
  `pnpm check:terms` 가 화면 소스에서 막는다(주석은 보지 않는다). 모델에게 가는 글(프롬프트 · 도구 설명)은 대상이 아니다 — 거기는 건드리지 말 것.
- **한국어 존댓말 응답** — 에이전트의 모든 응답은 한국어 존댓말로 작성. 반말·영어 응답 금지.
- **NestJS 모듈 경계** — 교차 모듈 읽기는 query port로만 (A-1)
- **safety는 @Global** — 게이트·감사는 모든 모듈에서 접근
- **근거 없는 AI 산출물 금지** (A-12) — 도구 스키마에 `provenance` 필수 (minItems 1)
- **하드코딩 금지** — API에서 안 내려주는 필드는 가짜값으로 채우지 말 것. null/빈값 또는 placeholder 표시.
- **API 중복 정의 금지** — 같은 endpoint를 부르는 함수/타입/adapter를 다른 모듈에 복사하지 말 것. 기존 feature에서 직접 import.
- **상태·전이 리터럴 하드코딩 금지** (A-13) — 프로젝트 설정에서 소유하는 집합에서 읽는다.
- **모델명 하드코딩 금지** (A-3) — 용도별 모델 매핑은 관리자 설정값이다.

## MCP

- 등록은 두 자리다 — **프로젝트**(팀장·관리자, `http` 만)와 **개인**(본인, `http`·`stdio`).
  `stdio` 를 팀 공용에 두지 않는 이유: 남이 적은 명령이 팀원 컴퓨터에서 도는 일이 된다.
- `http` 는 서버가 부르고, `stdio` 는 **데스크탑 브로커**가 그 사람 컴퓨터에서 띄운다
  (`apps/desktop/src/main/mcp-stdio.ts`, 브로커 op `mcp`). 등록 하나에 프로세스 하나, 놀면 정리한다.
  **처음 보는 (명령, 인자) 는 띄우기 전에 앱이 네이티브 대화상자로 묻는다**(`mcp-consent.ts`) — 승인한 지문의
  해시만 userData 에 남고, 거절·창 없음은 띄우지 않고 실패로 회신한다. 서버가 아니라 앱이 쥐는 경계다.
- **읽기 전용이라고 밝히지 않은 도구는 사람이 누른다.** 세션에 `mcp_call` 산출물이 서고
  `POST /api/turns/:turnId/mcp/:artifactId/approve` 로 나간다(A-6·A-11). 건너뛰기는 `…/decline`.
  사람이 승인·건너뛴 결과는 다음 판단 때 모델에게 한 번 실린다. 조회만 하는 서버는 등록할 때 `autoApprove` 를 켠다.
- 권한 규칙 별칭은 `Mcp(서버 도구)` — deny 는 막고 ask 는 승인 카드로 보낸다. **allow 는 승인을 풀지 않는다**
  (풀어 주는 자리는 등록의 `autoApprove` 하나). MCP 도구도 PreToolUse 훅을 지난다.
- 화면 등록(프로젝트·개인) 주소가 링크 로컬·클라우드 메타데이터·**루프백**(localhost · 127/8 · 0.0.0.0 · ::1 —
  서버가 부르므로 서버 자신이다. 자기 컴퓨터의 MCP 는 개인 stdio 로)이면 거절한다(사내망은 허용). 주소의 오리진이 바뀌면
  저장된 헤더·환경값은 버린다 — 새 값은 같은 요청에 함께 준다.
  등록 때만이 아니라 **붙는 순간에도 본다** — 화면에서 등록한 http 서버는 `mcp/egress.ts` 의 lookup 자리에서
  풀린 주소 전부를 검사하고 붙는다(검사와 연결 사이에 이름이 바뀌는 DNS 리바인딩). 배포 설정 서버는 그대로.
- 헤더·환경값은 `src/secret-box.ts` 로 봉투에 넣는다. **화면에는 이름만 내려간다.**

**반대 방향 — 바깥 도구가 Waggle 을 부른다** (`modules/mcp-host/`, `POST /api/mcp`)
- Claude Code · Cursor 가 **개인 접근 토큰**(`wgl_pat_…`, 「내 설정 › 외부 도구 연결」)으로 붙어
  팀 문서를 읽고 쓰고, **거기서 코딩하는 동안 이슈·스프린트를 맞춘다.** 로그인 세션 토큰은 받지 않는다 — 전역 가드를 `@Public()` 으로 비켜 두고
  컨트롤러가 직접 판정한다. 토큰은 해시만 저장하고(`access_token`), 끊어도 행은 남긴다(감사 기록이 가리킨다).
- 프로토콜은 SDK `@modelcontextprotocol/server` v2 의 `createMcpHandler` 가 맡는다 — 2026-07-28 판과
  2025 판(상태 없는 대체 경로) 둘 다. 컨트롤러는 Fastify ↔ 웹 표준 Request/Response 만 옮긴다.
- 도구는 열 — **문서**(`docs-mcp.service.ts`): 읽기 `list_docs` · `search_docs` · `read_doc`, 쓰기 `create_doc` · `update_doc` ·
  `publish_doc`. **일**(`work-mcp.service.ts`): 읽기 `my_work`, 쓰기 `start_work` · `update_work` · `finish_work`.
  `read` 토큰에는 쓰기 도구가 **목록에서 빠진다.** 문서는 `waggle://doc/{id}` 리소스로도 나간다.
- **코딩 세션의 자동화와 같은 길이다**(T-8, 2026-11-11). `start_work` 는 요청 원문에서 이슈·에픽을 정하고(없으면 세우고)
  담당·스프린트·«진행 중» 을 맞춘다 — 코딩 세션과 **같은 `WorkAutoService`**(`code-session/work-auto.service.ts`)다.
  `finish_work` 는 완료 조건을 켜고 요약을 코멘트로 남기고 상태를 다음 단계로 옮긴다(`advanceTargets` 의 차례대로,
  **전이 규칙이 허락하는 첫 것** — 막히면 옮기지 않고 사유를 돌려준다). 쓰기는 `work` 모듈 서비스가 하고, 그 **전에**
  `audit_event`(`work.started` · `work.dod_checked` · `work.commented` · `work.moved`, `actorKind: 'ai'` · `detail.via: 'mcp'`)를 적는다.
  서버 안내문(`instructions`)이 바깥 AI 에게 «언제 무엇을 부르나» 를 말한다 — 도구를 더하면 안내문도 같이 고친다.
- **팀 문서로 가는 문은 `publish_doc` 하나다.** `create_doc` · `update_doc` 은 개인 문서(초안)만 만들고 고치고
  (`update_doc` 은 대상이 팀 문서면 거절한다), 팀에 나가는 쓰기는 이름이 그렇게 말하는 도구로만 한다 —
  같은 제목의 팀 문서가 범위(이 에픽 + 전체 공통)에 있으면 고치고, 없으면 새로 올린다. 모든 도구가 `DocService` 를 **토큰 주인 id 로** 부른다 —
  볼 수 있는 범위 규칙은 `visibleDocWhere`·`canSeeDoc`(`llm/grounding.ts`) 한 벌이다. 쓰기는 **같은 트랜잭션**으로
  `audit_event`(`actorKind: 'ai'`, `detail.via: 'mcp'`)에 남는다 — 기록이 실패하면 쓰기도 없던 일이 된다.
- 돌려주는 글은 머리에 **이 글이 팀 문서인지 개인 문서인지** 적는다(`mcp-host/doc-render.ts`) — 바깥 AI 는
  Waggle 의 규칙을 모른다. 개인 문서를 팀의 결정으로 읽지 않게 하려는 것이다.

## 찾기

- **낱말로 나눠 찾고, 얼마나 맞았는지로 줄 세운다**(R-141 · T-13). 판정은 `search/rank.ts`(DB·모델 없음, 단위 시험 `search-rank.unit.ts`) —
  통째로 든 자리가 무게 × 10, 낱말 하나가 맞을 때마다 그 자리의 무게 × 2(제목 3 · 설명 1). 낱말이 전부 맞은 줄이 있으면 일부 맞은 줄을
  **섞지 않는다**; 없을 때만 내고 `partial` 로 말한다. `match` 는 «제목에 없는 낱말이 맞은 자리» 를 가리킨다.
  낱말은 `llm/doc-context.ts` 의 `wordsOf`(조사를 뗀다) — 문서 선별과 같은 것을 쓴다.
- 통합 검색(`SearchService`)은 후보를 넉넉히(300건, 최근 순) 읽고 점수로 다시 세운다. 팀 문서(`knowledge/doc-search.ts`)는 낱말이 **전부** 맞아야 한다.
- **비슷한 이슈**(R-142) — `GET /api/search/similar-issues?title=` · `titleSimilarity`(겹친 낱말 ÷ 짧은 쪽의 낱말, 둘 이상 겹쳐야). «새 이슈» 가 제목을 쓰는 동안 부른다. 막지 않는다.
- **임베딩이 아니다 · DB 확장도 안 쓴다**(pg_trgm · tsvector). 뜻이 같고 낱말이 다른 것은 못 찾는다 — 모델이 생기면 `rank.ts` 에 갈래를 더한다.

## 코드 저장소

- **저장소의 브랜치·커밋·PR 이 이슈로 돌아온다**(F-16 · T-9, 2026-11-11). 연결은 프로젝트 설정 «코드 저장소» 탭(팀장·관리자),
  붙은 것은 이슈 한 장의 «개발» 절. 기획서 `docs-v2/06-screens/code-repo.md`, 확장 묶음 전체는 `docs-v3/EXPANSION.md`.
- **읽기만 한다**(A-17). 포트 `repo/host.ts` 에 쓰는 길이 없다 — PR 에 코멘트를 달거나 상태를 바꾸려면 포트부터 고쳐야 한다(그게 의도다).
  받는 토큰도 읽기 토큰이고, 봉투(`secret-box`)로만 저장한다. **화면에 내려가는 모양에 토큰이 없다.**
- 호스트는 둘 — `repo/github.ts`(.com · Enterprise Server `…/api/v3`) · `repo/gitlab.ts`(.com · 사내). 둘 다 **옮겨 적기만** 한다
  (`HostBatch`). 호스트를 더하면 어댑터 하나 + `hosts.ts` 한 줄 + 계약의 `RepoProvider`. 화면은 호스트의 말을 쓴다(PR / MR).
- 들어오는 길이 둘이고 그 뒤는 `RepoSyncService.ingest` 하나다 — **웹훅**(`POST /api/hooks/repo/:hookId`, `@Public` · 서명 확인:
  GitHub 은 본문의 HMAC, GitLab 은 머리의 토큰)과 **주기 동기화**(worker · 잡 큐 `repo.sync` · `REPO_SYNC_MINUTES` 기본 5분).
  서버가 사내망에 있어 웹훅이 닿지 못해도 늦을 뿐 빠지지 않는다. 서명은 **받은 바이트**에 대해 본다 — api 가 `rawBody` 를 남긴다(`entry/api.ts`).
- **이슈 키가 적힌 것만 둔다**(`repo/keys.ts` — 브랜치 이름 · PR 제목과 본문 · 커밋 메시지, 대소문자 무시, `WGL-1420` 을 `WGL-142` 로 읽지 않는다).
  같은 것이 두 길로 와도 한 줄이다(`connectionId + kind + externalId`). 사람이 «연결 끊기» 한 것은 줄을 지우지 않고 `dismissed` 로 남긴다 —
  지우면 다음 동기화가 다시 붙인다.
- **PR 사건이 이슈를 옮긴다** — 판정은 `repo/moves.ts`(DB·호스트 없음, 단위 시험 `repo-moves.unit.ts`), 쓰기는 `work` 의 전이 서비스
  (`TransitionService.transition(…, by)` — 활동에 «코드 저장소 · PR #128» 로 남는다). 열리면 «진행 중» 범주, 머지되면 «완료» 범주(팀장이
  «자동 · 옮기지 않음 · 상태 하나» 로 바꾼다). **상태가 바뀐 때만** 사건이다(같은 PR 이 다시 와도 이슈를 또 끌고 가지 않는다) ·
  연결하기 전의 PR 은 붙기만 한다 · 끝난 이슈를 되돌리지 않는다 · 같은 이슈의 다른 PR 이 열려 있으면 기다린다 ·
  «할 일» 에서 머지되면 «진행 중» 을 거쳐 간다(정의된 길을 두 번) · **전이 규칙은 넘지 않는다** — 못 옮긴 사유는 그 줄(`moveNote`)에 남는다.
  조건(누가 옮기나)은 그 이슈의 담당자로, 없으면 연결한 사람으로 본다.
- 나가는 주소는 사람이 적는다 — MCP 와 같은 검사를 지난다(`repo/egress-get.ts` 가 `mcp/egress.ts` 의 `guardedLookup` 을 쓴다:
  루프백 · 링크 로컬 · 클라우드 메타데이터 거절, 사내망 허용, 3xx 를 따라가지 않는다). 호스트의 거절은 **무엇을 고칠지** 말하는 문장으로 옮긴다
  (`repo/http.ts` 의 `refusal`) — 그 문장이 연결 줄에 그대로 뜬다.
- 감사 기록: `repo.connected` · `repo.updated`(`detail.changed`) · `repo.disconnected` · `repo.ref_unlinked` · `repo.issue_moved`
  (행위자 `system` · `detail.via: 'repo'`, 전이 **전에** 적는다). 토큰과 웹훅 비밀 값은 싣지 않는다.
- **문서 낡음 감지**(F-11.6 · R-138 · T-10) — 기본 브랜치에 들어온 변경의 파일 목록(`HostBatch.pushes` — 웹훅은 푸시의 파일,
  주기 동기화는 `RepoConnection.headSha` 와 지금 머리의 비교)을 팀 문서와 견준다. 견주는 것은 문서 모듈이다
  (`knowledge/doc-stale.service.ts` · 판정 `knowledge/doc-code-refs.ts`, 모델 없음 — 게시본 본문의 **경로처럼 생긴 글자**만: 확장자가 있거나 끝이 `/`).
  표시(`DocStale`)는 **게시본에 묶인다** — 문서를 저장하면 저절로 사라지고(지우는 쓰기가 없다), 사람이 «확인했습니다»
  (`POST /api/docs/:id/stale/confirm`)로 내린다. 같은 커밋이 또 와도 다시 서지 않고, 다른 커밋이면 다시 선다. 올린 사람의 수신함에
  `change`(«변경 확인») 한 줄. AI 맥락에 그 문서를 실을 때 제목 옆에 `STALE_MARK` 가 붙는다(`llm/doc-selector.ts` — 고르기에서 빼지는 않는다).
- **팀 문서에 비춰 보기**(R-139 · T-11) — 이슈 «개발» 절의 PR 줄에서 사람이 누른다(`POST /api/issues/:id/code-refs/:refId/review`,
  api 에 남는 동기 호출 · 누른 사람의 모델 키). 변경은 그때 호스트에서 읽고(`RepoHost.diff`), 줄여서(`repo/review.ts` 의 `clipDiff` —
  파일마다 6,000자 · 전체 24,000자, 못 본 파일은 결과에 적는다) 이 이슈의 범위 안 팀 문서(`selectDocContext`)와 함께 싣는다.
  **근거를 못 댄 지적 · 실리지 않은 파일의 지적은 버린다**(A-12). 팀 문서가 없으면 모델을 부르지 않는다. 결과는 `CodeReview`
  ((PR, 이슈) 마다 마지막 하나)와 실행 이력(종류 `code_review`)에 남고, **PR 에는 쓰지 않는다**(A-17). 저절로 돌지 않는다 — PR 이 열릴 때도, 새 커밋이 올 때도.
  스텁 모델은 `path` 칸을 프롬프트에 실린 변경의 파일로 채운다(성공 경로 시험).
- **코드에 묻기**(R-140 · T-12) — 문서 세션 «맥락» 판의 «코드 저장소도 읽기»(`WorkSession.readCode`, `PUT /api/doc-sessions/:id/read-code`).
  켠 세션의 턴(worker)이 `RepoCodeService.contextFor` 를 부른다: 물음에서 낱말을 **모델 없이** 뽑고(`repo/code-query.ts` 의 `codeTerms` —
  식별자가 먼저, 셋까지), 호스트의 검색(`RepoHost.search` — 낱말마다 한 번)으로 찾고, 맞은 파일(넷까지)의 맞은 자리 둘레(`excerptAround`, 3,000자)를
  근거 절로 싣는다(`llm/grounding.ts` 의 `repoCodeSection` · 근거 종류 `repo_code`). 무엇으로 찾아 무엇을 실었는지는 실행 단계(«저장소 코드 …»)에 남는다.
  **기본 브랜치만 · 읽기만.** 못 찾아도 턴은 간다. 연결된 저장소가 없으면 화면에 그 체크가 없다(`codeRepos` 가 빈다).
- ⚠ 어댑터·판정 파일(`github.ts` · `gitlab.ts` · `keys.ts` · `moves.ts` · `http.ts` · `review.ts` · `code-query.ts`)은 **상대 경로 런타임 import 를 하지 않는다** — 단위 시험이
  노드 타입 지우기로 그 파일을 바로 읽는다(`./x.js` 는 `src` 에 없다). 그래서 작은 읽기 도우미가 두 어댑터에 한 벌씩 있다.
- ⚠ 시험의 가짜 호스트는 **시험 프로세스가 띄운다**(`repo.e2e.mjs` · `code-repo.global.spec.ts`). 스택(컨테이너)은 `host.docker.internal` 로
  거기 닿는다 — 루프백이 아니라 호스트 게이트웨이라 나가는 길 검사를 그대로 지난다. 스택을 컨테이너 밖에서 돌리면 `WAGGLE_E2E_HOST_FROM_STACK`.

## 공유 브라우저

- **사람과 AI 가 같은 창을 본다.** 앱 안의 `WebContentsView` 하나를 코딩 세션의
  「브라우저」 탭에 얹고, 브로커 op `browser` 로 서버에 내준다. 규약은
  `packages/contracts/src/browser.ts` (행위 15종, 판별자 하나로 묶음).
- 모델이 보는 도구는 **넷**이다 — `browser_snapshot` · `browser_act` · `browser_inspect` ·
  `browser_eval` (`code-session/browser-tools.ts` 가 규약 모양으로 옮긴다).
  도구 설명은 매 왕복마다 실려 나가므로 행위마다 도구를 세우지 않는다.
- **경계는 앱이 쥔다.** 사람이 「AI에 넘기기」를 누른 오리진 밖으로는 읽기도 조작도
  못 한다 — 서버가 검사하는 경계는 서버 결함 하나로 없어진다(브로커 `safePath` 와 같은 자리).
- **루프백은 묻지 않는다.** `localhost` · `127.0.0.0/8` · `*.localhost` · `::1` 은 AI 가
  **스스로 열고** 읽고 조작한다(브라우저가 닫혀 있어도 `navigate` 가 연다). 자기 컴퓨터에서
  도는 자기 개발 서버에는 지킬 남의 자격증명이 없고, 거기까지 사람 손을 빌리면
  「방금 만든 화면 봐 줘」 한 마디에 사람이 창을 열고 버튼을 눌러야 한다 — AI 가 주체가
  되어야 할 자리에서 사람이 주체가 된다. **단 쿠키·스토리지의 «값»은 루프백에서도 따로
  켠다**: `localhost` 에는 Waggle 자신의 세션 쿠키가 앉아 있고, 그 값이 모델 맥락에
  들어가면 대화 기록에 토큰이 남는다.
- 스킴 없이 친 주소는 **어디인가로 정한다** — 루프백이면 `http`, 아니면 `https`.
  무조건 `https` 를 붙였다가 `localhost:3000` 이 `ERR_SSL_PROTOCOL_ERROR` 로 끝났다.
  넘기지 않은 곳·스크립트(`eval`)·쿠키 값·파일 고르기는 **«사람이 눌러야 합니다»(needs)** 로
  돌아온다. 그건 실패가 아니라 **대기**다.
- 승인 파이프라인이 「제안→클릭」이 아닌 이유: 사람이 **그 창을 보고 있다.** 클릭마다
  카드를 세우면 열 번 누를 일에 열 번 묻게 되고, 그건 읽지 않고 누르는 승인이 된다.
  대신 모든 행위가 세션 스텝으로 남고, 패널 하단에 실시간으로 뜬다.
- 권한 규칙 별칭은 `Browser` — `deny: ["Browser(eval *)"]` · `ask: ["Browser(navigate *admin*)"]`.
  주소가 주어라서 `/` 를 경계로 보지 않는다(명령과 같은 무늬 해석). 주소는 앱과 같은 규칙으로 스킴을
  붙인 뒤 잰다 — 스킴 없이 쳐서 deny 를 비켜 가지 못하게. ask 면 앱에 보내지 않고 needs 로 돌아온다.
- **AI 가 손대는 동안 넘기지 않은 오리진으로는 나가지 않는다** — 링크·리다이렉트·`window.open`·뒤로 가기 모두.
  바깥 → 루프백 이동은 그 창이 이미 띄운 적 있는 루프백 오리진으로만 따라간다(로그인 콜백은 되고, 바깥
  페이지가 처음 보는 로컬 포트로 데려가는 것은 막힌다). 콘솔·네트워크·사람 조작 기록은 오리진을 달고,
  조회는 넘긴 오리진의 줄만 내준다. 「AI에 넘기기」는 화면이 보여 주던 오리진을 함께 넘겨 대조한다.
- **CDP(`webContents.debugger`)를 쓰지 않는다.** 붙이면 사람이 개발자 도구를 못 연다.
  콘솔·네트워크·쿠키는 Electron 제 API 로 잡는다. 대신 **응답 본문은 못 본다** —
  필요해지면 그때만 붙이는 스위치를 따로 만든다(`browser-view.ts` 머리말).
- ⚠ **런타임에서만 드러나는 결함이 있는 자리다.** 입력 사건과 IPC 가 다른 길로 가서
  「AI 가 눌렀다」 표시가 클릭보다 늦게·이르게 도착하면, 타임라인이 조용히 거짓말을 한다.
  `apps/desktop/test/browser-smoke.cjs` 가 그걸 지킨다 — 고칠 때 같이 돌릴 것.

## 팀 문서 맥락

- **AI 에 팀 문서를 통째로 싣지 않는다.** 문서를 싣는 자리(문서 세션 · 에픽 AI · 이슈 AI · 코딩 세션)는
  전부 `llm/doc-selector.ts` 의 `selectDocContext` 하나를 쓴다. 고르는 판정은 `llm/doc-context.ts`
  (DB·모델 없음, 단위 시험 `doc-context.unit.ts`).
  - **고정**(사람이 고른 것, `context_item.kind = 'doc'`) → 절 전부(긴 절은 앞 1,200자 + 잘림 표시 — 보고에 «일부»로 남는다).
    예산에 다 못 들어가면 **요청과 맞는 절부터** 싣고(전에는 문서의 첫 절부터라 머리말만 실렸다), 여럿이면 자리를 나눠 쓴다.
    코딩 세션은 못 실은 절의 제목을 「실리지 않은 절」 로 알려 준다(`read_doc` 의 section 으로 읽는다)
  - **관련**(요청 글에 문서의 핵심어·제목·절 제목이 들어 있음) → **맞는 절만**
  - **나머지** → `[D3] 제목 — 요약 (핵심어)` 한 줄 · 요약 줄을 실을 자리가 없으면 **제목만**(`MAX_TITLE_ONLY` 60건까지 — 그 너머만 «뺌»).
    2026-11-20 전에는 예산을 넘는 문서를 목록에서도 뺐다 — 32k 창의 코딩 세션에서 스물네 건 가운데 스무 건이 빠졌고,
    모델은 문서가 있는 줄도 몰라 `read_doc` 을 한 번도 부르지 않았다(화면 구조가 적힌 문서를 두고 저장소를 45분 뒤졌다)
  - **코딩 세션의 문서 예산은 `codeDocBudget`** — 창의 8% 에 바닥 6,000(창의 4분의 1 까지), 문서를 고정했으면 창의 5분의 1 을 더.
    8% 만으로는 32k 창에서 절 하나가 들어가면 끝났다
  - 무엇을 실었는지는 실행 단계(`kind: 'note'`, 「팀 문서 N건 중 실린 …」)로 남는다 — 조용히 자르지 않는다(A-9).
- **범위는 `docScopeWhere` 하나** — 이 에픽 + 전체 공통의 팀 문서(게시본). 다른 에픽의 문서는 실리지 않는다.
- **문서 승인은 없다(2026-11-10)** — 문서는 **올릴 때 개인 문서 / 팀 문서를 고른다**(`Doc.state`: `personal` | `team`).
  검토 요청·승인·반려·검토 요청 취소·수정본·승인본과 대조가 없고, 그 라우트(`/promote`·`/approve`·`/reject`·`/withdraw`·
  `/diff`·`/snapshots`·`DELETE …/revision`)도 없다 — 이력은 `GET /api/docs/:id/history` 하나다.
  팀 문서는 올리거나 저장하는 순간 팀에 나가고 AI 가 읽는다.
  - **그래도 스냅샷은 남는다 — «게시본».** 팀 문서를 올리거나 본문을 저장할 때마다 그 판의 불변 사본과 절이 선다
    (`DocService.publish`). 근거 칩·실행 이력의 «그때 원문» 이 스냅샷 id 에 묶여 있어서다(A-12). 굳히는 것이
    «팀장의 승인» 에서 «저장» 으로 바뀌었을 뿐이다. `approvedBy`·`approvedAt` 칸 이름은 그대로 두었다 — 뜻은 올린 사람·올린 때.
  - **자리(개인 ↔ 팀)를 바꾸는 것은 작성자만**(`PATCH /api/docs/:id` 의 `state`, 아니면 403). 팀 문서의 본문·제목·소속 에픽은
    팀 누구나 고친다. 삭제는 작성자, 팀 문서면 팀장·관리자도. 개인 문서로 돌리면 팀에서 사라지지만(`currentSnapshotId` 가 빈다)
    앞서 세운 게시본은 남아, 그것을 근거로 삼은 답의 «그때 원문» 은 그대로 열린다.
  - **파일이 곧 문서다.** 올릴 때 파일을 주면 그 파일이 문서가 된다(`Doc.fileId`) — 제목은 파일 이름, 본문은 파일에서 꺼낸 글
    (`AttachmentDigestService.readText`: 글 파일은 통째로, pdf·docx·pptx·xlsx 는 격리 실행기가 꺼낸 앞 15,000자까지 —
    넘으면 응답의 `file.partial` 로 «앞부분만» 이라고 말한다). 글을 못 꺼내는 파일(그림 등)도 문서다: 본문은 비고 AI 는
    파일 요약으로 안다. 파일 바꾸기는 `POST /api/docs/:id/file`. 문서에 곁들이는 **«딸린 파일»**
    (`POST /api/docs/:id/attachments`)은 종전의 첨부 그대로다 — 본문이 되지 않고 요약만 실린다.
  - 수신함의 문서 승인 요청(`promotion`)은 더 생기지 않는다 — 열려 있던 줄은 마이그레이션 `20261110000000_doc_no_review` 가
    닫고, `review` 였던 문서는 게시본이 있으면 팀 문서, 없으면 개인 문서로 돌렸다.
- **감사 기록에 개인 문서(게시본 없는 문서)의 제목을 싣지 않는다** — 감사는 팀장 이상이 읽는다.
  판정은 `knowledge/doc-audit.ts` 의 `docEvent` 하나이고, 문서 감사 기록은 전부 이 함수를 지난다.
  문서 행위는 `doc.created` · `doc.updated` · `doc.published`(팀 문서로 올림) · `doc.unpublished`(개인 문서로 돌림) ·
  `doc.deleted` — 화면에서 만들고 고친 개인 문서는 적지 않는다(나만 보는 글). 승인 시절의 행위(`doc.approved` 등 다섯)는
  옛 기록을 읽으려고 이름만 남겼다(contracts `LEGACY_AUDIT_ACTIONS` — 서버가 새로 적지 않는다).
- **「팀에 나온 문서」는 `PUBLISHED_DOC_WHERE`** — 팀 문서이고 **게시본이 서 있는 것**이다.
  `state: 'team'` 을 따로 적지 말 것 — AI 맥락·검색·근거가 읽는 것은 문서 행이 아니라 스냅샷이라, 스냅샷 없는 행이
  범위에 들면 «실렸다는데 본문이 없는» 문서가 된다.
- **팀 문서로 올리거나 저장할 때 한 번 읽는다** — `DocDigestService` 가 요약·핵심어·절마다 한 줄을 게시본에 적는다
  (`DOC_DIGEST=off` 면 모델 없이 제목·절 제목·첫 문단으로). 검색(`knowledge/doc-search.ts`)과 선별이 이걸 쓴다.
  옛 게시본은 서버가 뜰 때 하나씩 채운다.
- 문서 펼치기(`펼치기: D1`)는 첨부 펼치기(`A1`)와 **같은 줄·같은 규칙**이다. 스텁은 `[[EXPAND:D1]]` 로 시험한다.
- 코딩 세션은 본문 대신 `search_docs` · `read_doc` 도구로 가져간다(승인 없음 · 범위 안만).

## 코딩 세션

- **코딩이 먼저다 — 이슈·에픽·스프린트는 따라온다**(2026-11-10). 시작 화면의 에픽은 기본이 «자동» 이다: 에픽도 이슈도
  안 고르고 `POST /api/sessions { input, folder }` 를 보내면 서버가 첫 말이 어느 이슈·어느 에픽의 일인지 정하고 없으면
  세운다(`WorkAutoService.place` — 바깥 도구의 `start_work` 와 같은 코드). 판정은 `code-session/placement.ts`(DB·모델 없음, 단위 시험 `placement.unit.ts`) —
  모델이 후보(이 프로젝트의 에픽 · 이 사람의 끝나지 않은 이슈 · «이 폴더에서 앞서 쓰던 에픽») 안에서 고르고, 번호 밖은 버린다.
  **모델이 답하지 못해도 세션은 열린다**(폴더의 에픽 → 폴더 이름의 새 에픽). 새 이슈는 그 사람에게 맡기고 진행 중인
  스프린트에 넣는다. 응답의 `placed` 를 화면이 한 번 알린다(조용히 묶지 않는다).
- **스프린트는 저절로 열리고 넘어간다**(`SprintService.ensureActive` · 판정은 `work/sprint-auto.ts`, 단위 시험 `sprint-auto.unit.ts`).
  코딩을 시작할 때(`WorkAutoService.place` · `begin`) 진행 중인 스프린트가 없으면 열고, 끝날 날이 지났으면 닫고 안 끝난 이슈를 다음 것으로 옮긴다.
  유효한 진행 중 스프린트와 사람이 미리 세워 둔 «계획 중» 스프린트는 건드리지 않는다. 새 스프린트의 길이는 앞 스프린트를 따른다(처음이면 2주).
  **넘기는 때는 «누가 코딩을 시작할 때» 다** — 자정에 도는 잡이 아니다. 홈의 «이번 스프린트» 는 진행 중인 작업(코딩 중 표시)과
  최근 움직임(AI 가 반영한 것 표시)을 보여 준다(`HomeService.getSprintSummary`).
- **세션이 팀 문서를 올린다**(`publish_doc` 도구 — `AgentService`). API · 화면 규칙 · 데이터 모양을 정하거나 바꾸면 모델이 팀 문서로
  올리거나 같은 제목의 문서를 고친다. 바로 팀에 나간다(게시본 · 색인 · 감사 `actorKind: 'ai'` · `via: 'coding_session'`). 계획 모드에서는 없다.
  **다른 세션은 다음 턴에 안다** — 앞 턴 뒤에 남이 올리거나 고친 범위 안 팀 문서를 제목 · 요약 · id 로 알린다(`changedDocsNote`, 본문은
  `read_doc` 으로). 바깥 도구(MCP)는 여전히 개인 문서만 쓴다 — 팀 문서를 올리는 AI 는 이 세션 하나다.
- **승인 방식은 넷이다** — 매번 묻기 · 자동 승인(파일 쓰기) · **권한 무시** · 계획 모드. 권한 무시(`WorkSession.bypassPermissions`,
  `ToolGate.bypass`)는 파일 쓰기 · 명령(되돌릴 수 없는 것 포함) · MCP 호출 · 프로세스를 승인 카드 없이 바로 하고, `ask` 규칙과
  «사람이 확인» 표식도 지나간다. **셸 연산자(`&&` · `|` · `;`)가 든 명령도 바로 돈다**(2026-11-20 사용자 결정 — 전에는 그것만 따로 물어서,
  모델이 내는 `ssh 호스트 a && b` 가 거의 다 걸렸다). **켜고 끄는 것은 도는 턴 중간에도 바로 먹는다** — 승인 방식은 도구를 부를 때마다
  다시 읽는다(전에는 턴이 시작할 때의 값을 끝까지 써서, 30분짜리 턴 중간에 켠 권한 무시가 그 턴 내내 무시됐다). 이미 서 있던 카드는 그대로 남는다.
  **`deny` 규칙 · 제외 경로 · 승인 폴더 밖 · 프로젝트 훅 · 공유 브라우저의 앱 경계는 그대로 막는다** —
  그건 «물어보기» 가 아니라 «하지 않기» 다. 지나간 것은 전부 기록에 남고(`detail.via: 'bypass'`), 모드를 켜고 끈 것도 남는다
  (`coding.bypass_changed`). 화면은 켜져 있는 동안 입력 위에 빨강 띠를 둔다. 계획 모드와 함께 켜지지 않는다.
- **보드는 사람이 옮기는 판이 아니다.** 턴이 돌기 시작하면 그 이슈가 «할 일» 범주에서 «진행 중» 범주로 간다(`WorkAutoService.begin` —
  상태는 범주로만 고르고, 전이 규칙이 허락하는 첫 상태로. 담당이 비었으면 맡고, 스프린트 밖이면 넣는다). 턴이 끝나면
  완료 조건 체크 · 코멘트 · 상태 이동 카드를 **사람 손 없이** 반영한다(`settleShared` — 사람이 누를 때와 같은 길이고
  기록의 행위자만 `ai`). 전이 규칙이 막으면 넘지 않고 카드를 남긴다. 멈춘 턴·실패한 턴의 것은 반영하지 않는다.

- **개인 문서는 요청과 맞는 것만 본문으로 싣는다**(2026-11-20 — `doc-context.ts` 의 `pickNotes`, 두 장까지). 나머지는 제목만 싣고,
  모델이 `read_doc` 에 제목을 주면 읽는다(그 세션의 맥락에 든 개인 문서만). 전에는 최근 열 장을 1,200자씩 무조건 실었다 —
  32k 창에서 그것만 8천 토큰이었고, 그만큼 도구 결과가 일찍 치워져 모델이 방금 읽은 것을 잊고 같은 검색을 되풀이했다.
  정보 판의 토큰 어림(`contextBudget`)도 실제로 실리는 만큼만 센다(전에는 고정 문서의 본문 전체를 세어 「거의 찼습니다」 가 떴다).
- **작업 폴더를 먼저 고른다.** 시작 화면에 «작업 폴더» 자리가 있고(앱은 OS 폴더 고르기 창, 웹은 경로 입력), 폴더 없이는
  «보내기» 가 안 된다. 같은 에픽의 앞 세션 폴더를 미리 채운다. 화면은 세션을 만든 직후 폴더를 걸고(`POST /api/sessions/:id/grants`),
  앱이 그 폴더를 연 뒤에(`startBroker`) 첫 턴을 보낸다 — 전에는 첫 턴이 반드시 «승인된 폴더가 없습니다» 로 실패했다.
  폴더 없는 세션은 머리줄에 «작업 폴더 없음» 칩이 뜨고, 입력 위 띠에서 바로 고르며, 고르기 전에는 보내기가 비활성이다.
- **세션 인계**(R-143 · T-14) — 세션은 남에게 열리지 않는다. 주인이 세션 메뉴 «인계 남기기» 로 **이슈의 코멘트**를 남긴다.
  초안은 `code-session/handoff.ts` 가 **기록에서만** 짓는다(요청한 말 · 반영한 파일 · 돌린 명령 · 남은 것 — 모델 없음, 단위 시험 `handoff.unit.ts`).
  `GET /api/sessions/:id/handoff` 는 아무것도 쓰지 않고, `POST …/handoff { text }` 가 사람이 고친 글을 그 세션의 «지금 이 이슈» 에
  주인 이름으로 단다(이슈가 없으면 422 · 남의 세션 403 · 닫힌 세션도 된다). 감사 `coding.handoff_posted` 에 본문은 싣지 않는다.
- **연산자가 든 한 줄은 이 컴퓨터의 셸로 돈다**(2026-11-20 — `command.ts` 의 `shellLine`). 모델은 터미널에 치듯 `ls a && echo b` · `grep x f | head` 로 내는데,
  전에는 셸 없이 띄워 `&&` 가 `ls` 의 인자로 넘어가 실패했고 로컬 모델은 같은 줄을 되풀이했다. **따옴표 밖에 연산자가 있는 한 줄**만 `bash -c` 로 띄운다
  (바로 도는 길 · 사람이 «실행» 을 누르는 길 둘 다 — 카드에는 모델이 쓴 줄이 그대로 보이고 `payload.shell` 에 남는다). 그대로인 것 셋:
  `ssh` 로 시작하는 줄은 인자째 넘겨 **장비 쪽 셸**이 푼다(이 컴퓨터의 셸로 돌리면 `ssh 장비 a && b` 의 `b` 가 여기서 돈다) ·
  갈라서 준 인자(`{command:'bash', args:['-c', …]}`)는 건드리지 않는다 · 오래 도는 프로세스(`start_process`)는 여전히 명령 하나만 받는다.
  allow 규칙은 연산자가 든 줄을 통과시키지 않고, **deny · ask 규칙은 조각마다 잰다**(`permissions.ts` 의 `commandSegments` — `ls && rm -rf x` 가 `Bash(rm *)` 에 걸린다).
- **긴 턴에서도 지금 받은 요청은 남는다**(2026-11-20). 창이 차면 최근 메시지 스무 개만 남기고 접는데(`context.ts` 의 `applyTrim` · `fitToWindow`),
  도구를 스무 번쯤 부른 턴에서는 **그 턴의 요청 자체**가 접힌 쪽으로 넘어갔다. 접힌 자리에는 「이미 읽은 파일」 과 지난 턴에 덧붙인 말(「이게 최신 방향입니다」)만
  남아, 「서버에 배포」 를 받은 턴이 앞 턴의 버그를 다시 조사했다. 이제 접힌 자리의 글이 요청으로 시작하고(`observations.ts` 의 `FoldFrame`),
  지난 턴의 덧붙인 말은 «그때의 방향» 으로 따로 적는다. 보내기 전에 어림으로 재서 창을 넘으면 미리 줄인다 — 측정(돌아온 토큰 수)만 기다리면
  첫 요청이 창의 몇 배일 때 그 요청이 돌아오지 못해 세션이 영영 실패한다.
- **일의 상태는 Waggle 이 들고 있다 — 매 왕복 끝에 다시 싣는다**(2026-11-20 · `code-session/ledger.ts`, DB·모델 없음, 단위 시험 `ledger.unit.ts`).
  지금 받은 요청 · 사람이 이 세션에서 바로잡은 말(지난 턴의 것도 — DB 에서 바로 읽어 접혀도 남는다) · 할 일(`write_todos`, 끝나지 않은 것은 다음 턴으로 넘어온다) ·
  이 턴에 고친 파일 · 돌린 명령과 그 끝(성공 · 실패 · 2분 상한에 끊김 · 사람이 눌러야 함) · **아직 통과하지 못한 것**(실패한 채 남은 명령, 고친 뒤 검사를 통과한 기록이 없음).
  전부 기록에서 뽑은 사실이다 — 요약하지 않는다. 턴의 기록(`messages`)에는 남기지 않고 보내는 사본의 맨 끝에만 붙인다(남기면 왕복마다 쌓인다).
  바로잡는 말은 팀 컨벤션 후보의 판정(`isCorrection`)보다 넓게 잡는다(`isRebuke` — 「아니라고 수십 번 얘기했다」). 놓치면 사람이 같은 말을 또 해야 한다.
- **긴 파일은 줄 단위로 나눠 읽는다**(2026-11-20 · `context.ts` 의 `readWindow` · `read_file` 의 `from` · `lines`). 전에는 파일을 통째로 JSON 에 넣고
  3만 자에서 말없이 잘랐다. 18만 자짜리 문구 파일(`messages_*.properties`)을 읽은 모델은 잘린 자리를 파일 끝으로 알고 거기에 새 줄을 붙였고(그 줄이 두 동강 났다),
  뒤쪽에 이미 있는 키를 못 보고 또 적었다. 이제 줄에서 끊고 `totalLines` · `toLine` 과 「여기가 끝이 아니다 · 이어 읽는 법」 을 함께 준다. 여럿을 한 번에 읽으면
  상한(`READ_BUDGET_CHARS` 24,000자)을 나눠 쓴다. 도구 결과를 자를 때는 잘렸다고 적는다(`clipOutput`). 큰 파일이 절반 아래로 줄어드는 전체 쓰기(`propose_edit`)는 돌려보낸다.
- **실패한 명령의 출력은 실패를 말하는 줄과 끝을 넘긴다**(`context.ts` 의 `outputView`). 전에는 앞에서부터 6,000~8,000자만 넘겨, 시험 천 개가 도는 `pnpm test` 의
  실패 사유(출력 한가운데)와 합계(맨 끝)가 빠졌다 — 모델은 「출력이 잘렸습니다」 라며 자기가 낸 실패를 «원래 있던 것» 으로 넘기고 커밋했다.
- **치운 도구 결과의 자리에 뼈대를 남긴다**(`context.ts` 의 `digestCleared` · `outlineOf`). 파일은 경로 · 줄 수 · 선언과 줄 번호, 명령은 성공 여부 · 종료 코드 · 출력의 끝.
  「오래된 결과입니다. 필요하면 다시 부르세요」 한 줄만 남기던 때에는 모델이 그 말대로 같은 파일을 돌아가며 다시 읽었다.
- **채우지 않은 자리가 든 명령은 돌려보낸다**(`command.ts` 의 `unfilledSlot`) — 문서의 예시(`ssh axion-installer@<서버 주소> …`)를 그대로 낸 것. 카드도 세우지 않는다.
  한글로 시작하는 짧은 자리만 본다(영어 `<file>` 은 입력 넘기기와 가를 수 없다). 지어낸 값은 여기서 못 잡는다.
- **편집이 원문을 못 찾으면 파일의 가장 비슷한 실제 줄을 돌려준다**(`patch.ts` 의 `nearestLines` — `줄 번호: 내용`, 세 줄까지). 「못 찾았습니다. 다시 읽으세요」 만 주면
  작은 모델은 다시 읽고도 같은 원문을 냈다 — 파일 일곱 개를 한 번에 읽고는 한국어 파일에 스페인어 줄을 원문으로 보냈고, 없는 줄을 지어냈다.
  **원문을 비운 편집**은 바꿀 내용의 첫 줄이 파일에 딱 한 번 있는 줄이면 그 줄을 원문으로 본다(`inferSearch` — 그렇게 했다고 결과에 적는다).
  여러 번 나오거나 없으면 짐작하지 않고, 파일의 마지막 줄을 알려 준다(덧붙이기가 뜻일 때).
- **원래 있던 줄을 많이 지우는 전체 쓰기는 돌려보낸다**(`patch.ts` 의 `destructiveRewrite` — 열두 줄 넘는 파일에서 여덟 줄 넘게 · 3분의 1 넘게). 「테스트를 추가해 달라」 에
  테스트 파일을 통째로 다시 써서 원래 있던 시험 여섯 개를 지운 일이 있었다. 더하는 일은 `edit_file` 로 한다.
- **바로 앞과 같은 읽기는 돌리지 않는다**(`STATIC_READS` — 파일 · 문서 · 검색 · 목록). 결과가 위에 있다고 말하고 다음 할 일을 이른다. 프로세스 출력 · git 상태 · 브라우저처럼
  그사이 바뀌는 것은 그대로 돈다. 작업 폴더 이름을 앞에 붙여 낸 경로(`FE/package.json`)는 없을 때만 떼고 다시 읽는다(`withoutRootName`).
- **요청과 맞는 팀 컨벤션은 맨 끝에 다시 싣는다**(`ledger.ts` 의 `relevantRules` — 낱말 겹침, 모델 없음). 컨벤션은 시스템 프롬프트에 전부 있지만 한가운데의 줄은 잘 따르지 않았다
  (검사 스크립트를 두고 `pnpm typecheck` 를 지어냈다). 고친 뒤 검사를 통과하지 않았으면 검사를 말하는 규칙도 함께 싣는다.
- **절차는 스크립트로 준다 — 모델은 돌리고 읽는다.** AXION 프론트의 검사와 배포는 `axion-install-wizard/components/osenv/fe-check.sh` · `fe-deploy.sh`
  (`pack-doctor.sh` 가 `~/Documents/Project/axion-tools/` 로 꺼낸다)와 팀 컨벤션 두 줄로 이어져 있다. 오래 걸리는 굽기는 스크립트가 뒤에서 돌리고 바로 돌아온다(명령 하나 2분 상한).
  로컬 모델(`qwen3.6`)로 연습용 서버(ssh + docker 컨테이너)에 «고치기 → 검사 → 커밋 → 배포 → 화면 확인» 을 한 요청으로 끝까지 돌려 확인했다(2026-11-20 · 6~7분).
  ⚠ 실제 상영 서버에는 돌려 보지 않았다. 연습용 서버는 `docs-v3/LOCAL-DESKTOP.md` 가 아니라 이 세션의 임시 폴더에 세운 것이다.
- **읽은 것도 원장에 적는다**(`ledger.ts` 의 `readLog`, 2026-11-21). 편집 전의 원장에는 요청과 컨벤션뿐이라 «아무것도 안 한 것» 처럼 보였고, 모델은 매 왕복
  「먼저 파일을 완전히 읽고」 로 계획을 처음부터 다시 세우며 같은 50줄을 세 번 읽다 끊겼다. 읽은 파일(범위째)과 검색어를 싣고, 같은 것을 두 번 넘게 읽었는데 아직 편집이 없으면 「지금 고치라」 고 이른다.
- **결과가 달라지는 되풀이는 반복으로 세지 않는다**(`runTurn` 의 `lastResult`). 오래 걸리는 검사는 같은 명령으로 진행을 본다(`player-check.sh` — 「아직 도는 중: 시험 13/23」).
  같은 호출 네 번에 멈추는 규칙은 답이 그대로일 때만 건다.
- **격리 트리에서는 명령도 그 안에서 돈다**(`propose_command` 의 `cwd` · `command.ts` 의 `rerootToTree`). 전에는 편집은 트리에, 명령은 원래 폴더에서 돌아 검사가 고치지 않은 원본을 보고 통과했다.
  원래 폴더의 절대 경로를 인자로 준 것도 트리 안의 같은 자리로 옮긴다. `enter_worktree` 의 설명에 «커밋 · 배포 요청에는 쓰지 않는다» 를 적었다(트리의 커밋은 다른 가지에 남는다).
- **앱의 명령 상한은 프로세스 묶음째 끊는다**(`apps/desktop/src/main/broker-agent.ts` 의 `exec`, 2026-11-21). `spawn` 의 `timeout` 은 직접 띄운 프로세스만 끊어서,
  `npm test` 처럼 아래에 셸과 node 가 도는 명령은 2분을 넘겨도 몇 분씩 「실행 중」 으로 남았다(출력 통로를 손자 프로세스가 쥐고 있었다). 자기 묶음으로 띄우고 묶음에 신호를 보낸 뒤 3초 안에 돌아온다.
- **플레이어(sx-player)도 같은 식으로 스크립트가 있다**(2026-11-21 · `axion-install-wizard/components/osenv/player-check.sh` · `player-daemon-swap.sh`).
  검사는 전체 시험이 8~10분이라 뒤에서 돌리고 100초씩 기다린다(「아직 도는 중」 → 같은 명령을 다시). 실패한 시험은 두 번까지 다시 돌리고,
  그래도 실패하면 **고치기 전의 코드에서도 돌려** 거기서도 실패하는 것은 「방금 바꾼 것 때문이 아니다」 로 가른다(시간에 기대는 시험이 흔들린다).
  데몬 교체는 `check → push → swap → verify --ask "명령"` — 재생 중이면 멈추고, 새 데몬이 30초 안에 답하지 않으면 스스로 되돌린다.
  ⚠ 연습 서버(흉내 서비스 관리자)에서만 확인했다. 정식 설치 묶음(C 코어 컴파일)과 실제 장비는 시험하지 못했다.
- **명령 줄이 든 절(절차)은 길게 싣는다**(`llm/doc-context.ts` 의 `sectionCap` — 코드 울타리가 있으면 3,000자, 아니면 1,200자). 차례의 앞부분만 실리면 모델은 나머지를 다른 문서에서 메웠다.
- **바꾼 것 없이 같은 것을 네 번째 다시 보려 하면 턴을 멈춘다**(`countReread` · `REREAD_LIMIT`). 연달아 같은 호출만 세던 것으로는 못 잡았다 —
  작은 창의 모델은 파일 넷을 **돌아가며** 읽는다(읽은 내용이 치워지면 또 읽는다 · 한 턴에 파일 하나를 열두 번). 편집 · 명령 뒤에는 처음부터 센다.
- **생각이 같은 말을 되풀이하면 끊고, 생각을 끈 채 다시 부른다**(2026-11-20 — `context.ts` 의 `isLooping` · `callLlmWith` 의 `thinking`).
  작은 모델은 낮은 온도에서 생각이 고리에 빠져 같은 문단을 스무 번 넘게 돌려 쓰다가 출력 상한에서 잘렸다(초당 20토큰이면 그 한 번이 5분).
  끝 200자가 최근 글에 세 번 넘게 그대로 있으면 스트림을 끊고 `reasoning_effort: none` 으로 한 번 더 부른다. 생각만 하다 상한에서 잘린 뒤의
  다시 부름도 같다 — 「짧게 하라」 는 말만으로는 같은 길이로 다시 생각했다. 그 칸을 거절하는 서버(400)에는 칸 없이 다시 부른다.
- **승인 카드에는 반대편 단추가 있다** — 편집·프로세스에도 «건너뛰기»(`POST /api/turns/:turnId/edits/:editId/decline` ·
  `…/processes/:artifactId/decline`, 감사 `coding.edit_declined` · `coding.process_declined`). 건너뛴 표시는 `payload.declined`.
  명령은 실행 뒤 종료 코드와 출력을 카드에 보인다.
- **앱에 닿지 못한 것은 500 이 아니라 사유와 함께 422** 로 나간다 — `BrokerUnavailable` 은 `problem-filter.ts` 가,
  앱이 돌려준 실패(파일 없음·명령 못 찾음 등)는 `CodeSessionService.localFailure` 가 옮긴다. 화면은 사유를 그 카드 바로 아래에 띄운다.
- **승인이 끝나면 AI 가 이어 간다**(`CodeSessionService.continueAfter`) — 마지막 턴의 편집·명령·MCP·프로세스 카드
  (`LOCAL_CARD_KINDS`)가 전부 처리되고 사람이 실행한 것이 하나라도 있으면, 서버가 「승인한 것을 처리했습니다. 결과를 확인하고
  이어서 진행하세요.」 턴을 연다(계획 승인과 같은 방식). 전부 건너뛰었거나, 도는 턴이 있거나, 그 턴이 제대로 끝나지 않았으면 열지 않는다.
  코멘트·상태 이동·완료 조건은 기다리지 않는다 — 그건 턴이 끝날 때 저절로 반영된다(위 `settleShared`).

## 이슈를 AI에게 맡기기

- **이슈에서 사람이 누르면 그 사람의 코딩 세션이 서버 작업 공간에서 돈다**(R-148 · T-20, 2026-11-13 사용자 결정). 그 사람의 앱이 꺼져 있어도 된다.
  끝까지 간 턴의 바뀐 것은 `waggle/` 로 시작하는 브랜치에 올라가고, 처음이면 PR(MR)이 열린다. 기획서 `docs-v2/06-screens/issue.md` §11 · `code-repo.md` §11.
- **기본은 꺼져 있다.** 배포가 `WORKSPACE_KEY`(16자 이상)를 api · worker · `workspace` 컨테이너에 같은 값으로 줘야 켜진다(A-18 — 화면에 켜는 자리가 없다).
  꺼져 있으면 이슈에 그 자리가 없고, 프로젝트 설정의 쓰기 토큰 칸 대신 안내 한 줄이 보인다.
- **서버가 팀의 저장소에 쓰는 유일한 자리다.** 쓰는 포트는 읽는 포트와 다른 파일이고(`repo/host-write.ts`) 길은 둘뿐이다 — 브랜치에 커밋 하나 · 그 브랜치로 PR 열기.
  어댑터는 `repo/github-write.ts`(Git Data API: blob → tree → commit → ref, `force: false`) · `repo/gitlab-write.ts`(커밋 API 하나 · `start_sha` 는 새 브랜치에만).
  **git 을 쓰지 않는다** — REST 로 올린다. 그래서 토큰이 작업 공간에 갈 일이 없다. 쓰기 직전에 `writableBranch`(`delegation/brief.ts`)가 브랜치 이름을 다시 본다 —
  `waggle/` 머리말이 없거나 기본 브랜치와 같으면 쓰지 않는다. 머지 · 코멘트 · 브랜치 지우기 · 강제 덮어쓰기는 포트에 없다. 읽는 포트(`repo/host.ts`)는 그대로 읽기만 한다.
- **쓰기 토큰은 읽기 토큰과 따로다**(`RepoConnection.writeToken` · 봉투 `REPO_WRITE_TOKEN_BOX`). 팀장 · 관리자가 `PATCH /api/repos/:id { writeToken }` 으로 넣는다 —
  닿는지와 브랜치를 올릴 수 있는지(`canPush`) 본 뒤에만 저장한다. `null` 이면 지운다. 화면에는 `canWrite` 만 내려간다.
- **토큰은 작업 공간에 들어가지 않는다.** 소스는 worker 가 읽기 토큰으로 받아(`RepoWriteHost.source` — 기본 브랜치 머리의 보관 파일, `repo/egress-send.ts` 의
  `guardedDownload`) 작업 공간에 흘려 넘긴다. GitHub 이 보관 파일을 다른 호스트로 넘기면(302) **한 번만 따라가고, 그때는 인증 머리를 싣지 않는다.**
  올리는 것도 worker 가 한다: 작업 공간에 «마지막으로 올린 뒤에 바뀐 파일» 을 물어(`WorkspaceClient.changes`) 호스트에 쓴다.
- **서버 작업 공간**은 따로 선 컨테이너다(`infra/compose/workspace/` — `server.mjs` · `helper.mjs`). `workspace-net` 에 api · worker 와 셋만 있다(DB · 모델에 닿지 못한다).
  바깥으로 나가는 길은 열려 있다(의존성 설치) — 격리 실행기(A-15)와 다른 점이다. 루트로 뜨되 권한을 좁혔고(`cap_drop: ALL` + 계정 바꾸기 · 소유 바꾸기 · 프로세스 내리기),
  **작업 공간마다 다른 계정(uid 30000~)으로 실행기를 띄운다** — 파일 읽기 · 쓰기 · 명령이 전부 그 계정으로 돌아, 다른 작업 공간(0700)과 서버의 환경값(열쇠)을 못 읽는다.
  `/health` 말고는 열쇠가 있어야 한다 — 작업 공간 안의 명령이 `localhost` 로 이 서버를 불러 남의 작업 공간을 건드리지 못하게.
- **바뀐 것을 세는 저장소는 루트만 여는 자리에 따로 있다**(`/waggle-meta/<id>/git`). 모델은 작업 폴더의 `.git` 을 마음대로 다룬다(커밋도 한다) — 그걸 믿으면
  모델이 커밋한 것이 빠진다. `.gitignore` 는 따른다(설치한 의존성이 올라가지 않게). 심볼릭 링크 · 안에 든 다른 저장소는 올리지 않고 맡김 줄에 적는다.
  한 번에 300개 · 20MB 를 넘으면 하나도 올리지 않고 사유를 남긴다.
- **교환대가 경로의 머리말로 가른다** — 작업 폴더가 `/waggle-workspace/<맡김 id>` 면 `BrokerHub.call` 이 앱의 줄에 세우지 않고 `WorkspaceClient.op` 로 보낸다
  (`workspace/paths.ts`). 명령의 모양과 답의 모양은 앱과 같다 — `AgentService` 는 고친 것이 없다(격리 트리 도구만 뺐다). 코드 색인 · 브라우저 · 개인 stdio MCP 는 거기 없다.
  명령마다 **그 작업 공간이 그 사람의 것인지** 본다(`delegation.workspace + ownerId`, 30초 기억). 사람은 그 경로를 자기 세션의 폴더로 승인하지 못하고
  (`grantAccess` 가 422), 맡긴 세션의 작업 폴더를 바꾸거나 해제하지도 못한다. 같은 에픽의 다른 세션이 그 폴더를 물려받지 않는다.
- **그 세션은 묻지 않고 돈다**(`CodeSessionService.create(…, { workspace })` 가 `bypassPermissions` 를 켜고 감사에 `via: 'delegation'` 으로 남긴다) — 앞에 사람이 없어
  승인 카드를 세우면 턴이 영영 기다린다. `deny` 규칙 · 프로젝트 훅은 그대로 막는다. 세션은 맡긴 사람의 것이다(A-10): `DelegationView.sessionId` 는 그 사람에게만 내려간다.
- **턴이 끝날 때마다 올린다** — `CodeSessionService.subscribe` 로 `turn_start` · `turn_end` · `closed` 를 듣는다(A-1 핸들러 역전). **끝까지 간 턴(`done`)의 것만** 올린다 —
  멈춘 턴 · 실패한 턴의 것은 작업 공간에 남아 다음 턴이 이어 간다. 올리기와 PR 열기는 호스트를 부르기 **전에** 감사에 적는다(`delegation.pushed` · `delegation.opened`,
  행위자 `ai` · 파일 내용과 토큰은 싣지 않는다). PR 제목 앞에 이슈 키가 온다 — 그 PR 은 앞서 만든 연동(`repo/keys.ts`)으로 이슈의 「개발」 절에 붙고 이슈를 옮긴다.
  올린 뒤 `repo.sync` 를 한 번 넣는다(웹훅이 닿지 않는 망에서도 곧 붙게).
- 상태는 `preparing` → `working` → `published` | `empty` | `failed`, 사람이 그만두면 `stopped`. 한 이슈에 끝나지 않은 맡김은 하나다(부분 유일 색인
  `delegation_issue_live_key`) · 프로젝트에 셋까지(`MAX_LIVE_DELEGATIONS`). 준비는 잡 큐 `delegation.prepare`(다시 돌리지 않는다).
  복구 순회(1분)가 죽은 준비 · 턴 없이 «작업 중» 인 것을 실패로 닫고, 닫힌 세션 · 그만둔 맡김 · 이레(`WORKSPACE_TTL_HOURS`) 조용한 작업 공간과
  **줄 없는 작업 공간**(저장소 연결을 해제하면 맡김이 함께 지워진다)을 지운다.
- ⚠ 판정 파일(`delegation/brief.ts` · `workspace/paths.ts` · `repo/github-write.ts` · `repo/gitlab-write.ts`)은 상대 경로 런타임 import 를 하지 않는다 — 단위 시험이 바로 읽는다.
- ⚠ 작업 공간의 도구(node · pnpm · yarn · git · python3 · make · g++)는 이미지가 정한다. 다른 도구가 필요한 저장소는 `infra/compose/workspace/Dockerfile` 을 고쳐 다시 빌드한다.
- ⚠ **실제 GitHub · GitLab 으로 확인하지 않았다**(시험은 가짜 호스트 — `delegation.e2e.mjs` · `delegation.global.spec.ts`). 실제 모델로 돌려 본 적도 없다(스텁이 파일 하나를 쓴다).
  PR 의 리뷰 코멘트를 읽어 이어 고치는 것 · 자동화 규칙이 스스로 맡기는 것은 없다.

## 스탠드업

- **홈의 «스탠드업»** 은 어제 한 일 · 오늘 할 일 · 막힌 것의 초안이다(R-147 · T-18). `GET /api/me/standup?tz=` — **내 것만**(남의 초안을 보는 길이 없다 · A-10).
- **기록에서만 뽑는다 — 모델을 부르지 않는다.** 읽는 것은 `inbox/standup.service.ts`(내가 남긴 활동 · 내 코딩 세션의 턴 · 내가 맡은 이슈에 붙은 PR ·
  끝나지 않은 내 이슈), 줄 세우는 판정은 `inbox/standup.ts`(DB 없음, 단위 시험 `standup.unit.ts`).
  끝났는지 · 진행 중인지는 상태 이름이 아니라 범주로 본다(A-13). 한 이슈는 한 줄이다(머지만 따로). 묶음마다 여덟 줄.
- **«어제» 는 앞선 근무일**이다(`previousWorkday` — 월요일이면 금요일부터). 보는 사람의 시간대로 자른다(`zoned-day.ts`). 공휴일은 모른다.
- **막힌 것** — 기한 지남 · 열린 PR 의 검사 실패 · 근무일 사흘(`STALE_WORKDAYS`) 넘게 조용한 «진행 중» 이슈. 조용함은 이슈가 마지막으로 바뀐 때와
  그 이슈로 보낸 마지막 요청 가운데 늦은 쪽으로 잰다.
- **채팅방에 보내기**(`POST /api/me/standup/post`) — 사람이 고친 글만 나간다. 팀장이 «팀원이 스탠드업을 보낼 때» 를 켠 채팅방에만
  (`MessengerService.postNote`). 보내기 **전에** 감사 `messenger.standup_posted` 를 적는다(글자 수만 — 글은 싣지 않는다). 채팅방이 없으면 화면에 단추가 없다.

## 오류 추적 연동

- **오류 묶음 하나가 버그 이슈 하나다**(R-146 · T-17). 모듈 `error-source` — 프로젝트 설정 «오류 추적» 탭에서 팀장·관리자가
  Sentry 나 «직접 보내기» 를 건다(세 개까지). **받기만 한다** — 도구가 `POST /api/hooks/errors/:hookId` 를 부르고(`@Public` · 서명 필수),
  Waggle 은 도구를 부르지도 쓰지도 않는다(A-17).
- **무엇을 받는지는 `error-source/ingest.ts` 하나**(DB 없음, 단위 시험 `error-ingest.unit.ts`) — 서명(받은 바이트 그대로의 HMAC-SHA256:
  Sentry 는 `Sentry-Hook-Signature`, 직접 보내기는 `x-waggle-signature: sha256=…`) · 도구별 본문 → `ErrorEvent` · 수준.
  **묶는 것은 도구다**(Sentry 의 issue id · fingerprint) — Waggle 이 메시지를 견주지 않는다. 묶음 id 가 없으면 받지 않는다.
- **이슈는 `IssueService.create(…, by)` 가 세운다** — 자동화 규칙 · 채팅방 소식이 똑같이 돈다. `by: { label }` 을 주면 활동 이력의
  행위자가 `system` 과 그 이름이고 알림은 전원에게 간다. 보고자 칸에는 그 도구를 건 사람(없으면 관리자).
  같은 묶음의 웹훅 둘이 나란히 와도 이슈는 하나다 — 묶음 줄(`error_group`)을 **먼저** 잡는다(유일 키).
- **끝낸 이슈를 다시 열지 않는다.** «완료» 범주의 이슈에 같은 오류가 또 오면 `regressedAt` 을 세우고 담당자에게 «변경 확인» 한 줄(하루에 한 번까지).
- 새 이슈는 도구 하나당 한 시간에 20건까지(`MAX_ERROR_ISSUES_PER_HOUR`) — 넘으면 `lastError` 에 사유가 남는다.
- **비밀 값**: Sentry 는 Sentry 가 만든 Client Secret 을 사람이 넣고(되돌려주지 않는다), 직접 보내기는 Waggle 이 만들어 한 번 준다
  (`ErrorSourceCreated.hookSecret` — 사람이 넣은 것이면 `null`). 봉투는 `ERROR_HOOK_BOX`. 감사 기록에 오류 메시지 본문은 싣지 않는다.
- 이슈 한 장의 «오류» 절(`GET /api/issues/:id/errors`)은 오류로 선 이슈에만 있다. 연결을 해제하면 절은 사라지고 이슈는 남는다.
- ⚠ 실제 Sentry 로 확인하지 않았다(시험은 서명한 본문을 보내는 흉내).

## 메신저 연동

- **채팅방에는 올리기만 한다**(R-145 · T-16). 모듈 `messenger` — 프로젝트 설정 «알림» 탭의 «채팅방으로 보내기» 에서 팀장·관리자가
  Slack · Teams 의 **수신 웹훅**을 건다(다섯 개까지). 채팅방에서 Waggle 로 들어오는 길(슬래시 명령·단추)은 없다 — 만들지 않는다.
- **사건은 자동화 규칙과 같은 자리에서 듣는다** — `RuleRunnerService.subscribe`(A-1 핸들러 역전). 지금 나는 사건은 이슈의 생성·이동 둘뿐이다
  (`RuleEvent`). 스프린트·팀 문서·PR 을 올리려면 그 사건을 먼저 세워야 한다.
- **보내는 것은 worker 다**(큐 `messenger.post` — `channelId` 가 없으면 사건 하나를 채팅방마다 나누고, 있으면 그 방에 보낸다 · 두 번 더 해 본다).
  채팅방이 죽어 있어도 이슈 만들기·옮기기는 그대로 된다. 못 보낸 사유는 그 채팅방 줄(`lastError`)에 남고 다음에 보내지면 지워진다.
- **무엇을 올리는지는 `messenger/message.ts` 하나**(DB·소켓 없음, 단위 시험 `messenger-message.unit.ts`) — 이슈의 키 · 제목 · 상태 · 담당자 이름뿐.
  설명·코멘트·세션·개인 문서는 나가지 않는다(채팅방은 Waggle 의 권한 밖이다). 하위태스크는 올리지 않는다. «완료» 는 상태 이름이 아니라 범주로 본다(A-13).
  Slack 은 `{ text }`, Teams 는 적응형 카드 + 옛 커넥터용 `text`.
- **웹훅 주소는 비밀이다** — `secret-box` 봉투(`MESSENGER_URL_BOX`), 내려가는 것은 `urlHint`(호스트/****끝 네 글자), 감사 기록에는 호스트만.
  나가는 길은 `mcp/egress.ts` 의 `guardedPost` — 루프백·링크 로컬·메타데이터로는 나가지 않고 3xx 를 따라가지 않는다.
- 링크는 `APP_URL`(서버 설정 · 선택)이 있을 때만 붙는다 — 서버는 자기가 바깥에서 어떤 주소로 불리는지 모른다(A-18).
- ⚠ 실제 Slack · Teams 로 확인하지 않았다(시험은 가짜 채팅방).

## 팀 컨벤션

- **팀 컨벤션**은 이 프로젝트의 코딩 세션이 늘 따르는 한 줄 규칙이다(R-144 · T-15). 모듈 `convention` — 프로젝트 설정 «팀 컨벤션» 탭에서
  팀장·관리자가 적고(`manual`), 팀원이 제안한 후보를 받아들여 생긴다(`correction`). 50개까지 · 같은 문장은 두 번 못 적는다.
- **매 턴 프로젝트에서 바로 읽어 싣는다** — `AgentService.buildContext` 의 «## 이 팀의 컨벤션» (`ConventionService.rulesFor`).
  세션의 맥락 행(`context_item.kind = 'convention'`)은 쓰지 않는다(세우는 곳이 없어 늘 비어 있었다). 정보 판이 읽는 것(`GET /api/sessions/:id/context`
  의 `conventions`)도 같은 목록이다. 문서 세션 · 바깥 도구(MCP)에는 싣지 않는다.
- **후보는 되풀이한 정정에서 온다.** 코딩 세션에 턴을 보내거나 끼어들 때마다 `ConventionService.observe` 가 그 사람의 최근 석 달 턴을 본다
  (기다리지 않는다 · 실패해도 턴은 간다). 판정은 `convention/corrections.ts`(DB·모델 없음, 단위 시험 `corrections.unit.ts`) —
  **정정의 표지**(「~지 마」「말고」「항상」)가 있는 말만 보고, **내용 낱말이 둘 이상 · 짧은 쪽의 절반 넘게** 겹치면 같은 말이다.
  **서로 다른 세션 둘 이상**이어야 후보다. 문장은 가장 최근에 한 말 그대로다 — 모델이 일반화하지 않는다.
- **후보는 주인을 먼저 거친다**(A-10). `suggested`(주인만 본다 · 내 설정 «컨벤션 후보») → 주인이 다듬어 `proposed`(팀장·관리자가 본다) →
  `accepted` | `declined`. 주인이 넘기면 `dismissed`. **팀장에게 내려가는 모양(`ProposedConvention`)에는 근거가 없다** — 다듬은 문장 · 세션 수 ·
  제안한 사람뿐이다. 남의 후보는 제안하기 전에는 404 다(있다는 사실도 세션에서 나온 것이다). 감사 기록에도 근거는 싣지 않는다.
- 넘긴 것 · 이미 제안한 것 · 이미 컨벤션인 말은 다시 서지 않는다(`terms` 로 견준다). «나를 기다리는 것» 의 종류는 `suggestion`(«제안») 이다.
- ⚠ **한 사람의 되풀이만 본다.** 여러 사람이 각자 한 번씩 한 같은 정정은 못 잡는다 — 남의 세션끼리 견주지 않는다.

## 데이터베이스

- PostgreSQL + Prisma 7
- ⚠ **새 테이블을 만드는 마이그레이션은 `GRANT` 를 같이 적는다** — `init_v2` 의 `ON ALL TABLES` 는
  그 시점의 테이블에만 걸린다. 빠뜨리면 증상은 「그 화면만 500」이다(`20260831000000_search_history_grant`).
- 마이그레이션은 **스키마 소유자 롤**로 실행 (`DATABASE_URL_OWNER`), 런타임은 권한이 좁은 앱 롤 (`DATABASE_URL`) — 감사 로그 UPDATE/DELETE 불가 (A-7)
- **감사 기록은 `AuditService` 로만 적는다**(`modules/safety/audit.ts`) — 계약 `AuditEventInput` 으로 파싱하고,
  DB 쓰기는 `record(e, tx)` 로 같은 트랜잭션, 되돌릴 수 없는 바깥 행위는 행위 «전»에. 기록 실패는 500 `audit_failed`.
  새 행위명은 contracts `AUDIT_ACTION_TARGET` 에 먼저. 비밀 값(헤더·환경값·토큰·비밀번호·코드 원문)은 싣지 않는다.
  `audit.unit.ts` 가 기록부 밖 직접 쓰기와 UPDATE/DELETE 경로를 지킨다.
- 프로세스를 넘는 상태: 브로커 `broker_connection`·`broker_command`(+ 채널 `waggle_broker`, 인자·결과는 secret-box 봉투),
  잡 큐 스키마 `pgboss`. 둘 다 api·worker 가 같이 쓴다.
- 마이그레이션: `cd apps/server && npx prisma migrate deploy` (api·worker 기동 전 1회, forward-only)
- `prisma.config.ts`에서 연결 문자열 소유

## 작업 시 주의사항

1. **contracts 수정 시** `pnpm build:contracts` 먼저 실행 — 다른 패키지가 dist를 import
2. **typecheck 실패 시** Prisma client 재생성 (`npx prisma generate`) 후 재시도
3. **스킬 추가 시** `src/seed-skills/` 형식 준수 — 한 장짜리는 `*.md`, 묶음은 `<팩>/<스킬>/SKILL.md` + 파일.
   해석기는 `modules/skill/skill-package.ts` 하나이고 **가져오기와 같은 것을 쓴다**. 팩 폴더의 `PACK.yaml` 이
   출처·판·서문(`preamble`)을 정한다. 부팅 때 내용이 바뀐 것만 새 판으로 올라간다(`seed-skill.service.ts`).
   BMAD 는 `scripts/vendor-bmad.mjs` 로 옮겨 오고 **원문을 고치지 않는다** — Waggle 용 번역은
   `seed-skills/bmad/WAGGLE.md` 한 장뿐이다.
4. **새 도구 등록** — 부팅 시 각 모듈이 레지스트리에 핸들러 등록 (A-1 핸들러 역전)
5. **런 시작** — `RunService.start()`만이 유일한 AI 실행 경로. 기능 모듈이 자체 다단계 조정 구현 금지 (A-4)
6. **승인 게이트** — (세션의 «권한 무시» 모드는 사람이 켠 예외다 — 켜면 아래 면역도 그 세션에서는 묻지 않는다) 면역 목록(계획 승인·비가역 명령·공유 상태 변경)은 폐쇄 enum, 자동 승인 불가 (A-6). «팀 지식 승격» 은 문서 승인 폐지(2026-11-10)로 목록에서 빠졌다
7. **공유 상태 변경** — 코딩 세션은 «자기 이슈» 만 스스로 바꾼다(세우기 · 진행 중으로 · 완료 조건 · 코멘트 · 상태 이동 — 전이 규칙은 넘지 않는다).
   그 밖(남의 이슈 · 팀 문서 · 바깥 도구)은 여전히 사람의 클릭이 확정한다 (A-11)
8. **commit 메시지** — `feat(scope): description (Story X.Y)` 형식
