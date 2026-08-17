# Spine Pair Review — Waggle (R2, 2026-08-17 개정분)

*대상: `docs/02-ux/EXPERIENCE.md` + `docs/02-ux/DESIGN.md` (status: final, updated 2026-08-17). 소스: 개정 PRD(FR 38종)·PRD-addendum. 선행 리뷰: `ux-rubric.md`(R1, 2026-08-15) — R1 발견 15건(high 2·med 5·low 8)은 전량 해소 확인됨(하단 회귀 점검).*

## Overall verdict

계약으로서 소비 가능하나, 개정 이음새의 high 3건 봉합 전에는 v1.x 에픽 분해 소비를 권하지 않는다. R1 지적은 전량 해소됐고(cancelled 전경, destructive 다크 쌍, 모드 해석 규칙, mcp-connect-card, offline-badge 배치 일반화 등 15/15), 개정분의 신규 컴포넌트 3종은 토큰 참조 전량 해석·하드 룰(틴트 위 ink-muted, 파선 전용, 앰버 소면적) 준수·신규 색 0으로 위생이 견고하며, 목업 동결 처리(관리 목업의 3종→4종 차이 명시, v1.x 스파인 전용 선언)는 모범적이다. 남은 구멍은 셋 다 개정이 새로 연 표면에 있다: 프로젝트 스위처(MVP FR-25)의 계약 부재, UJ-1 v1.x 갈래 (a)의 세션 매핑 과주장, ai-involvement-panel "대기 중"의 의미 미정의. broken 카테고리 없음.

## 1. Flow coverage — adequate

PRD §2.3의 UJ 5종 이름을 추출해 Key Flows와 대조. 5개 여정 모두 축자 동일 제목·이름 있는 주인공(지훈/수진/민아/수진/수진)·번호 단계·**클라이맥스** 비트·실패 경로 완비. UJ-5(2026-08-17 신설)는 PRD 경로(스킬 선택→런→질문 노티→초안→승격→배포)를 충실히 구조화했고 실패 경로에 팩 라이선스 차단(§11.10)까지 포함. UJ-3은 우회 불가 4종·AD-13.1 본인 승인을 정확히 배선. UJ-1 v1.x 3갈래 재구성은 PRD의 "두 진입 + 내장 대안" 구조를 충실히 승계했으나, 갈래 확장 지점 2곳에서 계약 정밀도가 무너진다.

### Findings

- **high** UJ-1 v1.x 2단계 "어느 갈래든 세션↔스토리 매핑이 기록되고(FR-38 의미론)" — 갈래 (a)(스니펫 복사 → 로컬 세션)의 매핑은 소스에 없는 능력 주장이다. PRD는 FR-38(MCP 도구 경유 세션)·FR-26(내장 세션)의 매핑만 명시하고, SM-1 정의는 "번들 내보내기 **또는** 매핑된 세션 시작(FR-38)"으로 양자를 구분하며, MVP 축약판 자체가 "세션 매핑 없이"다(PRD UJ-1). 스니펫 복사 세션은 서버 왕복 정체성이 없어 매핑 성립 여부가 아키텍처 미결인데, 스파인 자체 규율(소스에 없는 능력엔 [ASSUMPTION] — 예: 온보딩 불릿의 연결 감지)이 여기만 미적용됐다. 이대로면 FR-38 에픽 범위가 무단 확장된다 (EXPERIENCE.md UJ-1 v1.x 2단계 vs PRD FR-38 결과·SM-1). *Fix:* "갈래 (b)(c)는 매핑 기록, 갈래 (a)의 매핑 성립 여부는 [ASSUMPTION: 아키텍처 검증]"으로 분리.
- **medium** UJ-1 v1.x 3단계 "(위 4~6)" 교차 참조 부정확 — MVP 4단계(내보내기 버튼→스니펫 복사)는 갈래 (a)가 1단계에서 이미 수행했고 갈래 (b)(c)는 아예 수행하지 않는 단계라 "동일" 참조가 성립하지 않는다. 또한 MVP 3단계(부적합 표시 — SM-1 견제)의 갈래별 적용이 불명: 갈래 (b)는 번들 패널을 열지 않으므로 부적합 표시 장치가 조용히 탈락한다 (EXPERIENCE.md UJ-1 v1.x 3단계 vs MVP 축약판 3~6단계). *Fix:* 참조를 "위 5~6"으로 정정하고, 갈래 (b)(c)에서의 부적합 표시 경로(미제공이면 미제공 명시)를 한 줄 확정.
- **low** UJ-1 Mermaid가 3갈래 재구성 미반영 — 다이어그램은 내보내기 단일 서사(A→B→C→D)로 갈래 (b)(c)·session-history가 없다. 삽화지만 이번 개정의 핵심 구조 변화가 그림에 부재 (EXPERIENCE.md UJ-1 Mermaid). *Fix:* 진입 3갈래 분기 노드 추가 또는 "MVP 경로만 도해" 캡션.

## 2. Token completeness — strong

frontmatter 색 54토큰(라이트 27 + 다크 27 완전 쌍 — R1 대비 danger-foreground 쌍 추가), 타이포 9롤, rounded 4단, spacing 12항. 본문·components의 `{path.to.token}` 참조 전수 대조 — 미해석 참조 0건, hex 없는 색 토큰 0건. R1 high 2건(cancelled 전경 ink-secondary화, destructive 전경의 danger-foreground/-dark 토큰화)과 med(모드 해석 규칙 명문화 — Colors 절 도입부) 반영 확인. 신규 컴포넌트 3종 + doc-status-badge skill 변형의 토큰 참조 전량 해석: ai-involvement-panel(8참조)·session-history-list(7)·skill-run-card(8)·skill-\*(2) 모두 실재 토큰/컴포넌트로 귀결되고, 신규 색 도입 0 — 기존 실측 대비 쌍만 재사용하므로 대비 수치도 기존 명시치가 커버한다. session-history-list의 `timestamp-color: ink-muted`는 raised 위(4.76:1)라 하드 룰 안이며 본문이 "raised 위 허용"을 명시해 방어까지 해뒀다. job-status-chip의 unknown 6번째 표기(border-strong 테두리, 파선 불사용 명시)도 State Patterns 잡 센터 행과 정합.

## 3. Component coverage — adequate

양 파일 사용 컴포넌트명 전수 추출: 18종(MVP 15 + v1.x 3)이 DESIGN.md frontmatter·Components 불릿·EXPERIENCE.md Component Patterns 행에 3중 1:1 존재 — 이름 동일, 전부 실질 규칙. "MVP 15종" 셈(18−3)도 정확. 상단 바 크롬·일괄 바·토스트의 shadcn 위임은 R1 반영대로 명시됨. 신규 3종의 행동↔시각 계약(집중 점검 a): skill-run-card는 실선/파선 구분 사유("실행은 기계, 승인은 사람")까지 명시해 하드 룰과 정합하고, session-history-list는 프라이버시 고지·클라이언트 유형 텍스트 라벨(이중 부호화)로 완결이며, doc-status-badge 스킬 변형은 신규 색 없이 틸 쌍+라벨 분기로 깔끔하다. 구멍은 두 곳.

### Findings

- **high** 프로젝트 스위처의 계약 부재 — FR-25(MVP)의 스코프 결정자가 EXPERIENCE 두 문장(Foundation 불릿·IA 전역 골격)뿐이다. DESIGN.md에 언급 0회(frontmatter·Components·Layout & Spacing 모두 — Layout의 레일 서술에도 없음), Component Patterns 행 없음, shadcn 위임 목록(상단 바 크롬·일괄 바)에도 미포함, 상태 미정의(프로젝트 0개 첫 실행 — 모든 서피스가 스코프 의존인데 무프로젝트 상태의 전역 동작 부재, 1개일 때 표시, 프로젝트 생성 진입점 — FR-25 "생성"의 서피스 배정 없음), 키보드·스크린리더 계약 없음(전 서피스가 스코프 렌더되므로 현재 프로젝트 낭독은 필수 정보다) (EXPERIENCE.md Foundation·IA vs DESIGN.md 전체, PRD FR-25). *Fix:* Component Patterns·DESIGN Components에 project-switcher 행 신설(또는 shadcn Select 위임 명시) + 0/1/N 상태와 생성 진입점 + Accessibility Floor에 현재 프로젝트 낭독 한 줄.
- **high** ai-involvement-panel "대기 중"의 의미 미정의 × 바이올렛 매핑 충돌 — EXPERIENCE는 항목 상태를 "했음/대기 중/가능" 3치로 계약했으나 "대기 중"이 무엇의 대기인지(잡 실행 중? 사람 확정 대기?) 정의가 없다. DESIGN은 "대기 중 관여는 ai-draft-badge로 표시"로 매핑했는데: 실행 중 잡을 포함하는 해석이면 "바이올렛 = 사람이 확정하기 전의 모든 AI 산출물 **전용**"(Colors 하드 룰)을 위반하고(실행 중 잡은 산출물이 아니다 — running 칩 소관), 확정 대기만 뜻하면 실행 중 관여의 렌더가 미정의로 남는다. 부수: ai-draft-badge의 고정 낭독 "AI 초안, 사람 확정 전"(Accessibility Floor)이 관여 대기 상태에 오적용될 소지 (EXPERIENCE.md Component Patterns ai-involvement-panel vs DESIGN.md Components ai-involvement-panel·Colors 바이올렛 절). *Fix:* "대기 중"을 "산출물 존재·확정 대기"로 한정 정의하고 실행 중 관여는 job-status-chip(running)으로 매핑 추가 — 또는 4치(가능/실행 중/확정 대기/했음)로 재계약.

## 4. State coverage — adequate

State Patterns 테이블이 IA 9 서피스 전부를 5열(empty/cold-load/error/offline/permission)로 완주 — 셀 공백 없음. 신설 코딩 세션 행은 empty의 스토리 선택 유도, "사내 LLM" 주어 오류, 소유자 전용 권한까지 갖추고 상세 계약은 슬롯으로 정직하게 유보. 잡 unknown 표기·노티 2상태의 전용 섹션 일원화 유지.

### Findings

- **medium** 워크 아이템 상세의 v1.x 패널 2종 상태·배치 미계약 — 상세 행의 5열은 MVP 구성(본문·번들 패널)만 다룬다. session-history-list의 empty는 대부분 스토리의 **기본 상태**인데 미정의("아직 매핑된 세션 없음" 카피·고지 노출 여부), ai-involvement-panel의 offline(관여 상태 판정 불능 시) 미정의. 레이아웃도 마찬가지: Layout & Spacing·Responsive는 "본문 + 번들 패널 병립"까지만 계약하고 패널 2종 추가 시의 배치(우측 스택? 탭? 1024–1279px 오버레이 규칙 적용 여부)가 양 파일 어디에도 없다 (EXPERIENCE.md State Patterns 상세 행·Responsive vs DESIGN.md Layout & Spacing). *Fix:* 상세 행에 v1.x 각주 1줄(두 패널의 empty·offline) + Layout에 보조 패널 스태킹 원칙 1줄, 또는 "패널 배치는 FR-37·38 에픽 슬롯" 명시 유보.

## 5. Visual reference coverage — strong

mockups/ 11파일(index, style-guide, tokens.css, 화면 8종) 전수 대조 — 고아 0건. EXPERIENCE IA의 목업 표가 8종 각각에 서피스·수록 상태를 명명하고, index·style-guide·tokens.css(DESIGN 파생·충돌 시 스파인 우선)까지 배선. 스파인 우선 원칙은 양 파일 모두 명시. 개정 이음새 처리가 특히 모범적: 관리 목업의 구계약(우회 불가 3종) 잔존을 표 안에서 직접 고지("현행 계약은 4종·스파인 우선")하고, 2026-08-17 v1.x 표면의 목업 부재를 의도된 동결로 선언(제작 시점 = 해당 에픽 착수)했다. DESIGN Components 도입부도 동일 선언으로 정합.

## 6. Bloat & overspecification — strong

EXPERIENCE는 표 중심 규율 유지 — IA 실현 FR 열의 밀도는 전부 배지 판정([MVP]/[v1.x]/슬롯) 부하를 진다. Foundation 접점 불릿이 개정으로 길어졌으나(9줄) PRD §11.8 재확정·접점 형태 확정(앱 내 서피스)·비목표 정합까지 결정 부하가 실려 있어 재진술이 아니다. DESIGN 산문은 에디토리얼 보이스 범위 내 — 신규 3종 불릿의 사유 문장("실행은 기계, 승인은 사람" 등)은 규칙의 근거라 장식이 아니다. 제거 권고 없음.

## 7. Inheritance discipline — adequate

sources 2건(PRD.md·PRD-addendum.md) 실재·해석. UJ 5종 제목 축자 일치, FR-1~38 전량이 IA 표(37종) + 전역 골격 문장(FR-25)으로 매핑. 우회 불가 4종 목록·순서 출처(§6.1 정본) 정확, AD-13.1 본인 승인의 내용도 아키텍처 원문과 일치 확인. 용어집 준수 양호(컨텍스트 메시로 통일 — R1 low 해소). [MVP]/[v1.x] 배지 규율(집중 점검 d)은 IA·컴포넌트·상태·플로우 전반에 일관 적용 — 랭크 1~4는 무슬롯 배지, 그 외는 슬롯 배지로 Foundation 선언과 정합.

### Findings

- **medium** 아키텍처 스파인과의 참조 관계 비대칭 — 스파인이 아키텍처 결정을 2곳에서 인용하면서(AD-13.1 — AI Trust·UJ-3, load-bearing / "아키텍처 취소 규칙 준용" — UJ-5) sources frontmatter에 아키텍처 문서가 없어 소비자가 선언된 소스만으로 참조를 해석할 수 없다. 역방향이 더 아프다: ARCHITECTURE-SPINE.md AD-13이 **[SUPERSEDES — UX EXPERIENCE.md 취소 규칙]**을 명시 선언("`sideEffect: final` 스텝을 지난 런의 취소는 확인 다이얼로그 요구 — UX 문서 갱신 제안 대상")했는데, 이번 개정이 Interaction Primitives 취소 불릿("확인 다이얼로그 없이 즉시")을 미갱신해 알려진 충돌이 방치됐다 (EXPERIENCE.md frontmatter·Interaction Primitives 취소 vs ARCHITECTURE-SPINE.md AD-13·AD-13.1). *Fix:* sources에 `../03-architecture/ARCHITECTURE-SPINE.md` 추가 + 취소 불릿에 final 스텝 예외 반영(기존 [ASSUMPTION]은 해소 처리).
- **low** 서피스명 "코딩 세션" vs PRD 용어집 "코딩 에이전트 세션" — UI 라벨 축약이면 등가 선언 1회 필요 (EXPERIENCE.md IA 9행 vs PRD §3). *Fix:* IA 행 또는 Foundation에 "(용어집: 코딩 에이전트 세션)" 부기.
- **low** IA 관리 행의 FR-37 조정이 `[v1.x 슬롯]`인데 Foundation은 랭크 1~4(FR-37 포함)를 "행동 계약까지 정의"로 선언 — 패널(읽기, 완결 계약)과 조정 편집기(슬롯)의 의도된 분리라면 그 취지가 미명시. 같은 행에 FR-9 강제 게이트 정책 슬롯(UJ-1 v1.x 6단계가 "관리 서피스의 v1.x 정책 슬롯"으로 지목)도 미기재 (EXPERIENCE.md IA 8행 vs Foundation·UJ-1). *Fix:* 관리 행 FR-37 슬롯에 "패널은 완결 계약, 조정 편집기만 슬롯" 부기 + FR-9 정책 슬롯 추가.

## 8. Shape fit — strong

DESIGN 정본 순서 8절 전부 존재·순서 준수. EXPERIENCE 필수 기본 8종 + 트리거 조건 2종(Responsive, Inspiration) + 발명 섹션 2종(AI Trust & Provenance, Background Jobs & Notifications — 각각 사유 명시) 유지. 개정이 신규 섹션을 만들지 않고 기존 골격의 확장으로 흡수한 것은 올바른 선택. 키보드 계약의 개정 누락 1건과 배지 어휘 표류만 남는다.

### Findings

- **medium** `g s` 단축키가 Interaction Primitives 키보드 계약에 누락 — IA 서피스 9 행은 진입을 "코딩 세션 열기 / `g s`"로 정의했으나 키보드 불릿은 `g b/d/w/c/n/j`까지만 나열한다. 충돌은 없으나(g-프리픽스 7자 전부 유일) 키보드 맵의 단일 계약 지점이 IA와 어긋나, 구현이 어느 쪽을 읽느냐로 갈린다 (EXPERIENCE.md Interaction Primitives 키보드 vs IA 9행). *Fix:* 키보드 불릿에 "`g s` 코딩 세션 `[v1.x]`" 추가.
- **low** 배지 어휘 표류 — 캘린더 행 `[v1 선택 슬롯]`은 선언된 배지 집합([MVP]/[v1.x]) 밖 표기(PRD "v1 선택 기능"의 직수입), work-item-card 행은 무괄호 "v1.x:" 혼용 (EXPERIENCE.md IA 5행·Component Patterns work-item-card). *Fix:* `[v1.x 선택 슬롯]`·`[v1.x]`로 정규화.
- **low** IA 전역 골격 "레일(프로젝트 스위처 + 9 서피스)"가 진입 열과 불일치 — 레일 상주는 5종(보드·문서·워크스페이스·캘린더·관리)이고 노티·잡은 상단 바, 상세·코딩 세션은 문맥 진입이다(동결 목업의 레일도 7항목) (EXPERIENCE.md IA 전역 골격 vs 진입 열). *Fix:* "레일(프로젝트 스위처 + 주 서피스) — 상주 목록은 진입 열 참조"로 완화.
- **low** 전역 검색 "워크 아이템·문서·세션 통합 검색"의 "세션" 지시 대상 모호 — 워크스페이스 채팅 세션인지 코딩 세션(소유자 전용 — 검색 노출 시 권한 규칙 필요)인지 미정 (EXPERIENCE.md Interaction Primitives 검색/필터 vs State Patterns 코딩 세션 permission 셀). *Fix:* 검색 대상 세션의 종류·권한 스코프 한 줄 명시.

## 접근성 보충 (집중 점검 f)

Accessibility Floor의 전역 규칙(키보드 전 기능, aria-live, 타깃 24px, 이중 부호화)이 신규 컴포넌트 대부분을 포괄한다 — skill-run-card의 진행은 job-status-chip aria-live 규칙이, 질문 전환은 approval-request-card 낭독 규칙이 커버하고, session-history-list는 정적 목록이라 전역 규칙으로 충분하다. 남는 것: ai-involvement-panel의 상태 낭독 충돌(high — §3에 병합)과, 코딩 세션 서피스의 스트리밍 낭독·입력 중 g-프리픽스 서스펜션 계약이 슬롯 유보에 묵시 포함된 점(**low** — 유보 문구 "상세 상태 계약은 FR-26 에픽 착수 시 확장"에 "접근성 계약 포함"을 명시 권장. EXPERIENCE.md State Patterns 코딩 세션 행).

## Mechanical notes

- **R1 회귀 점검**: R1의 high 2(cancelled 전경·destructive 다크)·med 5(모드 해석 규칙, mcp-connect-card, offline-badge 배치, 목업 링크, FR-4 위임)·low 8(frontmatter name 키, Mermaid `<br/>`, UJ-3 승인 횟수, 토스트 통일, 상단 바 위임, 컨텍스트 메시 용어, destructive hex 토큰화, 상세 offline 본문) 전량 반영 확인 — 회귀 없음.
- **frontmatter**: 양 파일 `name:` 정상, status: final, updated: 2026-08-17 동기. EXPERIENCE `design_ref` 해석. sources 경로(../01-product/PRD.md·PRD-addendum.md) 실재.
- **상호 참조**: 목업 11파일 링크 전부 실재. `mockups/tokens.css` 파생 선언 양 파일 일치. PRD §11.10·§11.11·§6.1·§8 인용 지점 전부 원문과 일치. AD-13.1 인용 내용은 정확하나 소스 미선언(§7 med).
- **Mermaid**: UJ-1 다이어그램 문법 유효(`<br/>` 적용, 점선 엣지 정상).
- **명칭 일관**: 컴포넌트 18종 3중(frontmatter·DESIGN 불릿·EXPERIENCE 행) 표기 동일. 워크 아이템 ID·문서 앵커 형식 유지. "MVP 15종" 셈 정확.
- **의미 계열 침범 검사**: 신규 3종의 앰버 사용 0(ai-involvement-panel은 "주 버튼 없음"까지 명시), 파선 사용 0(skill-run-card 실선 사유 명시), 틴트 위 ink-muted 0.

---

**심각도 집계**: critical 0 · high 3 · medium 4 · low 8
