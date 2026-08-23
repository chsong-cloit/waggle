---
title: 디자인 ↔ 백엔드 대조표 (1순위 4표면)
status: 실측 완료
created: 2026-08-21
method: 컨트롤러 데코레이터 실측(15개 `*.controller.ts` → 201 라우트) vs API-MAP(179) vs 기획서 §4 컨트롤 전수
source:
  - 03-architecture/API-MAP.md (단계 ④ 정본)
  - 05-delivery/BACKEND-REMAINING.md (2026-08-20 — §6에서 재판정)
  - 06-screens/{entry,today,admin,project-settings}.md
  - apps/server/src/modules/**/*.controller.ts · *.service.ts (실측)
---

# 디자인 ↔ 백엔드 대조표 — 1순위 4표면

> **왜 이 문서가 있나.** [DESIGN-GUIDE.md](DESIGN-GUIDE.md)는 SURFACES·기획서·디자인 시스템만 근거로 썼고
> **실제로 개발된 백엔드와는 대조하지 않았다.** 시안은 «서버가 실제로 주는 데이터»로만 그려야 한다.
> 서버가 주지 않는 값을 시안에 그리면 그 자리는 ⑤에서 반드시 «—» 나 죽은 버튼이 된다(포스트모템 G-8).
>
> **이 문서의 판정이 DESIGN-GUIDE §4 «디자인 유의»보다 우선한다.** 기획서와 서버가 어긋나면 여기 적힌
> 판정이 ③의 입력이고, 어긋남 자체는 ④로 되돌린다(§5).

---

## 1. 대조 방법과 실측치

| 항목 | 값 | 어떻게 |
|---|---|---|
| 실제 등록 라우트 | **201** | `apps/server/src` 전체 `*.controller.ts`의 `@Controller` + `@Get/@Post/@Put/@Patch/@Delete` 실측 (한 파일 안의 복수 `@Controller` 분리 처리) |
| API-MAP 명세 라우트 | **179** (고유 verb+path) | `03-architecture/API-MAP.md` 표에서 추출 |
| API-MAP에 있고 구현에 정확히 일치 없음 | **40** | 아래 §5 · 상당수는 «부재»가 아니라 **명명 불일치** |
| 구현에 있고 API-MAP에 없음 | **69** | `saved-filters`·`inbox`·`custom-fields`·`general-sessions` 등 별칭 계열 |

**주의** — 40/69 중 다수는 같은 기능의 **다른 이름**이다. 대표적으로:

| API-MAP | 실제 구현 | 기능 |
|---|---|---|
| `POST /api/approvals/:id/approve` · `/reject` | `POST /api/inbox/:id/approve` · `/reject` | 같음 |
| `POST /api/saved-queries` 계열 | `POST /api/saved-filters` 계열 | 같음 |
| `GET/PUT /api/projects/:id/permissions` · `/notifications` | `GET/POST /api/projects/:id/permission-scheme` · `/notification-scheme` | 같음(동사 PUT→POST) |
| `GET/POST /api/projects/:id/fields` | `GET/POST /api/projects/:id/custom-fields` | 같음 |

**디자인에 미치는 영향은 없다**(경로는 시안에 그리지 않는다). 다만 §5에 «④에서 정리»로 남긴다.

### 판정 기호

| 기호 | 뜻 | ③에서 할 일 |
|---|---|---|
| ✅ | 라우트·응답 필드까지 서버가 준다 | **그대로 그린다** |
| ⚠ | 라우트는 있으나 **필드가 없거나 페이로드로 표현 불가** | **그리되 §5의 지시대로** (대개 읽기 전용·간접 표시) |
| ❌ | 부를 것이 없다 | **그리지 않는다** — 슬롯·«준비 중»도 두지 않는다(G-1) |

---

## 2. `entry` — 관문

기획서 [`06-screens/entry.md`](../06-screens/entry.md) §4 컨트롤 6개.

| # | 컨트롤 | API-MAP | 실제 라우트 | 서버가 주는 것 | 판정 |
|---|---|---|---|---|---|
| 1 | 아이디 입력 | — | — | 폼 로컬 | ✅ |
| 2 | 비밀번호 입력 | — | — | 폼 로컬 | ✅ |
| 3 | 표시 토글 | — | — | 클라이언트 | ✅ |
| 4 | «로그인» | `POST /api/auth/login` | `POST /api/auth/login` (200) | `{ token, expiresAt, user{id,loginId,name,email,role,active}, landing }` | ✅ |
| 5 | 오류 배너 | 오류 코드 표 | `invalid_credentials` · `account_disabled` · 네트워크 | 코드별 분기 가능 | ✅ |
| 6 | «로그아웃» | `POST /api/auth/logout` | `POST /api/auth/logout` (204) | — | ✅ |
| — | 부팅 시 세션 확인 | `GET /api/me` | `GET /api/me` (`MeController`) | `{ user, team{id,name}, aiConnected, permissions[], projectId }` | ✅ |

**디자인에 반영할 서버 사실**

- **`landing`은 지금 항상 `{ kind:"home" }` 고정**이다 (`auth.service.ts:68` — "복귀 대상 판정은 3순위"). 기획서 §6
  착지 판정의 «복귀 대상 있음» 분기는 **서버가 주지 않는다** → 복귀는 클라이언트가 기억한 값으로만 성립한다.
  시안에는 착지 분기를 시각화할 것이 없으므로 **영향 없음**. 아트보드에 «복귀» 상태를 따로 만들지 말 것.
- `GET /api/me`가 `permissions[]`을 함께 준다 → **레일에서 `admin`·`project-settings` 항목을 숨기는 판정 근거가 서버에 있다.**
  «권한 없음» 아트보드는 URL 직진입 케이스만 그리면 된다(기획서 §5와 일치).
- 응답에 `aiConnected`가 있다 → AI 미연결 배너는 `entry` 이후 전 화면에서 **로그인 직후 즉시 판정 가능**하다.

**결론: `entry`는 6개 컨트롤 전부 서버가 받는다. ③ 착수에 백엔드 제약 없음.**

---

## 3. `today` — 오늘

기획서 [`06-screens/today.md`](../06-screens/today.md) §4 컨트롤 13개. 서버는 `GET /api/home` **한 번**으로 4섹션을 준다.

`home.service.ts` 응답 계약 — `{ waiting[]|null, myIssues[]|null, schedule[]|null, sprint|null, errors[{section,code,message}] }`

| # | 컨트롤 | 실제 라우트 | 서버가 주는 필드 | 판정 |
|---|---|---|---|---|
| 1 | 항목 행 클릭 (딥링크) | `GET /api/home` | `waiting[].deepLink` | ✅ |
| 2 | 인라인 «승인» | `POST /api/inbox/:id/approve` | 처리 후 항목 `resolvedAt` | ✅ (경로만 API-MAP과 다름) |
| 3 | 인라인 «반려» + 사유 | `POST /api/inbox/:id/reject` | 사유 빈값이면 **422 `validation_failed`** — 서버가 강제 | ✅ |
| 4 | 유형 배지 5종 | `GET /api/home` | `waiting[].kind` = `promotion` · `change` · `question` · `run_done` · `mention` | ✅ **정확히 기획서의 승격·변경·되묻기·완료·멘션 5종** |
| 5 | 되묻기 고지 문구 | `GET /api/home` | `waiting[].notice` (**nullable**) | ⚠ 서버 필드는 있으나 **채우는 생성처가 없다** |
| 6 | 이슈 행 클릭 | `GET /api/home` | `myIssues[].id · key · title · statusName · epicTitle` | ✅ |
| 7 | 마감 지남 표식 | `GET /api/home` | `myIssues[].overdue: boolean` (**서버 계산**) · `dueOn` | ✅ |
| 8 | «이슈 목록에서 보기» | — | 클라이언트 라우팅 | ✅ |
| 9 | 일정 행 클릭 | `GET /api/home` | `schedule[].id · at · title · source:"team"` | ⚠ `deepLink`가 **항상 `undefined`** (`home.service.ts:137`) |
| 10 | 스프린트 이벤트 항목(계획·회고) | `GET /api/home` | **구분 필드 없음** — `schedule[]`은 전부 `source:"team"` | ❌ |
| 11 | 스프린트 «판으로» | `GET /api/home` | `sprint{ id, name, endsOn, daysLeft, sizeCommitted, sizeDone }` | ✅ |
| 12 | 상단 대기 건수 배지 | `GET /api/home` · `GET /api/stream` | `waiting.length` · SSE `approval.created` | ✅ |
| 13 | AI 미연결 배너 | `GET /api/me` | `aiConnected: boolean` (LLM 헬스체크 실측) | ✅ |

**디자인에 반영할 서버 사실**

- **섹션 독립이 서버 계약이다.** 실패 섹션만 `null`이고 `errors[]`에 `{section, code, message}`가 온다.
  `section` 값은 `waiting` · `myIssues` · `schedule` · `sprint` **4개 문자열로 고정**. 기획서 §5의 «섹션별 인라인 재시도»는
  **아트보드로 그릴 근거가 있다** — 오류 아트보드는 «한 섹션만 죽은» 모습으로 그린다(전체 오류 아님).
- **empty가 정상 상태다.** `myIssues`는 담당 배정(3순위), `schedule`은 자체 캘린더(12순위)가 와야 채워진다.
  1순위 시점 실측 기본형은 **네 섹션 중 여럿이 빈 화면**이다 → empty 아트보드가 «예외»가 아니라 **기본형에 가깝다.**
- **#5 되묻기 고지** — `notice` 필드는 응답에 있으나 이를 채워 `InboxItem`을 만드는 호출처가 서버에 없다.
  시안에는 **고지 줄이 있는 상태 / 없는 상태 두 변형**을 함께 그린다(필드가 nullable이므로 둘 다 실제 상태다).
- **#9 일정 딥링크 없음** — 일정 행은 «클릭 가능한 행»으로 그리되 이동 대상은 `calendar` 표면 자체다.
  행 안에 «그 일정으로» 같은 정밀 이동 어포던스를 그리지 않는다.
- **#10 스프린트 이벤트 배지는 그리지 않는다.** 응답에 계획·회고를 구분할 필드가 없다.
  `source`는 `"team"` 단일 값이므로 **출처 배지도 지금은 무의미**하다 — 기획서 §3 와이어의 `[출처]` 자리는 **비워 둔다.**
- 카드가 쓸 수 있는 스프린트 수치는 `sizeCommitted` / `sizeDone` / `daysLeft` **셋뿐**이다. 번다운·처리량 그래프는
  이 응답에 없다(`GET /api/reports/:kind`는 `flow` 표면의 것) → 요약 카드에 차트를 그리지 않는다.

---

## 4. `admin` — 공통 스킬

기획서 [`06-screens/admin.md`](../06-screens/admin.md) §4 컨트롤 5개.

| # | 컨트롤 | API-MAP | 실제 라우트 | 서버가 주는 필드 | 판정 |
|---|---|---|---|---|---|
| 1 | 배포됨 목록 (이름·만든 사람·배포일·실행 수) | `GET /api/skills` | `GET /api/skills` | `{ id, name, descript, published, ownerId, currentVersionId, createdAt }` | ⚠ **이름만 있고 만든 사람 이름·배포일·실행 수가 없다** |
| 2 | 배포 항목 «내리기» | `DELETE /api/skills/:id/publish` | **없음** | — | ❌ |
| 3 | 배포 후보 목록 | `GET /api/skills` | 같은 응답을 `published === false`로 분류 | ✅ |
| 4 | 후보의 «내용 보기» | `GET /api/skills/:id` | `GET /api/skills/:id` (버전 포함) | ✅ |
| 5 | «전원에게 배포» | `POST /api/skills/:id/publish` | `POST /api/skills/:id/publish` — **관리자 아니면 403 `forbidden`**, 버전 없으면 422 `no_version` | ✅ |

**디자인에 반영할 서버 사실**

- **`Skill` 모델에 `publishedAt`·`runCount`가 없다** (`schema.prisma:585`). 있는 것은 `published: boolean` · `publishedBy: userId` · `createdAt`.
  → 기획서 §3 와이어의 표 머리 `이름 · 만든 사람 · 배포일 · 실행 수` 중 **«배포일»·«실행 수» 열은 시안에서 뺀다.**
  «만든 사람»은 `ownerId`뿐이므로 이름 조인이 필요하다 → §5로 되돌린다.
  실측 가능한 열은 **이름 · 설명 · (배포됨 배지)** 셋이다.
- **«내리기»(#2)를 그리지 않는다.** 부를 라우트가 없다. 기획서 §7의 «내리기 확인» 카피도 ③에서 쓰지 않는다.
  이건 «나중에 붙일 자리»가 아니라 **④가 열릴 때 다시 온다**(G-1: 슬롯 금지).
- **422 `no_version`이 실재한다** — «전원에게 배포»는 **버전 없는 스킬에서 실패**한다.
  기획서 §5에 없는 오류지만 서버가 실제로 던지므로 **인라인 오류 아트보드에 이 경우를 포함**한다.
  문구: 서버 메시지 «배포할 버전이 없습니다.» 그대로 쓴다(API-MAP §0 — code로 분기하고 message를 화면에 그대로).

> ### ⛔ 지금 `admin` 화면은 실제로 비어 있다 (③ 착수 전 확인)
>
> `packages/ui/src/screens/admin.tsx`는 `scope: 'common'|'personal'` · `version` · `runCount` · `description` 을 읽는데
> 서버는 `published` · `descript` 를 보낸다. `scope`가 언제나 `undefined`이므로 **후보·배포됨 두 목록이 항상 함께 빈다.**
> 지금 이 화면을 열어 «있는 그대로» 시안을 뜨면 **빈 화면을 정본으로 굳히게 된다.**
> ③은 서버 응답 필드 기준으로 그리고, 필드 계약 수정은 §5로 되돌린다.

---

## 5. `project-settings` — 프로젝트 설정 (1순위: 일반·상태 2탭)

기획서 [`06-screens/project-settings.md`](../06-screens/project-settings.md) §4 컨트롤 16개(0~15).

### 일반 탭

| # | 컨트롤 | 실제 라우트 | 서버가 주는 것 | 판정 |
|---|---|---|---|---|
| 0 | «새 프로젝트» → 이름 → «만들기» | `POST /api/projects` | **기본 상태 3개(할 일·진행 중·완료) 자동 생성** · 키 중복 **409 `conflict`** | ✅ 기획서 F-01.7과 일치 |
| 1 | 프로젝트 이름 입력 | `PATCH /api/projects/:id` | `{ name }` | ✅ |
| 2 | **프로젝트 키 접두사 입력** | `PATCH /api/projects/:id` | **`patch`가 `key`를 받지 않는다** (`project.service.ts:29`) | ⚠ **생성 시에만 정해진다** |
| 3 | 설명 입력 | `PATCH /api/projects/:id` | `{ description }` → `descript` | ✅ |
| 4 | «저장» | `PATCH` + `version` | 불일치 시 **409 `conflict`** — «다른 사람이 먼저 수정했습니다.» | ✅ |

### 상태 탭

| # | 컨트롤 | 실제 라우트 | 서버가 주는 것 | 판정 |
|---|---|---|---|---|
| 5 | 상태 목록 | `GET /api/projects/:id/statuses` | `[{ id, name, category, order }]` — `order` 오름차순 | ✅ |
| 6 | «상태 추가» | (배열 편집) → `PUT .../statuses` | 전량 교체 방식 | ✅ |
| 7 | 이름 인라인 편집 | 같은 `PUT` | | ✅ |
| 8 | 범주 드롭다운 | 같은 `PUT` | `todo` · `in_progress` · `done` **3값 고정** | ✅ |
| 9 | 드래그 핸들 | 같은 `PUT` (`order`) | | ✅ |
| 10 | 행 메뉴 «위로/아래로» | 같은 `PUT` (`order`) | **드래그와 서버 경로가 동일** | ✅ (G-6 대체 경로가 API로 성립) |
| 11 | «삭제» → **소속 이슈 이동 대상 선택** | `POST .../statuses/impact` → `strandedIssues[]` | **`PUT` 페이로드에 `moveTo`가 없다** (`{ statuses, version }`뿐) | ⚠ **이동 대상을 보낼 자리가 없다** |
| 12 | **저장 시 영향 요약 패널** | `POST /api/projects/:id/statuses/impact` | `{ columnsBefore, columnsAfter, strandedIssues[{id,key,statusId}], isolatedStatuses[] }` | ✅ **기획서 카피와 1:1** |
| 13 | «저장» | `PUT /api/projects/:id/statuses` | 완료 범주 0개면 **422** — «완료 범주인 상태가 최소 하나 있어야 합니다.» (서버 문구 = 기획서 §7 문구) | ✅ |
| 14 | **«되돌리기»(직전 판)** | **API-MAP에도 행이 없다 · 구현도 없다** | — | ❌ |
| 15 | «보드에서 확인» | 클라이언트 라우팅 | | ✅ |

**디자인에 반영할 서버 사실**

- **#12 영향 요약이 시안의 주인공이다.** 서버가 `columnsBefore`/`columnsAfter`를 그대로 준다 →
  기획서 카피 «저장하면 보드의 열이 N → M개가 됩니다»가 **문자 그대로 데이터에 대응**한다.
  `strandedIssues[]`는 `{id, key, statusId}` 배열이므로 «이슈 N건이 갈 곳이 없어집니다»에 **키 목록까지 붙일 수 있다.**
- **#2 키는 읽기 전용으로 그린다.** 생성 후 변경 라우트가 없다. 입력 필드가 아니라 **비활성 입력 + 도움말**
  («이슈에 `WGL-142` 형식의 이름이 붙습니다» — 기획서 §7 카피 유지)로 그린다.
- **#11 삭제 흐름은 «이동 대상 선택»까지 그리지 않는다.** `impact`가 갈 곳 없는 이슈를 **알려주기만** 하고,
  저장 페이로드에 이동 대상을 실을 자리가 없다. ③에서는 **경고 표시(갈 곳 없는 이슈 N건)까지만** 그리고
  드롭다운은 그리지 않는다. 기획서 §6의 판정 트리 «이슈 N건 → 이동 대상 선택을 먼저 요구»는 ④ 미완이다(§6).
- **#14 «되돌리기»를 그리지 않는다.** API-MAP §0이 "명시적 저장 화면은 «되돌리기»를 함께 갖는다"고 선언했으나
  **§11 표에 대응 행이 없고 구현도 없다.** 부를 것이 없는 버튼이므로 ③에서 제외한다.
  → 하단 액션 줄은 **«저장» 단일 버튼**(저장 후 «보드에서 확인» 링크)으로 그린다.
- **상태별 이슈 수를 목록 행에 그리지 않는다.** `GET .../statuses` 응답에 건수가 없다(§6 «상태별 이슈 수»의 근거 부재).
  건수는 `impact` 호출 이후에만 `strandedIssues`로 간접 확인된다 → **영향 요약 패널 안에서만** 숫자를 쓴다.
- **저하(fail-closed) 아트보드는 근거가 있다.** 저장이 `version` 낙관적 잠금이고 409를 던지므로,
  «연결 끊김 = 편집 잠금» 표현이 서버 계약과 충돌하지 않는다.

---

## 6. ④로 되돌리는 항목 (4표면 한정)

③은 아래를 **그리지 않고 진행한다.** 아래가 ④에서 해소되면 그때 해당 표면의 시안에 추가한다.

| 표면 | 항목 | 무엇이 없나 | 등급 |
|---|---|---|---|
| `admin` | «내리기» | `DELETE /api/skills/:id/publish` 라우트 부재 (API-MAP엔 있음) | A — 서비스에 `publish` 있음, 반대 동작만 |
| `admin` | 배포일 · 실행 수 열 | `Skill` 모델에 `publishedAt` 없음 · 실행 수 집계 없음 | C — 마이그레이션 필요 |
| `admin` | 만든 사람 «이름» | `ownerId`만 반환, `User.name` 조인 없음 | A — select 확장 |
| `admin` | **UI 필드 계약 파손** | `admin.tsx`가 `scope`·`runCount`·`version`·`description`을 읽음 / 서버는 `published`·`descript` | ⑤ 즉시 수정 대상 |
| `today` | 인라인 «승인»·«반려» 미연결 | 서버 라우트는 있음 · `today.tsx:105-106` 버튼에 핸들러 없음 | ⑤ 즉시 수정 대상 |
| `today` | 되묻기 `notice` 생성처 | 필드는 있으나 채우는 호출처 없음 | B |
| `today` | 일정 `deepLink` | 항상 `undefined` | B |
| `today` | 스프린트 이벤트 구분 | `schedule[]`에 종류 필드 없음 | B |
| `project-settings` | 상태 삭제 시 이동 대상 | `PUT .../statuses` 페이로드에 `moveTo` 없음 | B |
| `project-settings` | «되돌리기»(직전 판) | **API-MAP에 행 자체가 없다** — ④ 명세부터 필요 | ④ 선행 |
| `project-settings` | 상태별 이슈 수 | `GET .../statuses` 응답에 없음 | A |
| 횡단 | 경로 명명 불일치 | `approvals↔inbox` · `saved-queries↔saved-filters` · `permissions↔permission-scheme` · `fields↔custom-fields` · `PUT↔POST` | ④ 정리 (디자인 영향 없음) |

### `BACKEND-REMAINING.md` 재판정 (2026-08-21)

그 문서는 **2026-08-20 기준이며 지금은 대부분 해소됐다.** 54개 중 실측으로 확인한 결과:

| 그 문서의 영역 | 당시 판정 | 2026-08-21 실측 |
|---|---|---|
| §1 검색 2개 | 신규 모듈 필요 | ✅ `search` 모듈 존재 · `GET /api/search` · `/search/recent` |
| §2 내 설정 4개 | 전부 없음 | ✅ 4개 전부 존재 (`PUT /api/me/notifications`만 미구현, `GET`은 있음) |
| §3 이슈 AI 2개 | 없음 | ✅ `draft` · `estimate` 존재 |
| §4 이슈 질의 2개 | 없음 | ✅ `query/draft` · `issues/export` 존재 |
| §5~§8 코딩 세션·grants 17개 | «가장 큰 구멍» | ✅ 턴 제어 6개 · context · rebuild · resume-note · denied-access · file · checkpoints revert · exclusions 3개 · grants PATCH/DELETE **전부 존재** |
| §9~§10 스킬·런 6개 | 없음 | ✅ `run` · `validate` · `versions/:v` · `draft-from-artifacts` · `answer` · `sandbox` 존재 |
| §11 문서 2개 | 모델부터 필요 | ✅ `docs/:id/attachments` · `docs/:id/revision` 존재 |
| §12~§14 리포트·릴리스·감사 8개 | 경로 불일치 | ✅ `GET /api/reports/:kind` · `events` · `retro-draft` · `export` · `GET/PATCH /api/releases` · `notes-draft` · `GET /api/audit` 존재 |
| §15~§16 스프린트·캘린더 3개 | 없음 | ✅ `sprints/:id/capacity` · `backlog/reorder` · `calendar/events/:id/links` 존재 |
| §17 프로젝트 설정 9개 | 가장 많음 | ⚠ **부분** — `POST /api/projects` · `issue-types(GET)` · `screens` · `board-config` · `components(GET/POST)` 존재. **`issue-types` POST/PATCH · `components` PATCH/DELETE · `permissions/notifications`의 `PUT` 동사는 미구현** |

**→ `BACKEND-REMAINING.md`는 stale이다.** 1순위 4표면의 ③ 착수를 막는 잔여는 §6 표의 **12건뿐**이고,
그중 **③를 실제로 제약하는 것은 `admin` «내리기»·«배포일/실행 수», `project-settings` «되돌리기»·«이동 대상», `today` «스프린트 이벤트 구분» 5건**이다.

---

## 7. ③ 착수 판정

| 표면 | 컨트롤 수 | ✅ | ⚠ | ❌ | ③ 착수 |
|---|---|---|---|---|---|
| `entry` | 7 | 7 | 0 | 0 | **제약 없음 — 지금 시작** |
| `today` | 13 | 11 | 1 (#9 딥링크) | 1 (#10 스프린트 이벤트) | **가능** — #10 제외하고 그림 |
| `admin` | 5 | 3 | 1 (#1 열 축소) | 1 (#2 내리기) | **가능** — 열 3개·«내리기» 없이 그림 |
| `project-settings` | 16 | 12 | 2 (#2 키 · #11 삭제) | 1 (#14 되돌리기) | **가능** — 키 읽기전용·«되돌리기» 없이 그림 |

**진행 순서는 제약이 적은 순으로 그대로 간다: `entry` → `today` → `admin` → `project-settings`.**

### G3에 추가되는 체크 (표면마다)

- [ ] 시안의 **모든 컨트롤**이 이 문서에서 ✅ 또는 ⚠ 판정을 받았다 (❌ 컨트롤이 시안에 없다)
- [ ] 시안이 표시하는 **모든 값**이 서버 응답 필드에 실재한다 (지어낸 열·배지·수치 0)
- [ ] 서버가 실제로 던지는 오류(422 `no_version`, 409 `conflict`, 섹션 `errors[]`)가 상태 아트보드에 있다
