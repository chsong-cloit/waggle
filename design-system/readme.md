# Waggle 디자인 시스템

Waggle 은 개발팀용 AI 통합 플랫폼입니다. 화면은 조밀한 목록과 표가 대부분이고, 사람이 하루 종일
들여다보는 도구입니다. 그래서 슬레이트 중간톤 위에 **꿀색 앰버 하나**만 강조로 두고, 깊이는
그림자가 아니라 표면 값과 1px 헤어라인으로만 만듭니다. 다크가 기본이고 라이트가 같은 토큰으로 뒤집힙니다.

이 시스템의 규칙 하나를 먼저 말하면: **색이 혼자 뜻을 전달하지 않습니다.** 모든 상태 배지에
한글 라벨이 함께 가고, 우선순위는 색 위에 막대 개수를 겹칩니다. 흑백으로 출력해도, 색각 이상에서도
같은 정보가 읽혀야 합니다.

## 쓰는 법

- 모든 페이지에서 스타일시트 하나만 링크합니다 — `<link rel="stylesheet" href="styles.css">` (상대 경로는 맞춰서).
  색·서체·간격·반경은 전부 그 변수에서 가져옵니다(`var(--w-*)`). 토큰이 이미 들고 있는 값을 hex·px 로 다시 적지 않습니다.
- 아래 클래스로 짓습니다. 컴포넌트 페이지는 평범한 HTML 이니 소스를 열어 마크업을 그대로 복사하세요.
- 라이트 모드는 `:root` 이고 다크는 `.dark` 입니다. **다크가 기본**이라 페이지는 보통 `<html class="dark">` 로 엽니다.
- 이 시스템은 앱 코드에서 뽑아낸 것입니다. 값이 바뀌면 `packages/ui/src/styles/tokens.css` 가 먼저 바뀌고
  `styles.css` 가 따라옵니다 — 반대 방향으로 가면 시안과 구현이 갈라집니다.

## 방향

조밀한 목록. 한 행이 이 시스템의 기본 단위입니다 — 키(고정폭) · 제목(남는 폭 전부, 넘치면 자름) ·
꼬리표 · 오른쪽 끝의 상태(고정폭). 위아래로 훑을 수 있어야 하므로 오른쪽 끝 열은 폭이 고정입니다.
카드는 띄우지 않고 표면 한 단과 헤어라인으로만 구분합니다. 얼룩말 줄무늬, 그림자, 그라디언트는 쓰지 않습니다.

## 색

바탕은 슬레이트(`--w-canvas` 다크 #0f172a / 라이트 #f8fafc), 강조는 앰버 하나
(`--w-accent` 다크 #fbbf24 / 라이트 #f59e0b)입니다. 두 번째 목소리는 보라 계열 하나뿐인데,
그것은 장식이 아니라 **«AI 가 손댔고 아직 사람이 확정하지 않았다»** 는 뜻 전용입니다(`--w-ai-draft`).

표면은 4단이고, canvas 를 가운데 두고 **panel 은 한 단 눌리고 card 는 한 단 뜹니다.**
라이트와 다크에서 이 방향이 같습니다.

| 역할 | 쓰는 자리 |
| --- | --- |
| `--w-panel` | 크롬 — 레일, 상단바, 사이드 패널, 컬럼 컨테이너, 표 머리행 |
| `--w-canvas` | 화면 바탕 |
| `--w-card` | 그 위에 놓이는 내용 카드 |
| `--w-inset` | 칩, 입력, 호버 채움, 아바타 |

상태 색은 뜻이 고정입니다 — `running`(진행) · `success`(완료) · `warning`(주의) · `danger`(실패·차단) ·
`doc-team`/`doc-personal`(문서 등급). 각각 본색과 틴트 표면이 짝입니다. 틴트 위에 텍스트를 얹을 때는
반드시 짝이 되는 본색을 씁니다. 텍스트가 얹히지 않는 2px 상태 바·7px 도트에만 `--w-solid-*` 를 쓰고,
이것들은 두 모드에서 채도를 유지합니다.

## 타이포

Pretendard Variable 한 벌로 갑니다(제목·본문 같은 서체). 키·ID·시각·수치처럼 **자릿수를 맞춰 읽는 값**은
JetBrains Mono 입니다 — 본문 서체로 쓰면 자릿수가 어긋나 비교가 안 됩니다. 램프는 rem 기반이라
200% 확대에서 무너지지 않습니다(WCAG 1.4.4). 바탕에 `font-feature-settings: 'tnum' 1` 이 걸려 있어
본문 서체의 숫자도 자릿수가 고정입니다.

## 아이콘

24×24 스트로크, `fill` 없음, `stroke-width: 2`, 색은 `currentColor`. 레일에서 20px, 본문에서 14~15px.
표면마다 다른 형태를 줍니다 — 레일 전체가 같은 모양이면 아이콘이 아무것도 구분해 주지 못합니다.
아이콘은 장식이라 항상 `aria-hidden` 이고, 뜻은 동반 텍스트가 전달합니다.

## 상태와 상호작용

호버는 액센트 램프 한 단계(`--w-accent-hover`)나 `--w-inset` 채움, 키보드 포커스는
`:focus-visible { outline: 2px solid var(--w-accent); outline-offset: 2px; }` 입니다.
브라우저 기본 파란 링은 어디에도 남기지 않습니다. 비활성은 45~50% 불투명도입니다.
진행 중에는 라벨 자체를 바꿉니다(«저장» → «저장 중…»).

## 컴포넌트

| 클래스 | 무엇 | 어디서 보나 |
| --- | --- | --- |
| `.w-btn` + `.w-btn-accent`/`-outline`/`-ghost`/`-success`/`-danger`, `.w-btn-sm` | 행동. 앰버 채움은 화면당 하나 | components/buttons.html |
| `.w-field` + `.w-field-label` | 입력·선택·여러 줄. 네이티브 요소에 토큰만 입힘 | components/forms.html |
| `.w-tag`, `.w-pill`, `.w-outline-tag` | 배지 3형태 — 사각 틴트 / 알약 / 선 | components/badges.html |
| `.w-t-*` (story·task·bug·subtask) | 이슈 타입 | components/badges.html |
| `.w-s-*` (todo·doing·done) | 상태 범주. 이름은 프로젝트가, 색은 범주가 정한다 | components/badges.html |
| `.w-r-*` (queued·running·awaiting·done·failed·cancelled) | 실행 상태 | components/badges.html |
| `.w-d-*` (personal·review·team) | 문서 등급 | components/badges.html |
| `.w-ai` | AI 초안 표식 — 사람 확정 전 | components/badges.html |
| `.w-prio` + `.w-p-*` + `.w-bar` | 우선순위. 막대 개수 + 색 + 라벨 3중 부호화 | components/badges.html |
| `.w-card`, `.w-panel`, `.w-inset`, `.w-actionable` | 표면. `.w-actionable` 은 좌변 앰버 바 | components/cards.html |
| `.w-sec-h` + `.w-rule` | 대문자 소제목 + 헤어라인 | foundations/type.html |
| `.w-table` | 표. 머리행은 panel, 행 구분은 1px | components/table.html |
| `.w-rail`, `.w-rail-group`, `.w-rail-btn` | 16표면 좌측 레일, 5그룹 | components/navigation.html |
| `.w-top`, `.w-top-team`, `.w-top-who` | 상단바 — `팀이름 / 표면이름` | components/navigation.html |
| `.w-meter` | 진행 막대. 두 수의 비율만, 숫자를 항상 동반 | components/cards.html |
| `.w-avatar`, `.w-kbd`, `.w-dot`, `.w-spinner` | 이니셜 아바타 · 단축키 · 색 도트 · 스피너 | components/badges.html |

## 이렇게

- 상태에는 **항상 한글 라벨**을 붙입니다. 색은 라벨을 거드는 두 번째 신호입니다.
- 서버 원문 키(`awaiting`, `session_turn`, `st-2`)는 사람 앞에 내보내지 않고 한글로 옮깁니다.
  **모르는 값이 오면 원문을 그대로 남깁니다** — 지어내지 않습니다.
- 앰버 채움 버튼은 그 화면에서 가장 되돌리기 어려운 행동 하나에만 씁니다.
- 승인과 반려는 같은 무게로 둡니다. 승인만 키우면 그냥 승인하라는 압력이 됩니다.
- 권한이 없는 표면·행동은 **비활성이 아니라 부재**입니다. 회색으로 남겨 «있는데 못 쓴다»고 말하지 않습니다.
- 비어 있으면 빈 표를 남기지 말고 왜 비었는지와 다음 행동을 보여 줍니다.
- 마우스로 되는 것은 키보드로도 되게 합니다(`g` 다음 한 글자로 16표면 도달).

## 이러지 않기

- 그림자로 층을 만들지 않습니다 — `--w-*` 에 그림자 토큰이 없는 것은 의도입니다.
- 색만으로 상태를 말하지 않습니다. 진척을 채움 막대 단독으로 말하지 않습니다(숫자를 같이 적습니다).
- 앰버를 두 곳 이상에서 주된 행동으로 쓰지 않습니다.
- 보라를 «예쁜 두 번째 색»으로 쓰지 않습니다 — AI 초안 전용입니다.
- 키·수치를 본문 서체로 찍지 않습니다.
- 상단바가 이미 말한 표면 이름을 본문에서 한 번 더 말하지 않습니다.
- 드래그로만 되는 조작을 만들지 않습니다.

## 파일

- `styles.css` — 유일한 스타일시트: 토큰 시트(`:root` + `.dark`)와 컴포넌트 레이어. 모든 페이지에서 링크합니다.
- `readme.md` — 이 가이드.
- `theme.json` — 이 시스템이 나온 파라미터의 기계 판독용 기록.
- `thumbnail.html` — 프로젝트 표지.
- `foundations/color.html` — 역할 색, 표면 4단 램프, 두 모드 대조.
- `foundations/type.html` — 9단 타이포 램프와 쓰는 자리.
- `foundations/layout.html` — 간격 스케일, 반경, 선 3단, 그림자 없이 만드는 깊이.
- `foundations/icons.html` — 아이콘 30종(레일 14 + 공용 16).
- `components/buttons.html` — 버튼 종류·크기·진행 중·승인/반려.
- `components/badges.html` — 이슈 타입 · 상태 · 우선순위 · 실행 상태 · 문서 등급 · AI 표식.
- `components/forms.html` — 입력·선택·여러 줄·체크·오류.
- `components/cards.html` — 대기 항목 · 이슈 행 · 보드 카드 · 진행 막대.
- `components/navigation.html` — 레일 5그룹과 상단바, `g` 단축키표.
- `components/table.html` — 이슈 표와 일괄 바.
- `assets/` — Pretendard Variable, JetBrains Mono 400/500 (자체 호스팅).
