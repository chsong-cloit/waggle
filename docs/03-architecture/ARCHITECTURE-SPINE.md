---
name: waggle
type: architecture-spine
purpose: build-substrate
altitude: feature
paradigm: modular-monolith + hexagonal, 워크플로우 런 커널
scope: 'Waggle 제품 전체 — MVP 구현 완료 기준 + 2026-08-17 재기획(v1.x 랭크: 스킬 레일 → vLLM 코딩 세션 → Desktop 접점 → AI 매트릭스 → Jira 패리티 → 파티모드·메시) 수용'
status: final
created: '2026-08-15'
updated: '2026-08-17'
binds: [FR-1..FR-38, NFR-1..NFR-7]
sources:
  - ../01-product/PRD.md
  - ../01-product/PRD-addendum.md
  - ../02-ux/DESIGN.md
  - ../02-ux/EXPERIENCE.md
  - ../00-discovery/tech-integration.md
  - ../00-discovery/replan-intent.md
companions:
  - skill-system-design.md
---

# Architecture Spine — Waggle

## Design Paradigm

**모듈러 모놀리스 + 모듈별 헥사고날(ports & adapters), 중심에 워크플로우 런 커널.** 단일 백엔드 코드베이스(`apps/server`)가 Nest 모듈로 경계를 물질화하고, 도메인 로직은 포트 뒤에, 외부 세계(vLLM·MCP 클라이언트·샌드박스·DB)는 어댑터로 격리한다. 동일 이미지가 `api`/`worker` 두 프로세스로 뜬다. 클라이언트는 씬 셸(Electron) + 단일 React SPA — 비즈니스 로직은 전부 서버에 있다.

제품의 AI 기능은 전부 하나의 형태를 가진다: **스킬(문서)이 선언한 워크플로우를 런(run)이 실행한다.** 런은 스텝 트리이고, 스텝 안에서 단일 에이전트 루프가 돌며, 잡은 스텝을 실행하는 슬롯이다. 분해·추정·DoD·의식·코드인터프리터가 전부 이 한 구조의 인스턴스다.

계층 → 디렉터리 매핑: 기능 모듈(`context-hub`, `work-graph`, `calendar`, `workspace`) / 에이전트 커널(`orchestration`, `skills`, `agent-runtime`, `llm-gateway`) / 플랫폼 커널(`jobs`, `notify`, `safety`, `identity`) / 경계 어댑터(`mcp-server`, `sandbox`).

## Invariants & Rules

### AD-1 — 모듈 경계와 의존 방향

- **Binds:** all
- **Prevents:** 모듈 간 임의 의존·타 모듈 테이블 직접 접근으로 모놀리스가 진흙덩이가 되는 것
- **Rule:** 쓰기(소유권) 의존은 아래 다이어그램의 실선 화살표만 — 비순환. 교차 모듈 **읽기**는 상대 모듈의 공개 query port로만 허용한다(다이어그램의 점선은 대표 예시이며 전수가 아니다). 읽기 방향은 순환할 수 있으나(번들이 스토리를 읽고 분해가 팀 문서를 읽는 것은 정상) — **query port는 인터페이스 토큰으로만 주입되고 구현 모듈을 import하지 않는다**. 이것이 읽기 순환이 모듈 초기화 순환(`forwardRef` 필요)으로 번지지 않는 조건이다. query port는 **부작용이 없어야 한다**(감사 기록을 남기는 호출은 읽기가 아니라 쓰기다). 타 모듈 소유 테이블의 직접 접근(Prisma 모델 공유 포함)은 금지. 그 외 모듈 간 통신은 도메인 이벤트로. 경계 어댑터(`mcp-server`, `sandbox`)에 도메인 로직을 두지 않는다. 집행: 모듈 경계는 ESLint import 경계 규칙(query port 외 타 모듈 디렉터리 import 금지)으로 CI에서 강제한다. 메타 규칙: ERD의 모든 엔티티는 소유 모듈이 정확히 1개이며(ERD 하단 소유 표), AD가 커널 호출(감사·승인·잡·노티·런)을 요구하면 이 다이어그램의 화살표를 함께 갱신한다.

```mermaid
graph TD
  subgraph features [기능 모듈]
    CH[context-hub<br/>문서·스킬·계약·번들]
    WG[work-graph<br/>워크 아이템·스프린트]
    CAL[calendar]
    WS[workspace<br/>채팅·코드인터프리터]
  end
  subgraph agentic [에이전트 커널]
    ORCH[orchestration<br/>런 트리·스텝 실행]
    SK[skills<br/>해석·인덱스·컴파일]
    AR[agent-runtime<br/>단일 에이전트 루프]
    LG[llm-gateway]
  end
  subgraph kernel [플랫폼 커널]
    JOBS[jobs]
    NOTI[notify]
    SAFE[safety: gate + audit]
    ID[identity]
  end
  subgraph adapters [경계 어댑터]
    MCP[mcp-server]
    SBX[sandbox]
    BRK["desktop 로컬 도구 브로커<br/>(apps/desktop — AD-21)"]
  end
  CH --> ORCH
  WG --> ORCH
  CAL --> WG
  WS --> ORCH
  WS --> WG
  ORCH --> AR
  ORCH --> JOBS
  ORCH --> SAFE
  AR --> LG
  AR --> SAFE
  SK -.->|query port| CH
  ORCH -.->|query port| SK
  CH -.->|승격 검증| SK
  SK -.->|레지스트리 조회| AR
  JOBS -.->|job.failed 이벤트| ORCH
  CH --> SAFE
  WG --> SAFE
  WS --> SAFE
  JOBS --> SAFE
  CH --> ID
  WG --> ID
  CAL --> ID
  WS --> ID
  MCP --> CH
  MCP --> ID
  MCP --> WG
  MCP --> SAFE
  SBX --> JOBS
  AR -.->|local 도구 IPC 위임| BRK
  BRK -.->|결과·감사 보고| SAFE
```

`context-hub`(번들이 스토리를 읽음)와 `work-graph`(분해가 팀 문서를 읽음)의 상호 참조는 **query port 읽기로만** 성립한다 — 쓰기 방향 순환은 없다. `MCP → WG`는 행동 도구의 세션 매핑 기록(`session.map` — AD-9의 폐쇄 목록), `MCP → SAFE`는 행동 도구의 게이트·감사 경유다(2026-08-17 추가 — 메타 규칙 준수). `notify`로 들어가는 쓰기 화살표는 의도적으로 없다 — 노티 생성은 notify가 열거된 도메인 이벤트(`approval_request.created`, `run.state_changed` 등)를 구독해 단독 수행한다(AD-11). 기능 모듈은 **AI 작업을 직접 실행하지 않는다** — 런을 시작할 뿐이고(→ORCH), 결과는 도메인 이벤트로 되돌아온다. `calendar`·`notify`에 SAFE 화살표가 없는 것도 의도된 상태다: v1에서 두 모듈은 게이트·감사 대상 액션의 발원지가 아니다 — 에이전트가 일정을 변이하거나 노티가 감사 대상 행위를 하게 되는 순간 화살표를 먼저 추가해야 한다(메타 규칙).

**핸들러 역전**: 도구 구현(AD-20)과 승인 후 확정 액션의 호출은 **부팅 시 각 소유 모듈이 레지스트리에 등록하는 핸들러**로 이뤄지며 import 방향 의존을 만들지 않는다 — 따라서 `agent-runtime`·`orchestration`에서 도메인 모듈로 향하는 화살표가 없는 것이 정상이고, 런타임은 도구 **이름**만 알고 실행은 레지스트리를 경유한다.

### AD-2 — 두 프로세스, 한 이미지

- **Binds:** all, NFR-2
- **Prevents:** 잡 부하가 대화형 응답성을 잠식 / api·worker가 다른 코드베이스로 갈라지는 것
- **Rule:** 단일 서버 이미지에 진입점 2개: `api`(REST + SSE + MCP 마운트)와 `worker`(pg-boss 소비, 런 스텝 실행). 무거운 AI 작업을 `api` 프로세스에서 실행하는 것을 금지 — 유일한 예외는 대화형 스트리밍 런(AD-18). `mcp-server`는 `api`에 마운트하되 모듈 경계를 유지해 독립 프로세스로 추출 가능해야 한다.

### AD-3 — LLM 단일 포트 (LlmGateway)

- **Binds:** all AI 기능, NFR-1, §8 비용
- **Prevents:** 모듈마다 제각각 LLM HTTP 호출·모델명 하드코딩·외부 LLM 경로 유입
- **Rule:** vLLM 호출은 `llm-gateway` 모듈만 한다 — OpenAI 호환 `/v1/chat/completions`(스트리밍 + tool calling), `openai` npm SDK + custom baseURL. 다른 모듈의 LLM 방향 HTTP 호출 금지. 게이트웨이가 우선순위 클래스(**대화형 > 의식 > 배치**)별 동시성 예산과 사용량 계측을 강제한다. 예산 대기는 **잡 안에서 블로킹하지 않는다** — 예산 취득은 스텝 본문의 첫 동작이고(아직 LLM·도구를 호출하지 않아 재실행 비용이 0인 지점), 취득 실패 시 잡을 `대기`로 재적재(백오프)해 워커를 반환한다. 한 런 트리가 클래스 예산의 설정 비율(기본 50%)을 초과 점유하지 못한다 — 팬아웃 하나가 팀 전체의 의식 런을 헤드오브라인 블로킹하는 것을 막는다. 모델명·컨텍스트 한도는 설정값이다(코드에 하드코딩 금지). 플랫폼에 외부 LLM API 경로를 두지 않는다(NFR-1) — 게이트웨이의 baseURL은 사내 vLLM 단일 허용 목록이다. tool-call 파싱 편차는 vLLM 서버 측(`--tool-call-parser`)에서 흡수하고, LiteLLM 등 프록시는 도입하지 않는다(필요 시 게이트웨이 뒤에 삽입 가능한 구조 유지). 재시도·양보 정책도 게이트웨이 소관이다: 대화형 호출은 재시도 대기 상태를 UI에 노출하며 우선 보호하고, 백그라운드 클래스(의식·배치)는 과부하 응답 시 즉시 포기해 스텝 재시도(AD-18)에 위임한다 — 포그라운드 우선·백그라운드 양보(claude-code-im withRetry 패턴 이식). 사용량 계측 데이터는 llm-gateway 소유이며 query port로만 노출한다 — 관리 서피스는 그 소비자다.

### AD-4 — 에이전트 루프 단일화

- **Binds:** FR-7, FR-8, FR-9, FR-13..15, FR-18, FR-19
- **Prevents:** 기능마다 자체 에이전트 루프를 만들어 압축·권한·취소 동작이 갈라지는 것
- **Rule:** 에이전트 루프는 `agent-runtime` 하나다 — `루프 { 컨텍스트 압축 → 스트리밍 호출 → 도구 실행 → 결과 주입 }` (claude-code-im `query.ts` 패턴의 자체 구현). 루프는 **항상 하나의 런 스텝 안에서** 돈다(AD-18) — 기능 모듈이 루프를 직접 구동하는 경로는 없고, 자체 루프 작성을 금지한다. agent-runtime이 소유하는 것은 루프·도구 레지스트리(AD-20)·게이트 훅·취소 전파·컨텍스트 압축뿐이며, 도메인 도구도 오케스트레이션도 소유하지 않는다. 모든 도구 실행은 실행 전 권한 게이트(AD-6)를 통과한다. 실행 프로세스는 **스텝의 `mode`가 결정한다**: `interactive` 스텝은 `api`에서 SSE로 스트리밍하고, `background` 스텝은 `worker`에서 잡으로 실행한다(AD-5) — 런 단위가 아니라 스텝 단위 판정이다(AD-18).

### AD-5 — 잡 = 스텝 실행 슬롯

- **Binds:** FR-16, FR-17, NFR-2, NFR-3
- **Prevents:** 레일 밖 백그라운드 작업·중복 큐 시스템·워커 블로킹
- **Rule:** 비대화형 스텝 실행은 전부 pg-boss 잡이다 — 레일 밖에서 백그라운드 작업을 스폰하지 않는다. **잡은 사용자 가시 단위가 아니라 스텝 하나를 실행하는 슬롯**이고, 사용자가 보는 "잡"(UX job-status-chip·잡 센터)은 런이다(AD-18) — 따라서 `jobs` 모듈은 **REST 표면을 갖지 않는다**(운영 진단 조회가 필요하면 admin 전용). 잡을 갖는 스텝은 `kind: step`·팬아웃 하위 런의 스텝·`verify` 세 가지다(verify는 LLM 없는 결정적 규칙 평가지만 워커에서 돈다) — `approval`은 실행 없는 대기 지점이고 `fanout` 노드 자신은 조정 지점이라 잡을 갖지 않는다. 잡은 워커를 블로킹하지 않는다 — 승인·예산·외부 대기는 잡을 끝내고 런 상태로 표현한다. 우선순위 클래스는 큐 분리(대화형은 큐를 타지 않음, 의식 > 배치)로 구현한다. 스텝 본문은 부작용 없이 초안·산출물만 만들고, 확정 부작용(상태 전이, 문서 승격 등)은 게이트(AD-6)를 지나는 별도 액션이다. 잡 소비는 SKIP LOCKED, 잡 실행은 멱등해야 한다(스텝 ID 기준 산출물 upsert). **pg-boss의 자동 재시도(`retryLimit`)는 0으로 고정한다** — 스텝 재시도의 유일한 주체는 orchestration이다. 잡 실패는 `job.failed` 도메인 이벤트로 orchestration에 전달되고, 런 상태 전이는 orchestration 단독이 수행한다. 회의·의식 파생 런의 스케줄 소유자는 work-graph 단독이다(calendar는 query port 제공만).

### AD-6 — 권한 게이트 단락 파이프라인

- **Binds:** FR-22, FR-2, NFR-4
- **Prevents:** 설정·자동화 수준으로 우회 불가 액션이 뚫리는 것 / 정책 장애 시 동작 미정의
- **Rule:** 에이전트가 개시하는 모든 변이는 실행 전 단락 평가를 지난다: **명시 deny → bypass 면역 → 정책 ask → 정책 allow → 기본 ask**. **게이트 분기의 유일한 입력은 `actionType`**이다(AD-20이 도구에 선언시키는 정책 카탈로그 키 — 카탈로그 엔트리와 1:1). `sideEffect`는 게이트 분기의 입력이 아니다 — 도구 자기선언이 면역 단계를 앞질러 가는 빠른 경로를 두지 않는다. 게이트 대상은 `gateClass: mutating` 도구뿐이며 "기본 ask"는 그 클래스의 종단 규칙이다. readonly 도구는 게이트를 타지 않되 감사 이벤트는 남긴다. 확정 상태 공간(팀 가시 상태 전이, 워크 아이템 삭제, 외부 발신, 팀 문서 승격 확정, 샌드박스 실행)에 도달하지 않는 초안류 산출은 정책상 allow로 카탈로그에 명시한다. **정책 캐시(가변 정책) 부재 시의 fail 분기는 기동 시 대조로 확정·동결된 액션 분류표**(`actionType → draft | final`)를 입력으로 쓴다 — 도구의 런타임 자기선언이 아니다: `draft` 분류는 fail-open(감사는 남긴다), `final` 분류는 fail-closed다(NFR-4를 지키되 자기선언 우회는 열지 않는다). **기동 시 대조**: 등록된 모든 mutating 도구의 `actionType`이 카탈로그에 존재해야 하고 카탈로그 판정과 `sideEffect` 선언이 불일치하면(예: `final`인데 allow) **기동을 거부한다** — "새 도구 + 카탈로그 미갱신"이 승인 스팸으로 새지 않고 CI에서 죽는다. bypass 면역 단계의 우회 불가 4종(워크 아이템 삭제, 외부 발신, 팀 문서 승격 확정, 코드 실행 — PRD §6.1 구현 확정 목록, `code.execute`는 AD-13.1의 `SELF_APPROVABLE` 교차 대상)은 **contracts의 폐쇄 enum `IMMUNE_ACTION_TYPES`로 하드코딩**하고, 해당 행위를 수행하는 서비스 경로는 그 키 없이 도달 불가해야 한다(예: 승격 확정은 safety가 스탬프한 토큰을 요구) — 키 선택을 도구 작성자 재량으로 두지 않는다. 정책 저장소·설정·관리 UI로 자동 허용 전환이 불가능하고, 관리 UI에는 해당 옵션이 렌더되지 않는다. **프로젝트 권한 스킴(FR-36)은 게이트의 선행 평가자다**(H-6) — 스킴은 "이 사람이 이 프로젝트에서 이 행위를 할 수 있는가"를 판정하고(불허면 게이트에 도달하지 않는다), 게이트는 "에이전트가 개시한 이 변이를 실행해도 되는가"를 판정한다. 순서는 **스킴 → 게이트**로 고정이고, 스킴 저장소 부재 시 fail 규칙은 게이트와 동일한 **동결 분류표**를 재사용한다(`draft` fail-open·`final` fail-closed). safety는 work-graph의 스킴 query port를 읽는다(읽기 에지 — AD-1). **AI 관여 매트릭스(FR-37)의 관여 수준은 게이트와 별개인 개시 정책이다** — 저장은 work-graph의 프로젝트 설정(`INVOLVEMENT_POLICY`), 평가는 각 개시 지점이며, 어떤 관여 수준도 이 게이트 파이프라인을 대체·완화할 수 없다(우회 불가 액션은 관여 수준 '자동'으로도 자동 확정되지 않는다 — 관리 UI의 관여 편집기도 해당 행에 '자동' 옵션을 렌더하지 않는다). `ask` 판정은 승인 요청 노티로 전환되며 승인 전 실행되지 않는다(런은 AD-18의 `승인 대기`로 전이). 런이 취소·실패로 종결하면 그 런의 미해소 APPROVAL_REQUEST는 `void`(사유 `run_terminated`)로 전이하고 이는 `approval_request.resolved`의 한 종류로 발행된다 — 노티가 처리됨으로 내려가고 `void` 요청에는 승인·반려 액션이 렌더되지 않는다(AD-7의 사유 필수는 **사람의 반려**에 적용된다). APPROVAL_REQUEST는 **safety 단독 소유**다 — 문서 승격의 계약 승인(FR-2)도 `kind=승격`인 게이트 ask의 특수형으로 통합한다: 한 액션에 승인 요청은 정확히 1건. 정책은 safety 소유의 Postgres 테이블 + 프로세스 내 캐시 스냅샷에 산다 — 위의 fail 규칙은 그 캐시 스냅샷이 없어 정책을 읽을 수 없을 때 적용된다(조회·배포 경로는 언제나 fail-open). 게이트 판정은 전부 감사 로그(AD-7)에 남는다.

### AD-7 — 감사 로그 append-only

- **Binds:** FR-23, NFR-5
- **Prevents:** 감사 기록의 수정·삭제 / 재구성 불가능한 에이전트 액션
- **Rule:** 감사 로그는 append-only 테이블이다 — 앱 DB 롤에 UPDATE/DELETE 권한을 부여하지 않는다. 기록 대상: 에이전트 액션(게이트 판정 포함), 승인/반려(사유 필수), 문서·스킬 승격, 런·스텝 수명주기, **구성 변경 일체**(권한 정책·자동화 규칙의 생성/수정/활성화/비활성화·AI 관여 정책·권한 스킴·워크플로 스킴·알림 스킴 — M-9·C-6). **필드 변경 이력의 원본 소유는 주체로 갈린다**(H-7): 사람이 일으킨 변경의 원본은 work-graph의 `ACTIVITY`(이슈별 활동 이력, FR-31), 에이전트·자동화가 일으킨 변경의 원본은 AUDIT_EVENT다. 이슈 화면의 "활동" 탭은 **두 출처의 병합 뷰**이며 자체 저장소가 아니다 — FR-31의 "모든 필드 변경이 조회된다"는 이 병합으로 충족된다. ACTIVITY도 append-only이되 보존 정책은 독립이다(감사 로그는 무기한, ACTIVITY는 운영 에픽이 정한다). 기록은 행위가 일어나는 트랜잭션 안에서 safety AuditPort의 **동기 호출**로 남긴다 — 도메인 이벤트 경유 적재 금지(유실 가능 경로), 게이트 판정 기록은 게이트 평가와 동일 트랜잭션. 변이가 없는 조회형 감사(readonly 도구·스킬 로드)는 단독 트랜잭션 INSERT로 남긴다. 각 항목은 행위 주체(사람 / 에이전트 — 에이전트는 개시 사용자 + 에이전트 마커로 귀속), 시각, 근거(런 ID·스텝 ID·스킬 스냅샷 해시·정책 ID·입력 컨텍스트 출처)를 포함한다 — 감사 조회 축은 **주체·기간·런·도구**이며 정책 축은 `mutating` 항목에만 적용된다(조회형 감사에는 `actionType`이 없으므로) — **어떤 산출물이든 "어느 런의 어느 스텝이, 어느 스킬 어느 판으로 만들었나"가 재구성 가능해야 한다**(NFR-5). 감사 로그 열람은 전 팀원 가능(UX 계약), 개인별 성과 지표 화면은 만들지 않는다(§8 프라이버시).

### AD-8 — 문서 모델: 불변 승인 스냅샷

- **Binds:** FR-1, FR-2, FR-5, FR-20(수용 전제), AD-17
- **Prevents:** 승인본의 사후 변형 / 미승인 문서의 배포 계층 유출 / 메시(v1.x)가 요구할 데이터 모델 재설계
- **Rule:** 문서 콘텐츠는 **Markdown + YAML frontmatter**다(독점 리치텍스트 포맷 금지). 문서 상태는 `초안 → 검토 중 → 팀 문서`이며 팀 문서 도달은 컨텍스트 계약(승인) 경유만 가능하다. 승인된 팀 문서 버전은 **불변 content-addressed 스냅샷**이다 — 수정은 새 초안 → 재승인 → 새 스냅샷. 배포 계층(MCP 컨텍스트 서버, 향후 P2P 메시)은 승인 스냅샷만 소비한다 — 초안·검토 중 문서는 어떤 배포 경로에도 노출되지 않는다. 개인 문서는 소유자 스코프다(승격 승인 전 타인 노출 금지). 초안·검토 중 단계의 변경도 리비전으로 append되어 이력·되돌리기(과거 리비전을 새 리비전으로 복원)를 지원한다(FR-1). **스킬도 이 모델의 문서다**(AD-17) — 별도 저장·배포·권한 체계를 만들지 않는다. 이 모델이 메시 수용 전제의 번역이다: v1.x 메시는 불변 스냅샷의 복제로 성립하고, CRDT는 초안 공동 편집 범위로 국한된다(Deferred). **[DEVIATION — PRD §4.7·FR-20 문면]** PRD는 메시를 "CRDT 복제"로 서술하나 이 스파인은 복제=불변 스냅샷 동기화, CRDT=초안 공동 편집으로 좁혀 해석한다 — FR-20의 수렴 요구는 승인본 불변성(충돌 자체가 불가능)으로 충족. PRD 갱신 제안 대상.

### AD-9 — MCP 컨텍스트 서버 = 읽기 프로젝션 + 폐쇄 행동 도구

- **Binds:** FR-3, FR-4, FR-38, NFR-6, NFR-7
- **Prevents:** MCP 표면이 임의 쓰기 API로 자라는 것 / 무게이트 노출(Atlassian 반테제) / 어댑터에 도메인 판정이 스며드는 것
- **Rule:** `mcp-server`는 `context-hub`의 읽기 전용 프로젝션 어댑터에 **폐쇄 열거된 행동 도구**를 더한 표면이다(2026-08-17 개정 — 이전의 "v1 쓰기 도구 없음"을 FR-38이 대체). 읽기 노출 대상은 승인 팀 문서 스냅샷, 컨텍스트 번들, 승인 팀 스킬(참조 문서로서 — AD-17), 요청자 본인의 개인 문서뿐. 행동 도구는 `contracts`의 폐쇄 목록으로만 존재한다 — v1.x 목록: 프로젝트 목록·내 스토리 조회(읽기), 번들 로드, **세션 매핑 기록**(`session.map` — work-graph의 SESSION_MAPPING에 기록). 행동 도구는 일반 도구와 동일하게 AD-20 등록·AD-6 게이트·AD-7 감사를 경유하며, 이 목록 밖의 쓰기 도구를 MCP 표면에 추가하는 것은 스파인 개정 사항이다(어댑터 재량 금지). **호출 컨텍스트**(C-9): 도구 호출은 런 안에서만 일어나는 것이 아니므로 게이트·감사의 입력은 `packages/contracts`의 **`ToolInvocationContext` 판별 유니온**(`run`(런 ID·스텝 ID·유효 집합) | `mcp`(MCP_SESSION ID·토큰 주체) | `rule`(규칙 ID·트리거 주체))으로 통일한다 — 게이트 주체는 각 변형이 명시하고, 감사 근거는 런이 없으면 MCP_SESSION ID가 대신한다. **행동 도구는 `sideEffect: draft` 이하로 폐쇄**되고 `session.map`의 카탈로그 판정은 스파인이 고정한다(`gateClass: mutating`·`sideEffect: draft`·정책 allow) — 게이트 `ask`가 필요한 액션을 MCP 표면에 두지 않는 것이 FR-38 "대화만으로 완결"의 성립 조건이다. 도메인 판정(스토리 접근권·번들 구성)은 어댑터가 아니라 소유 모듈의 서비스 포트가 수행한다(M-3). **문서 노출 스코프**: 문서 공간 = `PROJECT`이며, 읽기 노출은 요청자의 프로젝트 구성원 스코프로 제한된다(M-8). **연결 토폴로지**: 로컬 CLI/IDE(Claude Code·Cursor)는 사내망 URL 직접 연결. Claude Desktop은 remote 커넥터의 공개 인터넷 요구(2026-08-17 웹 검증) 때문에 **로컬 브리지(stdio)** 경유 — 브리지는 Waggle이 배포하는 클라이언트 측 배포물(`apps/bridge`)로, **인증 토큰 보관과 사내망 프록시만 수행하고 도메인 로직·캐시·오프라인 상태를 갖지 않는다**(경계 어댑터 원칙의 클라이언트 측 연장). 브리지는 AD-10의 "별도 CLI 금지"에 반하지 않는다 — 사용자 대면 인터페이스가 아니라 커넥터 배포물이다. 배포 형태(.mcpb 원클릭 유력)는 Deferred. **브리지 경유 경로는 인증 결정 전까지 읽기 전용이다**(H-9) — stdio 홉에 인증이 없으면 audience 검증이 무의미해지므로, 토큰 보관·기기 결속·브리지 식별의 3종 제약이 Deferred에서 확정되기 전에는 `session.map` 등 행동 도구를 브리지 경유로 노출하지 않는다(직접 연결 클라이언트는 무관). 브리지는 **도메인 상태**를 갖지 않는다 — MCP 전송 세션 상태는 프로토콜상 불가피하므로 예외다(L-3). 전송은 MCP Streamable HTTP, 인증은 OAuth 2.1 리소스 서버 패턴(RFC 9728 Protected Resource Metadata → Keycloak AS) — 사용자별 토큰이며 익명 접근 금지. audience 검증은 현행 Keycloak 26.7에서 audience mapper 구성으로 충족하고, RFC 8707 네이티브 지원(26.8 마일스톤) 도입 시 전환한다. 서버는 클라이언트 접속·구독을 사용자 단위로 집계한다(UX mcp-connect-card의 "연결됨 — 팀 문서 N건 구독 중" 계약) — 이 집계가 신규 팀원 컨텍스트 온보딩(첫 연결 경험)의 서버 능력이다(addendum §C 확인 메모 해소). 집계 상태는 `MCP_SESSION` 엔티티로 **identity 소유**다 — mcp-server는 기록용 write port 1개만 호출하고(읽기 전용 원칙의 명시적 예외), 연결 상태 변화는 identity의 도메인 이벤트로 발행되어 SSE에 투영된다(AD-11). 컨텍스트 서버 중단 시 개인 AI 도구의 저하 경로는 번들 내보내기 (b)형의 로컬 사본이다 — 서드파티 MCP 클라이언트에 캐시를 강제할 수 없으므로 MCP 경로 자체의 오프라인 캐시는 제공하지 않는다(UJ-1 엣지 해소). 외부 시스템(git/CI/캘린더) 연동도 개별 하드코딩 없이 MCP 어댑터로만 추가한다(NFR-6).

### AD-10 — 클라이언트-서버 경계

- **Binds:** all UI, NFR-4
- **Prevents:** 셸에 비즈니스 로직 침투 / 브라우저·데스크톱 UI 분기 / 오프라인 충돌 정책 제각각
- **Rule:** 서버가 유일한 진실이다. React SPA는 단일 코드베이스로 브라우저와 Electron renderer에서 동일하게 동작한다(태블릿 열람용 반응형 포함 — 브라우저 접근 유지). 오프라인 읽기 캐시·로컬 편집 큐는 **SPA 계층(IndexedDB) 구현으로 브라우저·데스크톱 공통**이다: 서버 중단 시 마지막 동기화본으로 저하 동작 + offline-badge, 로컬 편집은 큐잉 후 재동기화하되 충돌은 **서버 우선, 로컬 변경은 초안 보관**(보관 형태: 동일 DOC에 부모 리비전 포인터를 가진 새 초안 리비전 append — 문서 복제본 생성 금지). Electron은 `contextIsolation` 필수, renderer `nodeIntegration` 금지, OS 통합(알림·트레이·딥링크·자동 업데이트)만 preload의 **타입드 IPC 브리지**로 노출하고 main 프로세스에 비즈니스 로직 금지 — 예정된 예외는 **두 건**이다: v1.x 로컬 도구 브로커(AD-21)와 v1.x 메시 노드. OS 알림은 기본 꺼짐(opt-in)이며 켜져도 포커스를 훔치지 않는다 — UX 무간섭 계약(노티 벨 + 토스트 1회)이 우선. 개발자 접점은 데스크톱/브라우저 + MCP 연결이 전부다 — 별도 CLI를 만들지 않는다(PRD §11.8의 UX 잠정 해소 비준). **[SUPERSEDES — UX EXPERIENCE.md Foundation]** UX의 "별도 네이티브 앱 없음" 폼팩터 가정은 사용자 지시(2026-08-15, Electron/Tauri 클라이언트)로 대체되었다 — SPA 단일 코드베이스 유지로 나머지 UX 계약은 보존. UX 문서 갱신 제안 대상.

### AD-11 — 단일 SSE 이벤트 스트림

- **Binds:** FR-16, FR-17, FR-10, 전 서피스 실시간
- **Prevents:** 폴링·웹소켓·SSE가 기능별로 뒤섞이는 것 / 놓친 이벤트 복구 불가
- **Rule:** 서버→클라이언트 푸시는 사용자당 단일 SSE 스트림 하나다(런·스텝 상태·노티·보드 변경·MCP 연결 상태 전부). SSE 이벤트 로그는 도메인 이벤트 버스와 **별개의 사용자 스코프 아웃박스**다: 각 모듈은 도메인 이벤트만 발행하고, api의 이벤트 프로젝터 단일 컴포넌트가 구독 → 가시성 투영(AD-16 포함) → 사용자별 행(사용자 스코프 단조 seq 커서)으로 변환하며, 재접속은 커서 리플레이로 복구한다 — 기능별 임의 폴링 금지. envelope payload의 유일한 출처는 `packages/contracts`의 `SseEvent` union이다(도메인 이벤트 스키마 재사용 금지). 변이는 REST로만. LLM 토큰 스트리밍(`mode: interactive` 스텝)은 세션별 SSE 응답을 쓴다. WebSocket은 도입하지 않는다(프레즌스 v1.x에서 재평가 — Deferred). 노티는 `읽음/처리됨` 2단계 상태 기계를 가지며, 처리 필요 항목은 처리 완료 전까지 미처리로 구분 유지된다(UX 수신함 규칙 1:1). NOTIFICATION 생성은 notify 단독 소유이며 유입은 열거된 도메인 이벤트 구독뿐이다. 처리 필요 노티의 "처리됨" 전이는 원천 도메인 사건(`approval_request.resolved` 등)으로만 일어나고, 정보성 노티만 사용자 수동 전환을 허용한다.

### AD-12 — 아이덴티티: Keycloak 단일 인가 서버

- **Binds:** FR-3, FR-22, FR-23, 전 접근면
- **Prevents:** 접근면(SPA·데스크톱·MCP 클라이언트)마다 다른 인증 체계 / 에이전트 액션의 귀속 불명
- **Rule:** 인증·인가의 발급 주체는 번들된 Keycloak(OAuth 2.1/OIDC) 하나다 — 플랫폼은 리소스 서버이고 자체 크리덴셜 저장소를 만들지 않는다. 사람과 그 사람의 MCP 클라이언트는 동일 아이덴티티다(별도 서비스 계정 금지 — Desktop 로컬 브리지도 사용자 본인 토큰으로 동작한다, AD-9). 사내 SSO 도입은 Keycloak IdP 페더레이션으로 흡수한다(제품 코드 무변경). 사람 역할은 v1 2단이다 — `admin`(정책·팀 계정 관리, 전체 런 조회) / `member`. **v1.x 권한 스킴(FR-36)은 이 2단을 대체하지 않고 그 아래에 얹힌다**: 프로젝트별 권한 스킴은 FR-25 프로젝트 구성원·역할 모델의 확장으로 work-graph가 소유하고, Keycloak 역할은 전역 2단으로 유지된다(스킴은 프로젝트 스코프의 행위 허용 목록이지 새 인증 체계가 아니다). Keycloak realm role로 매핑해 서버가 검증하고, 컨텍스트 계약의 문서·스킬 승인자는 문서 공간 단위 approvers 설정(기본 admin)이다. 모든 에이전트 액션은 **런의 개시 사용자**에게 귀속되고 에이전트 마커가 붙는다 — 재시도·재개가 누구에 의해 트리거되든 게이트 평가와 귀속의 기준은 원 개시 사용자로 고정되며, 트리거한 사람은 감사 항목의 별도 필드로 남는다. **자동화 규칙(AD-22)이 개시한 런의 개시 사용자는 규칙을 활성화한 관리자다** — 규칙 편집·활성화 이력이 감사에 남으므로 귀속 사슬이 끊기지 않는다.

### AD-13 — 코드인터프리터 샌드박스

- **Binds:** FR-19, §8 안전
- **Prevents:** 승인 전 실행 / 샌드박스 탈출 경로(네트워크·파일) / 레일 밖 실행
- **Rule:** 코드 실행은 `sandbox-runner`의 일회용 격리 컨테이너에서만, 런의 스텝(AD-18) 경유로만 일어난다. 기본 정책: 네트워크 차단, 런별 작업 디렉터리 격리, CPU/메모리/실행 시간 상한. 실행 계획은 사용자 승인 전 실행되지 않는다 — 실행 계획 제시는 런의 승인 스텝(AD-19)으로 표현하고 게이트 `ask` 고정이다(AD-6). 산출물(표·차트·파일)은 파일 볼륨에 저장하고 워크 아이템에 첨부 가능하다. 취소·실패로 종결한 런의 부분 산출물은 런 작업 디렉터리와 함께 폐기되고 워크 아이템에 첨부되지 않는다 — 이것이 "취소는 파괴적이지 않다"(UX)의 성립 조건이다. **[SUPERSEDES — UX EXPERIENCE.md 취소 규칙]** `sideEffect: final` 스텝을 이미 지난 런의 취소만은 확인 다이얼로그를 요구한다(외부에 영향이 나갔을 수 있으므로) — 그 외 취소는 UX 계약대로 무확인 즉시다. UX 문서 갱신 제안 대상.

### AD-13.1 — 코드 실행의 승인 주체 [구현 중 확정]

- **Binds:** FR-19, UJ-3, AD-6
- **Prevents:** "계획 승인" 게이트가 타인 호출로 변질되는 것
- **Rule:** `code.execute` 는 **우회 불가**(정책으로 자동 허용 불가)이면서 동시에 **본인 승인
  가능**하다. 이 둘은 직교한다. 자기 승인을 일반적으로 막는 이유는 승인이 *팀에 대한* 두 번째
  눈이기 때문인데(문서 승격·항목 삭제·외부 발신), 코드 실행의 대상은 **본인의 격리된
  샌드박스**이고 게이트의 목적은 타인의 동의가 아니라 "실행 전에 사람이 계획을 읽는다"이다.
  타인 승인을 요구하면 기획자가 개발자 도움 없이 완주한다는 UJ-3 이 성립하지 않는다 —
  표 하나 뽑을 때마다 남을 불러야 한다. 본인 승인 허용 목록은 `SELF_APPROVABLE_ACTION_TYPES`
  폐쇄 enum 이며 현재 원소는 `code.execute` 하나다.

### AD-14 — 번들·유사도 판정 v1: 결정적 신호만

- **Binds:** FR-4, FR-8
- **Prevents:** 팀 A는 임베딩 인프라, 팀 B는 휴리스틱으로 갈라지는 것 / 근거 없는 번들 항목
- **Rule:** v1의 번들 구성·유사 스토리 판정은 결정적 신호만 쓴다: 명시 링크(에픽↔문서), 라벨·컴포넌트 중첩, 동일 에픽, 텍스트 검색(Postgres FTS), 코드 경로 참조. 임베딩·ML 랭킹은 v1에 도입하지 않는다(Deferred). 모든 번들 항목·추정 근거는 출처를 반드시 가진다 — UX provenance-chip 3형(문서 앵커 `파일.md §절` / 워크 아이템 ID `WGL-n` / 코드 경로)과 1:1이며, 출처 필수는 도구 스키마가 강제한다(AD-20). 부적합 표시(무관/불충분)는 항목 단위로 기록되어 부적합률로 집계된다(SM-1 견제). 팀 가시 표면(워크 아이템 번들 등)에 부착되는 번들 항목은 **승인 팀 스냅샷·공개 데이터만** 허용한다 — 개인 문서 포함은 본인 전용 표면(본인 MCP 조회·개인 내보내기)으로 국한하고 `BUNDLE.scope = team | personal`로 구분한다(AD-8 노출 금지의 번들 경로 봉합).

### AD-15 — 배포 봉투: 단일 호스트 Compose + 이그레스 차단

- **Binds:** all, NFR-1, NFR-4
- **Prevents:** 환경별 배포 형상 분기 / 외부 유출 경로 / 백업 없는 운영
- **Rule:** 배포 단위는 단일 온프렘 리눅스 호스트의 Docker Compose 스택이다 — dev/파일럿/운영 전 환경이 동일 형상(설정만 env로 분리). TLS는 reverse-proxy에서 종단하고 proxy만 노출한다. 컨테이너 이그레스는 기본 차단, 허용 목록은 사내 vLLM 엔드포인트 + 설정된 MCP 통합뿐(NFR-1의 인프라 강제). 백업: PostgreSQL 일일 pg_dump + 파일 볼륨 스냅샷, 복구 리허설은 파일럿 전 1회 필수 — 동일 호스트 단독 보관 금지(오프호스트 사본 1벌, 보존 세대수는 운영 에픽 확정). 이미지는 사내 레지스트리 경유로 전달하고, Prisma 마이그레이션은 api·worker 기동 전 전용 스텝으로 1회 실행한다(동시 기동 race 금지, forward-only — 롤백은 이전 이미지 태그). 시드 스킬 적재(AD-17)도 이 마이그레이션 스텝에서 1회 수행된다. k8s·다중 호스트는 도입하지 않는다(Deferred).

### AD-16 — 캘린더 가시성 모델

- **Binds:** FR-11, FR-12, §8 프라이버시
- **Prevents:** 비공개 일정의 노출 정책이 화면·모듈마다 갈라지는 것
- **Rule:** 일정 가시성은 3단이다 — `public`(내용 공개) / `busy_only`(기본값 — 존재·시간만 "바쁨"으로 노출) / `private`(완전 숨김, opt-in). 타인에게는 가시성 등급이 허용한 필드만 **서버가 투영해** 내려보낸다 — 클라이언트 측 필터링 금지. (UX State Patterns의 위임 해소: "바쁨" 해석 비준 + 완전 숨김 옵션 제공)

### AD-17 — 스킬 = 승인 게이트를 지나는 워크플로우 문서

- **Binds:** FR-7, FR-8, FR-13..15, FR-18, FR-19, AD-4·AD-18의 전 플로우
- **Prevents:** 스킬 포맷·해석·권한이 기능·에이전트마다 갈라지는 것 / 미승인 스킬이 팀 향 런에 주입되는 것
- **Rule:** 스킬은 `kind: skill`인 Markdown + frontmatter 문서이며 **context-hub가 소유**한다(AD-8 레일) — 별도 스킬 저장소를 만들지 않는다. 스킬은 **코드가 아니라 선언**이다: 본문은 프롬프트 지시이고, frontmatter는 워크플로우(스텝·팬아웃·검증·승인 — AD-19)와 도구 축소(`allowed_tools`)를 선언한다. 스킬 클래스는 3단이다 — **시드 스킬**(제품 이미지 동봉. 설치 마이그레이션이 `origin: waggle/builtin` + `actor=system-migration` 승격 감사 이벤트와 함께 승인 스냅샷으로 적재. AD-8 "계약 경유만"의 유일한 명시적 예외로 설치 시 1회이며 이후 수정은 일반 레일) / **팀 스킬**(컨텍스트 계약 통과 승인 스냅샷만) / **개인 스킬**(소유자 전용). 동명 가림(개인 > 팀 > 시드)은 **`RUN.kind = personal`인 런에서만** 유효하고, `team` 런(의식·보드 발)은 승인 스냅샷으로 고정된다(AD-18). 해석·인덱스 구성·params 컴파일·가림 판정은 `skills` 모듈 단독 소유다(상태 없음 — context-hub를 query port로 읽는다). 로딩은 **2단 지연**: 메타 인덱스(name·description 1줄)만 시스템 프롬프트에 상주하고, 본문은 스킬 로드 시 주입된다. **런 시작 시 인덱스와 스킬 스냅샷 집합이 런에 핀**되어(AD-18) 런 도중 재승인이 일어나도 실행 중 런의 지시는 바뀌지 않는다 — 핀 집합은 append-only이고 추가 시 `skill.pinned(런 ID, 스냅샷 해시)` 감사가 남는다(AD-7). 런타임 인라인 로드(`use_skill`)로 가져올 수 있는 것은 **시작 시점 인덱스에 있던 name의 그 시점 스냅샷**이며, **`steps`가 없는 단일 스텝 스킬만** 인라인 로드 대상이다(본문·도구 축소·output 스키마만 적용) — 다단계 스킬은 **선언으로만** 실행된다: 다른 워크플로우 스킬을 부르려면 스텝에 `skill: <name>`을 두고, 이 스텝은 런 시작 전 **참조 스킬의 스텝들로 전개(inline expansion)된다** — 런타임 트리에는 5종 프리미티브만 남고 별도 실행 모델이 생기지 않는다. 전개는 승격 검증 시점에도 수행되어 깊이·폭·총량 상한을 정적으로 계산한다(순환 참조는 반려). BMad·gstack 자산은 임포트 어댑터로 **Waggle 도구 어휘에 적응된 사본**으로 시딩한다(원본 파일 런타임 참조 금지). MCP 노출은 승인 팀 스킬의 **참조 문서** 배포다 — `runtime: waggle` 실행 전제를 표기해 AD-9 읽기 전용 원칙과 정합. 상세 포맷·프롬프트 구성·펑션콜 스키마·임포트 매핑은 companion [skill-system-design.md](skill-system-design.md)가 계약한다.

### AD-18 — 런 모델: 워크플로우 실행의 단일 단위

- **Binds:** FR-7, FR-8, FR-9, FR-13..15, FR-16, FR-17, FR-19, NFR-2, NFR-3, NFR-5
- **Prevents:** 기능마다 다른 실행 단위·재개·취소·귀속 시맨틱이 생기는 것 / 승인 대기가 워커를 점유하거나 사용자에게 "완료"로 보이는 것
- **Rule:** AI 작업의 단위는 **런(RUN)** 하나다 — 기능 모듈은 `orchestration`에 런을 시작시킬 뿐이고, 그 밖의 AI 실행 경로는 없다. 런은 **스텝 트리**다: 런 → 스텝(순차) → 하위 런(팬아웃, AD-19). 에이전트 루프 1회분(AD-4)에 해당하는 것은 `kind: step`과 팬아웃 하위 런의 스텝뿐이다. 런이 소유하는 항목과 그 파생 규칙은 아래 표가 계약한다 — **새 실행 경로를 추가하면 이 표에 열이 늘고, 빈칸이 있으면 에픽을 착수하지 않는다.**

| 런이 소유하는 것 | 하위 런 생성 시 | 승인 재개 시 | 스텝 재시도 시 |
| --- | --- | --- | --- |
| 개시 사용자·역할 | 그대로 승계(서비스 계정 금지 — AD-12) | 불변(원 개시 사용자) | 불변 |
| 핀된 스킬 스냅샷 집합 | 그대로 승계 — `skills.resolve`는 루트 런에서 1회만 | 불변 | 불변 |
| 우선순위 클래스 | 그대로 승계 | 불변 | 불변 |
| 스텝 베이스라인(교집합 기준) | **부모 팬아웃 스텝의 유효 집합**이 하위 런 스텝의 베이스라인이 된다 | 불변(런 베이스라인) | 불변 |
| 현재 스텝의 유효 도구 집합 | `스텝 베이스라인 ∩ step.allowed_tools`로 재계산 | 재개 스텝 선언으로 **재계산**(스텝 스코프 — AD-17) | 재계산 |
| 스텝 산출물 | 하위 런이 자신의 것을 가짐 | 유지 | 최신 시도가 정본(upsert), 실패 시도는 `RUN_STEP_ATTEMPT` 이력으로 보존 |
| 런·스텝 ID | `derive(부모 스텝 ID, 원소 키)`로 **결정적 파생** | 불변 | 불변 — 재실행이 같은 ID를 쓰므로 멱등 |
| 발생원 | `origin = 상위 런` | 불변 | 불변 |
| 페르소나 | 원소별 해석값(하위 런 고유) | 스텝 선언값 | 스텝 선언값 |
| **실행 평면**(`RUN.executionPlane = server \| local`) | 그대로 승계 — 로컬 평면 런은 하위 런도 로컬 | 불변 | 불변 |
| **사람 응답**(input 답변 — AD-23) | 하위 런은 자신의 것을 가짐 | 응답이 스텝 산출물로 확정(재질문 없음) | **기존 응답 재주입**(재질문하지 않는다) |
| **트리거 출처**(`RUN.trigger = user \| rule \| involvement` — AD-22·FR-37) | 그대로 승계 | 불변 | 불변 |

*2026-08-17 개정으로 신설된 세 실행 경로(로컬 평면·자동화 런·사람 응답 대기)가 위 3행이다 — 라운드 4 적대 리뷰 C-3·C-7의 봉합이며, 메타 규칙(빈칸이면 에픽 착수 금지)은 그대로 적용된다.*

**런 상태는 6종**이다 — `대기 / 실행 / 승인 대기 / 완료 / 실패 / 취소`. 종결 사유는 `terminalReason`(`completed | failed | verify_exhausted | cancelled_by_user | cancelled_by_parent | rejected | expired`)이 별도로 표현하고 — `expired`는 미해소 승인·질문의 만료 기한(설정값, 기본 14일) 경과다(M-7) — **재시도 버튼은 `terminalReason=failed`에만 렌더된다** — 반려·검증 소진을 재시도로 우회하는 경로를 막는다. `승인 대기` 런은 워커 슬롯을 점유하지 않으며(대기 중 잡 없음), 실행 시간 타임아웃 리퍼의 대상이 아니다. **[SUPERSEDES — UX DESIGN.md job-status-chip / EXPERIENCE.md 잡 상태]** UX의 5종 칩 계약은 `awaiting-approval` 변형(accent 계열, 스피너 없음)이 추가된 6종으로 대체된다 — 승인 대기를 `실행`으로 표기하면 잡 센터에서 행동 가능 항목을 식별할 수 없기 때문이다. UX 문서 갱신 제안 대상.

**부분 완료**: 팬아웃 하위 런 중 하나라도 실패·취소로 종결하면 상위 런은 `완료`가 될 수 없다 — verify가 명시적으로 부분 결과를 수용(`on_exhausted: accept_partial`)한 경우에만 `완료`이며, 그때 산출물에 결손 표기가 강제된다.

**취소**: 정본은 **DB의 런 트리 취소 플래그**이고 워커는 스텝·도구 경계마다 이를 협조적으로 폴링한다(AbortController는 동일 프로세스 내 진행 중 도구의 즉시 중단 수단일 뿐 — 팬아웃 하위 런은 다른 워커에 분산되므로 프로세스 내 메커니즘만으로는 불충분하다). 취소 완료 보장은 다음 도구 경계까지의 지연을 가지며 UX의 "즉시 취소"는 낙관적 표기다. 전파 대상: 하위 런, 대기·실행 중 잡, 진행 중 도구, **미해소 APPROVAL_REQUEST(`void`로 전이 — AD-6)**, 샌드박스 작업 디렉터리(부분 산출물은 폐기되고 워크 아이템에 첨부되지 않는다 — UX 취소 ASSUMPTION 해소).

**재시도와 exactly-once**: 재시도는 실패 스텝부터 같은 런에서 재개한다. 단 `sideEffect: final` 도구 호출은 **실행 전 의도 기록 + 실행 후 확정 기록**의 2단 기록을 남기며, 의도 기록이 존재하는 스텝은 **자동 재실행 대상에서 제외**된다 — 사람이 결과를 확인하고 명시적으로 재실행을 선택해야 한다(외부 발신 중복 방지).

**대화형/비대화형은 런이 아니라 스텝의 속성**(`RUN_STEP.mode`)이다: 한 런이 대화형 스텝(api·SSE)과 비대화형 스텝(worker·잡)을 섞을 수 있고, **`approval` 스텝 이후의 스텝은 항상 `background`**다(승인 시점에 클라이언트 연결이 보장되지 않으므로 — 노티에서 승인해도 런이 속행된다). 이와 **직교하는 축이 `RUN.kind = personal | team`**이며, 이것이 스킬 가림·본인 초안 시험 실행의 유일한 판정 키다: `personal`(본인 워크스페이스 발)에서만 개인 스킬 가림과 초안 로드가 유효하고, `team`(보드·의식 발)은 승인 스냅샷으로 고정된다 — 런 도중 스텝 mode가 바뀌어도 `RUN.kind`는 불변이다(하위 런도 승계). 승인 요청 생성은 런+스텝 ID 기준 멱등이다. 잡 센터는 **비대화형 스텝을 1개 이상 가진 루트 런만** 나열하고(하위 런은 런 상세의 트리 뷰에서 펼친다 — 상단 인디케이터 카운트도 루트 런 기준), 조회 범위는 본인 런 + 관리 권한자 전체다.

### AD-19 — 오케스트레이션 프리미티브 5종

- **Binds:** FR-7, FR-9, FR-13..15, FR-19, AD-17
- **Prevents:** 스킬마다 다른 다단계·병렬·검증 표현이 생기는 것 / BMad·gstack 워크플로우가 단일 런으로 축약돼 원형을 잃는 것
- **Rule:** 스킬이 선언할 수 있는 오케스트레이션 프리미티브는 정확히 5종이다(2026-08-17 개정 — `input` 추가) — **step**(순차 실행 단위: 페르소나·도구 축소·출력 스키마) / **fanout**(컬렉션에 대해 하위 런을 병렬 생성하고 결과를 다음 스텝에 합류) / **verify**(직전 산출물을 결정적 규칙으로 검사) / **approval**(사람 승인 지점 — 게이트 `ask`로 표현되어 런이 `승인 대기`로 전이) / **input**(사람 정보 수집 지점 — AD-23). 그 외 제어 구조(임의 반복·조건 분기·동적 코드)는 선언 불가다 — **경계가 정적이어야 한다**(취소 범위·재개 지점·감사 재구성·비용 예측의 전제). 프리미티브 실행은 `orchestration` 단독 소유이며 기능 모듈이 자체 다단계 조정을 구현하는 것을 금지한다.
  - **하위 런 승계**: 팬아웃 하위 런은 상위 런의 파생 런이며 AD-18의 파생 규칙 표를 따른다 — 개시 사용자·핀 집합·우선순위·진입 시점 도구 집합을 승계하고, 하위 런/스텝 ID는 `derive(부모 스텝 ID, 원소 키)`로 결정적으로 파생되어 재실행이 같은 ID를 재사용한다(팬아웃 경계를 넘는 멱등성).
  - **`over` 정의역**: `params.<key>` 또는 `steps.<id>.output.<path>`. 후자를 쓰면 트리는 **부분 물질화**된다 — 해당 노드까지는 사전 확정, 하위 런 집합은 선행 스텝 종료 시점에 확정되며 그때 RUN_STEP 행이 물질화되고 감사에 `fanout.materialized(폭, 원소 키 목록)`이 기록된다. 원소 수가 폭 상한을 넘으면 **런은 즉시 실패**한다(조용한 절단·자동 배치 분할 금지 — 상한 내로 줄이는 선행 step을 스킬이 명시 선언해야 한다).
  - **동시성**: 팬아웃의 **유효 병렬도 = min(선언 폭, 설정 폭 상한(기본 8), 해당 클래스의 잔여 예산)**이고, 선언 폭 상한은 별개의 정적 검증값이다. 런 트리 전체의 **동시 실행 하위 런 총수**와 **깊이**(기본 3 — 전개 후 트리의 팬아웃 중첩을 계수한다)는 각각 설정 상한을 가진다.
  - **verify**: 규칙 어휘는 `packages/contracts`의 폐쇄 union(`VerifyRule`)이고 구현은 orchestration 소유다 — 미등록 규칙 이름은 승격 반려 사유다. 규칙은 **결정적 평가만** 허용한다(LLM 판정이 필요하면 그것은 판정 페르소나를 가진 `kind: step`이지 verify가 아니다 — AD-14의 결정적 신호 원칙과 정합). `on_fail`은 **직전 산출 스텝의 재실행**을 의미하고, `retry_limit`과 `on_exhausted`(`abort | accept_partial`)를 분리 필드로 둔다. 소진 종결 런은 `terminalReason=verify_exhausted`로 재시도 버튼을 렌더하지 않는다.
  - **approval**: `action`은 **등록된 도구 이름**(`gateClass: mutating`, `sideEffect: final` 필수)이고 그 스텝의 유효 도구 집합은 그 도구 1개다. **팬아웃 하위 워크플로우는 approval·input 스텝을 포함할 수 없다**(승격 반려 사유) — 승인이 필요한 팬아웃 결과는 합류 후 상위 런의 단일 approval로 표현한다(폭 8이 승인 요청 8건이 되는 것을 금지).
  - **input**(AD-23): `prompt`(질문 문면)와 `schema`(응답 형식 — contracts 배포 스키마 참조)를 선언한다. 게이트를 타지 않고(정보 수집이지 확정이 아니다) APPROVAL_REQUEST `kind=질문`으로 표현되어 런이 `승인 대기`(=사람 응답 대기)로 전이한다 — 워커 비점유·void 규칙·멱등은 approval과 동일 레일. 응답은 다음 스텝의 입력으로 주입되고 감사에 남는다.
  - **파티모드(FR-13..15)는 새 메커니즘이 아니라 이 프리미티브의 UI 표면**이다 — 역할 페르소나별 fanout + 합류가 곧 패널 토론이고, v1.x에 남는 것은 전사 포맷·의식 화면·UX뿐이다.

### AD-20 — 도구 등록 계약

- **Binds:** AD-4, AD-6, AD-14, AD-17, all 도구 제공 모듈
- **Prevents:** 모듈마다 다른 도구 선언 형태 / 정책 카탈로그 키의 표류 / 스키마 없는 도구가 게이트·감사를 우회하는 것
- **Rule:** 모든 도구는 `packages/contracts`의 `ToolSpec`으로 선언되고 부팅 시 agent-runtime 레지스트리에 등록된다 — `{ name, ownerModule, gateClass, execution, parameters(zod) }`는 항상 필수이고(`execution: server | sandbox | local` — 실행 위치 축, 2026-08-17 추가: `local`은 AD-21의 데스크톱 로컬 도구 브로커 전용이며 `local` 도구는 코딩 세션 런에서만 유효 집합에 들 수 있다), `gateClass: mutating`인 경우에만 `actionType`(정책 카탈로그 키)과 `sideEffect: draft|final`이 필수인 판별 유니온이다. 누락·카탈로그 불일치는 **기동 거부**다(AD-6 대조). `sideEffect`는 **게이트 분기의 입력이 아니다** — 기동 시 카탈로그 정합성 대조에 쓰이고 거기서 **동결된 액션 분류표**가 만들어진다. 런타임이 참조하는 것은 언제나 그 동결 분류표이며(fail 분기·재시도 판정 포함) 도구의 자기선언이 아니다. 도구의 구현과 권한 스코프는 `ownerModule`이 소유하고 호출은 핸들러 역전으로 이뤄진다(AD-1) — agent-runtime은 도메인 도구를 내장하지 않으며 유일한 런타임 소유 도구는 스킬 로더다. **런 베이스라인**(스텝 교집합의 기준)은 발원별 설정값이며 기본은 `gateClass: readonly` 전체 + `sideEffect: draft` 도구다 — `allowed_tools` 미선언 스텝의 유효 집합은 이 베이스라인이고, `sideEffect: final` 도구는 스텝이 **명시 선언한 경우에만** 유효 집합에 든다. `allowed_tools`는 등록된 도구 이름의 부분집합으로만 유효하며(미등록 이름은 승격 반려) 교집합으로만 작동한다 — 도구를 넓히는 경로는 없다. 도구가 근거를 요구하는 산출물을 만들면 `provenance` 필드를 스키마 레벨 필수로 선언한다(AD-14를 프롬프트가 아니라 스키마가 강제).

### AD-21 — 내장 코딩 세션: 로컬 실행 평면 [2026-08-17 신설]

- **Binds:** FR-26, FR-38, AD-4, AD-6, AD-10, AD-18, AD-20
- **Prevents:** 코딩 세션이 별도 에이전트 루프·실행 모델을 만드는 것 / 로컬 파일 편집·명령 실행이 게이트·감사 밖에서 일어나는 것 / Electron 셸에 도메인 로직이 침투하는 것
- **Rule:** 내장 코딩 세션은 **`RUN.kind = personal`·`RUN.executionPlane = local`인 대화형 런의 연쇄**다 — 워크스페이스 채팅(FR-18)과 동형이며 새 실행 모델이 없다. 개시는 `workspace`가 소유한다(`CHAT_SESSION.kind = chat | coding` 확장 — 신규 모듈·신규 세션 엔티티를 만들지 않는다). 코딩 세션 런은 스토리의 컨텍스트 번들(FR-4)을 시작 컨텍스트로 로드하고, 세션↔스토리 매핑은 SESSION_MAPPING에 `embedded` 참조(CHAT_SESSION)로 기록된다 — 런 연쇄 전체가 하나의 세션에 매달린다(H-8). 세션 메타데이터에 **`workspaceRef`(저장소 식별자 + 기준 커밋 + 기기 해시)**를 기록해 감사 재구성이 "어느 체크아웃"에서 끊기지 않게 한다 — 절대 경로는 저장하지 않는다(M-4).
  - **로컬 실행 평면**: 파일 편집·명령 실행 도구는 `execution: local`(AD-20)로 선언되고 **데스크톱 셸의 로컬 도구 브로커**가 실행한다. 브로커는 `desktop` 앱이 소유하고(모듈이 아니라 앱 — AD-1 다이어그램의 DESKTOP 노드), 타입드 IPC로 도구 호출을 받아 실행하고 결과를 보고만 한다(도메인 로직 금지). Electron main의 예외는 **두 건**이다: 로컬 도구 브로커(v1.x)와 메시 노드(v1.x) — AD-10의 "유일한 예정 예외" 문구는 이 AD가 개정한다(H-1).
  - **게이트·감사는 서버가 소유한다**: 도구 호출 → 서버 게이트(AD-6) → 승인 → 브로커 실행 → 결과 보고. 로컬 액션의 `actionType`은 **`local.exec`·`local.file_write`**이며 둘 다 `IMMUNE_ACTION_TYPES`(우회 불가)와 `SELF_APPROVABLE_ACTION_TYPES`(세션 소유자 본인 승인)에 **동시에** 든다 — `code.execute`(샌드박스 전용, AD-13)를 재사용하지 않는다(C-2). 감사는 **2단 기록**이다: 서버가 승인 시점에 의도를 기록하고(정본), 브로커의 실행 결과 보고는 `reportedByClient: true` 신뢰 마커와 함께 후속 기록으로 붙는다 — 클라이언트 자기보고를 서버 트랜잭션 기록으로 위장하지 않는다(H-2). 보고 없이 끝난 항목은 감사 조회에서 "결과 미확인"으로 구분 표시된다.
  - **취소·멱등의 로컬 예외**(H-3): 사용자 작업 트리는 폐기 대상이 아니므로 "취소는 파괴적이지 않다"가 성립하지 않는다 — **로컬 평면 런의 취소는 항상 확인 다이얼로그를 요구하고**(UX `[SUPERSEDES]` — 코딩 세션), 취소는 다음 도구 경계에서 멈추되 이미 변경된 파일은 되돌리지 않는다(되돌림은 사용자의 VCS 소관). 로컬 도구는 `sideEffect: final`로 분류되어 자동 재실행 대상에서 제외된다(AD-18 2단 기록 규칙 준용).
  - **도구 유효 집합**(H-11): 로컬 평면 런의 베이스라인은 `readonly + draft`의 부분집합으로 폐쇄되고, `execution: local` 도구는 **`RUN.toolGrant`**(세션 시작 시 사용자가 부여, 감사 필수)로만 유효 집합에 든다 — 발원별 베이스라인 설정값으로 넓히는 경로는 없다.
  - **예산**(H-12): 코딩 세션 런 연쇄는 대화형 클래스를 무제한 점유할 수 없다 — **사용자당 동시 대화형 런 상한**(설정값)과 세션 클래스 총 점유 상한이 적용되고, 예산 취득 실패는 런을 `대기`로 두고 UI에 대기 사유를 노출한다(AD-3).
  - **스킬 로드 제약**(M-6): 로컬 평면 런에서는 **초안·미승인 스킬을 로드할 수 없다** — 미검토 임포트 팩이 본인 기기의 셸을 얻는 경로를 막는다(승인 스냅샷 스킬만).
  - **[DEVIATION — PRD §4.9]** 로컬 도구는 데스크톱 셸 접속에서만 유효하다 — 브라우저 접속 시 세션은 열리되 로컬 도구가 유효 집합에서 빠져(대화·조회만) FR-26의 "필수 경로"가 브라우저에서는 닫힌다(M-5). 재방문 조건: 브라우저 사용자 비중이 유의하거나 데스크톱 미설치가 도입 장벽이 되면 서버 측 워크스페이스 실행(v2 Deferred)을 앞당긴다. PRD 갱신 제안 대상.

### AD-22 — 자동화 규칙 = 런 트리거 [2026-08-17 신설]

- **Binds:** FR-34, AD-5, AD-6, AD-12, AD-18
- **Prevents:** 트리거-조건-액션 엔진이 런 커널 밖의 제2 실행 경로가 되는 것 / 자동화가 게이트·귀속·감사를 우회하는 것
- **Rule:** 자동화 규칙(`RULE`)은 work-graph 소유 엔티티이고, **실행은 언제나 런이다** — 규칙 엔진은 트리거 매칭·조건 평가까지만 하고, 액션 수행은 orchestration에 런을 시작시킨다. 구성 요소는 폐쇄 어휘다: **트리거** = 열거된 도메인 이벤트 목록(contracts union — 임의 이벤트 구독 금지), **조건** = VerifyRule 어휘 재사용(결정적 평가만 — LLM 판정 금지), **액션** = 등록된 도구 이름(AD-20). 액션 도구는 일반 게이트(AD-6)를 그대로 지난다 — 우회 불가 액션은 자동화 규칙으로도 자동 확정되지 않고 승인 대기로 전이한다(FR-34 결과의 구조적 보장). AI 초안 생성(자연어 → 규칙 초안)은 일반 런이며 활성화는 사람이 한다.
  - **런 생성 경로 단일화**(C-5): `startRun`은 하나이고 규칙 발 런도 그 진입점을 쓴다 — 스킬 없는 액션은 `kind: step`의 **결정적 호출 변형**(LLM 호출 없이 선언된 도구 1개를 실행)이며, 핀 집합이 빈 대신 **`ruleSnapshotHash`**(규칙 정의의 content hash)가 감사의 재구성 근거가 된다(NFR-5 — "어느 규칙 어느 판이 이 액션을 했나"). 스킬을 지정한 규칙은 일반 핀 규칙을 그대로 따른다.
  - **루프 방지의 실물**(C-4): 도메인 이벤트 envelope에 **`causation`(원인 런 ID·규칙 ID·automationDepth) 필드를 필수**로 둔다 — 규칙 매칭은 이 필드를 읽어 (a) 같은 규칙의 재트리거를 차단하고 (b) `automationDepth`가 설정 상한(기본 3)을 넘으면 트리거하지 않는다. 팬아웃 하위 런도 `causation`을 승계해 규칙 origin이 절단되지 않는다. 규칙 런의 ID는 **`derive(ruleId, 트리거 이벤트 ID)`**로 결정적 파생이라 같은 이벤트가 두 번 도착해도 런이 2개 생기지 않는다(멱등). 규칙당 실행 빈도 상한도 설정값으로 존재한다.
  - **귀속과 권한**(C-6): 규칙 발 런의 개시 사용자는 규칙을 활성화한 관리자이되, **게이트 평가에 쓰이는 권한은 `활성화 관리자 ∩ 트리거 주체`의 교집합**이다 — 관리자 권한으로 아무나 트리거를 당길 수 있는 confused-deputy를 막는다. 트리거를 일으킨 사람은 `triggerActor`로 감사에 필수 기록된다. **규칙의 생성·수정·활성화·비활성화는 감사 대상**이다(AD-7 기록 목록에 편입 — ACTIVITY는 이슈 스코프라 담지 못한다).
  - **FR-37 '자동' 관여의 개시**(H-5): AI 관여 매트릭스의 `자동` 수준도 런 개시 경로다(`RUN.trigger = involvement`) — 개시 사용자는 **해당 워크 아이템의 담당자**(없으면 프로젝트 기본 승인자)이고, 관여 정책 평가는 각 개시 지점이 아니라 **`startRun` 진입 검사 한 곳**에서 수행한다. 관여 키(`involvementKey`)는 기동 시 카탈로그 대조 대상이다(미등록 키는 기동 거부 — AD-6 패턴 준용).

### AD-23 — 백그라운드 런의 사람 입력 대기 [2026-08-17 신설]

- **Binds:** FR-27, FR-17, AD-6, AD-18, AD-19
- **Prevents:** 스킬 실행 중 질문이 필요한 워크플로우가 interactive 스텝으로 강제되어 보드를 차단하거나, 질문 표현 수단이 없어 스킬이 가정으로 내달리는 것
- **Rule:** 백그라운드 런의 사람 입력은 `input` 프리미티브(AD-19)로 선언한다. 표현은 **APPROVAL_REQUEST `kind = 질문`**이다 — 승인 레일(노티 전환·상단 고정·런 `승인 대기` 전이·워커 비점유·취소 시 `void`)을 그대로 재사용하고 새 대기 메커니즘을 만들지 않는다. approval과의 구분: input은 **게이트를 타지 않는다**(확정이 아니라 정보 수집 — actionType 없음), 응답은 선언된 `schema`에 맞는 구조화 응답이며 다음 스텝 입력으로 주입된다.
  - **응답의 정본과 재시도**(C-7): 응답은 **RUN_STEP의 산출물로 확정**되고(소유는 orchestration), APPROVAL_REQUEST는 수집 창구일 뿐이다. 스텝 재시도 시 **기존 응답을 재주입하며 재질문하지 않는다**(AD-18 파생 규칙 표의 "사람 응답" 행) — 승인 요청 멱등 키(런+스텝 ID)와 응답 정본이 서로 다른 층에 있으므로 영구 `승인 대기` 데드락도, 정본 미정도 생기지 않는다. 스키마 검증 실패 응답은 저장되지 않고 같은 요청이 `reopened` 상태로 남는다(L-4).
  - **팬아웃 금지의 집행**(C-8): `input` 스텝은 팬아웃 하위 워크플로우에 포함될 수 없고(승격 반려 사유 — approval과 동일), 이 정적 불변식은 **런 시작 시 전개(inline expansion) 후에도 재평가**된다 — 전개로 팬아웃 안에 들어온 input은 런 시작을 거부한다.
  - **잡 회계**(H-4): `input`은 `approval`과 마찬가지로 **잡을 갖지 않는 대기 지점**이다(AD-5의 잡 보유 스텝 열거는 `kind: step`·팬아웃 하위 런 스텝·`verify` 3종 그대로).
  - **표기와 만료**: 런 상태 `승인 대기`의 의미는 "**사람 응답 대기**(승인 또는 질문)"로 포괄한다 — 상태 공간 6종은 불변이되 UX 칩은 `awaiting-approval`과 `awaiting-input` 두 변형을 갖는다(M-2 — UX `[SUPERSEDES]`, 라벨 분기가 아니라 별도 변형이다). `prompt`는 사람 대면 문면이므로 **보간 소스를 폐쇄 목록(params·직전 스텝 output)으로 제한**하고(M-1), SPA는 question-request-card로 별도 렌더한다. 미해소 질문·승인은 만료 기한(설정값 기본 14일) 경과 시 `void(expired)`로 전이하고 런은 `terminalReason=expired`로 종결한다(M-7). 사용자는 응답을 거부할 수 있고 이는 런 취소로 표현된다(L-6). 질문 응답은 감사에 남되 개인 문서를 인용한 응답은 companion §2의 개인 정보 보호 절차를 준용한다(L-5).

## Consistency Conventions

| Concern | Convention |
| --- | --- |
| 네이밍 | DB `snake_case` / TS `camelCase`·타입 `PascalCase` / 모듈·파일 `kebab-case` / 워크 아이템 표시 ID `WGL-<n>` — work-graph가 WORK_ITEM 최초 INSERT 시(초안 포함) 팀 전역 단조 시퀀스로 채번, 결번 허용·재사용 금지, **런·스텝 재실행은 신규 채번이 아니라 스텝 ID 기준 기존 초안 대체(upsert)** / 도메인 이벤트 `<entity>.<past_tense>` (예: `run.state_changed`) / 도구 이름 `snake_case` 동사구 / MCP 리소스 URI `waggle://<type>/<ulid>` |
| 계약·데이터 | DTO·이벤트·에러·`ToolSpec`·`SkillManifest`의 zod 스키마는 `packages/contracts` 단일 출처(서버는 nestjs-zod 파이프, 클라이언트는 동일 스키마로 파싱). PK는 ULID. 시각은 ISO-8601 UTC 저장, 표시 기본 TZ `Asia/Seoul`. 에러 응답은 RFC 9457 problem+json. SSE 이벤트 envelope `{ id(커서), type, payload }`. 목록 API는 커서 기반 페이지네이션(오프셋 금지). 이벤트 payload 스키마는 additive-only + `v` 필드, 리플레이 파싱은 관용 모드(미지 필드 통과). zod가 출처이고 Prisma 스키마는 수동 정합(생성기 파생 금지). 모듈 경계를 넘는 FK 제약 금지 — ULID soft reference + 소유 모듈 query port로 존재 검증 |
| 상태·횡단 | 변이는 REST 엔드포인트 → 서비스 포트 경유만. 에이전트 개시 변이는 예외 없이 게이트(AD-6). 로깅은 pino 구조화 JSON + `requestId`/`runId`/`stepId` 상관관계. 설정은 env 변수로 주입하고 부팅 시 zod로 검증(실패 시 기동 거부). 원격측정은 OTel 계열 동일 릴리스 트레인 동기화 — 코어 안정 2.x + 실험 0.2xx(DEPENDENCIES.md 교훈) |
| UI·언어 | 마이크로카피 한국어 기본, 식별자·코드 영어(UX 계약). UI 시스템은 shadcn/ui + Tailwind 토큰 상속 — 시각 계약은 UX DESIGN.md가 단일 참조 |
| 동시성 (NFR-3) | 변이 가능 엔티티(워크 아이템·초안 문서 등)는 버전 컬럼 낙관적 잠금 — 충돌 시 409 problem+json + 클라이언트 재동기화. 다중 문장 변이는 트랜잭션 필수. 잡 소비는 pg-boss(SKIP LOCKED). 문서·스킬 승인은 문서 단위 직렬화. 런 상태 전이는 **런 트리 루트 단위** 직렬화(하위 런 N개가 부모 행을 갱신하는 합류 경합을 막으려면 루트 단위여야 한다) |
| 검색 | 통합 검색(`/`)은 모듈별 query port의 Postgres FTS 결과를 api 검색 컴포지션이 병합 — 전용 검색 인프라(Elasticsearch 등) v1 도입 금지 |
| 테스트 | 단위·통합 Vitest, E2E Playwright. 게이트(AD-6)·계약(FR-2)·감사(AD-7)·런 재개/취소(AD-18) 불변식은 회귀 테스트 필수 대상 |
| 의존성 | 시맨틱 버전 고정 정책 + 공급망 이력 회피(claude-code-im DEPENDENCIES.md 교훈 승계, axios 오염 버전 등). 잠금 파일 필수, 신규 의존성은 리뷰 대상 |

## Stack

*2026-08-15 웹·npm 레지스트리 검증 완료. 코드 생성 후에는 코드가 소유한다.*

| Name | Version |
| --- | --- |
| Node.js | 24 (Active LTS) |
| TypeScript | 7.0.x(typecheck) + 6.x(emit — NestJS 빌드 파이프라인; 7.1 프로그래매틱 API 출시 시 단일화) |
| pnpm (모노레포 워크스페이스) | 11.x |
| NestJS (Fastify 5 어댑터) | 11.2.x |
| Prisma | 7.9.x |
| PostgreSQL | 18 |
| pg-boss | 12.27.x |
| openai (npm, vLLM 연동) | 7.4.x |
| @modelcontextprotocol/server | 2.0.x (스펙 2026-07-28) |
| Keycloak | 26.7.x |
| React | 19.2.x |
| Vite | 7.x (electron-vite 5 peer 호환 상한 — Vite 8은 electron-vite 6 안정화 시 승격) |
| Tailwind CSS | 4.3.x |
| shadcn/ui | CLI 최신 (소스 복사 모델, 버전 고정 없음) |
| zod / nestjs-zod | 4.4.x / 5.5.x |
| pino | 10.3.x |
| Electron | 43.x |
| electron-vite / electron-builder | 5.0.x / 26.15.x |
| Vitest / Playwright | 4.1.x / 1.62.x |
| OpenTelemetry JS SDK | 코어 안정 2.x + 실험 0.2xx (동일 릴리스 트레인) |
| Python (샌드박스 런타임) | 3.13 |
| Caddy (reverse-proxy) | 2.x |
| vLLM (소비 대상, 인프라팀 소유) | 0.27.x |

## Structural Seed

### 워크플로우 런 — 실행 형태

```mermaid
graph TD
  T[보드 버튼 · 의식 · 채팅 입력] --> R{{RUN — 개시 사용자 · 핀된 스킬 스냅샷 · 스텝 트리}}
  R --> S1[step: 컨텍스트 수집<br/>persona=analyst · readonly 도구]
  S1 --> S2[fanout: 역할별 하위 런]
  S2 --> F1[sub-run: backend]
  S2 --> F2[sub-run: frontend]
  S2 --> F3[sub-run: qa]
  F1 --> J[합류]
  F2 --> J
  F3 --> J
  J --> S3[verify: 근거·스키마 검사<br/>통과 · 재시도 · 중단]
  S3 --> S4[approval: 게이트 ask<br/>런 = 승인 대기]
  S4 -->|승인| S5["확정 액션 — 같은 런의 속행<br/>(등록 도구 · sideEffect: final)"]
  S4 -->|반려| X["런 종결: 취소 / terminalReason=rejected<br/>초안 보존 · 재시도 버튼 없음"]
```

`kind: step`·하위 런 스텝·`verify`가 `worker`의 잡 슬롯을 하나씩 쓴다(`mode: interactive` 스텝은 `api`에서 스트리밍). `승인 대기`·팬아웃 합류 대기·예산 대기 구간에는 실행 중인 잡이 없다 — 워커는 비어 있고 런만 남는다(NFR-2).

### 배포 토폴로지

```mermaid
graph TB
  subgraph net [사내망]
    subgraph clients [클라이언트]
      EL[Electron 앱<br/>SPA + preload 브리지]
      BR[브라우저 SPA<br/>태블릿 열람 포함]
      AI[개인 AI 도구<br/>Claude Code · Cursor]
    end
    subgraph host [온프렘 리눅스 호스트 — Docker Compose]
      PX[Caddy — TLS 종단·유일 노출면]
      API[api — NestJS<br/>REST + SSE + MCP 마운트]
      WK[worker<br/>pg-boss 소비 · 런 스텝 실행]
      PG[(PostgreSQL 18)]
      KC[Keycloak<br/>OAuth 2.1 AS]
      SB[sandbox-runner<br/>일회용 Python 컨테이너]
      FS[/파일 볼륨: 첨부·런 산출물/]
    end
    VL[사내 vLLM 클러스터<br/>OpenAI 호환 API]
  end
  EL --> PX
  BR --> PX
  AI -->|MCP Streamable HTTP + OAuth| PX
  PX --> API
  PX --> KC
  API --> PG
  API --> KC
  API --> FS
  WK --> PG
  WK --> SB
  WK --> FS
  API -->|LlmGateway| VL
  WK -->|LlmGateway| VL
```

### 소스 트리

```text
waggle/
  apps/
    server/            # NestJS 모듈러 모놀리스
      src/entry/       # api.ts · worker.ts (동일 이미지 2 진입점)
      src/modules/     # identity/ safety/ jobs/ notify/ llm-gateway/
                       # orchestration/ skills/ agent-runtime/
                       # context-hub/ work-graph/ calendar/ workspace/
                       # mcp-server/ sandbox/
      src/seed-skills/ # 시드 스킬 문서 (마이그레이션이 승인 적재 — AD-17)
    desktop/           # Electron 셸: main + preload 타입드 브리지 + 로컬 도구 브로커(AD-21)
    bridge/            # Claude Desktop용 로컬 MCP 브리지(stdio) — 인증·프록시만(AD-9)
  packages/
    contracts/         # zod 단일 출처: DTO·이벤트·에러·ToolSpec·SkillManifest
    ui/                # React SPA (브라우저·Electron renderer 공용)
  infra/
    compose/           # docker-compose.yml + Caddy·Keycloak·DB 설정
```

### 핵심 엔티티 (이름·관계만)

```mermaid
erDiagram
  USER ||--o{ WORK_ITEM : assigned
  WORK_ITEM ||--o{ WORK_ITEM : parent_of
  SPRINT ||--o{ WORK_ITEM : contains
  WORK_ITEM ||--o| BUNDLE : has
  BUNDLE ||--o{ BUNDLE_ITEM : contains
  DOC ||--o{ DOC_VERSION : snapshots
  DOC_VERSION ||--o{ BUNDLE_ITEM : provenance
  WORK_ITEM }o--o{ CALENDAR_EVENT : linked
  USER ||--o{ CHAT_SESSION : owns
  USER ||--o{ RUN : initiated
  RUN ||--o{ RUN_PINNED_SKILL : pins
  DOC_VERSION ||--o{ RUN_PINNED_SKILL : snapshot
  RUN ||--o{ RUN_STEP : contains
  RUN ||--o{ RUN : sub_run
  RUN_STEP ||--o{ RUN_STEP_ATTEMPT : history
  RUN_STEP ||--o| JOB : executed_by
  RUN ||--o{ NOTIFICATION : notifies
  APPROVAL_REQUEST ||--o{ NOTIFICATION : notifies
  RUN_STEP ||--o{ AUDIT_EVENT : recorded
  APPROVAL_REQUEST ||--o{ AUDIT_EVENT : recorded
  DOC ||--o{ APPROVAL_REQUEST : promotion
  PROJECT ||--o{ WORK_ITEM : scopes
  PROJECT ||--o{ DOC : scopes
  WORK_ITEM ||--o{ SESSION_MAPPING : sessions
  WORK_ITEM ||--o{ ACTIVITY : history
  PROJECT ||--o{ RULE : automates
  RULE ||--o{ RUN : triggers
```

`DOC.kind = doc | skill`, `DOC.visibility = team | personal(owner)`. `RUN.origin`은 폴리모픽 참조(워크 아이템 | 채팅 세션 | 의식 | 상위 런 | 자동화 규칙 — AD-22), `RUN.state`는 6종 + `terminalReason`, `RUN.kind = personal | team`(가림 판정 키 — AD-18). `RUN_STEP.kind = step | fanout | verify | approval | input`(AD-23)이고 `RUN_STEP.mode = interactive | background`. `APPROVAL_REQUEST.kind = 승격 | 게이트 액션 | 질문(AD-23) | 전이 제안(v1.x)`, 상태에 `void` 포함. `WORK_ITEM.kind = epic | story | task`. `CHAT_SESSION.kind = chat | coding`(AD-21). `SESSION_MAPPING.sessionRef`는 **판별 유니온**이다(H-8·L-7): `byo`(MCP 세션 — 서버가 발급한 ID만 유효, 클라이언트 자칭 ID 금지) | `embedded`(CHAT_SESSION 참조 — 코딩 세션의 런 연쇄 전체가 이 하나에 매달린다). 메타데이터만 저장한다(대화 내용 금지 — PRD §8). `MCP_SESSION`(identity 소유 — 연결·구독 집계)과 `SESSION_MAPPING`(work-graph 소유 — 작업 귀속)은 다른 엔티티다. 신규 교차 모듈 관계는 전부 ULID soft reference다(FK 금지 — 컨벤션, L-1). Jira 패리티 확장 엔티티(v1.x — SAVED_FILTER·WORKFLOW_SCHEME·CUSTOM_FIELD·SCREEN_SCHEME·BOARD_CONFIG·RELEASE·COMPONENT·WATCH·VOTE·INVOLVEMENT_POLICY·PERMISSION_SCHEME)는 전부 work-graph 소유이고 **`NOTIFICATION_SCHEME`만 notify 소유**다(라우팅 규칙 계층이므로 — H-10). 이들은 상세 스키마는 해당 에픽 소관이다 — 다이어그램에는 그리지 않는다(이름·소유만 계약).

**엔티티 소유**(AD-1 메타 규칙): work-graph(WORK_ITEM·SPRINT·PROJECT·**SESSION_MAPPING·ACTIVITY·RULE**·패리티 확장 엔티티 군) / context-hub(DOC·DOC_VERSION·BUNDLE·BUNDLE_ITEM — 스킬 문서 포함) / calendar(CALENDAR_EVENT) / workspace(CHAT_SESSION — `coding` 포함) / **orchestration(RUN·RUN_STEP·RUN_STEP_ATTEMPT·RUN_PINNED_SKILL)** / jobs(JOB) / notify(NOTIFICATION) / safety(APPROVAL_REQUEST·AUDIT_EVENT·정책 카탈로그) / identity(USER·MCP_SESSION). `skills`·`agent-runtime`·`llm-gateway`는 **엔티티를 소유하지 않는 순수 기능 모듈**이다(해석·루프·게이트웨이) — 상태는 런이 들고 있다.

## Capability → Architecture Map

| Capability | Lives in | Governed by |
| --- | --- | --- |
| FR-1·2·5 문서 저장소·계약·승격 | context-hub | AD-6, AD-7, AD-8 |
| FR-3 MCP 컨텍스트 서버 | mcp-server | AD-9, AD-12, NFR-7 |
| FR-4 컨텍스트 번들 | context-hub | AD-8, AD-14 |
| FR-6 워크 아이템·스프린트 | work-graph | AD-1, 컨벤션(동시성·검색) |
| FR-7·8 AI 분해·추정 | work-graph(개시) + orchestration(실행) | AD-18, AD-19, AD-17, AD-14 |
| FR-9·10 DoD·전이 제안 (v1.x) | work-graph + orchestration(verify 스텝) | AD-19, AD-6, Deferred |
| FR-11·12 캘린더·회의 연동 | calendar | AD-1, AD-16 |
| FR-13..15 파티모드 — 런타임은 v1(팬아웃+합류), UI·전사는 v1.x | orchestration + 의식 화면(슬롯) | AD-19, AD-18, Deferred |
| 스킬 시스템 — 저장·승격 | context-hub | AD-17, AD-8, AD-6 |
| 스킬 시스템 — 해석·인덱스·컴파일 | skills | AD-17, AD-20 |
| 스킬 팩 임포트 (admin 표면) | context-hub (임포트 어댑터를 흡수 — 별도 모듈 아님) | AD-17, AD-8, companion §6 |
| 워크플로우 실행 — 런 트리·재개·취소 | orchestration | AD-18, AD-19 |
| 도구 레지스트리·에이전트 루프 | agent-runtime | AD-4, AD-20 |
| FR-16 잡 실행 레일 — 사용자 표면(목록·취소·재시도) | orchestration | AD-18 |
| 잡 큐 인프라 (비가시 — REST 표면 없음) | jobs | AD-2, AD-5 |
| FR-17 노티 수신함 | notify | AD-11 |
| FR-18 워크스페이스 채팅 | workspace(개시) + orchestration(`kind: personal` 런) | AD-3, AD-4, AD-18 |
| FR-19 코드인터프리터 | workspace + sandbox + orchestration | AD-13, AD-19 |
| FR-20·21 P2P 메시·프레즌스 (v1.x) | 신규 mesh 모듈 (슬롯) | AD-8 수용 전제, Deferred |
| FR-22 권한 게이트 | safety | AD-6, AD-20 |
| FR-23 감사 로그 | safety | AD-7 |
| FR-24 팀 문서 자연어 질의 | context-hub (절 색인 + 질의) + llm-gateway | AD-8, AD-9, AD-14, AD-3 |
| FR-25 프로젝트·팀 구성 | work-graph (`PROJECT` 소유) | AD-1 |
| FR-26 내장 코딩 에이전트 세션 (v1.x 랭크 2 — 필수) | workspace(개시, `CHAT_SESSION.kind=coding`) + orchestration(`kind: personal` 런) + desktop(로컬 도구 브로커) | AD-21, AD-4, AD-13.1, AD-10, AD-20 |
| FR-27 스킬 기반 문서 생산 (v1.x 랭크 1) | context-hub(개시·산출 초안) + orchestration + skills | AD-17, AD-18, AD-19, AD-23 |
| FR-28 스킬 등록·팩 임포트 (v1.x 랭크 1) | context-hub(등록 레일) + skill-import(admin 표면 — companion §6) | AD-17, AD-8, AD-6, Open 5(라이선스) |
| FR-29 구조화 질의·저장 필터 (v1.x) | work-graph (`SAVED_FILTER`) | AD-1, 컨벤션(검색) |
| FR-30 워크플로 커스터마이징 (v1.x) | work-graph (`WORKFLOW_SCHEME`) | AD-6(전이 후처리 게이트), AD-7 |
| FR-31 이슈 모델 확장 (v1.x) | work-graph (`CUSTOM_FIELD`·`SCREEN_SCHEME`·`WATCH`·`VOTE`·`ACTIVITY`) | AD-7(ACTIVITY 경계), AD-1 |
| FR-32 보드 고도화 (v1.x) | work-graph (`BOARD_CONFIG`) | AD-1 |
| FR-33 리포트 (v1.x) | work-graph(집계 query port) — 회고 파티(FR-15)와 동일 출처 | AD-1, §8 프라이버시(개인 미집계) |
| FR-34 자동화 규칙 (v1.x) | work-graph(`RULE`) + orchestration(실행) | AD-22, AD-6, AD-12 |
| FR-35 릴리스·컴포넌트·로드맵 (v1.x) | work-graph (`RELEASE`·`COMPONENT`) | AD-1 |
| FR-36 권한·알림 스킴 (v1.x) | work-graph(권한 스킴 — FR-25 확장) + notify(알림 스킴 = 라우팅 규칙 계층) | AD-12, AD-11 |
| FR-37 이슈별 AI 관여 매트릭스 (v1.x) | work-graph(`INVOLVEMENT_POLICY`) + 각 개시 지점(평가) | AD-6(게이트 대체·완화 불가 경계) |
| FR-38 자연어 프로젝트·세션 접근 (v1.x 랭크 3) | mcp-server(행동 도구) + work-graph(`SESSION_MAPPING`) + bridge(Desktop 경유) | AD-9, AD-12, AD-20 |
| NFR-1 데이터 주권 | llm-gateway + infra | AD-3, AD-15 |
| NFR-2 백그라운드 무간섭 | 프로세스 분리 + 논블로킹 런 | AD-2, AD-5, AD-18 |
| NFR-3 동시성 안전 | 전 변이 경로 + 런 직렬화 | 컨벤션(동시성), AD-18 |
| NFR-4 저하 동작 | 클라이언트 캐시 + 게이트 fail 규칙 + MCP 저하 경로 | AD-10, AD-6, AD-9 |
| NFR-5 감사 가능성 | safety (런·스텝·스냅샷 해시 추적) | AD-7, AD-18 |
| NFR-6 확장 가능 통합 | mcp-server 어댑터 원칙 | AD-9 |
| NFR-7 컨텍스트 조회 성능 | context-hub + mcp-server | AD-9 |
| §8 비용 — 팀 사용량 가시화 | llm-gateway 계측 + 관리 서피스 | AD-3, AD-19(팬아웃 상한) |
| §10 성공 지표 계측 | 도메인 이벤트·감사 로그 파생 집계 | AD-7, Deferred(지표 대시보드) |

## Deferred

*결정을 의도적으로 아래로 미룬 항목 — 각각 미룰 수 있는 이유와 재방문 조건.*

- **파티모드 UI·전사 포맷**(FR-13..15, v1.x): 런타임 능력(팬아웃·합류·검증)은 AD-19로 v1에 있다 — 남은 것은 의식 화면·발언 주체 표기·전사 첨부이고, FR-7 분해 품질 검증 후 착수. 제약: 새 실행 메커니즘을 만들지 않는다(프리미티브 재사용).
- **워크플로우 작성 UI**(스킬 편집기·스텝 시각화): MVP는 문서 편집기 + frontmatter 직접 편집으로 성립. 스킬 승격 빈도가 오르면 착수 — 제약: 편집기는 `SkillManifest` 검증의 클라이언트일 뿐 별도 저장 경로를 만들지 않는다.
- **동적 제어 구조**(조건 분기·가변 반복): AD-19가 정적 경계로 고정 — 실제로 막히는 워크플로우가 나오면 프리미티브 추가로 재논의(임의 코드 실행은 영구 비목표).
- **팀 정의 출력 스키마**: `output.schema`는 v1에서 contracts의 배포된 스키마 이름만 참조한다 — 생략하면 자유 서술(`FreeformOutput`)이다. 팀이 코드 배포 없이 새 산출 형태를 정의하려면 `params`와 동형의 닫힌 DSL이 필요하고, 스킬 작성 빈도가 오른 뒤 착수한다.
- **CRDT 라이브러리·전송 계층·hybrid 전환 정책** (FR-20, v1.x 메시 에픽): AD-8이 배포를 불변 스냅샷 복제로 고정했으므로 MVP는 CRDT 없이 성립. 제약: 스냅샷 모델·Markdown 콘텐츠 유지. 기본 후보 Yjs 13.6(2026 생태계 기본값), Automerge 3 대안.
- **프레즌스 전송(가십 vs 서버 릴레이)** (FR-21, v1.x): SSE 단일 스트림(AD-11)의 WebSocket 재평가와 함께. 제약: opt-out(§8 프라이버시)은 어떤 구현에서도 유지.
- **DoD 근거 수집기 종류**(FR-9, v1.x)와 **git/CI MCP 어댑터**(FR-10, v1.x): NFR-6(MCP 경유)이 제약. 검증 로직 자체는 AD-19 verify 스텝에 앉는다.
- **외부 캘린더 연동**(FR-11 선택): MCP 단방향 조회부터 — 도입 시점은 파일럿 후.
- **로컬 브리지 배포 형태**(FR-38): `apps/bridge`의 전달 수단 — Desktop Extension(.mcpb) 원클릭이 유력 후보, 대안은 npx·설치 스크립트. 인증 플로우(브리지의 토큰 취득 UX)와 함께 FR-38 에픽에서 확정·웹 재검증. 제약 3종을 반드시 함께 결정한다(H-9): **토큰 보관**(OS 키체인 등 — 평문 파일 금지), **기기 결속**(토큰이 다른 기기로 복사돼도 무효), **브리지 식별**(서버가 브리지 경유 요청을 식별해 audience 검증을 유지). 결정 전까지 **브리지 경유는 읽기 전용**이며, 브리지는 인증·프록시만 수행하고 자동 업데이트 채널이 필요하다.
- **Jira 패리티 엔티티 상세 스키마**(FR-29~36): 소유(work-graph)·이름·게이트 접합(AD-22·AD-6)만 스파인이 고정 — 필드·상태 머신·마이그레이션은 패리티 매트릭스(PRD §11.10)와 해당 에픽 소관. 제약: 커스텀 이슈 타입은 3계층 워크 그래프를 바꾸지 않는다(PRD FR-31), 리포트 집계는 개인별 미집계(§8).
- **코딩 세션의 원격 실행 대안**(FR-26, v2): AD-21은 로컬 브로커 전용 — 브라우저 사용자·미설치 기기를 위한 서버 측 워크스페이스 실행은 sandbox-runner 확장으로 재검토.
- **임베딩 기반 번들 랭킹** (v2): AD-14의 부적합률 데이터가 판단 근거. vLLM `/v1/embeddings`가 후보 경로.
- **LiteLLM 등 LLM 프록시**: 다중 클러스터·팀별 쿼터 필요가 생길 때 — AD-3 구조상 무변경 삽입 가능.
- **k8s·다중 호스트**: 단일 호스트 용량 한계 도달 시(AD-15).
- **Sprint Compaction(압축 5계층 이식)** (v2): PRD MoSCoW 승계. Org Skill Registry는 **AD-17로 전진 흡수**됨 — 스킬이 문서 레일을 타므로 MCP 배포·승인·버저닝이 추가 설계 없이 성립.
- **모델 컨텍스트 압축 전략 고도화**: MVP는 agent-runtime의 기본 압축(예산 초과 시 오래된 도구 결과 접기)만 — 스텝 경계가 자연스러운 압축 지점이므로 다단계 런은 이미 이득을 본다. 압축 5계층 전체 이식은 v2.
- **지표 대시보드**(SM-1~5·카운터 SM-C1~C3): 계측은 도메인 이벤트·감사 로그의 파생 집계로만(별도 트래킹 SDK 금지) — 대시보드 표면·목표치 보정은 파일럿 에픽.
- **데이터 보존·수명주기**: MVP는 전량 보존이 기본(감사 로그는 append-only 무기한). 즉시 규칙 하나: SSE 아웃박스는 리플레이 윈도(7일) 경과분 프루닝 가능. 런 산출물·노티·채팅 세션·백업 세대수의 보존 정책은 운영 에픽에서 결정 — 디스크 증식 감시는 운영 알림 대상.
- **관측성 백엔드·운영 알림**: MVP는 pino 구조화 로그 + OTel 계측 코드까지만 — OTLP 수출 대상과 운영자 알림 채널(런 실패·fail-closed 발동·백업 실패)은 운영 에픽에서 결정.

**Open items** (스파인이 답을 소유하지 않는 질문):

1. **사내 vLLM의 모델·컨텍스트 길이·동시 용량** (PRD §11.5 승계) — 팬아웃 폭 상한(AD-19 기본 8)·first-token 목표(가설 p95 5초)·NFR-2 목표치의 실제 상한을 결정한다. **MVP 파일럿 전 인프라팀 확인 필수.**
2. **MCP 프로토콜 리비전 협상** — @modelcontextprotocol/server 2.0은 기본값으로 이전 리비전(2025-11-25) 클라이언트(현행 Claude Code·Cursor)를 동시 서빙한다(웹 검증): 파일럿 게이트의 검증 대상은 리비전 협상 설정과 실클라이언트 연결이며, v1 SDK 폴백은 불요 예상.
3. **스캐폴딩 시점 조합 검증** — TS 7.0(typecheck)+6.x(emit) 이중 툴체인은 확정. 같은 성격의 확인 대상: nestjs-zod 5.5↔zod 4.4, Vitest 4.1↔Vite 7 피어 호환.
4. **제품 정식 명칭** (PRD §11.7) — 브랜드 레이어는 시맨틱 토큰으로 격리됨(UX), 아키텍처 영향 없음.
5. **BMad·gstack 스킬 자산의 라이선스·재배포 조건** — 제품 내장 시딩(AD-17) 전 검토 필수. 검토 결과에 따라 시딩 범위가 "포맷만 채택 + 자체 작성"으로 좁혀질 수 있다.
