# Spine Pair Review — Waggle

## Overall verdict

계약으로서 소비 가능하다. UJ 4종·FR 23종 전량이 축자 이름으로 매핑되고, 컴포넌트 14종이 양 파일에 1:1로 존재하며, 대비 수치는 재계산 검증 결과 실측치가 정확했다(ink-primary 17.85:1, ink-muted/raised 4.76:1, ink-muted/sunken 4.34:1 모두 일치). 다만 토큰 층위에서 스파인이 자기 하드 룰과 모순되는 조합 2건(high)이 있어 아키텍처 소비 전 수정이 필요하고, offline-badge 배치·FR-4 관련성 기준 위임 등 중간 심각도 봉합 지점이 5건 있다. 깨진(broken) 카테고리는 없다.

## 1. Flow coverage — strong

PRD §2.3의 UJ-1~4 이름을 추출해 EXPERIENCE.md Key Flows와 대조. 4개 여정 모두 축자 동일 제목, 이름 있는 주인공(지훈/수진/민아/수진), 번호 단계, **클라이맥스** 명시 비트, 실패 경로를 갖춘다. UJ-1은 MVP 축약판/v1.x 완성판 이중 서술로 PRD의 "여정은 v1.x 기준, MVP 절단선은 §6" 구조를 정확히 승계했다. IA 테이블이 FR-1~23 전량을 서피스에 매핑(v1.x는 슬롯 표기)해 요구사항 커버리지도 누락 없음.

### Findings

- **low** UJ-3 클라이맥스 "승인 두 번으로 스스로 끝냈다"가 자체 단계와 불일치 — 플로우 안의 승인은 계획 승인 1회뿐(EXPERIENCE.md UJ-3 단계 2~5). *Fix:* "승인 한 번"으로 수정하거나 두 번째 승인(예: 결과 첨부 시 게이트)이 실재하면 단계에 명시.
- **low** UJ-1 Mermaid 노드 라벨의 `\n`(`C[번들 내보내기\n스니펫 복사 / MCP 리소스]`)은 기본 Mermaid 설정에서 리터럴 텍스트로 렌더된다. *Fix:* `<br/>` 사용 또는 라벨을 따옴표로 감싸기.

## 2. Token completeness — adequate

frontmatter 색 52토큰(라이트 26 + 다크 26 완전 쌍), 타이포 9롤, rounded 4단, spacing 12항 추출. 본문·components의 모든 `{path.to.token}` 참조(약 70건)를 대조 — 미해석 참조 0건, hex 없는 색 토큰 0건, 라이트/다크 쌍 누락 0건. 부하 조합 대비 목표는 Colors 절에 실측치로 명시되어 있고 표본 재계산 결과 정확했다. 그러나 정의된 토큰들의 *조합*에서 스파인이 자기 하드 룰을 위반하는 지점이 있다.

### Findings

- **high** `job-status-chip`의 cancelled 조합(`cancelled-background: {colors.surface-sunken}` + `cancelled-foreground: {colors.ink-muted}`)이 자체 하드 룰("sunken 위 텍스트는 ink-secondary 이상만 허용")과 Do's and Don'ts 금지 행을 정면 위반 — 실측 4.34:1로 12px 라벨의 AA(4.5:1) 미달 (DESIGN.md frontmatter components.job-status-chip; 하드 룰은 Colors 절·Do's and Don'ts). *Fix:* `cancelled-foreground`를 `{colors.ink-secondary}`(sunken 위 6.92:1)로 교체.
- **high** `button-destructive`의 `foreground: '#FFFFFF'` 하드코딩이 다크 모드에서 파탄 — `danger-dark`(#FCA5A5) 배경 위 흰 텍스트는 약 1.9:1 (DESIGN.md frontmatter components.button-destructive). 라이트(#B91C1C 위 6.49:1)는 통과. *Fix:* 다크용 전경 규칙 추가(예: `#450A0A` 계열 — #FCA5A5 위 약 8.5:1) 또는 다크 모드 파괴 버튼의 배경·전경 쌍을 명시.
- **medium** 라이트→다크 토큰 해석 규칙이 암묵적 — components는 라이트 토큰명만 참조하고, "다크 모드에서 `{colors.X}`는 `X-dark`로 해석된다"는 규칙이 문서 어디에도 없다. 네이밍 관례로 추론 가능하나 계약으로서는 미확정 (DESIGN.md Brand & Style "라이트/다크 듀얼 1급" 선언과 frontmatter 사이의 공백). *Fix:* Colors 절 도입부에 해석 규칙 한 줄 명시.
- **low** `button-destructive.foreground`만 토큰이 아닌 raw hex — 위 다크 규칙 수정 시 함께 토큰화 권장.

## 3. Component coverage — adequate

양 파일에서 쓰인 컴포넌트명 전수 추출: 14종(work-item-card, context-bundle-panel, ai-draft-badge, ai-draft-card, provenance-chip, doc-status-badge, noti-item, approval-request-card, job-status-chip, offline-badge, button-primary/secondary/ghost/destructive) 모두 DESIGN.md.Components(시각)와 EXPERIENCE.md.Component Patterns(행동) 양쪽에 실질 규칙 행 보유 — 한 단어 설명 없음, 이름 1:1 일치. shadcn 상속분(Dialog, Toast, Skeleton, Tabs 등)은 "기본값이 계약"으로 명시 위임되어 정당. 다만 산문에서 이름이 불리는 비상속 요소 일부가 스펙 밖에 있다.

### Findings

- **medium** "내 AI 연결" 카드(문서 허브 온보딩, FR-3의 UX 표면이자 Inspiration 절이 "첫 실행 경험의 시작점"으로 지목한 요소)가 어느 쪽 Components에도 없다 — 행동은 IA 절에 3상태(스니펫 복사→연결 감지 전환→문서 목록)로 서술되나 시각 스펙 부재 (EXPERIENCE.md IA 불릿 vs DESIGN.md Components). *Fix:* DESIGN.md Components에 카드 시각 스펙 1행 추가(또는 approval-request-card류 기존 컨테이너 재사용 명시), EXPERIENCE.md Component Patterns에 행 승격.
- **low** 상단 바 크롬(잡 인디케이터, 노티 벨)과 일괄 바(체크박스 다중 선택)가 행동만 있고 컴포넌트 행이 없다 — shadcn 기본 배지/바로 커버 가능하나 명시가 없다. *Fix:* Component Patterns에 "상단 바" 통합 행 하나로 처리 가능.
- **low** "되돌리기 스낵바"(ai-draft-card, Interaction Primitives)와 "토스트"(Background Jobs)가 별개 명칭으로 등장 — 동일 shadcn Toast의 두 용법인지 별개 요소인지 불명. *Fix:* 한 용어로 통일하고 (액션 있는/없는) 변형으로 구분.

## 4. State coverage — strong

State Patterns 테이블이 IA 8 서피스 전부를 empty / cold-load / error / offline-degraded / permission-denied 5열로 완주 — 셀 공백 없음, 각 셀에 실질 처치. focus는 Accessibility Floor에서 전역 규칙(shadcn ring 상속, Focus Not Obscured)으로 커버 — 서피스별 반복보다 방어 가능한 선택. 잡 5상태·노티 2상태는 전용 섹션 상호참조로 일원화. 오프라인 충돌 처리·fail-open/closed 등 아키텍처 위임 지점은 [ASSUMPTION] 태그로 정직하게 표시됨.

### Findings

- **medium** offline-badge 배치 계약이 파일 간 불일치 — DESIGN.md는 "보드 상단과 번들 패널 상단에 나타난다"로 2곳 한정인데, EXPERIENCE.md State Patterns는 캘린더 offline 셀에도 offline-badge를 요구하고, 문서 허브 offline 셀은 배지 없이 "열람 가능"만 서술 (DESIGN.md Components.offline-badge vs EXPERIENCE.md State Patterns 캘린더·문서 허브 행). *Fix:* DESIGN.md의 배치 문구를 "저하 동작 중인 서피스 상단"으로 일반화하거나, EXPERIENCE 표의 배지 사용처를 2곳으로 정리 — 한쪽으로 확정.
- **low** 워크 아이템 상세의 offline 셀이 번들 패널만 다루고 본문(코멘트·개인 문서 편집)의 저하 동작은 미서술. *Fix:* 보드 행의 "편집 로컬 큐잉" 규칙 준용을 한 줄 명시.

## 5. Visual reference coverage — adequate

mockups/·wireframes/ 디렉터리는 존재하지 않고, imports/와 .working/은 빈 디렉터리 — 고아 파일 0건, 불특정 참조 0건. 스파인 본문에도 목업 인라인 링크가 전무하다. 스파인 단독으로 자기완결적이므로 현재 상태로 소비는 가능하나, .memlog.md가 "키 스크린 목업 3종(스프린트 보드/스토리 상세+번들/워크스페이스) 렌더 결정·병렬 착수"를 기록하고 있어 링크 배선이 예정된 미완 상태다.

### Findings

- **medium** 결정된 목업 3종의 링크 지점이 스파인에 없다 — 목업이 링크 없이 착지하면 즉시 고아가 된다 (.memlog.md 결정 vs EXPERIENCE.md IA/Key Flows). *Fix:* 목업 완료 시 예시 스파인 관례대로 IA 절에 "→ Composition reference: mockups/…. Spine wins on conflict." 행 추가 — 3종 각각 해당 서피스에.

## 6. Bloat & overspecification — strong

DESIGN.md 산문은 에디토리얼 보이스 범위 내에서 절제됨 — waggle 은유는 3문장, Colors의 실측 대비 수치는 하드 룰의 근거로 부하를 지므로 장식이 아니다. EXPERIENCE.md는 표 중심으로 규율 유지 — 페르소나·FR·범위의 통짜 재진술 없음, IA 테이블의 실현 FR 열은 밀도가 높지만 전부 결정 부하(MVP/v1.x 슬롯 판정)를 진다. Inspiration & Anti-patterns의 각 항목은 "UX 함의"를 동반해 자리를 번다. 클라이맥스 비트의 서사("30분이 클릭 한 번이 된다")는 PRD 축자 승계로 허용 범위. 제거 권고 대상 없음.

## 7. Inheritance discipline — strong

sources frontmatter 2건(prd.md, addendum.md) 모두 WS 기준 상대 경로로 해석됨 — 실재 확인. UJ 4종 제목 축자 일치, FR-1~23 번호·의미 일치(우회 불가 3종 목록, v1.x 배정, SM-1/SM-C1 견제 연동까지 정확). 용어집 §3의 팀 문서/개인 문서/컨텍스트 계약/번들/잡/노티/승인 요청/권한 게이트/의식/파티/프레즌스/감사 로그가 양 스파인에서 동일하게 사용됨. 컴포넌트명 14종이 두 파일 전 섹션에서 동일. addendum §A(shadcn 전제)·§C(온보딩 확인 메모 해소)·§D(시장 가드레일)의 승계도 각각 [ASSUMPTION]·IA 불릿·Inspiration 절로 추적 가능.

### Findings

- **medium** FR-4가 "항목 '관련성' 판정 기준 자체는 UX/아키텍처 단계 과제로 위임"이라 명시했는데, UX 스파인이 이를 정의하지도 명시적으로 재위임하지도 않았다 — 부적합 표시(사후 견제)만 있다 (prd.md FR-4 결과 3항 vs EXPERIENCE.md Component Patterns context-bundle-panel 행). *Fix:* Foundation 또는 번들 패널 행에 "[ASSUMPTION: 관련성 판정 기준은 아키텍처 단계로 위임 — UX 계약은 부적합 표시·부적합률 측정까지]" 한 줄로 위임을 확정.
- **low** 용어 표류: PRD 용어집은 "컨텍스트 메시"인데 EXPERIENCE.md Foundation·IA는 "P2P 메시"로 지칭 (EXPERIENCE.md Foundation MVP vs v1.x 불릿). *Fix:* 용어집 표기로 통일.

## 8. Shape fit — strong

DESIGN.md 섹션은 정본 순서 8종 전부 존재·순서 준수(Brand & Style → Colors → Typography → Layout & Spacing → Elevation & Depth → Shapes → Components → Do's and Don'ts). EXPERIENCE.md 필수 기본 8종 전부 존재, 트리거 조건 섹션 2종(Responsive & Platform — 다중 뷰포트 웹이므로 해당, Inspiration & Anti-patterns — 시장 가드레일 승계이므로 해당) 존재. 발명 섹션 2종(AI Trust & Provenance, Background Jobs & Notifications)은 각각 "제품 고유 섹션" 사유가 명시돼 있고 — 전자는 SM-C1 견제의 UX 층위 구현, 후자는 PRD §4.5 확정 기둥 — 이 제품에서 가장 부하가 큰 두 행동 계약이므로 존재가 정당하다. 탈락 기본 없음.

## Mechanical notes

- **frontmatter 키 불일치**: EXPERIENCE.md가 예시 관례(`name:`)와 달리 `title:`을 쓴다 — 파서가 name을 기대하면 무명 문서가 된다. DESIGN.md는 `name: "Waggle"` 정상.
- **Mermaid**: UJ-1 다이어그램의 `\n` 리터럴 렌더 문제(§1 참조) 외 문법 유효 — 점선 엣지 라벨(`-.텍스트.->`) 정상.
- **깨진 상호참조 없음**: `./DESIGN.md` ↔ `./EXPERIENCE.md` 상호 링크, sources 상대 경로, research-market.md 언급(소스 폴더에 실재) 모두 해석됨.
- **명칭 일관**: 워크 아이템 ID 예시(`WGL-142`, `WGL-88`)와 문서 앵커 형식(`아키텍처.md §4.2`)이 양 파일에서 동일 형식 유지.
- **frontmatter 완결성**: DESIGN.md components의 컴포넌트 간 참조(`{components.button-primary}` 등 4건)는 spec의 resolver-flattening 관례에 부합.

---

**심각도 집계**: critical 0 · high 2 · medium 5 · low 8
