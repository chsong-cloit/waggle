# _process — 기록 보관소

기획 체인이 어떻게 만들어졌는지의 감사 추적입니다. **여기 있는 문서는 계약이 아닙니다.**
계약은 [../README.md](../README.md)가 가리키는 정본 7종입니다.

여기 담긴 발견은 **전부 정본 문서에 반영 완료**된 상태입니다. 리뷰 판정이 "CONDITIONAL,
Critical 3건"이어도 그건 *반영 전 시점의 기록*이지 현재 상태가 아닙니다.

---

## memlog/ — 세션 작업 기억

각 BMad 스킬이 남긴 append-only 작업 로그입니다. 결정과 그 이유가 시간순으로 쌓여 있어,
**"이 결정이 왜 이렇게 됐나"를 캘 때 가장 빠른 경로**입니다. 산출물이 아니라 작업 기억이며,
새 세션이 이어서 작업할 때 읽는 파일이기도 합니다.

| 파일 | 대상 |
|---|---|
| `00-discovery.memlog.md` | 브레인스토밍 — 아이디어 60+, 수렴 4회, 코드명 확정 |
| `01-product.memlog.md` | PRD — 시장 리서치 반영, FR-24·25·26 추가 경위 |
| `02-ux.memlog.md` | UX 스파인 — 검증 반영 5건 |
| `03-architecture.memlog.md` | 아키텍처 — **재설계(런 커널) 전 과정과 Critical 봉합 내역**. 가장 밀도 높음 |
| `04-spec.memlog.md` | SPEC 증류 — companion 채택·제외 판단 |

## reviews/ — 품질 게이트

| 파일 | 렌즈 | 당시 판정 |
|---|---|---|
| `prd-rubric.md` | PRD 품질 루브릭 (초판) | strong, low 지적 위주 |
| `prd-rubric-r2.md` | PRD 품질 루브릭 (2026-08-17 재기획 개정판) | 조건부 통과 — critical 0·high 3 → 전건 반영 |
| `ux-rubric.md` | 스파인 쌍 리뷰 | 소비 가능, high 2건 |
| `ux-validation-report.md` | 루브릭 + 대조 통합 | critical 0 · high 2 · med 8 · low 16 → 전건 반영 |
| `arch-rubric.md` | good-spine 체크리스트 8항 | CONDITIONAL PASS, Critical 0 |
| `arch-web-verification.md` | 스택 버전 실검증(npm·PyPI·GitHub) | 날조 0건, 조합 비호환 3건 발견 |
| `arch-adversarial-1-spine.md` | 적대적 — 원형 스파인 | CONDITIONAL, Critical 3건 |
| `arch-adversarial-2-skill-system.md` | 적대적 — 스킬 시스템(AD-17) | CONDITIONAL, Critical 3건 |
| `arch-adversarial-3-run-kernel.md` | 적대적 — 재설계(런 커널) | CONDITIONAL, Critical 7건 |

**적대적 리뷰 3종은 순서대로 읽어야 의미가 통합니다.** 1번의 Critical을 패치하다 "워크플로우 런이라는
일급 개념이 없다"는 진단이 나왔고, 그 재설계가 2·3번을 낳았습니다. 3라운드 전 발견은 최종 스파인에
반영 완료이며, 회귀 점검에서 REGRESSED 0건으로 확인됐습니다.

## reconcile/ — 입력 대조

상류 문서의 내용이 하류로 넘어오면서 조용히 사라지거나 왜곡된 지점을 찾은 기록입니다.

| 파일 | 대조 |
|---|---|
| `prd-vs-brainstorm-intent.md` | 브레인스토밍 인텐트 → PRD·addendum |
| `prd-vs-tech-integration.md` | 기술 접목 문서 → PRD·addendum |
| `prd-vs-replan-intent.md` | 재기획 인텐트(2026-08-17) → 개정 PRD·addendum — med 3 → 전건 반영 |
| `ux-vs-prd.md` | PRD → UX 스파인 2종 |

## decks/ — 프레젠테이션 사본

md 정본의 HTML 표현입니다. 내용이 갈리면 md가 정본입니다.

| 파일 | md 정본 |
|---|---|
| `brainstorm.html` | `00-discovery/brainstorm-intent.md` |
| `architecture-deck.html` | `03-architecture/ARCHITECTURE-SPINE.md` |
| `ux-validation-report.html` | `reviews/ux-validation-report.md` |

> 이 HTML들은 문서 이전(2026-08-17) 전에 만들어져 본문에 옛 `_bmad-output/...` 경로가 박혀 있습니다.
> 표시용이라 그대로 두었습니다.
