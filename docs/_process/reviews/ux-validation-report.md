# Validation Report — Waggle

- **DESIGN.md:** `docs/02-ux/DESIGN.md`
- **EXPERIENCE.md:** `docs/02-ux/EXPERIENCE.md`
- **Run at:** 2026-08-15T10:00+09:00
- **실행 렌즈:** 루브릭 워커(`review-rubric.md`) + 입력 대조(`reconcile-prd.md`)

## Overall verdict

계약으로서 소비 가능하다. UJ 4종·FR 23종 전량이 축자 이름으로 매핑되고, 컴포넌트가 양 파일에 1:1로 존재하며, 대비 수치는 재계산 검증 결과 실측치가 정확했다(ink-primary 17.85:1 등). 토큰 층위에서 스파인이 자기 하드 룰과 모순되는 조합 2건(high)이 발견되었고, offline-badge 배치·FR-4 관련성 기준 위임 등 중간 심각도 봉합 지점이 5건 있었다. 깨진(broken) 카테고리는 없다.

입력 대조는 GAP 11건(med 3·low 8)과 태그 없는 가정 4건을 추가로 찾았다 — 감사 로그 팀원 접근권의 내부 모순(FR-23), SM-C2/C3 카운터 지표의 UX 견제 부재, FR-6 관계·첨부 표면 누락이 상위 3건.

**본 리포트의 모든 발견(critical 0 · high 2 · medium 8 · low 16 · 무단 해소 4)은 Finalize 단계에서 스파인에 반영 완료되었다** — 반영 내역은 `.memlog.md`의 change 항목 5건 참조. 아래 발견 목록은 반영 전 상태의 기록이다.

## Category verdicts

- Flow coverage — **strong**
- Token completeness — **adequate**
- Component coverage — **adequate**
- State coverage — **strong**
- Visual reference coverage — **adequate**
- Bloat & overspecification — **strong**
- Inheritance discipline — **strong**
- Shape fit — **strong**

## Findings by severity

### Critical (0)

없음.

### High (2) — 반영 완료

**[Token completeness]** — job-status-chip cancelled 조합의 자기 하드 룰 위반 (DESIGN.md frontmatter)
`cancelled-foreground: ink-muted` + `cancelled-background: surface-sunken`이 "sunken 위 ink-muted 금지" 하드 룰과 AA(4.34:1 < 4.5:1)를 위반.
Fix(적용됨): cancelled-foreground를 `ink-secondary`로 교체.

**[Token completeness]** — button-destructive 다크 모드 대비 파탄 (DESIGN.md frontmatter)
`foreground: '#FFFFFF'` 하드코딩이 다크 danger-dark(#FCA5A5) 위 약 1.9:1.
Fix(적용됨): `danger-foreground`/`danger-foreground-dark`(#450A0A, 약 8.5:1) 토큰 신설 + 참조 전환.

### Medium (8) — 반영 완료

**[State coverage]** — offline-badge 배치 계약의 파일 간 불일치 → DESIGN.md 배치 문구를 "저하 동작 중인 서피스 상단"으로 일반화, EXPERIENCE 표와 정렬.
**[Component coverage]** — "내 AI 연결" 카드 시각 스펙 부재 → `mcp-connect-card` 컴포넌트 신설(양 파일).
**[Token completeness]** — 라이트→다크 토큰 해석 규칙 암묵 → Colors 절에 모드 해석 규칙 명문화.
**[Inheritance discipline]** — FR-4 관련성 판정 기준 위임 미확정 → 번들 패널 행에 아키텍처 위임 확정 + [ASSUMPTION].
**[Visual reference coverage]** — 목업 3종 링크 지점 부재 → IA·Components에 구성 참조 링크 배선, spine-only 서피스 명시.
**[Reconcile G1]** — 감사 로그가 권한 보유자 전용 서피스에 갇혀 FR-23(팀원 조회권)과 모순 → 감사 로그 탭만 전 팀원 열람으로 IA·State Patterns 세분화.
**[Reconcile G2]** — SM-C2(자동 액션 총량)·SM-C3(문서 스팸) 견제 UX 부재 → Anti-patterns에 "카운터 지표의 성과화 금지" 룰 신설.
**[Reconcile G3]** — FR-6 관계(부모/블로킹)·첨부의 UX 표면 부재 → 상세 구성에 첨부·관계 추가, work-item-card에 블로킹 이중 부호화 표시.

### Low (16) — 반영 완료

- UJ-3 클라이맥스 "승인 두 번" 단계 불일치 → "계획 승인 한 번"으로 정정.
- UJ-1 Mermaid `\n` 리터럴 렌더 → `<br/>`로 교체.
- button-destructive raw hex → 토큰화(High 2 수정에 포함).
- 상단 바 크롬·일괄 바 컴포넌트 행 부재 → shadcn 위임 명시.
- "되돌리기 스낵바"/"토스트" 용어 이원화 → shadcn Toast 2변형으로 통일.
- 워크 아이템 상세 offline 셀의 본문 편집 미서술 → 로컬 큐잉 준용 명시.
- "P2P 메시" 용어 표류 → 용어집 표기 "컨텍스트 메시"로 통일.
- EXPERIENCE frontmatter `title:` → `name:` (기계 노트).
- Reconcile G4~G11: DoD 강제 게이트 팀 정책 슬롯 복원, 프레즌스 충돌 경고 노티 슬롯, 외부 캘린더 단방향 조회 슬롯, provenance-chip 출처 3형 확장, doc-status-badge "초안" 라벨, FR-4 관련성 위임 명시(G9=med와 동일 건), 플래닝 포커 쟁점 요약 복원, 기획자 아이디어션 파티 v2 슬롯.

### 무단 해소 태그 부여 (4) — 반영 완료

노티 수신함 인라인 승인/반려 예외, 캘린더 비공개 일정 "바쁨" 표시, 잡 취소 무확인 즉시 실행, 컨텍스트 서버의 클라이언트 접속 감지 — 4건 모두 [ASSUMPTION] 태그와 아키텍처 재검증 표시 부여.

## Mechanical notes

- 깨진 상호참조 없음 — 스파인 상호 링크·sources 상대 경로 전부 해석됨.
- 워크 아이템 ID(`WGL-142`)·문서 앵커(`아키텍처.md §4.2`) 형식 양 파일 일관.
- DESIGN components의 컴포넌트 간 참조 4건은 spec의 resolver-flattening 관례에 부합.

## Reviewer files

- `review-rubric.md` — 루브릭 워커 (8 카테고리)
- `reconcile-prd.md` — 입력 대조 (PRD·addendum·brainstorm-intent)
