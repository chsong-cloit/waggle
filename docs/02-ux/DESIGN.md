---
name: "Waggle"
description: 개발팀용 AI 통합 플랫폼 — 승인된 팀 컨텍스트 유통망 위의 AI 네이티브 스프린트 도구. 신뢰할 수 있는 도구의 시각 언어.
status: final
created: 2026-08-15
updated: 2026-08-17
sources:
  - ../01-product/PRD.md
  - ../01-product/PRD-addendum.md
colors:
  # ── Neutral slate (light) ──
  surface-base: '#F8FAFC'
  surface-raised: '#FFFFFF'
  surface-sunken: '#F1F5F9'
  ink-primary: '#0F172A'
  ink-secondary: '#475569'
  ink-muted: '#64748B'
  border: '#E2E8F0'
  border-strong: '#CBD5E1'
  # ── Honey amber accent (light) ──
  accent: '#F59E0B'
  accent-foreground: '#451A03'
  accent-strong: '#92400E'
  # ── AI draft marker (light) ──
  ai-draft: '#6D28D9'
  ai-draft-surface: '#F5F3FF'
  ai-draft-border: '#C4B5FD'
  # ── Status (light) ──
  success: '#15803D'
  success-surface: '#F0FDF4'
  warning: '#A16207'
  warning-surface: '#FEFCE8'
  danger: '#B91C1C'
  danger-surface: '#FEF2F2'
  danger-foreground: '#FFFFFF'
  running: '#1D4ED8'
  running-surface: '#EFF6FF'
  # ── Doc grade (light) ──
  doc-team: '#0F766E'
  doc-team-surface: '#F0FDFA'
  doc-personal: '#57534E'
  doc-personal-surface: '#F5F5F4'
  # ── Neutral slate (dark) ──
  surface-base-dark: '#0F172A'
  surface-raised-dark: '#1E293B'
  surface-sunken-dark: '#020617'
  ink-primary-dark: '#F1F5F9'
  ink-secondary-dark: '#CBD5E1'
  ink-muted-dark: '#94A3B8'
  border-dark: '#334155'
  border-strong-dark: '#475569'
  # ── Honey amber accent (dark) ──
  accent-dark: '#FBBF24'
  accent-foreground-dark: '#451A03'
  accent-strong-dark: '#FCD34D'
  # ── AI draft marker (dark) ──
  ai-draft-dark: '#C4B5FD'
  ai-draft-surface-dark: '#2E1065'
  ai-draft-border-dark: '#6D28D9'
  # ── Status (dark) ──
  success-dark: '#4ADE80'
  success-surface-dark: '#052E16'
  warning-dark: '#FACC15'
  warning-surface-dark: '#422006'
  danger-dark: '#FCA5A5'
  danger-surface-dark: '#450A0A'
  danger-foreground-dark: '#450A0A'
  running-dark: '#93C5FD'
  running-surface-dark: '#172554'
  # ── Doc grade (dark) ──
  doc-team-dark: '#5EEAD4'
  doc-team-surface-dark: '#042F2E'
  doc-personal-dark: '#D6D3D1'
  doc-personal-surface-dark: '#292524'
typography:
  display:
    fontFamily: 'Pretendard'
    fontSize: 24px
    fontWeight: '700'
    lineHeight: '1.3'
    letterSpacing: -0.01em
  heading:
    fontFamily: 'Pretendard'
    fontSize: 18px
    fontWeight: '600'
    lineHeight: '1.4'
  heading-sm:
    fontFamily: 'Pretendard'
    fontSize: 15px
    fontWeight: '600'
    lineHeight: '1.45'
  body:
    fontFamily: 'Pretendard'
    fontSize: 14px
    fontWeight: '400'
    lineHeight: '1.6'
  body-sm:
    fontFamily: 'Pretendard'
    fontSize: 13px
    fontWeight: '400'
    lineHeight: '1.5'
  label:
    fontFamily: 'Pretendard'
    fontSize: 12px
    fontWeight: '500'
    lineHeight: '1.4'
    letterSpacing: 0.02em
  caption:
    fontFamily: 'Pretendard'
    fontSize: 12px
    fontWeight: '400'
    lineHeight: '1.4'
  mono:
    fontFamily: 'JetBrains Mono'
    fontSize: 13px
    fontWeight: '400'
    lineHeight: '1.6'
  mono-sm:
    fontFamily: 'JetBrains Mono'
    fontSize: 11px
    fontWeight: '400'
    lineHeight: '1.4'
rounded:
  sm: 4px
  md: 6px
  lg: 10px
  full: 9999px
spacing:
  '1': 4px
  '2': 8px
  '3': 12px
  '4': 16px
  '5': 20px
  '6': 24px
  '8': 32px
  '10': 40px
  gutter: 16px
  pad-card: 12px
  pad-card-dense: 8px
  row-gap-dense: 4px
components:
  work-item-card:
    background: '{colors.surface-raised}'
    border: '1px solid {colors.border}'
    radius: '{rounded.md}'
    padding: '{spacing.pad-card-dense}'
    title: '{typography.body-sm}'
    id: '{typography.mono-sm}'
    id-color: '{colors.ink-muted}'
  context-bundle-panel:
    background: '{colors.surface-base}'
    border-left: '1px solid {colors.border}'
    section-title: '{typography.heading-sm}'
    item-source: '{typography.mono-sm}'
    item-source-color: '{colors.ink-secondary}'
    export-button: '{components.button-primary}'
  ai-draft-badge:
    background: '{colors.ai-draft-surface}'
    foreground: '{colors.ai-draft}'
    border: '1px solid {colors.ai-draft-border}'
    radius: '{rounded.sm}'
    typography: '{typography.label}'
  ai-draft-card:
    background: '{colors.ai-draft-surface}'
    border: '1px dashed {colors.ai-draft-border}'
    radius: '{rounded.md}'
    padding: '{spacing.pad-card}'
    badge: '{components.ai-draft-badge}'
  provenance-chip:
    background: '{colors.surface-sunken}'
    foreground: '{colors.ink-secondary}'
    typography: '{typography.mono-sm}'
    radius: '{rounded.sm}'
    icon: 'document-anchor'
  doc-status-badge:
    team-background: '{colors.doc-team-surface}'
    team-foreground: '{colors.doc-team}'
    personal-background: '{colors.doc-personal-surface}'
    personal-foreground: '{colors.doc-personal}'
    draft-background: '{colors.surface-sunken}'
    draft-foreground: '{colors.ink-secondary}'
    skill-background: '{colors.doc-team-surface}'
    skill-foreground: '{colors.doc-team}'
    radius: '{rounded.sm}'
    typography: '{typography.label}'
  ai-involvement-panel:
    background: '{colors.surface-base}'
    border: '1px solid {colors.border}'
    radius: '{rounded.md}'
    section-title: '{typography.heading-sm}'
    stage-label: '{typography.label}'
    stage-label-color: '{colors.ink-secondary}'
    done-chip: '{components.job-status-chip}'
    pending-badge: '{components.ai-draft-badge}'
  session-history-list:
    row-background: '{colors.surface-raised}'
    row-border: '1px solid {colors.border}'
    client-type: '{typography.label}'
    timestamp: '{typography.mono-sm}'
    timestamp-color: '{colors.ink-muted}'
    privacy-note: '{typography.caption}'
    privacy-note-color: '{colors.ink-secondary}'
  skill-run-card:
    background: '{colors.surface-raised}'
    border: '1px solid {colors.border-strong}'
    radius: '{rounded.md}'
    padding: '{spacing.pad-card}'
    skill-name: '{typography.heading-sm}'
    step-list: '{typography.body-sm}'
    status-chip: '{components.job-status-chip}'
    output-draft: '{components.ai-draft-card}'
  mcp-connect-card:
    background: '{colors.surface-raised}'
    border: '1px solid {colors.border-strong}'
    radius: '{rounded.lg}'
    padding: '{spacing.4}'
    snippet-block: '{typography.mono}'
    snippet-background: '{colors.surface-sunken}'
    connected-background: '{colors.success-surface}'
    connected-foreground: '{colors.success}'
    copy-button: '{components.button-primary}'
  noti-item:
    background: '{colors.surface-raised}'
    unread-indicator: '{colors.accent}'
    action-required-border: '2px solid {colors.accent}'
    title: '{typography.body-sm}'
    meta: '{typography.caption}'
    meta-color: '{colors.ink-muted}'
  approval-request-card:
    background: '{colors.surface-raised}'
    border: '1px solid {colors.border-strong}'
    radius: '{rounded.md}'
    padding: '{spacing.pad-card}'
    approve-button: '{components.button-primary}'
    reject-button: '{components.button-secondary}'
    policy-ref: '{typography.mono-sm}'
  job-status-chip:
    radius: '{rounded.full}'
    typography: '{typography.label}'
    queued-background: '{colors.surface-sunken}'
    queued-foreground: '{colors.ink-secondary}'
    running-background: '{colors.running-surface}'
    running-foreground: '{colors.running}'
    done-background: '{colors.success-surface}'
    done-foreground: '{colors.success}'
    failed-background: '{colors.danger-surface}'
    failed-foreground: '{colors.danger}'
    cancelled-background: '{colors.surface-sunken}'
    cancelled-foreground: '{colors.ink-secondary}'
    unknown-background: '{colors.surface-sunken}'
    unknown-foreground: '{colors.ink-secondary}'
    unknown-border: '1px solid {colors.border-strong}'
  offline-badge:
    background: '{colors.warning-surface}'
    foreground: '{colors.warning}'
    radius: '{rounded.sm}'
    typography: '{typography.label}'
  button-primary:
    background: '{colors.accent}'
    foreground: '{colors.accent-foreground}'
    radius: '{rounded.md}'
    typography: '{typography.label}'
  button-secondary:
    background: '{colors.surface-raised}'
    foreground: '{colors.ink-primary}'
    border: '1px solid {colors.border-strong}'
    radius: '{rounded.md}'
  button-ghost:
    background: 'transparent'
    foreground: '{colors.ink-secondary}'
    radius: '{rounded.md}'
  button-destructive:
    background: '{colors.danger}'
    foreground: '{colors.danger-foreground}'
    radius: '{rounded.md}'
---

> **⚠ 팔레트 폐기 (2026-08-26).** 이 문서의 색 값(뉴트럴 슬레이트 · 허니 앰버 액센트 · 바이올렛 AI 초안 ·
> 파랑 running)은 더 이상 구현과 맞지 않는다. D-1(액센트 = 인디고)·D-5(AI = 푸크시아) 변경으로
> **팔레트 정본은 `../../docs-v2/02-ux/DESIGN-SYSTEM.md`** 이고, 실제 값은 `packages/ui/src/styles/tokens.css` 다.
> 이 문서의 나머지(대비 계산 방법론 · 컴포넌트 규칙 · 타이포 · 형태)는 그대로 유효하다.

# Waggle — Design Spine

> 이 문서는 Waggle의 시각 계약(어떻게 보이는가)이다. 행동 계약(어떻게 동작하는가)은 [EXPERIENCE.md](EXPERIENCE.md)가 담당하며, 두 문서는 동급이다. **목업·외부 임포트·구현 코드와 이 스파인이 충돌하면 스파인이 이긴다.**

## Brand & Style

Waggle은 꿀벌의 8자춤(waggle dance)에서 이름을 얻었다 — 좋은 지점을 찾은 벌이 춤으로 피어에게 위치를 알리는 습성, 즉 **합의된 좋은 정보가 팀 전체에 흐르는 것**이 제품의 은유다. [ASSUMPTION: 정식 제품명 미결(PRD §11.7) — 이 아이덴티티는 코드명 수준이며, 정식 네이밍 확정 시 브랜드 레이어만 교체 가능하도록 시맨틱 토큰으로 격리한다.]

시각적 자세는 **"신뢰할 수 있는 도구"**다. Waggle의 화면에는 팀이 합의한 문서, AI가 제안한 초안, 사람이 확정한 결정이 섞여 흐른다. 이 셋이 시각적으로 구분되지 않는 순간 제품의 신뢰 기반이 무너지므로, 장식은 절제하고 **정보의 등급을 드러내는 데 색과 형태를 소비한다**. 개발자와 비개발자(PM·기획자)가 같은 화면을 쓰므로, 터미널 미학으로 기울지 않되 고밀도 데이터를 감당하는 도구의 단정함을 유지한다.

기본 골격은 뉴트럴 슬레이트(회청색 중성 팔레트) 위에 허니 앰버 액센트 하나를 얹는 구조다. 앰버는 벌집의 색이자 "지금 주의를 둘 곳"의 색이며, 소면적으로만 쓴다. 라이트/다크 듀얼 모드를 모두 1급으로 지원한다.

UI 시스템은 **shadcn/ui + Tailwind를 상속**하고, 이 문서는 그 위의 델타(브랜드 색, 타이포 스왑, 밀도 조정, 제품 고유 컴포넌트)만 상술한다. [ASSUMPTION: addendum §A의 React/TS·MCP TS SDK 전제와 정합 — 아키텍처 단계에서 재검증.] 여기 명시되지 않은 토큰·컴포넌트(Dialog, Sheet, Popover, Toast, Tabs, Skeleton 등)는 shadcn 기본값이 계약이다.

## Colors

팔레트의 원칙: **중성 슬레이트가 바탕, 앰버가 주의, 바이올렛이 AI 초안, 틸/스톤이 문서 등급, 4색 상태 세트가 잡의 생애**. 각 의미 계열은 서로 침범하지 않는다.

**모드 해석 규칙**: 본문·components의 `{colors.X}` 참조는 다크 모드에서 같은 이름의 `X-dark` 토큰으로 해석된다. `-dark` 쌍이 없는 토큰은 모드 공통이다.

- **Slate 중성 계열** (`surface-base` `#F8FAFC` / `surface-raised` `#FFFFFF` / `surface-sunken` `#F1F5F9`, 다크는 `#0F172A`/`#1E293B`/`#020617`): 모든 화면의 바탕. 본문 잉크 `ink-primary`(`#0F172A`)는 raised 표면에서 **17.85:1**, 보조 잉크 `ink-secondary`(`#475569`)는 **7.58:1**, 최저 위계 `ink-muted`(`#64748B`)는 raised에서 **4.76:1**, base에서 **4.55:1**로 WCAG 2.2 AA(4.5:1)를 만족한다. 단 `ink-muted`는 밝은 틴트 표면 위에서 미달한다 — `surface-sunken` 4.34:1, `ai-draft-surface` 4.34:1. 따라서 **틴트 표면(`surface-sunken`·`ai-draft-surface` 및 이후 추가되는 밝은 틴트) 위 텍스트는 `ink-secondary` 이상만 허용**(하드 룰). 각 상태 틴트(`*-surface`)는 짝이 되는 상태색과만 조합한다. 다크 모드는 `ink-primary-dark` 13.35:1, `ink-secondary-dark` 9.85:1, `ink-muted-dark` 5.71:1(raised 기준)로 전부 통과.
- **허니 앰버** (`accent` `#F59E0B` / 다크 `#FBBF24`): 브랜드 액센트. 주 액션 버튼, 미읽음 노티 도트, 처리 필요 항목 테두리, 활성 내비게이션에만 쓴다. 앰버 위 텍스트는 흰색이 아니라 `accent-foreground`(`#451A03`) — 대비 **6.97:1**(다크 모드 8.97:1). 라이트 표면 위 앰버 *텍스트*가 필요하면 `accent-strong`(`#92400E`, 대비 7.09:1)을 쓴다 — `accent` 원색 텍스트는 대비 미달로 금지. 대면적(배너·헤더·카드 전체 배경) 사용 금지.
- **AI 초안 바이올렛** (`ai-draft` `#6D28D9` / 다크 `#C4B5FD`): **사람이 확정하기 전의 모든 AI 산출물** 전용 색. AI 초안 표면 `ai-draft-surface`(`#F5F3FF`) 위 텍스트 대비 **6.48:1**(다크 8.25:1). [ASSUMPTION: AI 표시색을 액센트(앰버)와 분리 — 앰버는 "사용자의 주의", 바이올렛은 "미확정 AI 산출물"로 의미를 갈라야 SM-C1(형식적 승인 방지) 견제가 시각 층위에서 성립한다.] 사람이 승인하는 순간 바이올렛은 제거된다 — 확정된 산출물에 AI 흔적 색을 남기지 않는다(출처는 감사 로그가 담당).
- **상태 4색**: `success`(`#15803D`, 5.02:1) / `warning`(`#A16207`, 4.92:1) / `danger`(`#B91C1C`, 6.47:1) / `running`(`#1D4ED8`, 6.70:1) — 각각 전용 틴트 표면(`*-surface`)과 짝을 이루며, 틴트 위 대비는 4.76~6.16:1(다크 8.15~9.55:1)로 전부 AA 통과. 상태는 색 단독으로 전달하지 않는다 — 항상 텍스트 라벨 또는 아이콘을 동반한다(색각 이상 대응). `warning`은 앰버와 계열이 겹치므로 **경고 의미에 `accent`를 쓰거나 액센트 의미에 `warning`을 쓰는 교차 사용을 금지**한다.
- **문서 등급 2색**: `doc-team`(틸 `#0F766E`, 틴트 위 5.25:1) = 팀 문서 — 승인 게이트를 통과해 팀 전체 AI에 배포되는 유일한 등급. `doc-personal`(스톤 `#57534E`, 틴트 위 6.99:1) = 개인 문서 — 소유자에게만 보이는 사적 등급이므로 채도를 뺀 스톤으로 조용하게 표시한다. 초안/검토 중 상태는 중성 슬레이트를 쓴다. 문서 내용이 보이는 모든 곳(허브, 번들 패널, 워크스페이스 첨부)에 등급 배지가 반드시 동행한다.

## Typography

- **Pretendard**가 UI 전체의 본문 서체다 — 한국어 기본 마이크로카피(EXPERIENCE.md Voice and Tone)와 라틴 혼용 환경에서 검증된 가독성. 시스템 폰트 폴백: `Pretendard, -apple-system, "Segoe UI", sans-serif`.
- **JetBrains Mono**는 세 가지에만 쓴다: 코드(워크스페이스 코드인터프리터 출력·코드 경로), **컨텍스트 번들의 출처 표기**(`아키텍처.md §4.2` 같은 문서 앵커), 워크 아이템 ID(`WGL-142`). 모노스페이스는 "기계가 정확히 참조하는 값"의 신호로 예약한다 — 장식적 사용 금지.
- 램프: `display`(24px/700)는 빈 상태·온보딩 등 드문 순간 전용. `heading`(18px)은 서피스 제목, `heading-sm`(15px)은 패널·카드 그룹 제목. 기본 본문은 `body`(14px) — 데스크톱 고밀도 도구의 기준 크기. 보드·리스트의 조밀한 행은 `body-sm`(13px)까지 허용하되 그 아래로 본문을 내리지 않는다. `label`(12px/500)은 배지·버튼·칩, `caption`(12px/400)은 메타 정보, `mono-sm`(11px)은 ID·출처 칩 전용 최소 크기다.
- 브라우저 줌·OS 텍스트 확대 시 레이아웃이 깨지지 않아야 한다(구현 시 rem 기반) — 200% 확대에서 기능 손실 없음이 기준(WCAG 1.4.4).

## Layout & Spacing

- 4px 기반 스케일(`4/8/12/16/20/24/32/40`). 고밀도 서피스(보드 컬럼, 잡 목록, 노티 목록)는 `pad-card-dense`(8px)와 `row-gap-dense`(4px)를 쓰는 **컴팩트 밀도**, 읽기 중심 서피스(문서 허브 본문, 워크스페이스 대화)는 `pad-card`(12px)와 여유 행간의 **표준 밀도**를 쓴다. 한 서피스 안에서 밀도를 섞지 않는다.
- 전역 골격: 좌측 글로벌 내비게이션 레일(아이콘+라벨, 축소 시 아이콘만) + 상단 바(검색, 잡 인디케이터, 노티 벨) + 콘텐츠 영역. 워크 아이템 상세의 컨텍스트 번들 패널은 우측 고정 패널로 열린다(≥1280px에서 본문과 병립, 그 미만은 오버레이 — EXPERIENCE.md Responsive 참조).
- 데스크톱 우선. 콘텐츠 최대 폭 제한은 읽기 서피스에만 적용(`72ch` 수준)하고, 보드·테이블 서피스는 가용 폭을 다 쓴다.

## Elevation & Depth

깊이는 **테두리와 톤 차이가 1순위, 그림자는 2순위**다. 카드·패널은 `border` 1px과 surface 톤 차(base ↔ raised ↔ sunken)로 구분한다. 그림자는 부유 요소(팝오버, 다이얼로그, 드래그 중인 카드)에만 shadcn 기본 그림자를 상속해 쓴다. 정적 카드에 그림자를 얹지 않는다 — 고밀도 보드에서 그림자 누적은 소음이다. 다크 모드에서는 그림자 대신 표면 톤 단계로만 깊이를 표현한다.

## Shapes

- `sm`(4px): 배지, 칩, 인풋. `md`(6px): 카드, 버튼, 패널 내부 블록. `lg`(10px): 다이얼로그, 상세 패널 외곽. `full`: 잡 상태 칩, 아바타.
- shadcn 기본보다 한 단계 조인 스케일 — "도구"로 읽히는 크리스프함을 위해서다. 필형(full)은 상태 칩과 아바타에만 예약하고 버튼에 쓰지 않는다.
- **AI 초안 카드만 파선(dashed) 테두리를 쓴다** — "아직 굳지 않은 것"의 형태 언어. 실선/파선 구분은 색각과 무관하게 초안 여부를 전달하는 이중 부호화다.

## Components

컴포넌트 이름은 EXPERIENCE.md Component Patterns와 1:1로 동일하다. 여기는 시각 스펙, 행동 스펙은 EXPERIENCE.md 소관. 구성 참조: [mockups/style-guide.html](mockups/style-guide.html)이 MVP 15종의 전체 상태를 실물로 보여주고, [mockups/](mockups/index.html)의 화면 8종이 적용 예를 삽화한다. 2026-08-17 추가된 v1.x 3종(ai-involvement-panel·session-history-list·skill-run-card)은 스파인 전용(목업 없음 — 해당 에픽 착수 시 제작). 목업이 참조하는 공유 토큰 레이어는 이 문서에서 파생된 `mockups/tokens.css`다 — **충돌 시 이 문서가 이긴다.**

- **work-item-card** — 보드의 기본 단위. `{colors.surface-raised}` 배경, `{rounded.md}`, 컴팩트 패딩 `{spacing.pad-card-dense}`. 제목은 `{typography.body-sm}`, ID는 `{typography.mono-sm}`·`{colors.ink-muted}`. 좌측 변에 2px 상태 컬러 바(상태 4색)를 세운다. 블로킹 관계가 있는 카드는 `{colors.danger}` 아이콘 + "블로킹됨" 텍스트 라벨로 표시한다(색 단독 금지). AI 초안 상태의 카드는 ai-draft-card 스킨으로 전환된다. 프레즌스 아바타 슬롯(v1.x)은 우하단에 예약 — MVP에서는 렌더하지 않는다.
- **context-bundle-panel** — 워크 아이템 상세의 우측 패널. `{colors.surface-base}` 배경으로 본문과 톤을 가른다. 번들 항목은 유형(문서 조각/코드 경로/유사 스토리/수용 기준)별 섹션으로 묶고, 각 항목에 provenance-chip과 부적합 표시 토글을 단다. 패널 상단에 내보내기 주 버튼(`{components.button-primary}`) 1개 — 이 패널에서 앰버는 이 버튼 하나뿐이다.
- **ai-draft-badge** — "AI 초안" 라벨 배지. `{colors.ai-draft-surface}` 배경, `{colors.ai-draft}` 텍스트, `{colors.ai-draft-border}` 실선 1px, `{typography.label}`. 모든 미확정 AI 산출물(분해 초안, 추정 제안, 전이 제안, 파티 산출 초안)에 부착된다.
- **ai-draft-card** — 미확정 AI 산출물의 컨테이너. `{colors.ai-draft-surface}` 배경 + `{colors.ai-draft-border}` **파선** 테두리 + 좌상단 ai-draft-badge. 승인되는 순간 일반 카드(work-item-card 등)로 시각 전환된다 — 전환 애니메이션은 배경 페이드 1회, 모션 감소 설정 시 즉시 전환.
- **provenance-chip** — 근거 출처 칩. `{typography.mono-sm}`, `{colors.surface-sunken}` 배경. AI 산출물의 근거를 담는 유일한 형식이며, 출처는 6형이다: **문서 앵커**(`아키텍처.md §4.2`) · **워크 아이템 ID**(`WGL-88` — 유사 완료 스토리 근거, FR-8) · **코드 경로**(`src/query.ts` — 번들 항목, FR-4) · `[v1.x]` **실행 출처**(`스킬:prd / 런 #1042` — 스킬 산출물, FR-27) · `[v1.x]` **외부 신호**(커밋·PR 링크 — 전이 제안 근거, FR-10) · `[v1.x]` **데이터 근거**(스프린트 지표 — 파티·리포트, FR-15·33). 클릭 목적지는 EXPERIENCE.md Component Patterns가 계약한다. 근거 없는 AI 산출물에는 "근거 없음"을 같은 자리에 명시한다 — 칩을 생략해 근거 부재를 숨기지 않는다.
- **mcp-connect-card** — 문서 허브 온보딩의 "내 AI 연결" 카드. `{colors.surface-raised}` 배경, `{colors.border-strong}` 테두리, `{rounded.lg}`. 연결 전: MCP 연결 스니펫을 `{typography.mono}`·`{colors.surface-sunken}` 블록으로 보여주고 복사 주 버튼(`{components.button-primary}`) 1개. 연결됨: `{colors.success-surface}`/`{colors.success}` 배지("연결됨 — 팀 문서 N건 구독 중")로 전환. 이후에는 문서 허브 상단의 축약 상태 표시로 상주한다. 행동 스펙은 EXPERIENCE.md Component Patterns 소관.
- **doc-status-badge** — 문서 등급 배지. 팀 문서(`{colors.doc-team-surface}`/`{colors.doc-team}`), 개인 문서(`{colors.doc-personal-surface}`/`{colors.doc-personal}`), 초안/검토 중(`{colors.surface-sunken}`/`{colors.ink-secondary}`). 텍스트 라벨 필수("팀 문서", "개인 문서", "검토 중", "초안") — 색 단독 전달 금지. 초안 라벨은 검토 중과 같은 중성 슬레이트 쌍을 쓴다. `[v1.x]` **"팀 스킬" 변형**: 스킬은 문서 레일의 등급 체계를 그대로 쓰므로 새 색을 만들지 않는다 — 팀 문서와 같은 틸 쌍에 라벨만 "팀 스킬". 미승인 스킬은 초안/검토 중 쌍 그대로.
- **ai-involvement-panel** `[v1.x]` — 워크 아이템 상세의 AI 관여 패널(FR-37). `{colors.surface-base}` 배경 + 1px `{colors.border}` — 번들 패널과 같은 톤 계열로 "보조 패널" 위계를 유지한다. 단계 라벨은 `{typography.label}`·`{colors.ink-secondary}`. 관여 4상태의 시각 매핑: "가능" = button-secondary(실행 버튼), "실행 중" = job-status-chip(running), "**확정 대기**"(산출물이 실재하고 사람 확정 전) = ai-draft-badge — 이때만 바이올렛이 허용된다(바이올렛=미확정 산출물 전용 하드 룰 정합; 실행 중은 산출물이 아니므로 running 칩 소관), "했음" = job-status-chip(done). **새 색을 도입하지 않는다**: 관여의 상태는 기존 의미 계열(상태 4색·바이올렛)로만 말한다. 실행 버튼은 button-secondary — 주 버튼(앰버)은 이 패널에 없다(서피스당 1개 원칙은 번들 내보내기가 보유).
- **session-history-list** `[v1.x]` — 세션 매핑 이력 행(FR-38). `{colors.surface-raised}` 행 + 1px `{colors.border}`. 클라이언트 유형은 `{typography.label}` 텍스트 라벨(Desktop/Code/내장 — 아이콘 단독 금지), 시각은 `{typography.mono-sm}`·`{colors.ink-muted}`(raised 위 허용). 하단에 프라이버시 고지 `{typography.caption}`·`{colors.ink-secondary}` 상시: "세션 메타데이터만 기록됩니다". 장식 없음 — 감사 계열 표면의 무장식 원칙을 따른다.
- **skill-run-card** `[v1.x]` — 스킬 실행 진행 카드(FR-27). `{colors.surface-raised}` 배경 + 1px `{colors.border-strong}` **실선** — 실행 자체는 확정된 프로세스이므로 파선(AI 초안 전용)을 쓰지 않는다. 스킬명은 `{typography.heading-sm}`, 단계 목록은 `{typography.body-sm}`, 진행 상태는 job-status-chip 동반. **산출 문서 초안만** ai-draft-card로 렌더된다 — 카드와 산출물의 시각 구분이 "실행은 기계, 승인은 사람"의 형태 언어다.
- **noti-item** — 노티 수신함 행. 미읽음은 좌측 `{colors.accent}` 도트, **처리 필요 항목(승인 요청 등)은 좌변 2px `{colors.accent}` 테두리**로 승격 표시 — 처리 완료 전까지 유지된다. 행 우측에 발생원 잡의 job-status-chip을 동반할 수 있다.
- **approval-request-card** — 승인 요청의 표준 컨테이너(문서 승격, 우회 불가 액션, 코드인터프리터 실행 계획). `{colors.border-strong}` 테두리 — 장식 없음. 요청 내용, 요청 주체(사람/에이전트), 근거 정책의 `{typography.mono-sm}` 참조, 승인(`{components.button-primary}`)/반려(`{components.button-secondary}`) 버튼 쌍. 우회 불가 액션에는 자물쇠 아이콘 + "항상 사람 승인 필요" 캡션이 붙는다.
- **job-status-chip** — 잡 생애 5상태 칩. 대기(`{colors.surface-sunken}`/`{colors.ink-secondary}`), 실행 중(`{colors.running-surface}`/`{colors.running}` + 스피너), 완료(`{colors.success-surface}`/`{colors.success}`), 실패(`{colors.danger-surface}`/`{colors.danger}`), 취소(`{colors.surface-sunken}`/`{colors.ink-secondary}` — 틴트 표면 위 `ink-muted` 금지 하드 룰 준수, 라벨로 구분). `{rounded.full}`, 항상 상태 텍스트 동반. `[v1.x]` **사람 응답 대기 2변형**: `awaiting-approval`·`awaiting-input`(AD-23) — 둘 다 `{colors.accent}` 계열, 스피너 없음, 라벨로 구분("승인 대기"·"질문 대기"). **6번째 표기 — 상태 미상**: 오프라인 저하 중에는 진행 중·대기 잡을 5상태 중 하나로 단정할 수 없으므로 `unknown` 표기를 쓴다(취소와 같은 색 쌍 + `{colors.border-strong}` 테두리로 구분, 라벨 "상태 미상 — 서버 연결 끊김"). 파선은 AI 초안 전용이므로 쓰지 않는다.
- **offline-badge** — 저하 동작(NFR-4) 표시. `{colors.warning-surface}`/`{colors.warning}`, "오프라인 — 마지막 동기화본" 라벨. **저하 동작 중인 서피스의 상단**(보드, 번들 패널, 문서 허브, 캘린더 등)에 나타난다 — 배치 목록은 EXPERIENCE.md State Patterns가 계약한다. 경고이지 오류가 아니므로 danger 계열 금지.
- **button-primary** — `{colors.accent}` 배경 + `{colors.accent-foreground}` 텍스트(대비 6.97:1). 서피스당 주 버튼은 1개가 원칙. 흰 표면 위 식별은 텍스트 라벨이 담당한다.
- **button-secondary** — `{colors.surface-raised}` 배경 + `{colors.border-strong}` 테두리. 반려·취소 등 비파괴 보조 액션.
- **button-ghost** — 배경 없음, `{colors.ink-secondary}` 텍스트. 행 내 3차 액션.
- **button-destructive** — `{colors.danger}` 배경 + `{colors.danger-foreground}` 텍스트(라이트 흰색 6.47:1, 다크는 `danger-foreground-dark` `#450A0A`가 `danger-dark` 위 약 8.5:1). 워크 아이템 삭제 등 파괴 액션 전용 — 우회 불가 승인 플로우와 항상 결합된다.

## Do's and Don'ts

| Do | Don't |
|---|---|
| **사람이 확정하기 전의 AI 산출물은 항상 바이올렛 계열 + ai-draft-badge + 파선 테두리로 구분한다** | AI 초안을 일반 카드와 같은 모양으로 렌더하거나, 확정 후에도 바이올렛을 남긴다 |
| 앰버 액센트는 소면적(주 버튼, 미읽음 도트, 처리 필요 테두리, 활성 내비)에만 | 앰버를 배너·헤더·카드 배경 등 대면적으로 깔거나, 경고(warning) 의미로 쓴다 |
| **감사 로그·권한 게이트·승인 UI는 장식하지 않는다** — 중성 슬레이트, 표준 테두리, 텍스트 중심 | 승인/감사 화면에 일러스트·축하 모션·컬러 플레어를 얹는다 |
| 라이트 표면 위 앰버 텍스트는 `accent-strong`(7.09:1)으로 | `accent` 원색(#F59E0B)을 텍스트로 쓴다(대비 미달) |
| 상태·등급은 색 + 텍스트 라벨(또는 아이콘) 이중 부호화 | 색 단독으로 상태를 전달한다 |
| 문서가 보이는 모든 곳에 doc-status-badge 동행 | 등급 표시 없이 문서 내용을 노출한다 |
| 출처는 provenance-chip(JetBrains Mono)으로, 근거 없음도 명시 | 근거 부재를 칩 생략으로 숨긴다 |
| `ink-muted`는 base/raised 표면에서만, 틴트 표면(sunken·ai-draft-surface) 위는 `ink-secondary` 이상 | 틴트 표면에 `ink-muted` 텍스트(각 4.34:1 미달) |
| 고밀도 서피스는 dense 토큰, 읽기 서피스는 표준 토큰으로 밀도 일관 유지 | 한 서피스 안에서 밀도를 섞는다 |
| 정적 카드는 테두리+톤으로, 그림자는 부유 요소에만 | 보드 카드마다 그림자를 쌓는다 |
| shadcn 기본 컴포넌트는 기본값 그대로 상속 | 브랜드 레이어 밖의 shadcn 토큰을 임의 커스터마이즈한다 |
