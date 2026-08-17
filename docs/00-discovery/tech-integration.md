# Waggle × claude-code-im 기술 접목 방안

> 브레인스토밍 세션(2026-08-15)에서 확정된 팀 AI 통합 플랫폼 **Waggle**(작업 코드명)에
> 참고 저장소 `claude-code-im`(Claude Code v2.1.88 비공식 소스 추출본)의 기술을 접목하는 방안입니다.
> 근거 문서는 모두 `claude-code-im` 저장소 소속입니다 — `docs/explanation-architecture.md`,
> `docs/reference-tool-system.md`, `CLAUDE.md`.

## 0. 전제 — 무엇을 "접목"할 수 있는가

참고 저장소(`claude-code-im`)의 모든 코드 지적재산권은 **Anthropic에 있습니다** (교육·참고 목적 추출본).
따라서 접목은 세 가지 형태로만 가능합니다:

| 형태 | 내용 | 적용 대상 |
|---|---|---|
| **패턴 이식** | 아키텍처 결정·알고리즘 구조를 학습해 자체 구현 | 압축 5계층, 권한 파이프라인, 백그라운드 재시도 정책 등 |
| **공식 SDK 사용** | `@anthropic-ai/claude-agent-sdk`(공식 배포)를 제품 코드의 에이전트 런타임으로 채택 | 에이전트 루프, 도구 실행, 서브에이전트 전부 |
| **표준 채택** | MCP는 공개 표준 — 자체 서버/클라이언트를 자유롭게 구현 | 팀 컨텍스트 서버, 모든 외부 연동 |

즉, **이 저장소는 "정답지가 공개된 프로덕션 에이전트 시스템의 해부 교재"** 로 쓰고,
제품 코드는 공식 Agent SDK + MCP 표준 위에 새로 작성합니다.

## 1. 계층별 접목 맵

브레인스토밍 수렴 결과 Waggle은 4계층입니다. 각 계층이 이 저장소의 어느 서브시스템과 대응되는지:

### L1 — 팀 컨텍스트 계층 (문서 SoT + MCP 배포 + P2P 메시)

| Waggle 기능 | 저장소 대응물 | 접목 방식 |
|---|---|---|
| Team Context Server (팀 문서를 팀원 AI에 배포) | `src/entrypoints/mcp.ts` — CLI가 MCP **서버**로 동작하는 모드 | 패턴 이식: 팀 문서 저장소를 MCP 리소스/도구로 노출하는 서버를 자체 구현. 팀원은 Claude Code·Cursor 등 어떤 MCP 클라이언트로든 연결 |
| Story Context Bundle (스토리별 컨텍스트 패키징) | 슬래시 커맨드의 `prompt` 확장 + 스킬 시스템 (`SKILL.md` 로딩) | 스토리 번들을 "스킬 문서" 형태로 생성 — 팀원의 에이전트가 그대로 로드 가능한 포맷 |
| Sprint Compaction (조직 기억의 계층적 압축) | `src/query.ts`의 **압축 5계층** (tool-result budget → snip → microcompact → context collapse → auto-compact) | 패턴 이식: 싼 수단 먼저·요약은 최후. 최근 스프린트 원문 유지 → 오래된 것 개별 접기 → 분기 단위 요약. 서킷 브레이커(연속 실패 3회 중단)도 그대로 배울 것 |
| Org Skill Registry (사내 스킬 배포) | 커맨드 등록의 "2단 지연 로딩 + 사용자 스킬이 내장을 가림" 규칙 | 조직 스킬 저장소 → 개인 오버라이드 허용의 우선순위 체계로 이식 |
| P2P Context Mesh | 직접 대응물 없음 (신규 가치) | Yjs/Automerge 등 CRDT + libp2p로 자체 구축. 문서 승인 게이트(아래 L4)와 결합해 "merge된 문서만 메시에 배포" |
| 팀 문서 자연어 질의 (RAG, PRD FR-24) | 직접 대응물 없음 (신규) | 임베딩 인덱스 + 하이브리드 검색 자체 구축(사내 임베딩 모델). 번들 선별·유사 스토리 검색과 공통 계층 |

### L2 — 워크 그래프 계층 (보드 + 캘린더)

| Waggle 기능 | 저장소 대응물 | 접목 방식 |
|---|---|---|
| AI 에픽/스토리/태스크 분해 | BMad 스킬 생태계 (`bmad-create-epics-and-stories`, `bmad-prd` 등 — 이 저장소에 설치된 그대로) | 스킬 플로우를 보드 UI의 버튼 뒤에 내장. "역할별 설계 보조"는 역할 프로필을 스킬 인자로 주입 |
| Progress-from-Signals (커밋/PR/CI로 상태 자동 전이) | 도구 시스템의 `isConcurrencySafe` 병렬 실행 + MCP 클라이언트 | git/CI를 MCP 서버로 연결, 백그라운드 에이전트가 신호를 읽어 전이 "제안"(자동 확정 아님 — L4 승인 큐 경유) |
| 캘린더 연동·Capacity 계획 | MCP 클라이언트 계층 (`src/services/mcp/`) | Google/Outlook 캘린더 MCP 서버 연결. 신규 구현 부담 낮음 |

### L3 — 에이전트 계층 (파티모드 · 백그라운드 잡 · 코드인터프리터)

| Waggle 기능 | 저장소 대응물 | 접목 방식 |
|---|---|---|
| 파티모드 의식 (에픽 킥오프·플래닝 포커·회고) | `AgentTool` 서브에이전트 스폰 + `bmad-party-mode` 스킬 | 공식 SDK의 서브에이전트로 역할 페르소나 패널 구현. 파티 전사는 회의록으로 보드에 저장 |
| Background Job Rail | **headless 모드** (`claude -p` → `src/cli/print.ts`) — UI 모듈을 아예 로드하지 않는 경로 | 잡 워커 = 헤드리스 에이전트 프로세스. 큐에서 작업을 받아 실행 후 결과를 노티로. 시작 속도를 위한 동적 import 계층 패턴도 워커 콜드스타트에 이식 |
| 재시도·취소 정책 | `src/services/api/withRetry.ts` — **재시도가 async generator**(대기 상태를 UI에 yield), **529 과부하 시 백그라운드는 즉시 포기** / 3단 AbortController 트리(턴→형제 그룹→개별) | "다른 기능에 영향을 끼치지 않는 백그라운드"의 핵심 레시피. 포그라운드 우선·백그라운드 양보 정책을 잡 러너에 그대로 이식 |
| 코드인터프리터 (기획/PM용) | `BashTool` + 도구 실행 파이프라인 + 스트리밍 중 도구 즉시 실행(`StreamingToolExecutor`) | 공식 SDK 도구로 파이썬 샌드박스 실행기 구현. 결과 표/차트는 웹 UI로 렌더 |
| 내장 코딩 에이전트 세션 (PRD FR-26, Claude Code/Codex형) | **저장소 전체가 청사진** — query.ts 루프 + 도구 시스템(FileEdit/Bash 등) + 권한 파이프라인 + 세션 관리 | 사내 vLLM 위에 Claude Code형 바이브코딩 클라이언트를 자체 구현. 이 저장소가 "정답지 공개된 해부 교재"인 이유가 가장 직접적으로 발휘되는 지점 |
| 실시간 진행 UI (터미널 동반 CLI) | `src/ink/` 포크 — 순수 TS Yoga + **셀 버퍼 diff 렌더링** | FR-26 접점을 터미널형으로 선택할 경우의 참고 교재. 데스크탑 앱/IDE 확장 선택 시 보류 |

### L4 — 안전 계층 (권한 · 승인 큐 · 감사)

| Waggle 기능 | 저장소 대응물 | 접목 방식 |
|---|---|---|
| Approval Queue·에이전트 자율 한계 | `src/utils/permissions/permissions.ts`의 **단락 평가 파이프라인**: deny → ask → 도구별 체크 → **bypass 면역 단계** → 모드 allow → allow → 무의견은 ask | 가장 가치 있는 이식 대상. "어떤 자동화 모드로도 뚫을 수 없는 단계를 파이프라인 앞에 배치"가 팀 에이전트 신뢰의 근간. 문서 배포·상태 전이·외부 발신에 각각 적용 |
| 정책 강제 vs 가용성 | 원격 정책 fail-open 설계 (네트워크 장애가 사용자를 잠그지 않음) | 팀 정책 서버 다운 시의 동작을 의도적으로 결정(fail-open/closed)하고 문서화 — 트레이드오프를 명시하는 태도 자체를 이식 |
| 감사 로그 | `services/analytics/` — 의존성 0 이벤트 큐, PII 가드(팬텀 타입 캐스트 강제) | 모든 에이전트 액션의 감사 추적 설계에 참고 |

## 2. 이식 우선순위가 높은 패턴 Top 5

1. **권한 단락 파이프라인 + bypass 면역 단계** — Waggle의 신뢰 스토리 전체가 여기 달림
2. **압축 5계층 사슬** — 조직 지식이 무한 축적돼도 AI 컨텍스트는 유한하게 유지하는 유일한 해법
3. **headless 워커 + withRetry 백그라운드 정책** — "무간섭 백그라운드 실행 + 완료 노티" 요구사항의 직접 해답
4. **MCP 서버 모드** — 팀 컨텍스트를 "모든 팀원의 어떤 AI 도구에든" 꽂는 표준 배포면
5. **스킬/커맨드 지연 로딩 + 오버라이드 우선순위** — 조직 스킬 레지스트리의 골격

## 3. 권장 기술 스택 (제품 코드)

> **확정 제약**: LLM은 회사 제공 **vLLM**을 **OpenAI 호환 API**로 연동합니다.

- **에이전트 런타임**: **자체 구현 에이전트 루프** (OpenAI 호환 API 대상)
  - Claude Agent SDK는 Anthropic 모델 전용이므로 vLLM 환경에서는 부적합 — 이 제약 때문에 **이 저장소의 `query.ts` 루프 패턴이 곧 설계 청사진**이 됩니다: `while(true)` { 압축 → 스트리밍 호출 → 도구 실행 → 결과 주입 → tool_use 시 재귀 }
  - vLLM은 OpenAI 호환 tool calling(function calling)을 지원하므로 도구 시스템은 그대로 성립. 모델별 tool-call 파싱 편차는 게이트웨이(LiteLLM 등)로 흡수 가능
  - 팀원 개인의 바이브코딩 도구(Claude Code, Cursor 등)는 각자 그대로 쓰되, **플랫폼 자체의 AI 기능(보드 분해·파티모드·코드인터프리터·백그라운드 잡)은 전부 사내 vLLM 호출** — 사내 데이터가 외부로 나가지 않는 것이 오히려 보안 강점
- **컨텍스트 배포**: MCP TypeScript SDK로 Team Context Server 자체 구현 — MCP는 모델 중립 표준이라 vLLM 제약과 무관하게 유효
- **P2P 메시**: CRDT(Yjs 또는 Automerge) + libp2p, 중앙 릴레이 선택형(hybrid)
- **보드/웹 UI**: TypeScript + React (팀 공용 화면은 웹, 개발자 개인은 기존 에이전트 CLI 그대로)
- **잡 큐**: 헤드리스 에이전트 워커 + 경량 큐(초기엔 DB 큐로 충분)
- **주의**: 참고 저장소 `claude-code-im`의 `DEPENDENCIES.md` 교훈을 신규 프로젝트 의존성 정책에 반영 — axios `1.14.0` 고정(공급망 공격 오염 버전 회피) 등

## 4. 단계별 접목 로드맵

| 단계 | 범위 (MoSCoW) | 접목되는 저장소 패턴 |
|---|---|---|
| **MVP** | 팀 컨텍스트 서버 + 문서 질의(RAG) + 프로젝트 단위 + AI 보드 + 스토리 번들 + 백그라운드 잡/노티 + 비개발자 워크스페이스 + 캘린더 기본 | MCP 서버 모드, headless 워커, withRetry 정책, BMad 스킬 내장, 권한 파이프라인(기본형 + 우회 불가 3종의 bypass 면역 단계 — PRD FR-22가 MVP로 요구) |
| **2단계** | 파티모드 3의식 + 내장 코딩 에이전트 세션(FR-26) + P2P 메시 1단계(프레즌스+문서 복제) + 신호 기반 상태 전이 + DoD 검증 + 승인 큐 완성 | AgentTool 패턴, query.ts 루프+도구 시스템(코딩 에이전트), 승인 큐 고도화(정책 편집 UI), isConcurrencySafe 병렬 규칙 |
| **3단계** | 추정 메모리 + PR Court + 온보딩 오토파일럿 + 유휴 컴퓨트 풀 | 압축 5계층(조직 기억), 3단 AbortController(분산 취소) |
