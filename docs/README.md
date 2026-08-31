# Waggle 문서 — **v1 기록. 정본이 아닙니다.**

> ⛔ **이 트리를 근거로 만들지 마세요.** 지금 정본은 다음 둘입니다.
>
> | 무엇 | 어디 |
> |---|---|
> | 제품 기획 (요구사항·표면·아키텍처) | [`docs-v2/`](../docs-v2/README.md) |
> | 도입 관점 조사와 그 처방 | [`docs-v3/`](../docs-v3/README.md) |
>
> **왜 지우지 않았나** — `docs-v2/02-ux/DESIGN-SYSTEM.md` 와 `DESIGN-GUIDE.md` 가
> 이 트리의 `02-ux/DESIGN.md` 를 **미술 방향의 씨앗으로 명시 인용**합니다. 지우면 그
> 인용이 끊기고, 왜 지금 색이 이 값인지 아무도 답할 수 없게 됩니다.
>
> **여기 적힌 용어는 옛말입니다** — 「워크 아이템」·「컨텍스트 번들」·「파티모드」.
> 지금 쓰는 말은 [`docs-v3/TERMS.md`](../docs-v3/TERMS.md) 에 있습니다.

Waggle(개발팀용 AI 통합 플랫폼)의 v1 기획·설계 산출물입니다. 브레인스토밍부터 에픽 분해까지
BMad 파이프라인으로 만들어졌고, 폴더 번호가 그대로 생산 순서이자 참조 방향입니다 —
**아래 단계는 위 단계를 입력으로 삼고, 위 단계는 아래를 모릅니다.**

제품 코드는 이 저장소의 `apps/`·`packages/`에 있습니다.

---

## 지금 어디까지 왔나

| | 상태 |
|---|---|
| 기획 체인 (00 → 04) | **전부 확정(final)**. 3라운드 적대 리뷰 반영 완료 |
| MVP 에픽 1–9 | **구현·검증 완료** (2026-08-16) — E2E 9 스위트 247 단언, `pnpm typecheck` 4 패키지 통과 |
| v1.x 에픽 10–13 | 목록만 존재, 스토리 분해 전 |
| **재기획 (2026-08-17)** | [인텐트](00-discovery/replan-intent.md) 5건이 **전 계층에 전파 완료** — PRD(FR 26→38종) · UX(9서피스·컴포넌트 3종) · 아키텍처(AD-21·22·23 신설) · SPEC(CAP 13종) · EPICS(확장 에픽 14–18). 리뷰 4종 통과 |
| v1.x 착수 순서 | ① 스킬 레일(Epic 14) → ② **vLLM 코딩 세션(Epic 12, 필수)** → ③ Desktop 접점(Epic 15) → ④ DoD·AI 매트릭스(Epic 10·16) → ⑤ 패리티 1차(Epic 17) → ⑥ 파티모드(Epic 11) → ⑦ 패리티 2차·메시(Epic 18·13) |
| 열린 결정 | 7건 — [SPEC.md](04-spec/SPEC.md)의 Open Questions. **사내 vLLM 용량 확인은 MVP 파일럿 전 필수** |

---

## 무엇을 읽어야 하나

**한 문서만 읽는다면 [04-spec/SPEC.md](04-spec/SPEC.md)입니다.** 무엇을 만들고·검증하고·시연할지의
완전한 계약이며, 나머지 정본 6종을 companion으로 거느립니다.

| 목적 | 문서 |
|---|---|
| 제품이 뭔지 30초 안에 | [00-discovery/brainstorm-intent.md](00-discovery/brainstorm-intent.md) §1–2 |
| 무엇을 만드는가 (계약) | [04-spec/SPEC.md](04-spec/SPEC.md) — CAP 12종 |
| 기능 상세·검증 기준 | [01-product/PRD.md](01-product/PRD.md) — FR-1..26, 용어집 §3 |
| 어떻게 동작하는가 | [02-ux/EXPERIENCE.md](02-ux/EXPERIENCE.md) — 행동 계약 |
| 어떻게 보이는가 | [02-ux/DESIGN.md](02-ux/DESIGN.md) + [목업 8종](02-ux/mockups/index.html) |
| 어떻게 짓는가 | [03-architecture/ARCHITECTURE-SPINE.md](03-architecture/ARCHITECTURE-SPINE.md) — AD-1..20 |
| 무엇부터 짓는가 | [05-delivery/EPICS.md](05-delivery/EPICS.md) — 에픽 13개 |

---

## 정본 문서

모두 `status: final`입니다. 이 7종 + 목업이 계약이고, 나머지는 기록입니다.

### 00-discovery — 확정 인텐트와 입력 자료

| 파일 | 역할 |
|---|---|
| [brainstorm-intent.md](00-discovery/brainstorm-intent.md) | 브레인스토밍(2026-08-15) 확정 결과. 제품 정의·문제·제품 기둥 7항·MoSCoW. PRD의 원천 입력 |
| [tech-integration.md](00-discovery/tech-integration.md) | 참고 저장소 `claude-code-im`에서 무엇을 어떻게 이식할지. **IP 경계**(패턴만 채택, 코드 복사 금지)를 여기서 못박음 |
| [market-research.md](00-discovery/market-research.md) | 경쟁 지형(2026-08). PRD §9의 근거 |
| [replan-intent.md](00-discovery/replan-intent.md) | **재기획 인텐트(2026-08-17)** — Jira 전 기능 이관·이슈별 AI 명세·스킬 레일·Claude Desktop 접점·하네스. 전 계층 전파 완료(absorbed) |

> brainstorm-intent·tech-integration·market-research는 역사 기록이라 이후 변경이 소급 반영되지 않습니다. 브레인스토밍 이후의 사용자 지시는 PRD(FR-24·25·26) 또는 신규 인텐트 문서(replan-intent.md)로 들어옵니다.

### 01-product — 무엇을 만드는가

| 파일 | 역할 |
|---|---|
| [PRD.md](01-product/PRD.md) | 제품 정의. FR-1..26, 용어집 §3, MoSCoW §6, 미해결 §11. **용어의 단일 출처** |
| [PRD-addendum.md](01-product/PRD-addendum.md) | 기술 방향·기각 대안 5건·시장 포지셔닝 가드레일. PRD 본문에서 덜어낸 깊이 |

### 02-ux — 어떻게 동작하고 어떻게 보이는가

| 파일 | 역할 |
|---|---|
| [EXPERIENCE.md](02-ux/EXPERIENCE.md) | 행동 계약. UJ 1–4, IA, 상태 패턴 |
| [DESIGN.md](02-ux/DESIGN.md) | 시각 계약. 토큰, 컴포넌트 14종, 대비 실측치 |
| [mockups/](02-ux/mockups/index.html) | 8서피스 + 스타일 가이드 + `tokens.css`. 외부 요청 0건으로 검증됨 |

> 두 스파인은 동급이며, **목업·구현과 충돌하면 스파인이 이깁니다.**

### 03-architecture — 어떻게 짓는가

| 파일 | 역할 |
|---|---|
| [ARCHITECTURE-SPINE.md](03-architecture/ARCHITECTURE-SPINE.md) | 구조 불변식 AD-1..23, 모듈 경계, 스택, ERD. 패러다임: 모듈러 모놀리스 + 헥사고날, **중심에 워크플로우 런 커널**. 2026-08-17 신설: AD-21(코딩 세션 로컬 실행 평면)·AD-22(자동화=런 트리거)·AD-23(백그라운드 입력 대기) |
| [skill-system-design.md](03-architecture/skill-system-design.md) | AD-17·19·20·22·23의 상세 계약 — 스킬 포맷·수명주기·펑션콜 스키마·BMad/gstack 임포트 어댑터 |

### 04-spec / 05-delivery — 계약과 분해

| 파일 | 역할 |
|---|---|
| [SPEC.md](04-spec/SPEC.md) | **정본 계약.** CAP 13종(MVP 9 + v1.x 4), 제약, 비목표 9종, 성공 신호, 열린 질문 9건 |
| [EPICS.md](05-delivery/EPICS.md) | 에픽 18개(MVP 9 구현 완료 + v1.x 9) + 요구사항 인벤토리(FR 38종) + Epic 1–9 구현 완료 기록 |

---

## 충돌하면 무엇이 이기나

문서가 서로 어긋날 때의 우선순위입니다. 실제로 어긋난 지점이 있고, 그때마다 태그로 표시돼 있습니다.

1. **아키텍처 스파인의 `[DEVIATION]`·`[SUPERSEDES]` 태그** — 상류(PRD·UX)를 명시적으로 뒤집은 결정.
   가장 나중에 내려졌고 사용자 지시에 근거하므로 최우선입니다.
   (예: AD-8 메시=불변 스냅샷 동기화, AD-10 Electron+브라우저 SPA, 런 상태 6종의 UX 칩 계약 개정)
2. **SPEC.md + companion 6종** — 그 외 모든 것의 계약.
3. **용어는 PRD §3**, **행동은 EXPERIENCE**, **시각은 DESIGN**, **구조·스택은 아키텍처 스파인** — 각각 단일 참조.
4. 목업·구현 코드가 스파인과 다르면 **스파인이 정답이고 코드가 틀린 것**입니다.

구현 중 확정된 결정(D-3 바인딩, AD-13.1 신설, 우회 불가 3종→4종, FR-24 임베딩 미사용)은
스파인에 반영 완료이며 EPICS.md의 구현 완료 기록에도 요약돼 있습니다.

---

## _process — 기록 보관소

[_process/](_process/README.md)에는 리뷰·대조·검증 기록과 memlog가 있습니다.
**계약이 아니라 감사 추적**입니다. 모든 발견은 정본 문서에 반영 완료된 상태이므로,
평소에는 읽을 필요가 없습니다. "이 결정이 왜 이렇게 됐나"를 캘 때만 들어가세요.

---

## 새 문서를 만들 때

이 트리는 한 번 뒤죽박죽이 된 뒤 정리한 결과입니다(2026-08-17). 다시 흩어지지 않게:

- **단계 폴더 밖에 문서를 만들지 않습니다.** 새 산출물은 `00`–`05` 중 생산 단계에 해당하는 폴더로.
- **정본은 대문자, 부속은 소문자.** `SPEC.md`·`PRD.md`·`DESIGN.md`·`EXPERIENCE.md`·`ARCHITECTURE-SPINE.md`·`EPICS.md`가 정본이고, `skill-system-design.md`·`tech-integration.md`처럼 딸린 문서는 소문자 kebab-case입니다.
- **폴더·파일 이름에 날짜를 넣지 않습니다.** 날짜는 frontmatter의 `created`/`updated`가 갖습니다. 파일명 날짜는 같은 문서의 다음 버전을 어디에 둘지 모르게 만듭니다.
- **리뷰·대조·검증·memlog는 전부 `_process/` 아래로.** 정본 옆에 두지 않습니다.
- **BMad 스킬을 돌릴 때**는 출력 경로를 이 규칙에 맞춰 지정하세요. 기본값으로 돌리면 `_bmad-output/planning-artifacts/<타입>/<슬러그>-<날짜>/` 같은 별도 트리가 생겨 문서가 두 벌이 됩니다.
