---
title: 기존 구현 대조 — 재사용 · 신규 개발
status: 확정
created: 2026-08-19
대상: v1 구현 전체 (contracts 3,759줄 · server 12,835줄 · ui 14,639줄 · desktop 615줄)
---

# 기존 구현 대조

> **v2 기획(docs-v2)과 현재 코드를 전 영역에서 맞춰 본 결과입니다.**
> 부분만 보고 판단하지 않기 위해 contracts·prisma·server 15모듈·ui 83파일·desktop·infra를 전부 훑었습니다.
>
> 판정 5종
>
> | | 뜻 |
> |---|---|
> | ✅ | **그대로 재사용** — 손대지 않는다 |
> | 🔧 | **고쳐서 재사용** — 뼈대는 맞고 계약·필드만 바꾼다 |
> | ♻️ | **개념만 재사용** — 설계 판단은 살리고 코드는 다시 쓴다 |
> | ⛔ | **폐기** — v2가 요구하지 않는다 |
> | 🆕 | **신규** — 대응하는 코드가 없다 |

## 0. 한눈에

| 영역 | 규모 | ✅ | 🔧 | ♻️ | ⛔ | 🆕 |
|---|---|---|---|---|---|---|
| 계약 (contracts) | 3,759줄 · 19파일 | 2 | 8 | 3 | 6 | 5 |
| 데이터 모델 (prisma) | 47 모델 | 14 | 18 | 4 | 11 | 12 |
| 서버 모듈 | 12,835줄 · 15모듈 | 3 | 6 | 3 | 3 | 6 |
| 화면 (ui) | 14,639줄 · 16화면 | 0 | 5 | 8 | 3 | 5 |
| 데스크탑 | 615줄 | 1 | 1 | 0 | 0 | 2 |
| 인프라 | compose 8파일 | 4 | 2 | 0 | 2 | 1 |

**총평** — 뼈대는 상당 부분 살립니다. 갈아엎어야 하는 곳은 **셋**입니다.

1. **인증·계정** — Keycloak OIDC에서 **서버 발급 계정**으로 바뀝니다
2. **AI 접점** — MCP 유통이 사라지고 **내장 세션**이 중심이 됩니다
3. **코딩 세션** — v1은 대화 + 도구 호출까지입니다. v2의 고도화 8종(코드 인덱스·병렬 탐색·검증 루프·영향 분석·체크포인트·장기 프로세스·컨벤션·로컬 접근 승인)은 **대부분 신규**입니다

---

## 1. 계약 — `packages/contracts`

| 파일 | 줄/export | 판정 | 근거 |
|---|---|---|---|
| `common.ts` | 14 | 🔧 | ULID·시각·페이지네이션은 그대로. **역할이 `admin\|member` 2단 → 3단**(`admin\|lead\|member`). 오류가 RFC 9457 `Problem` → v2는 **코드↔문구 1:1** `ApiError`로 교체 |
| `work-item.ts` | **148** | 🔧 | v2 계약의 최대 재사용처. `WorkItemKind`·`KIND_LEVEL`·`canBeChildOf` 3단 모델이 **v2와 같은 판단**이다. 이름만 이슈 어휘로 바꾸고 `startsOn`·`dueOn` 추가 |
| `project.ts` | 18 | 🔧 | 프로젝트·구성원. **전원 자동 참여**라 참여 신청·초대 관련이 빠진다 |
| `doc.ts` | 28 | ✅ | 문서 상태 3단·승인 스냅샷·리비전. **v2가 요구하는 불변식과 동일** |
| `approval.ts` | 8 | 🔧 | 승인 요청 4종 → v2는 **자가승인·팀장 승인 2갈래**. 면역 목록이 6종 → 5종 |
| `audit.ts` | 6 | ✅ | append-only 기록. 그대로 |
| `notification.ts` | 8 | 🔧 | 수신함 → 「홈」의 «나를 기다리는 것»으로 흡수. 유형 목록 조정 |
| `events.ts` | 9 | 🔧 | SSE envelope. v2 이벤트 8종으로 갱신 |
| `policy.ts` | 15 | 🔧 | 게이트 정책 카탈로그. 면역 목록 재정의 |
| `run.ts` | 24 | 🔧 | 런·스텝·시도. v2 스텝 4종(`step`·`fanout`·`ask`·`check`)으로 정리 |
| `skill.ts` | 29 | ♻️ | 스킬 매니페스트. v2는 **단계별 4항목**(입력·근거·되묻기·검사)이 명시 계약이라 재작성 |
| `involvement.ts` | 25 | ⛔ | AI 관여 매트릭스. v2는 이슈 상세의 «AI 관여 요약»으로 축소 |
| `lifecycle.ts` | 14 | 🔧 | DoD·전이 제안. v2는 **전이 검증 체계로 편입**(별도 경로 없음) |
| `bundle.ts` | 16 | ⛔ | 컨텍스트 번들. v2는 **에픽 단위 자동 적재**라 «번들»이라는 별도 개체가 없다 |
| `calendar.ts` | 10 | 🔧 | 일정. **가시성 3단 삭제**(팀 하나), **이슈 기간 레이어** 추가 |
| `workspace.ts` | 24 | ♻️ | 채팅·코드인터프리터 → **일반 세션**으로 재작성 |
| `coding.ts` | 29 | ♻️ | 코딩 세션. 뼈대는 맞으나 고도화 8종이 전부 빠져 있어 재작성 |
| `desktop-bridge.ts` | 6 | 🔧 | 로컬 브로커 IPC. **로컬 접근 승인 내역**이 추가된다 |
| `index.ts` | — | 🔧 | v2는 `/v2` 서브패스로 분리 (이미 작업함) |
| — | — | 🆕 | **`v2/common`·`auth`·`status`·`issue`·`home`** — 작성 완료. 계약-테스트 7/7 통과 |
| — | — | 🆕 | `v2/session` — 코딩·일반 세션, 컨텍스트, 도구 등급, 승인 |
| — | — | 🆕 | `v2/code-index` — 심볼·참조·테스트 매핑 |
| — | — | 🆕 | `v2/grant` — 로컬 접근 승인 내역·제외 경로·차단 기록 |
| — | — | 🆕 | `v2/deferred` — 보류함·재전송·충돌 |

---

## 2. 데이터 모델 — `prisma/schema.prisma` (47 모델)

### 그대로 쓰는 것 ✅ (14)

`Doc` `DocSection` `DocVersion` `AuditEvent` `SseOutbox` `Sprint` `WorkItemCounter` `ActivityLog` `Watch` `Vote` `CustomFieldDef` `CustomFieldValue` `Component` `AutomationExecution`

문서 스냅샷·감사·활동 이력·커스텀 필드는 **v2가 요구하는 형태 그대로**입니다.

### 고쳐 쓰는 것 🔧 (18)

| 모델 | 무엇을 고치나 |
|---|---|
| `Project` | 참여 신청 관련 제거. **전원 자동 참여** |
| `ProjectMember` | 역할 2단 → **3단**(`admin`/`lead`/`member`) |
| `WorkItem` | → **`Issue`**로 개명. `startsOn`·`dueOn` 추가. `key` 형식 유지 |
| `WorkItemLink` `IssueLink` | 두 개가 중복이다 — **하나로 합친다** |
| `BoardConfig` | 스윔레인·WIP·퀵필터·카드 필드 유지. 보드 여러 개 제거 |
| `WorkflowConfig` | **전이·조건·검증·후처리**를 담도록 확장. 지금은 상태 집합 위주 |
| `Release` | `fixVersion` 양방향 연결 보강 |
| `SavedFilter` | 공유·구독 필드 추가 |
| `AutomationRule` | 루프 감지 상태·시험 실행 기록 추가 |
| `PermissionScheme` | 역할 3단 · 면역 행위 **표현 불가** 제약 |
| `NotificationScheme` | 이벤트 목록 v2로 갱신 |
| `CalendarEvent` `CalendarLink` | 가시성 3단 제거. **스프린트 자동 생성 이벤트** 추가 |
| `Run` `RunStep` `RunStepAttempt` | 스텝 종류 4종으로 정리 |
| `LlmUsage` | 용도별 모델 2종(코드/글) 라우팅 반영 |
| `DodCheck` | 전이 검증으로 편입 |
| `ApprovalRequest` | 종류 4종 → **자가승인·팀장 승인** 2갈래 |
| `Notification` | 「홈」 대기 항목으로 흡수 |

### 개념만 살리는 것 ♻️ (4)

`ChatSession` `ChatMessage` `CodingSession` `CodingTurn` — **세션 하나로 통합**합니다. v2는 `session.kind = code | general`이고 엔진이 같습니다. 지금은 두 갈래가 별개 테이블로 갈라져 있어 도구 등급·승인·컨텍스트 규약이 두 벌입니다.

### 폐기 ⛔ (11)

| 모델 | 왜 |
|---|---|
| `Bundle` `BundleItem` | 컨텍스트 번들이라는 별도 개체가 없다 — 세션이 에픽 단위로 자동 적재 |
| `SessionMapping` | MCP 외부 세션 매핑. **AI가 내장**이라 매핑할 바깥이 없다 |
| `InvolvementPolicy` | AI 관여 매트릭스 정책 |
| `TransitionSuggestion` | 신호 기반 전이 제안 — v2는 세션의 «옮길까요?» 제안으로 대체 |
| `ProjectCodingConfig` | 승인 모드·모델 파라미터·시스템 프롬프트 → **서버 고정** |
| `ChatSessionDoc` | 세션 문서 첨부 → 에픽 단위 자동 적재로 대체 |
| `CodeExecution` | 격리 실행 이력 → 실행(run) 기록으로 흡수 |
| `DocSection`(질의용 색인) | RAG 질의가 v2 범위에 없다 · 문서 절 앵커는 남는다 |

> `DocSection`은 **절 앵커 용도로는 남깁니다** — 근거 칩이 문단으로 착지해야 합니다. 임베딩·질의 색인 용도만 뺍니다.

### 신규 🆕 (12)

| 모델 | 무엇 |
|---|---|
| `Team` | **행이 정확히 1개.** 두 번째 삽입을 DB 제약으로 막는다 |
| `Status` `Transition` `TransitionRule` | 워크플로를 관계로 편다. 지금은 `WorkflowConfig` JSON 한 덩어리 |
| `ScreenLayout` | 이슈 타입별 필드 배치 |
| `IssueTypeDef` | 커스텀 이슈 타입 |
| `Session` `SessionTurn` | 코딩·일반 통합 세션 |
| `CodeIndex` `CodeSymbol` `CodeReference` | 코드 인덱스 (심볼·참조·테스트 매핑) |
| `LocalGrant` `GrantExclusion` `DeniedAccess` | 로컬 접근 승인 내역·제외 경로·차단 기록 |
| `Checkpoint` | 턴 단위 되돌리기 |
| `LongProcess` | 장기 실행 프로세스 |
| `Convention` | 팀 문서·코드베이스에서 뽑은 컨벤션 |
| `DeferredMutation` | 오프라인 보류함 (클라이언트 저장이면 불필요 — §7 결정 필요) |

---

## 3. 서버 모듈 — `apps/server/src/modules` (15)

| 모듈 | 줄 | 판정 | 내용 |
|---|---|---|---|
| `safety` | 580 | ✅ | 게이트 단락 파이프라인 · append-only 감사 · 승인 요청. **v2 A-6·A-7과 같은 판단.** 면역 목록만 교체 |
| `jobs` | 75 | ✅ | pg-boss 슬롯. 그대로 |
| `sandbox` | 132 | ✅ | 격리 실행(네트워크 차단). 일반 세션이 그대로 쓴다 |
| `work-graph` | **4,151** | 🔧 | 최대 재사용처. 14 서비스 중 **10개가 v2와 대응**한다 — 아래 표 |
| `context-hub` | 1,318 | 🔧 | `doc.service`·`doc-index`(절 앵커)는 살린다. `bundle.service`·`doc-query`는 폐기 |
| `orchestration` | 998 | 🔧 | 런 트리·스텝 실행·재개·취소. 스텝 종류만 4종으로 정리 |
| `notify` | 525 | 🔧 | SSE 단일 스트림 + 수신함. 이벤트 8종으로 갱신, 수신함은 홈으로 |
| `llm-gateway` | 503 | 🔧 | 단일 포트·우선순위 예산. **용도별 모델 2종 라우팅** 추가, 모델명은 서버 설정에서 |
| `calendar` | 281 | 🔧 | 가시성 3단 제거 · 스프린트 이벤트 자동 생성 · 이슈 기간 레이어 |
| `agent-runtime` | 376 | ♻️ | 루프·도구 레지스트리 골격은 맞다. **도구 등급 4종과 유효 집합 축소**(계획 모드·참고 폴더)가 없어 재작성 |
| `coding-agent` | 1,941 | ♻️ | 대화·도구 호출·로컬 브로커까지는 있다. **고도화 8종이 전부 없다** |
| `workspace` | 633 | ♻️ | 채팅 + 코드인터프리터 → 일반 세션으로 흡수 |
| `identity` | 138 | ⛔ | **Keycloak OIDC 토큰 검증.** v2는 서버 발급 계정 + 자체 세션 |
| `mcp-server` | 299 | ⛔ | MCP 프로토콜 서버. **AI 내장**이라 유통 대상이 없다 |
| `skills` | 525 | ⛔→♻️ | 스킬 인덱스·스냅샷 핀은 개념 재사용. 단계 4항목 계약이 없어 재작성 |

### `work-graph` 14 서비스 세부

| 서비스 | 판정 | 비고 |
|---|---|---|
| `work-item.service` | 🔧 | 이슈 CRUD·계층 검증. **`canBeChildOf` 단일 경유가 이미 되어 있다** |
| `project.service` | 🔧 | 알려진 결함(중복 키 500 → 409) 함께 고친다 |
| `workflow.service` | 🔧 | 상태 집합만 있다 → **전이·조건·검증·후처리 확장** |
| `board-config.service` | ✅ | 스윔레인·WIP·퀵필터 그대로 |
| `issue-extension.service` | ✅ | 링크·워치·투표·활동·커스텀 필드 |
| `saved-filter.service` | 🔧 | 공유·구독 추가 |
| `release.service` | 🔧 | `fixVersion` 양방향 |
| `report.service` | 🔧 | 지표 3종 → **7종**(컨트롤·에픽·버전·스프린트 리포트 추가) |
| `automation.service` | 🔧 | 루프 감지·시험 실행 추가 |
| `scheme.service` | 🔧 | 권한·알림 스킴. 역할 3단 |
| `lifecycle.service` | 🔧 | DoD → 전이 검증으로 편입 |
| `involvement.service` | ⛔ | AI 관여 매트릭스 |
| `session-mapping.service` | ⛔ | MCP 세션 매핑 |
| `work-graph.module.ts` | 🔧 | 배선 갱신 |

### 신규 🆕 (6)

| 모듈 | 무엇 |
|---|---|
| `auth` | 서버 발급 계정 로그인·세션. `identity` 대체 |
| `session` | 코딩·일반 통합 세션, 컨텍스트 적재, 턴 |
| `code-index` | 심볼·참조·import 그래프·테스트 매핑 색인 |
| `verify` | 검증 루프 — 무엇을 돌릴지 고르고, 실패를 읽고, 재시도 상한 |
| `grant` | 로컬 접근 승인 내역·제외 경로·차단 판정(정규화 후) |
| `convention` | 팀 문서 + 코드베이스에서 컨벤션 추출 |

---

## 4. 화면 — `packages/ui` (16화면 · 28컴포넌트 · 36 lib)

### 화면 매핑

| v1 화면 | v2 표면 | 판정 | 비고 |
|---|---|---|---|
| `login.tsx` | `entry` | 🔧 | OIDC → 아이디·비밀번호. **컨트롤 4개**로 축소 |
| `sprint-board.tsx` (52KB) | `board` | 🔧 | 최대 재사용. 스윔레인·WIP·퀵필터·계획 탭 유지 |
| `work-item-detail.tsx` (29KB) | `issue` | 🔧 | 시작·종료 예정일 · 관련 일정 추가 |
| `issues.tsx` (28KB) | `issues` | 🔧 | 질의 빌더 유지, **OR·괄호** 확장 |
| `releases.tsx` | `releases` | 🔧 | 대체로 맞음 |
| `roadmap.tsx` | `epics` | ♻️ | v1은 타임라인만. **진척률·지연·의존·AI 채우기·쪼개기**가 전부 없다 |
| `doc-hub.tsx` | `knowledge` | ♻️ | 문서 목록·승격은 맞으나 **변경 대조·스냅샷 이력**이 약하다 |
| `coding.tsx` (27KB) | `code-session` | ♻️ | 대화·파일까지. **고도화 8종 화면이 전부 신규** |
| `workspace.tsx` + `my-chat.tsx` | `general-session` | ♻️ | 둘을 하나로 합친다 |
| `reports.tsx` | `flow` | ♻️ | 지표 3종 → 7종 · 꺾임 사건 · 회고 초안 |
| `job-center.tsx` | `trace` | ♻️ | 런 목록은 있으나 **«그때 것 보기»가 없다** |
| `calendar.tsx` | `calendar` | ♻️ | 주기 자동 등록 · 이슈 기간 레이어 신규 |
| `settings.tsx` | `project-settings` | ♻️ | v1은 코딩 환경만. **11탭이 신규** |
| `admin.tsx` (17KB) | — | ⛔ | **어디서도 import되지 않는 죽은 화면.** v2 `admin`은 공통 스킬 배포 하나뿐 |
| `inbox.tsx` | — | ⛔ | 「홈」의 «나를 기다리는 것»으로 흡수 |
| — | `home` | 🆕 | v1에 없다 |
| — | `skills` | 🆕 | v1은 doc-hub 안에 섞여 있다 |
| — | `admin`(공통 스킬) | 🆕 | |

### 컴포넌트

| 판정 | 대상 |
|---|---|
| 🔧 | `board-card` `nav-rail` `top-bar` `field` `button` `primitives` `icon` `offline-badge` `approval-request-card` `activity-log` `issue-links-panel` `workflow-panel` `scheme-panel` `automation-panel` `report-view` `doc-editor` `doc-status-badge` `provenance-chip` |
| ⛔ | `mcp-connect-card`(MCP 폐기) · `context-bundle-panel`(번들 폐기) · `ai-involvement-panel`(매트릭스 폐기) · `lifecycle-panel`(전이 검증으로 편입) · `doc-query-panel`(RAG 범위 밖) · `job-status-chip`→실행 칩으로 개명 |
| 🆕 | 코드 인덱스 진행 · 탐색 작업 카드 · 계획 카드 · 전/후 대조 · 영향 목록 · 검증 루프 카드 · 체크포인트 목록 · 장기 프로세스 패널 · 로컬 접근 승인 · **보류함 · 충돌 카드** |

### lib

`api.ts` `cn.ts` `stream.ts` `tokens.ts` `screens.ts` 🔧 · `oidc.ts` ⛔ · `use-*` 훅 24개는 API-MAP에 맞춰 **대부분 재작성**(경로·응답 형태가 바뀜) · 🆕 `use-deferred`(보류함) · `use-session` · `use-code-index`

---

## 5. 데스크탑 · 인프라 · 검증

| 대상 | 판정 | 비고 |
|---|---|---|
| `apps/desktop` main/preload | ✅🔧 | contextIsolation·CSP 하드닝 그대로. **서버 주소를 배포 형상으로** 갖도록 변경 |
| 로컬 브로커 | 🆕 | v1은 파일 선택 수준. **승인 범위 판정(정규화·심링크)·장기 프로세스 관리**가 신규 |
| `docker-compose.yml` | 🔧 | Keycloak 컨테이너 제거 · AI 엔드포인트 설정 주입 |
| `postgres/10-init.sh` | ✅ | 감사 롤 UPDATE/DELETE 미부여. **v2 A-7 그대로** |
| `sandbox/` | ✅ | 네트워크 차단 격리 실행 |
| `llm-stub/` | ✅ | E2E 결정성 |
| `keycloak/realm-*.json` | ⛔ | 인증 방식 교체 |
| E2E 16스위트 | ♻️ | 전부 서버 HTTP다. **v2는 `UI-실주행`이 필수**라 성격이 바뀐다 |

---

## 6. 착수 순서에 미치는 영향

[DELIVERY.md](DELIVERY.md)의 12순위에 이 대조를 얹으면:

| 순위 | 재사용 비율 | 실제 작업 |
|---|---|---|
| 1 들어오기 | **낮음** | `auth` 모듈 신규 · `home` 화면 신규 · `entry` 축소 |
| 2 에픽 | 중간 | `roadmap` 재작성 · 진척·의존·AI 신규 |
| 3 이슈 | **높음** | `work-item`·`issue-extension` 대부분 재사용 · 필드 추가 |
| 4 워크플로 | 중간 | `workflow.service` 확장 · 편집기 화면 신규 |
| 5 팀 문서 | **높음** | `doc.service` 그대로 · 화면 보강 |
| 6 코딩 세션 | **낮음** | 고도화 8종이 신규 |
| 7 일반 세션·스킬 | 중간 | `workspace`·`sandbox` 재사용 · 스킬 재작성 |
| 8 보드 고도화·커스텀 | **높음** | `board-config`·`custom-field` 재사용 |
| 9 실행 이력 | 중간 | `audit` 재사용 · «그때 것 보기» 신규 |
| 10 리포트·릴리스 | 중간 | 지표 3→7종 |
| 11 운영 스킴·자동화·질의 | **높음** | 대부분 존재 |
| 12 캘린더·대시보드 | 중간 | 자동 등록·기간 레이어 신규 |

**1순위와 6순위가 가장 무겁습니다.** 나머지는 기존 위에 얹힙니다.

---

## 7. 확정된 진행 방식 (2026-08-19)

| # | 결정 | 내용 |
|---|---|---|
| **A** | **DB 새로 시작** | v1 데이터를 살리지 않고 v2 스키마를 바로 쓴다. 18개 모델 개명·필드 이동 마이그레이션을 v1 제거와 동시에 하면 **중간에 어디서 깨졌는지 추적이 안 된다** |
| **B** | **싹 걷고 살릴 것만 이식** | v1을 나란히 두지 않는다. 새 트리를 세우고 재사용 판정이 ✅·🔧인 것만 가져와 붙인다 |
| **C** | **보류함은 클라이언트 로컬에만** | 서버에 `DeferredMutation` 테이블을 두지 않는다. 재전송은 **원래 변이 API를 그대로** 호출한다 |
| **D** | 서버 E2E | v2는 `UI-실주행`이 필수 검증이다. 서버 E2E는 불변식 회귀(승인·기록·스냅샷·전이)만 남기고 나머지는 폐기 |

### 진행 상황

| 단계 | 상태 |
|---|---|
| `@waggle/contracts/v2` — common·auth·status·issue·home | ✅ 계약-테스트 7/7 통과 |
| Prisma v2 스키마 (40 모델) | ✅ `prisma validate` 통과 · v1 스키마는 `schema.v1.prisma.bak` 로 보존 |
| 계약 나머지 (session·grant·code-index) | 진행 중 |
| 서버 모듈 재편 | 대기 |
| 화면 | 대기 |

### v2 스키마에서 눈에 띄는 결정

| 모델 | 결정 |
|---|---|
| `Team` | `singleton Boolean @unique` — **두 번째 행을 DB가 막는다** |
| `Status` `Transition` | JSON 한 덩어리였던 `WorkflowConfig` 를 **관계로 폈다.** 전이별 조건·검증·후처리를 각각 들고 있다 |
| `Issue` | `startsOn`·`dueOn`(이슈 기간) + `epicStartsOn`·`epicEndsOn`(에픽 기간)을 분리 |
| `WorkSession` | 코딩·일반을 **한 테이블**로. `kind = code \| general` |
| `ContextItem` | 실행 시점에 실린 것을 남긴다 — 되짚기의 «그때 것 보기» 근거 |
| `LocalGrant` `GrantExclusion` `DeniedAccess` | 로컬 접근 승인 내역 3종 |
| `Artifact` ↔ `Provenance` | **근거 없는 산출물이 저장될 수 없는 구조** |
| `PermissionScheme.grants` | 면역 행위가 이 표에 **존재하지 않는다** — 열 방법이 없다 |
| `AuditEvent` | append-only. 앱 롤에 UPDATE/DELETE 미부여 |
| ~~`DeferredMutation`~~ | **없다** — 결정 C |
