---
title: 디자인 시스템 (v2)
status: 확정
created: 2026-08-21
source: ../../docs/02-ux/DESIGN.md (v1 스파인 — 미술 방향 D-1~5 권장 기본값으로 승계)
decisions:
  D-1: 브랜드 액센트 = 인디고 (2026-08-26 변경 — 이전 값 허니 앰버 #F59E0B)
  D-2: 본문 폰트 = Pretendard (유지)
  D-3: 기본 모드 = 시스템 설정 따름 + 사용자 선택 저장 (2026-08-26 변경 — 이전 「라이트 기본」)
  D-4: 밀도 = 컴팩트(고밀도) / 표준(읽기) 2단
  D-5: AI 산출물색 = 푸크시아 (2026-08-26 변경 — 이전 값 바이올렛 #6D28D9. 인디고 액센트와 22° 차이라 분리가 안 됐다)
# ── 색 (라이트) ──
colors:
  surface-base: '#FAFAFA'
  surface-raised: '#FFFFFF'
  surface-sunken: '#F4F4F5'
  ink-primary: '#18181B'
  ink-secondary: '#52525B'
  ink-muted: '#71717A'
  border: '#E4E4E7'
  border-strong: '#D4D4D8'
  accent: '#4F46E5'
  accent-foreground: '#FFFFFF'
  accent-strong: '#4338CA'
  ai-draft: '#A21CAF'
  ai-draft-surface: '#FDF4FF'
  ai-draft-border: '#F0ABFC'
  success: '#15803D'
  success-surface: '#F0FDF4'
  warning: '#A16207'
  warning-surface: '#FEFCE8'
  danger: '#B91C1C'
  danger-surface: '#FEF2F2'
  danger-foreground: '#FFFFFF'
  running: '#0E7490'
  running-surface: '#ECFEFF'
  doc-team: '#0F766E'
  doc-team-surface: '#F0FDFA'
  doc-personal: '#57534E'
  doc-personal-surface: '#F5F5F4'
  # ── 색 (다크) — 본문의 {colors.X} 는 다크에서 X-dark 로 해석 ──
  surface-base-dark: '#18181B'
  surface-raised-dark: '#27272A'
  surface-sunken-dark: '#09090B'
  ink-primary-dark: '#F4F4F5'
  ink-secondary-dark: '#D4D4D8'
  ink-muted-dark: '#A1A1AA'
  border-dark: '#3F3F46'
  border-strong-dark: '#52525B'
  accent-dark: '#A5B4FC'
  accent-foreground-dark: '#1E1B4B'
  accent-strong-dark: '#C7D2FE'
  ai-draft-dark: '#F0ABFC'
  ai-draft-surface-dark: '#4A044E'
  ai-draft-border-dark: '#A21CAF'
  success-dark: '#4ADE80'
  success-surface-dark: '#052E16'
  warning-dark: '#FACC15'
  warning-surface-dark: '#422006'
  danger-dark: '#FCA5A5'
  danger-surface-dark: '#450A0A'
  danger-foreground-dark: '#450A0A'
  running-dark: '#67E8F9'
  running-surface-dark: '#083344'
  doc-team-dark: '#5EEAD4'
  doc-team-surface-dark: '#042F2E'
  doc-personal-dark: '#D6D3D1'
  doc-personal-surface-dark: '#292524'
typography:
  display:    { fontFamily: Pretendard, fontSize: 24px, fontWeight: '700', lineHeight: '1.3', letterSpacing: -0.01em }
  heading:    { fontFamily: Pretendard, fontSize: 18px, fontWeight: '600', lineHeight: '1.4' }
  heading-sm: { fontFamily: Pretendard, fontSize: 15px, fontWeight: '600', lineHeight: '1.45' }
  body:       { fontFamily: Pretendard, fontSize: 14px, fontWeight: '400', lineHeight: '1.6' }
  body-sm:    { fontFamily: Pretendard, fontSize: 13px, fontWeight: '400', lineHeight: '1.5' }
  label:      { fontFamily: Pretendard, fontSize: 12px, fontWeight: '500', lineHeight: '1.4', letterSpacing: 0.02em }
  caption:    { fontFamily: Pretendard, fontSize: 12px, fontWeight: '400', lineHeight: '1.4' }
  mono:       { fontFamily: 'JetBrains Mono', fontSize: 13px, fontWeight: '400', lineHeight: '1.6' }
  mono-sm:    { fontFamily: 'JetBrains Mono', fontSize: 11px, fontWeight: '400', lineHeight: '1.4' }
rounded: { sm: 4px, md: 6px, lg: 10px, full: 9999px }
spacing: { '1': 4px, '2': 8px, '3': 12px, '4': 16px, '5': 20px, '6': 24px, '8': 32px, '10': 40px, gutter: 16px, pad-card: 12px, pad-card-dense: 8px, row-gap-dense: 4px }
---

# Waggle 디자인 시스템 (v2)

> **v1 `../../docs/02-ux/DESIGN.md` 스파인을 정본으로 승계한다.** 그 문서는 WCAG 수치까지 계산된
> 검증된 시스템이고, 미술 방향 5개(D-1~5)를 권장 기본값으로 확정해 그대로 옮긴 것이 이 문서다.
> **목업·캔버스·구현 코드와 충돌하면 이 문서가 이긴다.**
>
> v2 델타: 용어는 `../01-product/GLOSSARY.md`, 표면은 `SURFACES.md`를 따른다.
> **색 값은 2026-08-26 D-1·D-5 변경으로 v1과 갈렸다** — 팔레트는 이 문서가 정본이고, v1의 슬레이트/앰버 값은 폐기됐다.
> 대비 계산 방법론과 그 외 항목은 v1 그대로다.

## 시각 자세

"신뢰할 수 있는 도구". 화면에는 **팀이 합의한 문서 · AI가 제안한 초안 · 사람이 확정한 결정**이 섞여
흐른다. 이 셋이 시각적으로 구분되지 않는 순간 신뢰가 무너지므로, **장식을 절제하고 정보의 등급을
드러내는 데 색·형태를 쓴다.** 뉴트럴 zinc 바탕 + 인디고 액센트 하나. shadcn/ui + Tailwind를
상속하고 이 문서는 그 위 델타만 상술한다. 명시 안 된 것은 shadcn 기본값이 계약이다.

## 색 (원칙)

**zinc 바탕 · 인디고 주의 · 푸크시아 AI 초안 · 틸/스톤 문서 등급 · 4색 상태 세트.** 계열은 서로 침범 안 한다.
색상환에서 서로 벌려 둔다: `danger` 0° · `warning` 35° · `success` 142° · `doc-team` 175° · `running` 193° · `accent` 243° · `ai-draft` 295°.
중성이 zinc(무채색)인 이유 — 액센트가 파랑 계열이라 바탕까지 푸르면 액센트가 «바탕의 진한 부분»으로 읽힌다.
다크 모드는 `{colors.X}` 참조를 `X-dark`로 해석한다.

- **인디고**(`accent`): 주 액션 버튼·미읽음 도트·처리 필요 테두리·활성 내비 **소면적만.** 배너·헤더·카드 배경 금지. 인디고 위 텍스트는 `accent-foreground` — 라이트에서는 흰색(6.29:1), 다크에서는 어두운 인디고(8.02:1)로 «갈린다»(앰버 때와 달리 액센트의 명도가 모드마다 뒤집힌다). 라이트 표면 위 인디고 텍스트는 `accent-strong`(7.90:1).
- **푸크시아**(`ai-draft`): **사람이 확정하기 전의 모든 AI 산출물** 전용. 승인 순간 제거된다(확정본에 AI 흔적색 금지). 틴트 위 대비 5.89:1(다크 8.41:1).
- **상태 4색**: `success`/`warning`/`danger`/`running` — 각 전용 틴트 표면과만 짝. 색 단독 금지(항상 라벨/아이콘 동반). `running`은 파랑이 아니라 **시안**이다 — 파랑은 인디고 액센트와 19° 차이로 «주 액션»과 «실행 중»이 겹친다. `warning`(앰버)은 액센트가 앰버에서 빠지면서 계열 충돌이 사라졌다.
- **문서 등급 2색**: `doc-team`(틸)=팀 문서 · `doc-personal`(스톤)=개인 문서. 초안/검토 중은 중성 zinc. 문서 보이는 곳 어디나 등급 배지 동행.
- **대비 하드룰**: `ink-muted`는 base/raised 표면에서만. **틴트 표면(`surface-sunken`·`ai-draft-surface`) 위 텍스트는 `ink-secondary` 이상**(`ink-muted`는 각 4.40:1·4.50:1 로 아슬하다 — `ink-secondary`는 7.03:1·7.20:1).

## 타이포

- **Pretendard**(본문) · **JetBrains Mono**(ID `WGL-142` · 출처 앵커 `아키텍처.md §4.2` · 코드 3용도만).
- 램프: `display`(빈 상태·온보딩) · `heading`(서피스 제목) · `heading-sm`(패널·카드 제목) · `body`(기준) · `body-sm`(고밀도 행) · `label`(배지·버튼·칩) · `caption`(메타) · `mono-sm`(ID·출처 최소).
- rem 기반 — 200% 확대에서 기능 손실 없음(WCAG 1.4.4).

## 레이아웃 · 깊이 · 모양

- **4px 스케일.** 고밀도 서피스(보드·목록·실행이력)는 dense 토큰(`pad-card-dense` 8 / `row-gap-dense` 4), 읽기 서피스(문서·세션)는 표준(`pad-card` 12). **한 서피스 안에서 밀도 안 섞음.**
- **전역 골격**: 좌측 레일(그룹·아이콘) + 상단(검색·진행 중·나) + 표면. 이슈 한 장의 컨텍스트 번들 패널은 우측 고정(≥1280 병립 / 미만 오버레이).
- **깊이는 테두리+톤 1순위, 그림자 2순위.** 정적 카드에 그림자 금지. 부유 요소(팝오버·다이얼로그·드래그 카드)만 shadcn 그림자.
- **모양**: `sm`(배지·칩·인풋) · `md`(카드·버튼·패널 블록) · `lg`(다이얼로그·상세 외곽) · `full`(상태 칩·아바타만, 버튼 금지). **AI 초안 카드만 파선** — "아직 굳지 않은 것"의 형태 언어(색각 무관 이중 부호화).

## 컴포넌트 (18종)

이름·행동은 v1 `DESIGN.md`/`EXPERIENCE.md`와 1:1. 시각 스펙 요지만.

| 컴포넌트 | 요지 |
|---|---|
| **work-item-card** | raised 배경 · md · dense 패딩 · 제목 body-sm · ID mono-sm. 좌변 2px 상태 색 바. 블로킹은 danger 아이콘+텍스트. AI 초안이면 ai-draft-card 스킨(승인 전 드래그 불가) |
| **context-bundle-panel** | 우측 패널, surface-base 톤. 유형별 섹션 + 항목마다 provenance-chip. 상단 내보내기 주 버튼(액센트는 이것 하나) |
| **ai-draft-badge** | ai-draft-surface/ai-draft, 실선. 모든 미확정 AI 산출물에 부착, provenance-chip 동행 |
| **ai-draft-card** | ai-draft-surface + **파선** + 좌상단 배지. 승인 시 일반 카드로 전환(배경 페이드 1회) |
| **provenance-chip** | mono-sm, surface-sunken. 출처 6형(문서앵커·이슈ID·코드경로·실행출처·외부신호·데이터근거). 근거 없으면 "근거 없음" 명시 |
| **doc-status-badge** | 팀(틸)/개인(스톤)/초안·검토중(중성 zinc). 텍스트 라벨 필수. 스킬도 같은 등급 체계("팀 스킬") |
| **ai-involvement-panel** | surface-base+border. 4상태: 가능=button-secondary · 실행 중=running 칩 · **확정 대기=ai-draft-badge**(푸크시아 허용) · 했음=done 칩. 새 색 도입 금지. 주 버튼(액센트) 없음 |
| **session-history-list** | raised 행. 클라이언트 유형 라벨(Desktop/Code/내장) + 시각 mono-sm. 하단 상시 고지 "세션 메타데이터만 기록됩니다" |
| **skill-run-card** | raised+border-strong **실선**(실행은 확정 프로세스). 단계 목록 + job-status-chip. 산출 초안만 ai-draft-card |
| **mcp-connect-card** | raised · lg. 연결 전: mono 스니펫 + 복사 주 버튼. 연결됨: success 배지. 클라이언트별 탭 |
| **noti-item** | 미읽음 좌 accent 도트. **처리 필요는 좌변 2px accent 테두리**(처리 전 상단 고정) |
| **approval-request-card** | border-strong, 무장식. 승인(primary)/반려(secondary). 우회 불가 액션엔 자물쇠 + "항상 사람 승인 필요" |
| **job-status-chip** | 5상태(대기/실행/완료/실패/취소) · full · 텍스트 동반. v1.x 2변형(awaiting-approval/awaiting-input) + unknown(오프라인) |
| **offline-badge** | warning 계열, "오프라인 — 마지막 동기화본". danger 금지(경고이지 오류 아님) |
| **button-primary/secondary/ghost/destructive** | 주(액센트 인디고, 서피스당 1개)/보조/3차/파괴(danger, 우회 불가 승인 결합) |
| **theme-switch** | 상단 바 「내 계정」 쪽 3단 세그먼트(시스템/라이트/다크). 고른 칸은 색이 아니라 «떠 있는 면»(card)으로 표시. 아이콘마다 sr-only 라벨 동반. 설정 화면에 두지 않는다 — 거기는 팀장·관리자 전용이라 팀원이 못 바꾼다 |

## Do / Don't

| Do | Don't |
|---|---|
| 미확정 AI 산출물 = 푸크시아 + ai-draft-badge + 파선. 확정 후 푸크시아 제거 | 초안을 일반 카드처럼, 확정 후에도 푸크시아 |
| 액센트는 소면적(주 버튼·미읽음·처리필요·활성내비)만 | 액센트를 배너·배경 대면적, warning 의미로 |
| 감사·게이트·승인 UI는 무장식(중성 zinc·텍스트) | 승인/감사 화면에 일러스트·축하 모션 |
| 라이트 표면 인디고 텍스트는 accent-strong(7.90:1) | accent 원색을 본문급 텍스트로(흰 표면 6.29:1·틴트 위 5.10:1 — AA 는 넘지만 여유가 얇다) |
| 상태·등급은 색 + 텍스트/아이콘 이중 부호화 | 색 단독으로 상태 전달 |
| 문서 보이는 곳 어디나 doc-status-badge | 등급 표시 없이 문서 노출 |
| 틴트 표면 위 텍스트는 ink-secondary 이상 | 틴트 표면에 ink-muted(4.34:1 미달) |
| 정적 카드는 테두리+톤, 그림자는 부유 요소만 | 보드 카드마다 그림자 |
