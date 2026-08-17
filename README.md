# Waggle

개발팀용 AI 통합 플랫폼 — 팀이 승인한 문서만 모든 팀원의 AI에 유통하는 **팀 컨텍스트 유통망**과, 그 위에 올라가는 AI 네이티브 스프린트 도구.

이 저장소는 제품 코드를 담습니다. 기획 산출물(PRD·UX 스파인·아키텍처 스파인·SPEC 커널)은 `claude-code-im` 저장소의 `_bmad-output/`에 있습니다 — SPEC Constraints에 따라 **claude-code-im은 패턴 학습·참고 전용**이며 코드를 복사하지 않습니다.

## 현재 상태 — MVP 에픽 전부 완료 (Epic 1–9)

문서를 만들고 → 승인 게이트를 통과시키면 → 팀 문서가 되고 → MCP로 팀원 AI에 유통되고 →
보드·번들·캘린더가 그 위에서 돌고 → AI 런이 초안을 만들면 사람이 승인해 정본에 넣습니다.
**모든 결정이 감사에 남고, AI가 죽어도 각 기능은 저하된 형태로 계속 동작합니다.**

| 에픽 | FR | 상태 |
| --- | --- | --- |
| 1 프로젝트·팀 문서 유통망 | FR-1·2·5·17·22·23·25 | ✅ |
| 2 MCP 컨텍스트 서버 | FR-3 | ✅ |
| 3 스프린트 보드 | FR-6 | ✅ |
| 4 컨텍스트 번들 | FR-4 | ✅ |
| 5 캘린더·회의 연동 | FR-11·12 | ✅ |
| 6 AI 실행 레일 | FR-16 | ✅ |
| 7 AI 분해·추정 | FR-7·8 | ✅ |
| 8 비개발자 워크스페이스 | FR-18·19 | ✅ |
| 9 팀 문서 자연어 질의 | FR-24 | ✅ |
| 10–13 (DoD 검증 · 파티모드 · 코딩 에이전트 · 컨텍스트 메시) | FR-9·10·13·14·15·20·21·26 | v1.x |

8 서피스 전부 **실데이터**입니다 — 픽스처 파일은 삭제했습니다.

### AI 없이 되는 것 / AI가 불안정할 때

MVP 설계의 축입니다. AI를 꺼도 **문서 유통망·보드·번들·캘린더·MCP 배포**는 그대로 동작하고,
AI 계층은 실패할 때 기능을 끄는 대신 **저하된 형태**로 내려갑니다.

| 기능 | AI 불가 시 |
| --- | --- |
| 문서 질의 (FR-24) | 검색은 그대로 — 요약만 포기하고 원문 절을 인용과 함께 보여줍니다 (`state: degraded`) |
| 워크스페이스 채팅 (FR-18) | 사용자 메시지는 **LLM 호출 전에 확정** — 장애로 사라지지 않고, 답변에 저하 표시가 남습니다 |
| 코드인터프리터 (FR-19) | 계획 생성만 실패 — 사용자가 코드를 직접 채워 승인하면 실행됩니다 |
| 분해·추정 (FR-7·8) | 런이 실패로 종결되고 보드는 영향받지 않습니다. 재시도는 `failed` 에만 열립니다 |
| 보드·번들·캘린더 | LLM을 호출하지 않습니다 — 결정적 신호만 씁니다(AD-14) |

네트워크가 끊기면 각 화면은 **마지막으로 받은 데이터를 지우지 않고** 오프라인 배지를 답니다 —
비면 "할 일이 없다"로 오독되기 때문입니다.

### 검증

```bash
pnpm typecheck          # 4 패키지
pnpm test:e2e           # 스택이 떠 있는 상태에서 실행 (247개 단언 / 9 스위트)
```

E2E는 실제 Keycloak 토큰으로 **아키텍처 불변식을 실행 가능한 단언으로** 검증합니다:
미승인 초안이 MCP·질의·첨부 어디로도 새지 않음, 감사 로그는 소유자 롤로도 UPDATE/DELETE 불가,
`busy_only` 일정의 원본 제목이 응답에 없음, 팬아웃 폭 상한 초과 시 즉시 실패(조용한 절단 금지),
승인 전 코드 미실행, 샌드박스 네트워크 차단, 실패 실행의 부분 산출물 폐기.

## 실행

```bash
pnpm install && pnpm dev
```

`http://localhost:5273` — 데스크톱은 `pnpm dev:desktop`.

기타 스크립트: `pnpm typecheck`(워크스페이스 전체), `pnpm build`, `pnpm build:desktop`, `pnpm package:desktop`.

> **Electron 바이너리**: `pnpm install` 의 `allowBuilds` 는 스토어의 평문 키에는 postinstall 을
> 돌리지만 peer 로 해석된 사본에는 돌지 않을 때가 있고, `apps/desktop` 이 링크하는 것은 후자입니다.
> 그러면 설치는 성공했는데 `electron-vite dev` 만 `Error: Electron uninstall` 로 죽습니다 —
> 메시지가 원인을 전혀 가리키지 않습니다. `pnpm dev:desktop` 이 실행 전에
> `scripts/ensure-electron.mjs` 로 확인하고 없으면 받아 오므로 보통은 신경 쓸 일이 없습니다.
> 사내망에서 내려받기가 막히면 `ELECTRON_MIRROR` 를 설정하세요.

## 스택 띄우기

```bash
cd infra/compose && docker compose up -d
```

PostgreSQL 18 · Keycloak 26.7 · 마이그레이션 · API · worker · LLM 스텁 · 샌드박스가 뜹니다.
**마이그레이션은 전용 `migrate` 스텝에서 1회 실행되고, 성공해야 api·worker 가 뜹니다**(AD-15) —
api 와 worker 가 각자 돌리면 동시 기동 시 경합하고, 런타임 이미지에는 `prisma` CLI 를 아예
넣지 않아 스키마를 바꿀 도구 자체가 없습니다.

그다음 별도 터미널에서 `pnpm dev`.

| | 주소 |
| --- | --- |
| SPA (Vite dev) | http://localhost:5273 |
| API | http://localhost:3000 |
| Keycloak | http://localhost:8080 |
| Keycloak 관리 콘솔 | http://localhost:8080/admin |

### 계정 — 세 층이 다릅니다

| 계정 | 어디 소속 | 무엇을 하나 | dev 기본값 |
| --- | --- | --- | --- |
| **Keycloak 마스터 관리자** | Keycloak `master` realm | Keycloak 자체의 루트. realm 생성, **사용자 발급**, 역할 부여, SSO 연동 설정 | `admin` / `admin_dev_only` |
| **Waggle 관리자** | `waggle` realm + `admin` 역할 | 제품 안의 관리자 — 감사 로그·권한 게이트 정책·팀 계정 | `sujin` / `waggle-dev` |
| **Waggle 팀원** | `waggle` realm + `member` 역할 | 일반 사용자 | `jihoon` / `waggle-dev` |

**마스터 관리자는 Waggle에 로그인할 수 없습니다** — `master` realm 소속이라 `waggle` realm의 사용자가 아닙니다. 팀원 계정 발급은 마스터 관리자가 관리 콘솔에서 하고, 발급된 계정으로 Waggle에 들어옵니다.

> ⚠ 위 값은 전부 **로컬 개발 전용**입니다. compose 파일의 기본값이고 realm JSON에 비밀번호가 평문으로 들어 있습니다. 운영에서는 시크릿 주입으로 바꾸고 realm 시드를 쓰지 않습니다.

## 로그인

AD-12에 따라 **인증 발급 주체는 번들된 Keycloak 하나**이고 플랫폼은 리소스 서버입니다. 그래서 로그인 화면에는 **아이디·비밀번호 입력란이 없습니다** — 자격 증명은 Keycloak 자신의 화면이 받고, Waggle은 자체 자격 증명 저장소를 두지 않습니다. 사내 SSO는 Keycloak IdP 페더레이션으로 흡수되므로 제품 코드는 바뀌지 않습니다.

흐름은 **Authorization Code + PKCE(S256)** 입니다.

```
SPA ──▶ Keycloak 로그인 화면 ──▶ ?code=… ──▶ 토큰 교환 ──▶ Bearer ──▶ API /api/me
        (비밀번호는 여기서만)                 (PKCE verifier)      (서명·iss·aud 검증)
```

데스크톱에서는 임베디드 웹뷰가 아니라 **시스템 브라우저**로 나간 뒤 `waggle://auth/callback` 딥링크로 돌아옵니다(네이티브 앱의 OAuth 2.1 권장 경로).

접근 토큰은 메모리에만 둡니다. 리프레시 토큰은 새로고침 후 복원을 위해 sessionStorage에 두는데 이건 **개발 단계 절충**이고, 하드닝 경로는 BFF(서버 세션 + httpOnly 쿠키)입니다.

### 권한

v1 역할은 2단입니다(AD-12). 관리 화면은 **감사 로그 탭은 전 팀원**, 정책·팀 계정 탭은 권한 보유자만 봅니다 — 권한 없는 탭은 비활성이 아니라 **렌더 자체가 없습니다**(EXPERIENCE.md permission-denied 기본 규칙).

## 데스크톱 셸 (`apps/desktop`)

AD-10: 서버가 유일한 진실이고 이 셸은 **씬 셸**입니다. renderer는 `packages/ui`를 그대로 빌드하므로 데스크톱 전용 renderer 소스가 없습니다 — 브라우저와 Electron이 SPA 단일 코드베이스를 공유합니다.

**하드닝** — `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webviewTag: false`, 세션 CSP, 외부 링크는 전부 시스템 브라우저로, 허용 오리진 밖 항해 차단, 단일 인스턴스 락.

**preload 브리지가 노출하는 것은 OS 통합뿐입니다** — `openExternal` / `notify` / `setNotificationsEnabled` / `setBadgeCount` / `onDeepLink` / `onUpdateStatus` + `platform` · `version`. `ipcRenderer`나 Node API는 노출하지 않습니다. OS 알림은 **기본 꺼짐(opt-in)이며 켜져도 포커스를 훔치지 않습니다**(`silent: true`, 클릭했을 때만 창을 올림) — 무간섭 계약이 우선이고 앱 내 노티 벨 + 토스트 1회가 주 경로입니다.

## 8 서피스

EXPERIENCE.md Information Architecture 그대로입니다.

| # | 서피스 | 실현 FR |
| --- | --- | --- |
| 1 | 스프린트 보드 | FR-6·7·8 |
| 2 | 워크 아이템 상세 (+컨텍스트 번들 패널) | FR-4·5·8·12 |
| 3 | 문서 허브 | FR-1·2·3·5 |
| 4 | 워크스페이스 | FR-18·19 |
| 5 | 캘린더 | FR-11·12 |
| 6 | 노티 수신함 | FR-17 |
| 7 | 잡 센터 | FR-16 |
| 8 | 관리 · 감사 로그 | FR-22·23 |

v1.x 기능(파티 3종·DoD 검증·메시·전이 제안)은 **렌더되지 않는 빈 슬롯**으로 남겨 MVP 화면을 오염시키지 않습니다.

## 토큰 레이어

`src/styles/tokens.css` 가 단일 출처입니다. 픽스처와 컴포넌트는 raw hex를 들고 다니지 않고 **토큰 변수 이름만** 주고받습니다.

구조는 `팔레트`(DESIGN.md 값 그대로) + `표면 역할` 간접층입니다. 역할 간접층이 라이트/다크의 표면 배치 반전을 흡수합니다:

| 역할 | light | dark | 쓰임 |
| --- | --- | --- | --- |
| `canvas` | base | base | 메인 콘텐츠 배경 |
| `panel` | raised | sunken | 내비 레일·사이드 패널·컬럼 컨테이너·테이블 |
| `card` | base | base | 패널 안에 놓이는 아이템 카드 |
| `inset` | sunken | raised | 칩·호버 채움·아바타 |

## 시안 대비 편차

구현 원본은 `Waggle 전체 화면.dc.html`(Claude Design)이고, 계약 문서는 DESIGN.md(시각)·EXPERIENCE.md(행동)입니다. 두 문서는 "충돌 시 스파인이 이긴다"를 명시하지만, 아래 항목들은 **시안과 스파인이 실제로 어긋나는 지점**입니다. 어느 쪽을 따랐는지와 이유를 남깁니다.

### 시안을 따른 것 (스파인 갱신 필요)

1. **파선 테두리의 용도 — ⚠ 하드 룰 충돌.** DESIGN.md Shapes는 "AI 초안 카드만 파선을 쓴다"를 색각 무관 이중 부호화의 근거로 하드 룰로 둡니다. 그런데 시안은 보드의 "+ 워크 아이템 추가" 어포던스에도 파선을 씁니다. 시안을 따랐으나 **파선=초안 신호가 약해지므로 둘 중 하나를 고쳐야 합니다.** (`src/screens/sprint-board.tsx`에 인라인 표시)
2. **ai-draft-card 배경.** DESIGN.md는 `ai-draft-surface` 배경을 계약하나 시안은 `card` 배경 + 파선 `ai-border`입니다. 초안 카드 3장이 나란히 놓이는 자리에서 전면 바이올렛은 과하므로 시안이 낫다고 판단했습니다.
3. **button-secondary 배경.** DESIGN.md는 `surface-raised`, 시안은 `transparent`입니다.
4. **헤어라인 색.** DESIGN.md `border-dark`는 `#334155`인데 시안의 카드·구분선은 `#1E293B`를 씁니다 → `--w-border-subtle` 토큰을 신설해 3단 램프(subtle < border < strong)로 만들었습니다.

### 스파인을 따른 것

5. **반경 스케일.** 시안은 카드 8px·섹션 10px을 쓰지만 DESIGN.md Shapes(`sm 4 / md 6 / lg 10`)로 정규화했습니다 — 2px 차이라 지각되지 않고, 스케일 일관성이 더 큽니다.
6. **job-status-chip 6종.** DESIGN.md는 5종을 계약하나 AD-18이 이를 대체해 `승인 대기`를 추가했습니다(승인 대기를 "실행"으로 표기하면 잡 센터에서 행동 가능 항목을 식별할 수 없기 때문). 여기에 오프라인 저하 중의 `상태 미상`까지 7종을 렌더합니다.

### 양쪽에 없어 신설한 토큰

7. **`--w-accent-hover`.** DESIGN.md에 버튼 호버 색이 없습니다. `accent-strong`은 "밝은 표면 위 앰버 **텍스트**"용(대비 7.09:1)이라 호버로 전용하면 라이트 모드에서 버튼이 갈색으로 어두워집니다.
8. **`--w-accent-surface`.** AD-18이 요구하는 `승인 대기` 칩의 accent 계열 틴트 표면이 없습니다.
9. **`--w-solid-*`.** 2px 상태 바·7px 도트처럼 텍스트가 얹히지 않는 소면적 색 신호 전용. 대비 규칙의 적용 대상이 아니므로 두 모드에서 채도를 유지합니다 — 시안이 다크에서도 채도 높은 값을 그대로 씁니다.

### 범위 밖

10. **라이트 모드는 파생본입니다.** 시안은 다크 전용이고, DESIGN.md가 라이트 팔레트를 실측 대비까지 명시하고 있어 토큰 레이어에 함께 넣었습니다. 동작하고 정합하지만 **설계·검증된 것은 아닙니다** — 라이트를 출시하려면 별도 디자인 패스가 필요합니다. 기본값은 시안대로 다크(`<html class="dark">`)입니다.
11. ~~offline-badge 미구현~~ → **전 화면에 구현.** 저하 동작(NFR-4)의 표면 신호입니다.
12b. **캘린더는 7열입니다.** 시안은 평일 5열이지만 그대로 두면 **주말 일정이 화면에서 사라집니다** —
    조회 범위에는 들어오는데 렌더할 칸이 없어 조용히 빠지고 사용자는 일정이 없다고 읽습니다.
    빈 칸 두 개를 감수하는 편이 낫습니다.
12. ~~데이터는 정적 픽스처~~ → **전 화면 실데이터.** 픽스처 파일은 삭제했고, 화면 전용 타입만
    `src/lib/view-types.ts`로 옮겼습니다(픽스처를 타입 출처로 두면 지울 수 없습니다).
13. **로그인 화면은 시안에 없습니다.** 시안 8 화면에 로그인이 없어 DESIGN.md·EXPERIENCE.md 계약(중성 슬레이트, 서피스당 주 버튼 1개, 합니다체, 장식 절제)에 맞춰 새로 그렸습니다.

## 미해결 — 착수 전 처리 필요

1. **⚠ 코드인터프리터 샌드박스는 프로세스 격리이지 커널 격리가 아닙니다.** `sandbox-runner`는
   `internal: true` 컴포즈 네트워크에만 붙어 이그레스 경로가 구조적으로 없고, 파이썬 레벨에서도
   소켓·프로세스 실행을 봉인하며, CPU·메모리·파일 크기·벽시계 상한과 실행별 작업 디렉터리를
   강제합니다. 하지만 **컨테이너 탈출을 막는 것은 이 코드가 아니라 배포 형상**입니다 —
   v1의 위협 모델은 "사내 사용자의 실수·폭주"이고, 적대적 사용자를 상정한다면 gVisor·Firecracker
   같은 커널 격리 런타임 위에 올려야 합니다.
2. **Electron의 `sessionStorage`는 앱 재시작 후에도 남습니다.** 브라우저와 수명이 다릅니다 — 현재 대역 인증이 여기 의존하므로, 실제 세션·토큰 처리를 붙일 때 이 차이를 전제로 설계해야 합니다.
3. **자동 업데이트는 채널만 있고 배선 전입니다.** `waggle:update-status`가 `'none'`만 보냅니다. electron-updater 도입 시 사내 릴리스 채널이 필요합니다(`electron-builder.yml`의 `publish: null`).
4. **트레이 아이콘 없이 배지만 있습니다.** `app.setBadgeCount`로 잡 인디케이터를 투영합니다. 트레이 메뉴가 필요하면 아이콘 에셋과 함께 추가합니다.
5. **`DesktopBridge` 타입이 두 곳에 있습니다** — `packages/ui/src/lib/desktop-bridge.ts`와 `apps/desktop/src/preload/index.ts`를 손으로 맞춰야 합니다. `packages/contracts`가 생기면 단일 출처로 옮깁니다.

## 툴체인

아키텍처 스파인 Stack 표 대비 실제 설치 버전입니다.

| | 계약 | 실제 | |
| --- | --- | --- | --- |
| React | 19.2.x | 19.2.8 | ✅ |
| Vite | 7.x | 7.3.6 | ✅ |
| Tailwind CSS | 4.3.x | 4.3.3 | ✅ |
| Electron | 43.x | 43.4.0 | ✅ |
| electron-vite | 5.0.x | 5.0.0 | ✅ |
| electron-builder | 26.15.x | 26.15.3 | ✅ |
| Node.js | 24 (Active LTS) | 26.7.0 | ⚠ 상위 |
| pnpm | 11.x | 11.21.0 | ✅ |
| TypeScript | 7.0(typecheck) + 6.x(emit) | 5.9.3 | ⚠ 하위 |
| NestJS | 11.x | 11.2.0 | ✅ |
| Prisma | 7.x | 7.9.1 | ✅ |
| PostgreSQL | 18 | 18-alpine | ✅ |
| Keycloak | 26.7 | 26.7 | ✅ |
| pg-boss | 12.x | 12.27.0 | ✅ |

TypeScript 이중 툴체인은 NestJS 빌드 파이프라인 때문에 계약된 것이라 서버 패키지 착수 시점에 맞추면 됩니다. `packages/ui`는 Vite(esbuild)가 트랜스파일하고 `tsc --noEmit`이 타입만 검사하므로 현재 구성으로 충분합니다.
