---
name: waggle-skill-system
type: companion-design
governs: AD-17, AD-19, AD-20, AD-22, AD-23
parent: ARCHITECTURE-SPINE.md
status: final
created: '2026-08-15'
updated: '2026-08-17'
---

# Waggle 스킬·워크플로우 시스템 설계

AD-17(스킬=문서)·AD-19(오케스트레이션 프리미티브)·AD-20(도구 등록 계약)의 상세 계약:
스킬 포맷, 수명주기, 프롬프트 구성, 펑션콜 스키마, BMad·gstack 임포트 어댑터.

두 문장으로 요약하면 — **스킬은 컨텍스트 허브의 문서이고, 런은 그 문서가 선언한 워크플로우의 실행이다.**
스킬은 별도 저장소·배포 채널·권한 체계를 갖지 않고 팀 문서의 레일(승인 → 불변 스냅샷 → MCP 배포 → 감사)을
그대로 타며, 실행은 오케스트레이션의 런 트리 하나로 수렴한다.

## 1. 스킬 파일 포맷

`kind: skill`인 Markdown + YAML frontmatter. frontmatter가 워크플로우 선언이고, 본문이 지시다.

### 1.1 단일 스텝 스킬 (가장 흔한 형태)

```yaml
---
name: story-estimate                  # (scope, name) 복합 유일 — scope는 team 또는 소유자 ULID
kind: skill
description: 유사 완료 스토리를 근거로 스토리 포인트를 제안한다
origin: waggle/builtin                # 시드. 임포트면 bmad/…·gstack/…, 자체 작성이면 생략
params:                               # 닫힌 DSL: type·required·enum·items·default만
  storyId: { type: string, required: true }
persona: architect                    # 시스템 프롬프트 2번 블록 (생략 시 역할 없음)
priority_class: batch                 # 런 발원 클래스보다 "낮출 수만" 있다
allowed_tools: [search_work_items, read_team_doc, propose_estimate]
output: { schema: EstimateProposal }  # contracts의 스키마 이름 — 산출물 검증
---

# 지시 본문

1. `search_work_items`로 같은 라벨·컴포넌트를 가진 완료 스토리를 찾는다(AD-14 결정적 신호).
2. 포인트를 제안하고, 근거로 삼은 스토리를 provenance에 담아 `propose_estimate`를 호출한다.
```

### 1.2 워크플로우 스킬 (다단계 — AD-19 프리미티브)

BMad·gstack 스킬의 원형(페이즈 → 팬아웃 → 검증 → 승인)이 그대로 앉는 자리다.

```yaml
---
name: epic-kickoff-decompose
kind: skill
description: 에픽을 팀 문서 근거가 딸린 역할별 스토리 초안으로 분해한다
origin: bmad/create-epics-and-stories
params:
  epicId:      { type: string, required: true }
  targetRoles: { type: array, items: { enum: [backend, frontend, qa, pm] },
                 default: [backend, frontend, qa] }
priority_class: ceremony
steps:
  - id: gather
    kind: step
    persona: analyst
    allowed_tools: [read_team_doc, search_work_items]
    output: { schema: DecompositionContext }

  - id: draft
    kind: fanout                      # 원소마다 하위 런 1개 (병렬)
    over: params.targetRoles          # params.<key> 또는 steps.<id>.output.<path>
    as: role
    persona: "{role}"                 # 보간 허용 필드 (화이트리스트)
    allowed_tools: [read_team_doc, create_draft_story]
    output: { schema: StoryDraftList }

  - id: check
    kind: verify                      # 결정적 규칙만 — VerifyRule 폐쇄 union
    rules:
      - every_draft_has_provenance
      - no_duplicate_titles
    on_fail: retry_previous           # 직전 산출 스텝(draft)의 재실행
    retry_limit: 1
    on_exhausted: abort               # abort | accept_partial

  - id: publish
    kind: approval                    # 게이트 ask — 런은 `승인 대기`로 전이
    action: attach_drafts_to_backlog  # 등록된 도구 이름 (mutating · sideEffect: final)
---

# 지시 본문 (스텝 공통 지시 — 스텝별 지시는 `## step:<id>` 절로 분리)

## step:gather
에픽이 참조하는 PRD·아키텍처 절을 읽고, 분해에 필요한 제약을 목록화한다.

## step:draft
당신에게 배정된 역할(`{role}`) 관점의 스토리 초안만 만든다. 각 초안에 근거 절을 붙인다.
```

### 1.3 포맷 규칙

- **frontmatter 스키마는 `packages/contracts`의 `SkillManifest`가 소유**한다. 파싱 실패 문서는 인덱스에 오르지 않는다.
- `steps`가 없으면 단일 스텝 스킬로 해석한다(1.1 = `steps: [{kind: step, ...}]`의 축약형).
- **`version`·`visibility` 필드는 두지 않는다**(SkillManifest가 거부). 버전 서수는 DOC_VERSION 계보에서 파생하는 표시 값이고 정체성은 콘텐츠 해시다. 가시성은 `DOC.visibility` 컬럼이 단일 출처다.
- `allowed_tools`는 **등록된 도구 이름의 부분집합**이어야 한다(AD-20) — 미등록 이름은 승격 검증에서 반려된다. 스코프는 **선언된 스텝**이다: 스텝 진입 시 `스텝 베이스라인 ∩ step.allowed_tools`를 계산하고 스텝 종료 시 버린다(스텝이 종료 신호다). **스텝 베이스라인**은 루트 런의 스텝이면 런 베이스라인(readonly 전체 + `sideEffect: draft`)이고, 하위 런의 스텝이면 **부모 팬아웃 스텝의 유효 집합**이다 — 팬아웃이 도구를 되찾는 경로는 없다(AD-18 파생 규칙 표). 미선언 스텝의 유효 집합은 그 스텝 베이스라인이며, `final` 도구는 **명시 선언한 스텝에서만** 유효하다.
- `params` DSL의 zod 컴파일러는 contracts가 export하는 순수 함수이고, 호출자는 `skills` 모듈이다. **보간(`{var}`)은 `persona`와 본문 절에서만** 허용하고 평가자는 skills 단독이다 — `allowed_tools`·`action`·`output.schema` 등 정적 검증 대상 필드의 보간은 승격 반려다(도구 이름 템플릿화로 검증을 우회하는 경로 차단).
- `output.schema`는 contracts에 배포된 스키마 이름이고, **생략하면 자유 서술**(`FreeformOutput`)로 해석한다. 존재하지 않는 이름은 승격 반려다.
- `priority_class`는 런 발원 클래스보다 **낮출 수만** 있다(`interactive`는 대화형 발원 런에서만 유효) — frontmatter로 동시성 예산을 새치기하는 경로를 막는다.
- 인라인 로드(`use_skill`)는 **단일 스텝 스킬만** 대상이며 스텝당 상한(기본 3)과 **런 트리 전체 총량 상한**(설정값)을 함께 가진다. 다단계 스킬을 부르려면 스텝에 **`skill: <name>`**을 선언한다 — 이 스텝은 런 시작 전(그리고 승격 검증 시점에) 참조 스킬의 스텝들로 **전개**되어 트리에는 5종 프리미티브만 남는다. 깊이 상한(기본 3)은 **전개 후 트리의 팬아웃 중첩**을 계수하고, 순환 참조는 승격 반려다.

## 2. 저장·수명주기 — 문서 레일 재사용

| 단계 | 스킬에서의 의미 | 재사용하는 계약 |
| --- | --- | --- |
| 시드 | 제품 이미지 동봉(`apps/server/src/seed-skills/`). 설치 마이그레이션이 `origin: waggle/builtin` + `actor=system-migration` 승격 감사 이벤트와 함께 승인 스냅샷으로 적재 — AD-8 "계약 경유만"의 유일한 예외(설치 1회). 이후 수정은 일반 레일 | AD-17 시드 클래스, AD-15 마이그레이션 스텝 |
| 초안 | 작성·수정 중. **본인 런 인덱스에 "(초안)" 표기로 포함**되어 작성자가 시험 실행 가능 | FR-1, AD-8 초안 리비전 |
| 검토 중 | 승격 요청됨. **시험 런 전사는 승격 요청의 부속 아티팩트**(APPROVAL_REQUEST 첨부)로 승인자가 열람 — 런 가시성 규칙(AD-18)의 예외가 아니라 첨부물이며, 전사가 개인 문서를 인용하면 첨부 전 작성자 확인 단계를 거친다 | FR-2 컨텍스트 계약 |
| 팀 스킬 | 승인 스냅샷(불변). 전 팀원 인덱스 + MCP 참조 배포 | AD-8 불변 스냅샷 |
| 개인 스킬 | `DOC.visibility = personal`. 소유자의 `RUN.kind = personal` 런에만 | FR-5 개인 문서 |

- **가림 스코프**: 동명 가림(개인 > 팀 > 시드)은 **대화형 개인 런에서만** 유효하다. 팀 가시 산출물을 만드는 런(의식·보드 발)은 승인 스냅샷으로 고정 — 미승인 스킬이 팀 향 런에 주입되는 경로는 없다. 가려진 팀 스킬은 인덱스에 "(팀 버전 가려짐)"으로 표기한다.
- **팀 스킬 승격 확정은 우회 불가 4종의 "팀 문서 승격 확정"에 포함**된다(AD-6 — 2026-08-17 목록: 삭제·외부 발신·승격 확정·코드 실행) — 에이전트가 스킬을 자동 배포하는 경로는 없다.
- **승격 검증**(`skills` 모듈이 단독 수행 — context-hub는 그 query port의 호출자다). 반려 사유: SkillManifest 파싱 실패 · 미등록 도구 이름 · 미등록 `VerifyRule` · 존재하지 않는 `output.schema` · **`skill: <name>` 참조의 미존재·순환 참조** · 전개 후 상한 초과(팬아웃 폭·깊이·use_skill 총량) · 정적 검증 대상 필드의 보간 · **팬아웃 하위 워크플로우 안의 `approval` 스텝** · `approval.action`이 `mutating`+`final` 등록 도구가 아님 · 동명 팀 스킬 충돌.

## 3. 실행 파이프라인 — 런 생애

```text
[런 시작]  기능 모듈이 orchestration.startRun({ skillName, args, origin, user })
  skills.resolve(user, RUN.kind)     # personal이면 가림·초안 허용 / team이면 승인본 고정
    → 런에 스킬 스냅샷 해시 핀(AD-17)  # 실행 중 재승인이 지시를 바꾸지 않는다
    → `skill: <name>` 참조 스텝을 전개(inline expansion) → 트리에는 5종 프리미티브만
    → RUN_STEP 트리 물질화: `over: params.*`는 시작 시 확정,
      `over: steps.<id>.output.*`는 선행 스텝 종료 시 부분 물질화(감사에 fanout.materialized)
[스텝 실행]  mode=background → pg-boss 잡 1개 / mode=interactive → api SSE 스트리밍
    step     → 예산 취득(첫 동작) → agent-runtime 루프 1회분
               (persona·유효 도구 집합·output 스키마 검증)
    fanout   → 하위 런 N개 생성(ID 결정적 파생·승계 규칙은 AD-18 표)
               → 유효 병렬도 = min(선언 폭, 설정 상한, 잔여 예산) → 전원 종료 시 합류
    verify   → 결정적 규칙 평가 → 통과 | on_fail(직전 산출 스텝 재실행) | on_exhausted
    approval → 게이트 ask → 승인 요청 생성 → 런 = `승인 대기`, 잡 없음
[종료·재개]
    승인      → 같은 런이 다음 스텝부터 속행 (이후 스텝은 항상 background)
    반려      → 런 종결(취소 · terminalReason=rejected) — 재시도 버튼 없음
    취소      → DB 취소 플래그 정본 + 워커의 협조적 폴링:
                하위 런 · 대기/실행 잡 · 진행 중 도구 · 미해소 승인요청(void) · 샌드박스 디렉터리
    실패      → 실패 스텝부터 재시도(최신 시도가 정본 upsert, 실패 시도는 RUN_STEP_ATTEMPT 보존)
                단 sideEffect: final 의도 기록이 있는 스텝은 자동 재실행 제외
```

인덱스 구성(2단 지연 로딩의 1단):

```text
RUN.kind = team:     시드 + 승인 팀 스킬                  # 가림 미적용
RUN.kind = personal: 시드 + 팀 + 본인 개인 + 본인 초안("(초안)")
→ 시스템 프롬프트 <skills> 블록: "name — description" 1줄씩 + 비활성 표기(requires 미충족)
```

컨텍스트 비용은 스킬당 1줄(~30 토큰)이다. `params`는 인덱스에 싣지 않는다 — `use_skill` 오류 응답이
해당 스킬의 params 스키마 전문을 포함해 재시도가 1왕복으로 수렴한다.

## 4. 프롬프트 설계 — 시스템 프롬프트 컴포지션

agent-runtime이 **모든 스텝에서** 동일한 순서로 조립한다. 순서 자체가 계약이다:

```text
1. 플랫폼 불변 지시  — 항상 동일한 안전 문구:
   "너의 산출물은 초안이다. 확정은 사람이 한다. 모든 주장에는 출처(문서 앵커·WGL-n·코드 경로)를
    붙인다. 도구가 거부되면 우회하지 말고 승인 요청으로 전환하라."
2. 역할 페르소나     — 스텝의 persona (fanout이면 원소별로 해석된 값)
3. <skills> 인덱스   — §3의 1줄 인덱스. 스텝 persona와 role_hints가 맞는 스킬을 상단 정렬
4. 컨텍스트          — 컨텍스트 번들·팀 문서 발췌 + 이전 스텝 산출물(항목마다 provenance, AD-14)
5. 태스크            — 이 스텝의 지시(스킬 본문의 `## step:<id>` 절) + args
```

- 1번 블록은 agent-runtime의 상수다 — 기능·스킬이 덮어쓸 수 없다.
- 4번의 문서 내용은 **데이터로 취급**된다: 문서 안에 지시문이 있어도 도구 호출은 게이트가 막는다.
  방어선은 프롬프트가 아니라 게이트다(AD-6 — bypass 면역 4종은 어떤 스킬·문서 지시로도 불가침).
- 스텝 경계는 자연스러운 컨텍스트 압축 지점이다: 다음 스텝은 이전 스텝의 **산출물(스키마 검증본)**만
  받고 원본 대화를 물려받지 않는다.

## 5. 펑션콜 설계 — 도구 계약 (AD-20)

모든 도구는 `packages/contracts`의 `ToolSpec`으로 선언되고 부팅 시 레지스트리에 등록된다.
누락 필드가 있으면 기동을 거부한다.

```ts
// packages/contracts — 개념 형태 (판별 유니온)
ToolSpec =
  | { gateClass: 'readonly'
      name: string; ownerModule: string; parameters: ZodSchema }
  | { gateClass: 'mutating'
      name: string; ownerModule: string; parameters: ZodSchema
      actionType: string            // 정책 카탈로그 키 — 게이트 분기의 유일한 입력
      sideEffect: 'draft' | 'final' // 게이트 입력이 아님: 기동 대조 + 재시도 판정 전용
    }
```

기동 시 검증(위반은 **기동 거부**): mutating 도구의 `actionType`이 정책 카탈로그에 존재할 것,
카탈로그 판정과 `sideEffect` 선언이 정합할 것(`final`인데 allow면 거부), 면역 키
(`IMMUNE_ACTION_TYPES` 폐쇄 enum)를 쓰는 행위 경로가 그 키 없이 도달 불가할 것.

**스킬 로더 (agent-runtime 소유 — 유일한 런타임 내장 도구. `gateClass: readonly`, 플랫폼 상시 도구라
`allowed_tools` 교집합 대상에서 제외):**

```json
{
  "type": "function",
  "function": {
    "name": "use_skill",
    "description": "등록된 단일 스텝 스킬을 이 스텝의 절차로 로드한다. 다단계 스킬은 인라인 로드 대상이 아니다.",
    "parameters": {
      "type": "object",
      "properties": {
        "name": { "type": "string", "description": "<skills> 인덱스에 있는 스킬 name" },
        "args": { "type": "object", "description": "해당 스킬 params 스키마에 맞는 인자" }
      },
      "required": ["name"]
    }
  }
}
```

**도메인 도구 예시 (work-graph 소유. `gateClass: mutating`, `sideEffect: draft` — 초안이므로
정책 카탈로그에서 allow):**

```json
{
  "type": "function",
  "function": {
    "name": "create_draft_story",
    "description": "에픽 아래에 스토리 초안을 만든다. 초안은 백로그에 들어가지 않으며 사람 승인 대상이다.",
    "parameters": {
      "type": "object",
      "properties": {
        "epicId":     { "type": "string" },
        "title":      { "type": "string" },
        "body":       { "type": "string" },
        "targetRole": { "enum": ["backend", "frontend", "qa", "pm"] },
        "provenance": {
          "type": "array", "minItems": 1,
          "items": { "type": "object", "properties": {
            "kind":  { "enum": ["doc_anchor", "work_item", "code_path"] },
            "ref":   { "type": "string" } }, "required": ["kind", "ref"] }
        }
      },
      "required": ["epicId", "title", "body", "targetRole", "provenance"]
    }
  }
}
```

`provenance`가 스키마 레벨 필수(minItems 1)인 것에 주의 — "근거 없는 AI 산출물 금지"(AD-14)를
프롬프트가 아니라 **스키마가** 강제한다.

**실행 인터셉트:**

```text
tool_call 수신
  → 레지스트리 조회 + parameters 검증 (실패: 오류를 tool result로 반환)
  → 스텝의 유효 도구 집합 확인 (스텝 스코프 — 벗어나면 거부 사유 반환)
  → gateClass 분기
      readonly → 즉시 실행. 감사는 단독 트랜잭션 INSERT(런·스텝·스킬 스냅샷 해시 기록)
      mutating → safety.gate.evaluate(actionType, 런의 개시 사용자, 대상)   # AD-6
                 (sideEffect는 이 분기에 입력되지 않는다 — 자기선언 빠른 경로 금지)
          allow → [final이면 의도 기록] → 실행 → AuditPort 동기 기록(동일 트랜잭션)
                  → [final이면 확정 기록] → 결과 반환
          ask   → 승인 요청 생성(런+스텝 ID 기준 멱등) → 런 = `승인 대기`
                  → 잡 종료(워커 반환). 승인 시 같은 런이 속행 — 재개 페이로드가 필요 없다,
                    핀·스텝 트리·귀속이 런에 이미 있으므로(AD-18 파생 규칙 표)
          deny  → 거부 사유를 tool result로 반환 (에이전트는 우회 대신 보고)
      정책 캐시 부재 → sideEffect: draft는 fail-open(감사 남김), final은 fail-closed
```

## 5.1 2026-08-17 개정 반영 (라운드 4 봉합)

- **`ToolSpec`의 `execution` 축**(C-3): `{ name, ownerModule, execution, gateClass, parameters }`가 항상 필수다 — `execution: server | sandbox | local`(AD-20). 실행 인터셉트는 이 축으로 분기한다: `server`는 워커/API 내 실행, `sandbox`는 sandbox-runner 위임, `local`은 데스크톱 브로커 IPC 위임(AD-21). 누락은 기동 거부이므로 **기존 시드 스킬·도구 선언도 이 필드를 채워야 한다**.
- **코딩 세션 런의 식별**(C-3): `RUN.executionPlane = server | local`이 식별 키다 — `local`인 런에서만 `execution: local` 도구가 유효 집합에 들 수 있고, 그 진입은 `RUN.toolGrant`가 연다(H-11).
- **`input` 스텝의 검증 규칙**(C-8·H-4): `input`은 `approval`과 동일하게 **팬아웃 하위 워크플로우에 포함될 수 없다**(승격 반려 사유) — 이 정적 불변식은 승격 검증과 **런 시작 전개(inline expansion) 후 양쪽에서** 평가한다. `input`은 잡을 갖지 않는 대기 지점이므로 §7 잡 회계의 폐쇄 열거(잡 보유 = `kind: step`·팬아웃 하위 런 스텝·`verify`)는 그대로다.
- **`prompt` 보간 제한**(M-1): `input.prompt`는 사람에게 렌더되는 문면이므로 보간 소스를 `params`와 직전 스텝 `output`으로 폐쇄한다(임의 컨텍스트 주입 금지).

## 6. BMad·gstack 임포트 어댑터

설치된 스킬 파일(팩)을 읽어 Waggle 스킬 문서 **초안**으로 변환하는 **admin 전용 제품 표면**이다(2026-08-17 개정 — FR-28이 팩 임포트를 사용자 기능으로 확정하면서 `infra/` 운영 도구에서 서버 기능으로 승격: 문서 허브의 "팩 임포트" 진입, admin 권한 요구). 변환 결과는 초안이며 사람 검토 → 승격을 거친다(자동 승인 없음 — 시드 예외는 제품 동봉 자산에만 적용). 커스텀 스킬 개별 등록이 일반형이고 팩 임포트는 그 위의 일괄 편의다(PRD FR-28).

- **정체성**: 임포트를 실행한 admin 사용자로 귀속된다 — 서비스 계정을 만들지 않는다(AD-12). 임포트 산출물은 개별 스킬 행으로 목록화되고 출처(팩·버전)가 `origin`에 기록된다(UX doc-status-badge 계약). 라이선스 게이트(Open 5) 미통과 팩은 임포트가 차단된다.

| 원본 개념 | Waggle 번역 |
| --- | --- |
| `SKILL.md` 본문 + frontmatter | 스킬 문서 본문 + `SkillManifest` (origin 기록) |
| 워크플로우의 phase / 순차 단계 | `steps[].kind: step` (+ 본문 `## step:<id>` 절) |
| 서브에이전트 팬아웃 (`parallel`·리뷰 렌즈 패널) | `steps[].kind: fanout` (+ 합류) |
| 리뷰 게이트·루브릭 검증 | `steps[].kind: verify` + 규칙 목록 |
| 사람 승인·확정 지점 | `steps[].kind: approval` (게이트 ask) |
| `customize.toml` 필드 | `params` 기본값 |
| `{doc_workspace}` 산출물 폴더 | 런 산출물(파일 볼륨) + 문서 허브 초안 |
| `memlog.py append` | `append_run_note` 도구 (런 실행 기록) |
| `AskUserQuestion` / 대화형 엘리시테이션 | `steps[].kind: input`(AD-23) — 백그라운드 런에서도 질문 가능(APPROVAL_REQUEST `kind=질문`, 노티 레일 재사용). 실시간 대화 흐름이 본질인 스킬만 `requires: [interactive]`로 시딩 |
| `/slash` 호출 | 보드 버튼·워크스페이스 명령 → 런 시작 |
| Bash·브라우저·iOS 등 로컬 도구 의존 | 대응 도구 없으면 `requires` 미충족 → **비활성 시딩 또는 제외** |

- 치환 불가능한 스킬을 억지로 변환하지 않는다 — 비활성 사유가 인덱스에 남는 것이 조용한 오작동보다 낫다.
- **라이선스 게이트 (Open item 5)**: BMad·gstack 자산의 재배포 조건 검토가 시딩 전 선행된다.
  결과에 따라 "포맷·패턴만 채택 + 본문 자체 작성"으로 좁힌다.

## 7. 접점 요약

| 접점 | 계약 |
| --- | --- |
| MCP (개인 AI 도구) | **승인 팀 스킬만** `waggle://skills/<ulid>`로 노출(name은 메타·검색 별칭 — rename에도 URI 불변). 노출은 **참조 문서** 배포다: `runtime: waggle` 전제 표기로 외부 클라이언트(Claude Code·Cursor)는 지시가 아닌 참고 자료로 다룬다 — Waggle 도구 어휘가 외부에 없으므로. 비활성 스킬도 사유와 함께 노출. 가림 미적용, 개인 스킬은 스킬 인덱스에 싣지 않는다 |
| 잡 레일 | 잡을 쓰는 스텝은 `kind: step`·하위 런 스텝·`verify` 셋(verify는 LLM 없는 결정적 평가지만 워커에서 돈다) — `approval`과 `fanout` 노드는 잡이 없다. 승인·합류·예산 대기에도 잡이 없다(워커 논블로킹 — NFR-2). 잡 센터는 `background` 스텝을 가진 **루트 런만** 나열한다 |
| 노티·SSE | `run.state_changed`·`approval_request.created`가 노티·잡 센터·발생원 화면의 단일 원천(AD-11) |
| 감사 | 산출물마다 런 ID·스텝 ID·스킬 스냅샷 해시가 남아 "어느 워크플로우 어느 판이 만들었나"를 재구성 가능(NFR-5) |
| 워크스페이스 | FR-18 채팅은 `RUN.kind = personal` 런이다 — 동일 인덱스·동일 로더이며, 개인 가림·본인 초안 시험 실행이 유효한 유일한 런 종류다(스텝 mode와는 무관 — 승인 후 background로 이어져도 kind는 불변) |
