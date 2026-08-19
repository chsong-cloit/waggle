# AGENTS.md — Waggle 개발 에이전트 가이드

> 개발팀용 AI 통합 플랫폼. 팀 컨텍스트 유통망. pnpm 모노레포.

## 빌드 & 검증

```bash
pnpm build:contracts          # contracts 빌드 (선행 필요 — 다른 패키지가 dist를 import)
pnpm typecheck                # 전체 typecheck (contracts 빌드 후 4패키지)
pnpm build                    # UI 빌드
pnpm build:desktop            # 데스크톱 빌드
pnpm e2e:up                   # E2E 전용 스택 기동 (스텁 LLM, 포트 53000/58080)
pnpm test:e2e                 # 서버 E2E (16스위트) — 위 스택을 향해 실행
pnpm e2e:down                 # E2E 스택 정리 (볼륨까지)
pnpm --filter @waggle/contracts test  # contracts 단위 테스트 (node --test)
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
- `src/entry/worker.ts` — 잡 워커 (pg-boss)
- 모듈 목록 (`src/modules/`):

| 모듈 | 역할 |
|------|------|
| `agent-runtime` | 에이전트 루프 단일화 (AD-4), 도구 레지스트리 (AD-20) |
| `calendar` | 캘린더·회의 연동 (Epic 5) |
| `coding-agent` | 내장 코딩 에이전트 세션 (Epic 12) |
| `context-hub` | 문서 허브·승인 스냅샷·MCP 컨텍스트 서버 (Epic 1-2) |
| `identity` | 인증·권한 (Keycloak OIDC + PKCE) |
| `jobs` | 잡 큐 (pg-boss, AD-5) |
| `llm-gateway` | 사내 vLLM 단일 포트 (AD-3), 우선순위 예산 |
| `mcp-server` | MCP 프로토콜 서버 |
| `notify` | SSE 단일 스트림·노티 수신함 |
| `orchestration` | 런 수명주기·스텝 실행 (AD-18, AD-19) |
| `safety` | 권한 게이트·감사 로그 append-only (AD-6, AD-7) |
| `sandbox` | 코드 실행 샌드박스 (네트워크 차단) |
| `skills` | 스킬 매니페스트·인덱스 (AD-17) |
| `work-graph` | 프로젝트·워크 아이템·보드 (Epic 3) |
| `workspace` | 비개발자 워크스페이스·채팅·코드인터프리터 (Epic 8) |

- Prisma 스키마: `prisma/schema.prisma` (마이그레이션 26개, forward-only)
- E2E 테스트: `test/*.e2e.mjs` (16스위트, `fr36.schemes`·`fr34.automation`·`parity-p1`·`parity-p2-ai` 포함) — 러너는 `test/run-all.mjs`
- 시드 스킬: `src/seed-skills/*.md` (story-estimate, epic-decompose)

### @waggle/ui (`packages/ui/`)
- React 19 + Vite 7 + Tailwind 4. shadcn/ui 패턴.
- `src/screens/` — 10 화면 (admin, calendar, coding, doc-hub, inbox, job-center, login, sprint-board, work-item-detail, workspace)
- `src/components/` — 18 컴포넌트 (board-card, job-status-chip, provenance-chip, doc-status-badge 등)
- `src/lib/` — 22 hooks/util (api.ts, stream.ts, auth.ts, use-*.ts)
- 디자인 토큰: `src/styles/tokens.css` (canvas/panel/card/inset 표면 역할, 라이트/다크)

### @waggle/desktop (`apps/desktop/`)
- Electron 43 씬 셸. `src/main/`, `src/preload/`.
- contextIsolation, sandbox, CSP 하드닝.
- 비즈니스 로직 없음 — 서버에 위임.

## 아키텍처 불변식 (AD-1~AD-23)

문서: `docs/03-architecture/ARCHITECTURE-SPINE.md`

| AD | 규칙 | 코드 위치 |
|----|------|-----------|
| AD-1 | 모듈 경계 — 교차 모듈 읽기는 query port로만 | 각 모듈의 `*.module.ts` |
| AD-2 | 두 프로세스 — api + worker 분리 | `entry/api.ts`, `entry/worker.ts` |
| AD-3 | LLM 단일 포트 — 우선순위 예산 | `llm-gateway/llm-gateway.module.ts` |
| AD-4 | 에이전트 루프 단일화 | `agent-runtime/agent-runtime.module.ts` |
| AD-5 | 잡=스텝 슬롯 (pg-boss) | `jobs/jobs.module.ts` |
| AD-6 | 권한 게이트 — 우회 불가 | `safety/gate.service.ts`, `safety/approval.service.ts` |
| AD-7 | 감사 로그 append-only — 소유자 롤도 UPDATE/DELETE 불가 | `safety/audit.service.ts` |
| AD-8 | 승인 스냅샷 — 불변 | `context-hub/` |
| AD-13 | 우회 불가 액션 (code.execute 추가) | `safety/` |
| AD-14 | 근거 없는 AI 산출물 금지 — provenance 스키마 필수 | `orchestration/orchestration.module.ts` DomainTools |
| AD-17 | 스킬 스냅샷 핀 — 실행 중 재승인이 지시를 바꾸지 않음 | `skills/skill.service.ts`, `orchestration/run.service.ts` |
| AD-18 | 런 모델 6상태 (queued/running/awaiting_approval/done/failed/cancelled) | `orchestration/run.service.ts` |
| AD-19 | 프리미티브 4종 (step/fanout/verify/approval) + input (Epic 14) | `orchestration/step-executor.ts` |
| AD-20 | 도구 레지스트리 — 핸들러 역전 | `agent-runtime/tool-registry.ts` |
| AD-21 | 로컬 실행 평면 — 데스크톱 브로커 | `coding-agent/`, `apps/desktop/` |
| AD-23 | input 프리미티브 — 팬아웃 안에 input 금지 | `orchestration/run.service.ts` materialize() |

## 워크 그래프 (2026-08-18 재편)

- **레벨은 3단 고정, 타입만 는다** — `epic` / `standard`(story·task·bug) / `subtask`.
  타입 추가는 `contracts/src/work-item.ts` 의 `WorkItemKind` 와 `KIND_LEVEL` **두 곳만** 고친다.
  계층 검증은 `canBeChildOf` 하나를 경유하므로 타입별 분기를 새로 만들지 않는다.
- **상태는 폐쇄 enum 이 아니다** — 프로젝트가 `WorkflowConfig.states` 로 소유한다(FR-30).
  보드 열·상태 드롭다운·리포트 축은 전부 이 집합에서 온다. **상태 리터럴을 새로 하드코딩하지 말 것.**
  완료 판정은 상태 이름이 아니라 `StatusCategory`(todo/in_progress/done)로 한다.
- **에픽 스코프** — `WorkItem.epicId` 는 parent 체인에서 유도한 역정규화 값이고 쓰기 주체는
  `WorkItemService` 단독이다. 문서·코딩 세션·팀 대화가 이 축으로 묶인다.
- **팀 / 개인** — `ChatSession.scope`. 개인 대화는 `projectId=null` 이며 팀 문서가 붙지 않고
  코드 실행이 열리지 않는다(승인·감사를 귀속시킬 프로젝트가 없다).

## E2E 스택 (2026-08-18 분리)

**스택이 둘이다. E2E 는 반드시 전용 스택을 향해 돌린다.**

| 스택 | 프로젝트 | 포트 (api/kc/pg/llm) | LLM |
|------|----------|----------------------|-----|
| 기본 (앱·데스크톱) | `waggle` | 3000 / 8080 / 5432 / 8000 | `infra/compose/.env` 의 사내 vLLM |
| E2E | `waggle-e2e` | 53000 / 58080 / 55432 / 58000 | llm-stub (결정적) |

```bash
pnpm e2e:up && pnpm test:e2e      # 기본 스택은 건드리지 않는다
```

**왜 나눴나.** E2E 는 llm-stub 의 `[[TOOL:name]]` 지시자로 특정 도구 호출을 강제하는 방식으로
쓰여 있다(12 스위트 중 6 개가 이 지시자에 의존). 실제 모델은 그 지시자를 따를 의무가 없다 —
도구가 부적절하다고 판단하면 무시하고 다른 도구를 부르거나 텍스트로 답한다. 그래서 기본 스택을
사내 vLLM 으로 돌려놓은 뒤로 그 6 스위트가 비결정적으로 깨졌다. 스텁은 정확히 이걸 막으려고 있다.

- 오버레이는 `infra/compose/docker-compose.e2e.yml`.
- **`LLM_*` 는 일부러 하드코딩**한다 — `${LLM_BASE_URL:-...}` 로 두면 같은 디렉터리의 `.env` 가
  주입돼 다시 실제 모델을 본다.
- **`ports` 에는 `!override` 가 필수** — 리스트는 기본이 병합이라 기본 스택 포트까지 바인딩하려다 충돌한다.
- 대상 스택은 `WAGGLE_E2E_API`·`WAGGLE_E2E_KC` 로 바꾼다(미지정 시 E2E 스택).
- 테스트 프로젝트 키는 **난수 접미사**다. 초 단위 시각을 쓰면 같은 초에 두 번 돌릴 때
  키가 겹쳐 500 이 난다 — 반복 실행으로 플레이키를 판별할 수 없게 된다.

## 알려진 결함

- **중복 프로젝트 키가 500 으로 샌다** — `POST /api/projects` 에서 Prisma `P2002`(unique violation)가
  잡히지 않고 `unhandled exception` 으로 올라간다. 409 여야 한다. (`work-graph/project.service.ts`)

## 문서 체인

```
docs/
  00-discovery/       → 요구사항 발견
  01-product/          → PRD (FR-1~FR-38)
  02-ux/               → UX 결정 (UX-DR1~DR25)
  03-architecture/     → 아키텍처 스파인 (AD-1~AD-23)
  04-spec/             → SPEC (CAP-1~CAP-13, 비기능 요구사항)
  05-delivery/         → EPICS (Epic 1-18, 스토리 분해)
  _process/            → 대조·적대 리뷰·정합성 검증
```

폴더 번호가 생산 순서이자 참조 방향. 하위 문서가 상위 문서를 참조.

## 개발 상태

`74cd7bd` (2026-08-18) 기준.

| 에픽 | 랭크 | 상태 |
|------|------|------|
| Epic 1–9 (MVP) | — | 구현 완료 (2026-08-16) |
| Epic 14 (스킬 레일) | 1 | 구현 완료 — `epic14.skills.e2e.mjs` |
| Epic 12 (코딩 에이전트) | 2 | 구현 완료 — `epic12.coding.e2e.mjs` |
| Epic 15 (Desktop 접점·세션 매핑) | 3 | **미착수** |
| Epic 10 (DoD·전이) + Epic 16 (AI 관여 매트릭스) | 4 | **미착수** |
| Epic 17 (패리티 1차 — FR-29·31·32) | 5 | 거의 완료 — 잔여는 `docs/jira-parity-status.md` |
| Epic 11 (파티모드) | 6 | 미착수 |
| Epic 18 (패리티 2차 — FR-30·33·34·35·36) | 7 | **완료** — 워크플로·리포트·권한/알림 스킴·자동화 발화·릴리스·로드맵·AI 초안. FR-29~36 패리티 마감 |
| Epic 13 (컨텍스트 메시) | 7 | 미착수 |

**랭크 순서가 지켜지지 않았다.** 사용자 요청에 따라 Jira 패리티(랭크 5·7)를 먼저 당겨 썼고,
그 결과 랭크 3·4가 통째로 비어 있다. 다음 착수 시 랭크를 복원할지 현 순서를 정본으로
`EPICS.md`에 반영할지 결정해야 한다.

**`74cd7bd` 의 검증 기록 정정.** 그 커밋은 "E2E 287 통과 / 14 실패(전부 기존 회귀 —
epic6·7 의 verify_exhausted, epic8·9 의 저하 경로)"로 적었다. 실패 자체는 있었지만 **원인 귀속이
틀렸다** — 제품 회귀가 아니라 스택이 스텁 대신 사내 vLLM 을 보고 있었던 탓이다. 전용 스택에서
다시 돌리면 **12/12 스위트, 326 단언 전부 통과**한다(2026-08-18 확인). 같은 이유로 그 이전
기록의 "247 단언 통과"도 근거를 다시 세운 수치로 교체했다.

**FR-29~36 Jira 패리티는 2026-08-19 마감됐다** (정본: `docs/jira-parity-status.md`).
P0(권한·알림 스킴 적용) — 역할×권한이 실제 검사를 좌우하고 저장된 스킴이 기본값을 덮으며
워크 그래프 이벤트가 알림 스킴을 타고 노티를 만든다. P1(저장 필터 삭제·공유, 릴리스 아이템
배정, 커스텀 필드 정의 UI) 완결. P2(자동화 트리거 실제 발화 — 이벤트 구독→조건→액션 실행,
루프 방지; 에픽 로드맵 뷰; 릴리스 노트·자연어→규칙 AI 초안). 검증: E2E 16/16
(`fr36.schemes`·`fr34.automation`·`parity-p1`·`parity-p2-ai`). 남은 것은 후속 폴리시뿐이다.

에픽 상세: `docs/05-delivery/EPICS.md`

## 코드 컨벤션

- **ESM** (`"type": "module"`) — import 시 `.js` 확장자 필수 (NodeNext)
- **zod 스키마는 contracts 패키지가 단일 출처** — 서버·UI에서 스키마 중복 정의 금지
- **모든 zod 객체는 `.strict()`** — 닫힌 DSL 위반은 파싱 실패로 처리
- **한국어 주석** — 코드 주석·에러 메시지는 한국어
- **한국어 존댓말 응답** — 에이전트의 모든 응답은 한국어 존댓말로 작성. 반말·영어 응답 금지.
- **NestJS 모듈 경계** — 교차 모듈 읽기는 query port로만 (AD-1)
- **safety는 @Global** — 게이트·감사는 모든 모듈에서 접근
- **근거 없는 AI 산출물 금지** (AD-14) — 도구 스키마에 `provenance` 필수 (minItems 1)
- **하드코딩 금지** — API에서 안 내려주는 필드는 가짜값으로 채우지 말 것. null/빈값 또는 placeholder 표시.
- **API 중복 정의 금지** — 같은 endpoint를 부르는 함수/타입/adapter를 다른 모듈에 복사하지 말 것. 기존 feature에서 직접 import.

## 데이터베이스

- PostgreSQL + Prisma 7
- 마이그레이션은 **스키마 소유자 롤**로 실행 (`DATABASE_URL_OWNER`), 런타임은 권한이 좁은 앱 롤 (`DATABASE_URL`) — 감사 로그 UPDATE/DELETE 불가 (AD-7)
- 마이그레이션: `cd apps/server && npx prisma migrate deploy` (api·worker 기동 전 1회, forward-only)
- `prisma.config.ts`에서 연결 문자열 소유

## 작업 시 주의사항

1. **contracts 수정 시** `pnpm build:contracts` 먼저 실행 — 다른 패키지가 dist를 import
2. **typecheck 실패 시** Prisma client 재생성 (`npx prisma generate`) 후 재시도
3. **스킬 추가 시** `src/seed-skills/*.md` 형식 준수 — frontmatter는 `SkillManifest` 스키마 (`packages/contracts/src/skill.ts`) 검증
4. **새 도구 등록** — `orchestration/orchestration.module.ts`의 `DomainTools.onModuleInit()`에서 `registry.register()` 호출 (AD-20 핸들러 역전)
5. **런 시작** — `RunService.start()`만이 유일한 AI 실행 경로. 기능 모듈이 자체 다단계 조정 구현 금지 (AD-4)
6. **승인 게이트** — `mutating` + `sideEffect: final` 도구는 approval 스텝으로만 실행 (AD-13 우회 불가)
7. **commit 메시지** — `feat(scope): description (Story X.Y)` 형식
