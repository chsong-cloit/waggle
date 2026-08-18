# Waggle AI 코딩 환경 기획서

> 2026-08-18 작성. Hermes Agent + claude-code-im 실제 조사 기반.

## 0. 조사 출처

| 시스템 | 조사 방법 | 핵심 파일 |
|--------|----------|-----------|
| Hermes Agent | `hermes config` CLI 실행, `~/.hermes/config.yaml` 583줄 읽기, `toolsets.py` 분석, `coding_context.py` 분석, `hermes desktop` 실행 | `config.yaml`, `toolsets.py`, `coding_context.py` |
| claude-code-im | `server.mjs` 1182줄, `chat.js` 1431줄 전체 읽기, 모든 UI JS 파일 읽기 | `server.mjs`, `chat.js`, `settings.js`, `workspace.js` |

## 1. 목적

사내 vLLM 위에서 Claude Code / Codex 형 AI 코딩 환경을 제공. 외부 LLM API 경로가 없는 환경(NFR-1)에서 개발자에게 AI를 전달하는 유일한 경로.

## 2. 두 시스템 대조

### 2.1 아키텍처

| | Hermes Agent | claude-code-im | Waggle 채택 |
|-|--------------|----------------|-------------|
| 계층 | 단일 프로세스 (CLI/데스크톱/TUI) | 2계층: 두뇌(브라우저) + 손발(로컬 서버 127.0.0.1:8787) | 2계층: 두뇌(서버 NestJS) + 손발(로컬 브로커 or 샌드박스) |
| 설정 저장 | config.yaml (영구, 프로파일별) | localStorage (세션 단위, 비영구) | 프로젝트 영구 설정 (DB) |
| 세션 저장 | state.db (SQLite + FTS5, 영구) | localStorage (최대 200개 메시지) | DB (Prisma, 영구) |
| LLM 경로 | 다중 프로바이더, 프록시 내장 | OpenRouter + 사내 게이트웨이 (x-base-url 헤더) | 사내 vLLM 단일 포트 (AD-3) |

### 2.2 설정 — Hermes가 가져야 할 것

Hermes의 config.yaml 구조 (40+ 섹션):
- `model`: 프로바이더, 모델명, temperature, max_tokens 등
- `agent`: coding_context (auto/focus/on/off), max_iterations
- `approvals`: mode (smart/manual/off), command_allowlist
- `compression`: threshold (0.5), target_ratio (0.2), protect_last_n (20)
- `memory`: memory_enabled, write_mode, flush_min_turns (6)
- `skills`: write_mode, external_dirs
- `mcp_servers`: 다중 MCP 서버
- `lsp`: enabled, 언어별 서버
- `code_execution`: Python 스크립트 도구 호출

**Waggle 적용**: 프로젝트 단위 영구 설정으로 매핑. 세션이 아닌 프로젝트에 저장.

### 2.3 도구

| claude-code-im 도구 | 게이트 | Waggle 도구 | 게이트 |
|---------------------|-------|-------------|-------|
| read_file (523) | 아니오 | read_file | 아니오 |
| list_dir (539) | 아니오 | list_files | 아니오 |
| grep (547) | 아니오 | search_code | 아니오 |
| find_files (578) | 아니오 | — | 아니오 |
| glob (613) | 아니오 | — | 아니오 |
| web_fetch (627) | 아니오 | — (NFR-1 네트워크 차단) | — |
| web_search (647) | 아니오 | — (NFR-1) | — |
| skill (674) | 아니오 | — (별도 스킬 모듈) | — |
| write_file (592) | 예 | edit_file | 예 |
| edit_file (599) | 예 | edit_file | 예 |
| bash (742) | 예 | run_command | 예 |
| enter_worktree (690) | 예 | — (검토 필요) | — |
| exit_worktree (707) | 예 | — | — |
| mcp_call (678) | 읽기/쓰기별 | mcp_* | 읽기/쓰기별 |
| — | — | git_status | 아니오 |
| — | — | git_diff | 아니오 |
| — | — | git_log | 아니오 |
| todo_write (클라이언트) | 아니오 | — (별도) | — |

**추가 도구 (Hermes coding 툴셋 기반)**:
- `patch`: 기존 파일 부분 수정 (Hermes의 patch 도구)
- `browser_exec`: 브라우저 자동화 (Hermes 핵심 도구)
- `execute_code`: Python 스크립트로 도구 호출 (LLM 왕복 감소)

### 2.4 컨텍스트 관리 — claude-code-im의 정확한 구조

| 단계 | claude-code-im 구현 | 임계값 | Waggle 적용 |
|------|---------------------|--------|-------------|
| 1. Budget Reduction | `server.mjs:67` — 개별 도구 출력 30k 절단 (항상) | 30,000자 | 동일 |
| 2. Tool Result Clearing | `chat.js:1007-1021` — 오래된 도구 결과 플레이스홀더 교체 | `limit - 26000` 또는 `limit * 0.4` | 동일 (모델 컨텍스트 길이 기반) |
| 3. Full Compaction | `chat.js:1031-1058` — 모델 1회 호출로 요약 | `limit - 13000` (≈93%) | 동일 |

**핵심 차이 (이전 기획의 오류)**:
- 이전: 턴 수 기준 (40턴, 50턴) — 정확하지 않음
- claude-code-im 실제: **토큰 한도 기준** (컨텍스트 길이 - 26000, 컨텍스트 길이 - 13000)
- `AUTOCOMPACT_BUFFER_TOKENS = 13_000` (Claude Code 정합)
- Tool Result Clearing은 UI/저장소엔 원본을 남기고 **API 전송분만 비움** — `chat.js:821-824`

### 2.5 SafetyCheck — claude-code-im의 정확한 구현

`needsSafetyApproval()` — `chat.js:46-67`:
- `.git`/`.claude` 경로 쓰기 — `chat.js:49-51`
- 위험 셸: `rm -rf`, `sudo`, fork bomb, `curl|sh`, 디스크 덮어쓰기, `mkfs`, `dd`, `chmod 777 /`, 강제 push — `chat.js:53-64`
- 민감 작업 시 "이후 자동 승인" 옵션 숨김 — `chat.js:937-943`

**Hermes의 smart approvals (추가)**:
- 보조 LLM이 위험 명령 평가 → 저위험 자동 승인, 고위험 거부, 불확실 시 프롬프트
- `command_allowlist: []` — 반복 승인 명령 자동 허용
- `hermes approvals test "cmd"` — 명령 승인 판정 시뮬레이션

**Waggle 적용**: claude-code-im의 정적 패턴 + Hermes의 smart approvals 하이브리드.

### 2.6 플랜 모드 — claude-code-im의 정확한 구현

- `PLAN_ALLOWED` 도구만 허용 (읽기 전용) — `chat.js:105`
- `exit_plan_mode` 도구로 마크다운 플랜을 사용자에게 제시 → 승인 요청 — `chat.js:107-114`
- 승인 시 플랜 모드 해제 후 구현 진행 — `chat.js:850-853`
- 시스템 프롬프트에 플랜 모드 지침 주입 — `chat.js:779-784`
- `/plan` 슬래시 커맨드로 토글 — `chat.js:443`
- 플랜 모드에서는 읽기 전용 MCP 도구만 노출 — `chat.js:125`
- `exit_plan_mode`는 autoApprove와 무관하게 **항상** 사용자 확인 — `chat.js:847-857`

**핵심 (이전 기획의 오류)**:
- 이전: 플랜 모드를 "헤더 토글"로 단순화 → AI가 계획을 제시하는 메커니즘 없음
- claude-code-im 실제: `exit_plan_mode` **도구**로 AI가 마크다운 플랜을 작성 → 사용자 승인 → 해제
- 플랜 모드는 AI가 스스로 끄는 것이 아님 — 사용자가 계획을 승인해야 해제

### 2.7 progress.md — claude-code-im의 정확한 구현

- `buildProgress()` — 목표·할 일·수정 파일·최근 대화 흐름 조합 — `chat.js:1169-1208`
- `saveProgress()` — 턴 종료마다 **코드로 조합** (모델 호출 없음) → progress.md 갱신 — `chat.js:1212-1218`
- 수동 저장(💾): 모델이 작업 요약·정리 → `제목.md` 저장 — `chat.js:1221-1246`
- **이어가기**: 새 세션 빈 대화에서 progress.md가 있으면 배너 → "이어가기"로 시스템 프롬프트에 주입 — `chat.js:1250-1285`
- 서버 API: `GET/POST /api/progress`, `POST /api/progress/delete` — `server.mjs:834-861`

**이전 기획 누락**: 이어가기 배너 + 시스템 프롬프트 주입.

### 2.8 안정성 자동 복구 — claude-code-im의 정확한 구현

| 정책 | 구현 위치 | 방식 |
|------|----------|------|
| 출력 잘림 복구 | `chat.js:676-686` | `finish_reason === 'length'` → 잘린 응답을 prefill로 잇지 않고 "이어서 작성" 메타 user 메시지 (최대 3회) |
| API 재시도 | `server.mjs:42-62, 1076-1094` | 429/529/5xx/연결오류 → 지수 백오프 500ms→16s + 25% 지터, Retry-After 존중, 최대 5회 |
| 프롬프트 한도 복구 | `chat.js:1101-1143` | 400/402 → 에러에서 실제 한도 학습 (promptLimitOverride 저장) + 강제 압축 후 재시도. 여러 형식 파싱 |
| 반복 degeneration 가드 | `chat.js:26, 551-558, 664-672` | 같은 (텍스트·도구호출) 시그니처가 3회 연속 → 헛돎으로 보고 자동 중단 |

### 2.9 에이전트 루프 — claude-code-im의 정확한 구현

- `runAgentLoop()` — `chat.js:560-737` — `gather → act → verify → repeat` 사이클
- `while (iter++ < s.maxIters)` (기본 150회) — `settings.js:26`
- 도구 호출 있으면 실행 → 결과 주입 → 다시 모델 호출 (반복)
- 도구 호출 없으면 종료 — `chat.js:689-692`
- 반복 상한 도달 시 강제 종료 아닌 "계속" 버튼 체크포인트 — `chat.js:712-716`
- **중간 스티어링**: 실행 중 들어온 사용자 메시지를 `pendingInput` 큐에 넣어 다음 단계에 주입 — `chat.js:579-585`
- MCP 도구 목록은 루프 시작마다 갱신 — `chat.js:566`

**이전 기획 누락**: 중간 스티어링 (사용자가 AI 실행 중에 메시지 추가).

### 2.10 권한 시스템 — claude-code-im의 정확한 구현

- `TOOL_META`의 `gated` 플래그 — `chat.js:28-44`
- 읽기 도구는 무승인, 쓰기·셸은 승인 카드
- `waitApproval()` — Promise 기반 승인 대기 — `chat.js:925-956`
- MCP 도구: `readOnly` 여부에 따라 승인 게이트 — `chat.js:70-78, 862-869`

### 2.11 워크트리 격리 — claude-code-im의 정확한 구현

- `enter_worktree`: git 저장소에서 새 브랜치(`agent/<name>`)로 워크트리 생성 — `server.mjs:690-705`
- 위치: `.claude/worktrees/<name>` — `server.mjs:698`
- `exit_worktree`: `apply`(패치 적용), `discard`(폐기), `keep`(보존) — `server.mjs:707-740`
- 워크트리 활성 시 경로 변경 차단 — `server.mjs:789`
- walk()에서 워크트리 사본 건너뛰기 — `server.mjs:254-255`
- UI 배지: `⎇ agent/<branch>` — `main.js:40-44`

### 2.12 시스템 프롬프트 — claude-code-im의 정확한 구조

시스템 프롬프트 구성 (`chat.js:750-786`):
1. 기본 지침
2. 환경 정보 (루트·날짜)
3. CLAUDE.md 주입
4. 스킬 카탈로그
5. 할 일 (todos)
6. 플랜 모드 지침
7. 이어온 진행 상황 (progress.md)

**Hermes의 AGENTS.md 로딩** (추가):
- 우선순위: `.hermes.md` (parent walk) > `AGENTS.md` (cwd) > `CLAUDE.md` (cwd) > `.cursorrules`
- 20,000자 제한, 초과 시 head+tail 잘림
- 보안 스캐너 통과 후 프롬프트 주입

### 2.13 MCP 클라이언트 — claude-code-im의 정확한 구현

- stdio 및 Streamable HTTP 전송 — `server.mjs:327-474`
- 설정: `{BASE_ROOT}/.mcp.json` + `~/.claude/mcp.json` (프로젝트가 유저 덮음) — `server.mjs:268-282`
- 자동 재연결: 실패한 서버 재시도 — `server.mjs:476-513`
- 도구 스키마 동적 노출: `mcp__<server>__<tool>` — `chat.js:116-135, 274-295`

### 2.14 보안 경계 — claude-code-im의 정확한 구현

- 127.0.0.1 바인딩 + Host 헤더 검증 (DNS 리바인딩 방지) — `server.mjs:38, 1148-1152`
- CSRF 방어: Origin 검증 + 상태변경 요청 `application/json` 강제 — `server.mjs:1139-1165`
- 경로 탈출 차단: `safePath()` — `server.mjs:89-95`
- API 키 비저장: 키는 브라우저 localStorage, 서버는 헤더로만 통과 — `server.mjs:4`

### 2.15 세션 resume — Hermes의 구현

- `state.db` (SQLite + FTS5)에 영구 저장
- `--resume SESSION_ID` / `--resume latest` / `--continue [NAME]` / `-c`
- 세션은 workspace별 그룹화, resume 시 recorded cwd로 자동 복귀
- 세션 자동 정리: `retention_days: 90`, `auto_prune: false`
- `hermes sessions`: list, browse, export, rename, pin, prune, archive, repair, recover, stats

### 2.16 coding_context — Hermes의 자동 감지

- `agent.coding_context: auto` (기본) — git repo 또는 프로젝트 마커 감지 시 코딩 posture 활성화
- 감지 신호: `.git`, `package.json`, `tsconfig.json`, `Cargo.toml`, `pyproject.toml`, `AGENTS.md`
- 모드: `auto` (프롬프트만) / `focus` (툴셋도 coding으로 축소) / `on` / `off`
- 세션 시작 시 1회 해상, 시스템 프롬프트에 workspace 스냅샷 주입 (branch/status/recent commits/manifests)

## 3. Waggle 적용 설계

### 3.1 설정 (프로젝트 영구)

Hermes config.yaml 구조를 프로젝트 단위로 매핑:

| Hermes config | Waggle ProjectCodingConfig | 설명 |
|---------------|---------------------------|------|
| model.temperature | temperature | LLM 샘플링 온도 |
| model.max_tokens | maxTokens | 최대 출력 토큰 |
| model.top_p | topP | 핵 샘플링 |
| — (provider 고정) | — | 사내 vLLM 단일 포트 (AD-3) |
| agent.system_prompt | systemPrompt | 프로젝트별 추가 지시 |
| approvals.mode | approvalMode | smart / manual / off |
| approvals.command_allowlist | commandAllowlist | 반복 승인 명령 자동 허용 |
| compression.threshold | — | 서버 고정 (0.5) |
| compression.protect_last_n | — | 서버 고정 (20) |
| agent.coding_context | autoContext | 자동 컨텍스트 수집 on/off |
| mcp_servers | mcpServers | MCP 서버 목록 |
| — | autoApproved | 자율 코딩 (세션 단위 덮어쓰기 가능) |
| — | localWorkdir | 로컬 프로젝트 경로 |
| — | brokerUrl | 로컬 브로커 URL |
| — | brokerApiKey | 로컬 브로커 인증 키 |

### 3.2 세션 (즉시 시작)

- "새 세션" 버튼 → `POST /api/coding-sessions { projectId }` → 서버가 프로젝트 설정 읽어 자동 적용
- 세션 시작 시 체크박스, 입력폼 없음
- 작업(work item)에서 시작 시 CONTEXT.md 자동 로드

### 3.3 플랜 모드 (도구 기반, 헤더 토글 아님)

claude-code-im의 `exit_plan_mode` 도구 방식 채택:
- 플랜 모드 ON: AI가 읽기 도구만 사용 → `exit_plan_mode` 도구로 마크다운 플랜 제시 → 승인 요청
- 사용자가 플랜 승인 → 플랜 모드 해제 → AI가 구현 시작
- `exit_plan_mode`는 autoApproved와 무관하게 항상 사용자 확인
- 헤더의 📋 버튼으로 플랜 모드 진입/해제 (사용자 제어)
- BUT: AI가 `exit_plan_mode` 도구를 호출하면 플랜 승인 카드가 뜸 (단순 토글 아님)

### 3.4 컨텍스트 관리 (토큰 기준, 턴 수 아님)

| 단계 | 임계 | 동작 | 저장소 |
|------|------|------|--------|
| 1. Budget Reduction | 30,000자 | 개별 도구 출력 절단 (항상) | 원본 유지, API 전송분만 절단 |
| 2. Tool Result Clearing | 컨텍스트길이 - 26000 또는 컨텍스트길이 * 0.4 | 오래된 도구 결과 플레이스홀더 교체 | DB 원본 유지, API 전송분만 교체 |
| 3. Full Compaction | 컨텍스트길이 - 13000 (≈93%) | 모델 1회 호출로 요약 | DB에서 중간 턴 삭제 + 요약 턴 삽입 |

**핵심**: 2단계는 DB 원본을 보존하고 LLM에 보내는 메시지 배열만 교체. 3단계만 DB 변경.

### 3.5 SafetyCheck (정적 패턴 + smart approvals)

1. 정적 패턴 (claude-code-im): .git/.claude/.hermes/.env 쓰기, 위험 셸 명령 → 항상 승인 강제
2. smart approvals (Hermes): 정적 패턴이 아닌 명령은 보조 LLM이 위험 평가 → 저위험 자동 승인, 고위험 거부, 불확실 시 프롬프트
3. command_allowlist: 사용자가 승인한 명령은 이후 자동 허용

### 3.6 progress.md (이어가기 포함)

- 매 턴 종료 후 코드로 조합 (모델 호출 없음): 목표, 수정 파일, 최근 대화 흐름
- **이어가기**: 새 세션에서 progress.md가 있으면 배너 표시 → "이어가기" 클릭 → 시스템 프롬프트에 주입
- 수동 저장(💾): AI에게 요약·정리 요청 → `제목.md` 저장

### 3.7 에이전트 루프 (중간 스티어링 포함)

- `gather → act → verify → repeat` 사이클
- MAX_TOOL_STEPS 150 (도달 시 "계속" 버튼, 강제 종료 아님)
- **중간 스티어링**: AI 실행 중 사용자가 메시지 추가 → pendingInput 큐 → 다음 단계에 주입
- MCP 도구 목록은 루프 시작마다 갱신

### 3.8 안정성 자동 복구 (4종)

| 정책 | 방식 |
|------|------|
| 출력 잘림 복구 | finish_reason: 'length' → "이어서 작성" 메타 user 메시지 (prefill 아님), 최대 3회 |
| API 재시도 | 429/529/5xx/연결오류 → 지수 백오프 500ms→16s + 25% 지터, Retry-After 존중, 최대 5회 |
| 프롬프트 한도 복구 | 400/402 → 실제 한도 파싱 (promptLimitOverride 저장) → 강제 압축 → 재시도 |
| 반복 degeneration 가드 | 같은 시그니처 3회 연속 → 자동 중단 |

### 3.9 AGENTS.md 자동 로딩 (Hermes 방식)

- 우선순위: `.hermes.md` > `AGENTS.md` > `CLAUDE.md` > `.cursorrules`
- 20,000자 제한, 초과 시 head+tail
- 세션 시작 시 1회, 시스템 프롬프트에 주입

### 3.10 coding_context 자동 감지 (Hermes 방식)

- 프로젝트 마커 감지: .git, package.json, tsconfig.json, Cargo.toml, pyproject.toml, AGENTS.md
- 감지 시 workspace 스냅샷 주입: branch, status, recent commits, manifests
- autoContext 설정으로 on/off

### 3.11 워크트리 격리 (claude-code-im 방식)

- `enter_worktree` 도구: git 저장소에서 `agent/<name>` 브랜치로 워크트리 생성
- 위치: `.waggle/worktrees/<name>`
- `exit_worktree`: apply(패치 적용), discard(폐기), keep(보존)
- UI 배지: `⎇ agent/<branch>`

### 3.12 세션 resume (Hermes 방식)

- 모든 세션은 DB에 영구 저장
- 세션 목록에서 이전 세션 클릭 → 대화 이력 로드 → 이어서 진행
- 세션은 프로젝트별 그룹화

## 4. UI 설계

### 4.1 레이아웃 (claude-code-im 3패널 + Hermes 데스크톱 구조)

```
┌──────────┬───────────────────────────────┬──────────┐
│ 세션 목록 │           헤더                 │ 파일 트리 │
│          │ 제목 │ 배지 │ 📋 │ 💾 │ ⚙ │ 닫기   │          │
│ + 새 세션 │───────────────────────────────│          │
│          │                               │ src/     │
│ 세션1    │  대화 영역                      │ ├─ a.ts  │
│ 세션2    │  사용자: ...                    │ └─ b.ts  │
│          │  에이전트: ...                   │          │
│          │  [도구] ✅/승인카드               │ 파일 내용 │
│          │  [플랜 승인 카드]                │          │
│          │  [이어가기 배너]                │          │
│          │───────────────────────────────│          │
│          │  [무엇을 만드나요?]    [보내기]  │          │
└──────────┴───────────────────────────────┴──────────┘
```

### 4.2 헤더 배지

| 배지 | 조건 | 내용 |
|------|------|------|
| 모드 | 항상 | 자율 코딩 / 승인 필요 / 플랜 모드 |
| 📁 경로 | localWorkdir 있을 때 | 경로 (마지막 22자) |
| 📄 N개 파일 | tree 있을 때 | 파일 수 |
| 📚 팀 문서 | 구독 중 | 문서 수 |
| 🔌 MCP N개 | mcpServers 있을 때 | 서버 수 |
| ⎇ agent/branch | 워크트리 활성 | 브랜치명 |

### 4.3 헤더 버튼

| 버튼 | 동작 |
|------|------|
| 📋 플랜 모드 | 플랜 모드 진입/해제 (PATCH API) |
| 💾 저장 | AI에게 진행 상황 요약·저장 요청 |
| ⚙ 설정 | 프로젝트 설정 패널 열기 |
| 세션 닫기 | 세션 종료 |

### 4.4 ⚙ 프로젝트 설정 패널

- 자율 코딩 checkbox
- 승인 모드: smart / manual / off (Hermes 방식)
- temperature, max_tokens, top_p number inputs
- 시스템 프롬프트 textarea
- 로컬 프로젝트 경로 input + 디렉토리 선택 버튼
- MCP 서버 목록 (추가/제거, URL/이름/API 키)
- 자동 컨텍스트 수집 checkbox
- command_allowlist (승인한 명령 자동 허용 목록)
- 저장 버튼 → PUT /api/projects/:id/coding-config

### 4.5 승인 카드 (쓰기 도구 실행 시)

- 도구명 + 인자 표시
- 파일 편집: 변경 전/후 diff 표시
- 명령 실행: 명령어 표시
- [승인] [거부] 버튼
- SafetyCheck 위반 시 "이후 자동 승인" 옵션 숨김
- 일반 승인 시 "이후 이 명령 자동 승인" 체크박스 (command_allowlist 추가)

### 4.6 플랜 승인 카드 (exit_plan_mode 도구 호출 시)

- AI가 작성한 마크다운 플랜 표시
- [플랜 승인 → 구현 시작] [거부] 버튼
- 승인 시 플랜 모드 해제

### 4.7 이어가기 배너 (새 세션 + progress.md 있을 때)

- "이전 세션에서 진행 중인 작업이 있습니다" + 미리보기
- [이어가기] [새로 시작] 버튼
- 이어가기 선택 시 progress.md 내용을 시스템 프롬프트에 주입

## 5. API

| Method | Path | 설명 |
|--------|------|------|
| GET | /api/projects/:id/coding-config | 설정 조회 |
| PUT | /api/projects/:id/coding-config | 설정 저장 |
| POST | /api/coding-sessions | 세션 시작 (projectId만) |
| GET | /api/coding-sessions?projectId= | 세션 목록 |
| GET | /api/coding-sessions/:id | 세션 상세 (턴 포함) |
| PATCH | /api/coding-sessions/:id | 런타임 업데이트 (planMode) |
| POST | /api/coding-sessions/:id/messages | 메시지 전송 |
| POST | /api/coding-sessions/:id/close | 세션 닫기 |
| GET | /api/coding-sessions/:id/files/:path | 파일 읽기 |
| GET | /api/coding-sessions/:id/progress | progress.md 조회 |
| POST | /api/coding-sessions/:id/progress | progress.md 갱신 |
| POST | /api/coding-sessions/:id/worktree | 워크트리 진입 |
| DELETE | /api/coding-sessions/:id/worktree | 워크트리 종료 (apply/discard/keep) |

## 6. 데이터 모델

### ProjectCodingConfig
```
projectId: string
autoApproved: boolean
approvalMode: 'smart' | 'manual' | 'off'
commandAllowlist: string[]
temperature: number | null
maxTokens: number | null
topP: number | null
systemPrompt: string
localWorkdir: string | null
brokerUrl: string | null
brokerApiKey: string | null
autoContext: boolean
mcpServers: McpServerConfig[]
```

### CodingSession
```
id: ulid
projectId: ulid
workItemId: ulid | null
ownerId: string
title: string
state: 'open' | 'closed'
autoApproved: boolean      ← 프로젝트 설정에서 복사
planMode: boolean          ← 런타임 토글
localWorkdir: string | null ← 프로젝트 설정에서 복사
brokerUrl: string | null   ← 프로젝트 설정에서 복사
worktreeBranch: string | null ← 워크트리 활성 시 브랜치명
createdAt, updatedAt, closedAt
```

### CodingTurn
```
id: ulid
sessionId: ulid
role: 'user' | 'assistant' | 'tool' | 'system'
content: string
toolName: string | null
toolInput: record
toolResult: unknown | null
toolBefore: string | null
approvalRequestId: ulid | null
state: 'done' | 'awaiting_approval' | 'rejected' | 'failed' | 'plan_pending'
degraded: boolean
createdAt
```

## 7. 구현 순서

1. **contracts** — ProjectCodingConfig, StartCodingSession, UpdateCodingSession, CodingSession, CodingTurn, WorktreeRequest 스키마
2. **데이터베이스** — ProjectCodingConfig, CodingSession, CodingTurn 테이블/컬럼
3. **백엔드 — 에이전트 루프**: gather→act→verify→repeat, MAX_TOOL_STEPS 150, 중간 스티어링
4. **백엔드 — 도구**: read_file, list_files, search_code, edit_file, run_command, git_status, git_diff, git_log, mcp_*, enter_worktree, exit_worktree, exit_plan_mode
5. **백엔드 — SafetyCheck**: 정적 패턴 + smart approvals + command_allowlist
6. **백엔드 — 컨텍스트 관리**: 3단계 (토큰 기준), Budget 30k, Clearing limit-26000, Compaction limit-13000
7. **백엔드 — 안정성 복구**: 출력 잘림, API 재시도, 프롬프트 한도, degeneration 가드
8. **백엔드 — 자동 컨텍스트**: AGENTS.md 로딩, coding_context 감지, workspace 스냅샷
9. **백엔드 — progress.md**: buildProgress, saveProgress, 이어가기
10. **백엔드 — 워크트리**: enter/exit worktree, 브랜치 관리
11. **API** — 컨트롤러 라우트
12. **UI** — 코딩 화면 전체 재작성 (세션 목록, 대화, 파일 트리, 헤더, 설정 패널, 승인 카드, 플랜 승인, 이어가기 배너)
13. **검증** — typecheck, build, E2E, 브라우저 렌더링
