---
title: 화면 기준 API 대조 리뷰
status: 완료 (미해결 0건)
created: 2026-08-19
대상: 와이어프레임 81장 · API-MAP 209행
---

# 화면 기준 API 대조 리뷰

> **양방향 대조입니다.**
> ① 화면의 모든 컨트롤이 API를 갖는가 — 없으면 «부를 것이 없는 버튼»
> ② 모든 API가 화면을 갖는가 — 없으면 «아무도 안 쓰는 API»
>
> 판정 — ✅ 대응 있음 · 🔧 **이번에 메움** · ⚠️ 화면 쪽을 고쳐야 함 · ❌ 미해결

---

## 1. 화면 → API (16 표면)

### `entry` 로그인 (4장)

| 컨트롤 | API | |
|---|---|---|
| 아이디·비밀번호·로그인 | `POST /api/auth/login` | ✅ |
| 세션 확인 (부팅) | `GET /api/me` | ✅ |
| 로그아웃 | `POST /api/auth/logout` | ✅ |
| 오류 문구 3종 분기 | `code`: `invalid_credentials` · `unreachable` · `account_disabled` | ✅ |
| 착지 판정 | 응답의 `landing` | ✅ |

**서버 주소·팀·AI·계정 입력 컨트롤이 화면에 없고 API도 없다.** 일치.

### `home` 홈 (4장)

| 컨트롤 | API | |
|---|---|---|
| 4개 섹션 로드 | `GET /api/home` (부분 실패 허용) | ✅ |
| 인라인 승인·반려 | `POST /api/inbox/:id/approve` · `/reject` | ✅ 대상을 실제로 처리함(팀 문서 승격) |
| 항목 → 처리 지점 | 응답의 `deepLink` | ✅ |
| 일정 → 이슈·에픽 만들기 | `POST /api/issues` · `/api/epics` (`source`) | ✅ |
| AI 미연결 배너 | `GET /api/me`의 `aiConnected` + `ai.availability` 이벤트 | ✅ |
| 오프라인 배지 · 보류함 · 지금 보내기 · 충돌 카드 | 클라이언트 보류 + 원래 변이 API 재호출 | 🔧 |
| 위젯 구성 (12순위) | `PUT /api/me/home-layout` · 읽기는 `GET /api/me` 의 `homeLayout` | ✅ 홈의 「차례 바꾸기」에 붙음 |

### `epics` 에픽 (6장)

| 컨트롤 | API | |
|---|---|---|
| 시간축 로드 · 기간 범위 전환 | `GET /api/epics?from=&to=` | ✅ |
| 새 에픽 | `POST /api/epics` | ✅ |
| 기간 드래그 · 날짜 입력 | `PATCH /api/epics/:id` | ✅ |
| 상세 편집 (목표·범위·완료 조건) | `PATCH /api/epics/:id` | ✅ |
| 진척 기준 전환 (건수/크기) | 응답의 `progress` | ✅ |
| 의존 추가·제거 | `POST/DELETE /api/epics/:id/deps` | ✅ |
| AI로 채우기 | `POST /api/epics/:id/draft` | ✅ |
| 팀 문서 0건 → 버튼 비활성 | `GET .../draft/eligibility` | ✅ |
| 근거 칩 → 인용 문단 | `GET /api/grounds/:id` | ✅ |
| 근거 → 실행 | `GET /api/runs/:runId` | ✅ |
| 항목별 넣기·버리기 | `PATCH /api/epics/:id` + 클라이언트 | ✅ |
| 이슈로 쪼개기 (후보) | `POST /api/epics/:id/split` | ✅ |
| 후보 제목 수정 → 중복 재판정 | `POST .../split/dedupe` | ✅ |
| 선택한 N건 만들기 · 되돌리기 | `POST /api/issues/bulk` · `/undo` | ✅ |
| 진척 막대 → 이슈 목록 | `POST /api/issues/query` | ✅ |
| 에픽 삭제 | `DELETE /api/epics/:id` | 🔧 |

### `issues` 이슈 목록 (5장)

| 컨트롤 | API | |
|---|---|---|
| 조건 칩 · 결과 | `POST /api/issues/query` | ✅ |
| 빌더 ↔ 텍스트 · 오류 토큰 | `POST /api/issues/query/parse` | ✅ |
| 자연어 → 조건 | `POST /api/issues/query/draft` | ✅ |
| 조건 저장·공유·구독·복제 | `/api/saved-queries` 계열 | ✅ |
| 조건 삭제 | `DELETE /api/saved-queries/:id` | 🔧 |
| 다중 선택 일괄 편집 (부분 성공) | `POST /api/issues/bulk-update` | ✅ |
| 일괄 삭제 | `DELETE /api/issues/:id` × N (확인 절차 동일) | ✅ |
| 열 구성·정렬 저장 | `PUT /api/me/list-layout` | 🔧 |
| 내보내기 | `POST /api/issues/export` | ✅ |
| 0건 → 조건 초기화 | 클라이언트 | ✅ |

### `issue` 이슈 한 장 (7장)

| 컨트롤 | API | |
|---|---|---|
| 상세 로드 (키 또는 ULID) | `GET /api/issues/:key` | ✅ |
| 전 필드 편집 | `PATCH /api/issues/:id` | ✅ |
| 담당 배정 · 나에게 | `PATCH` `{ assigneeId }` | ✅ |
| **상위 에픽 배정** | `PATCH` `{ epicId }` → 스코프 재계산 | ✅ |
| 상태 전이 · 예외 전이 | `POST /api/issues/:id/transition` | ✅ |
| 전이 차단 사유 목록 | `422` + `detail.failed[]` | ✅ |
| 커스텀 필드 값 | `PATCH .../fields/:fieldId` | ✅ |
| 하위 이슈 등록 (타입 자동) | `POST /api/issues` `{ parentId }` | ✅ |
| 하위 순서 | `POST .../reorder-children` | ✅ |
| 링크 추가·제거 | `POST/DELETE .../links` | ✅ |
| 활동 이력 · 필터 | `GET .../activity` | ✅ |
| 코멘트 · 멘션 · 수정·삭제 | `/api/issues/:id/comments` · `/api/comments/:id` | ✅ |
| 첨부 업로드 · 미리보기 · 내려받기 · 삭제 | `/api/issues/:id/attachments` · `/api/attachments/:id` | 🔧 |
| 워치 · 투표 · 워처 목록 | `/watch` · `/vote` · `/watchers` | 🔧 |
| 복제 · 보관 · 삭제 | `/clone` · `/archive` · `DELETE` | ✅ |
| AI로 채우기 · 크기 추정 | `/draft` · `/estimate` | ✅ |
| AI 관여 요약 → 실행 이력 | `/ai-summary` | ✅ |
| 관련 일정 | `GET .../calendar-links` | **⚠️ F-2** |

### `board` 보드 (7장)

| 컨트롤 | API | |
|---|---|---|
| 보드 로드 (열 = 상태 정의) | `GET /api/board` | ✅ |
| 카드 이동 3경로 | `POST /api/issues/:id/transition` | ✅ |
| 완료 차단 · 예외 | 같은 API + `override` | ✅ |
| 스윔레인 기준 전환 | 재조회 파라미터 | ✅ |
| 퀵필터 · «24건 중 7건» | 응답의 `total`/`filtered` | ✅ |
| WIP 초과 표시 | 응답의 열별 `wipLimit`/`count` | ✅ |
| 스프린트 생성·편집·시작·닫기 | `/api/sprints` 계열 | 🔧 |
| 스프린트 담기 3경로 | `PATCH /api/issues/:id` · `POST /api/sprints/:id/issues` | ✅ |
| 용량 비교 | `GET /api/sprints/:id/capacity` | ✅ |
| 백로그 순위 | `POST /api/backlog/reorder` | 🔧 |
| 레인 접기 | 클라이언트 | ✅ |

### `code-session` 코딩 세션 (9장)

| 컨트롤 | API | |
|---|---|---|
| 세션 목록 (소유자 강제) | `GET /api/sessions?kind=code` | ✅ |
| 세션 열기 (에픽 단위) | `POST /api/sessions` | ✅ |
| 컨텍스트 칩 · 원문 열기 | `GET .../context` · `GET /api/docs/:id/snapshots/:sid` | ✅ |
| 턴 전송 · 중단 | `POST .../turns` (SSE) · `/cancel` | ✅ |
| 코드 인덱스 진행 · 재색인 | `GET .../index` · `POST .../index/rebuild` | 🔧 |
| 탐색 갈래 진행 · 중단 | `POST /api/turns/:id/probes/stop` | 🔧 |
| 계획 승인 (부분 승인) | `POST /api/turns/:id/plan/approve` | ✅ |
| 변경 반영 · 줄 제외 | `POST .../edits/:id/apply` | ✅ |
| 영향 목록 → 파일 열기 | `GET /api/sessions/:id/file?path=` | 🔧 |
| 명령 승인 (비가역 구분) | `POST .../commands/:id/approve` | ✅ |
| 검증 루프 중단 | `POST .../verify/stop` | ✅ |
| 체크포인트 목록·되돌리기 | `/checkpoints` · `/revert` | ✅ |
| 장기 프로세스 목록·출력·중지 | `/processes` · `/stop` | ✅ |
| 로컬 접근 승인·변경·철회 | `/grants` 계열 | ✅ |
| 제외 경로 · 차단 기록 | `/grants/exclusions` · `/denied-access` | ✅ |
| 범위 밖 인라인 승인 | `403 out_of_scope` → `POST /grants` | ✅ |
| 자동 승인 토글 (세션 스코프) | `PATCH /api/sessions/:id` | ✅ |
| 상태 이동 제안 수락 | `POST /api/issues/:id/transition` (사람 클릭) | ✅ |
| 이어가기 메모 · 세션 닫기 · 이름 변경 | `/resume-note` · `/close` · `PATCH` | 🔧 |

### `general-session` 일반 세션 (4장)

| 컨트롤 | API | |
|---|---|---|
| 세션 열기 (폴더 안 물음) | `POST /api/sessions` `{ kind:"general" }` | ✅ |
| 범위 좁히기 | `PATCH .../context` | ✅ |
| 스킬 선택 · 입력 폼 | `GET /api/skills` (선언 스키마 포함) | ✅ |
| 실행 · 되묻기 응답 | `POST /api/skills/:id/run` · `POST /api/runs/:id/answer` | ✅ |
| 격리 실행 · 쓴 코드 · 내려받기 | `POST /api/runs/:id/sandbox` | ✅ |
| 개인 문서로 저장 · 팀에 올리기 | `POST /api/docs` · `POST /api/docs/:id/promote` | ✅ |

### `knowledge` 팀 문서 (5장)

| 컨트롤 | API | |
|---|---|---|
| 목록 · 탭 | `GET /api/docs?state=` | ✅ |
| 작성 · 편집 (수정본) | `POST/PATCH /api/docs/:id` | ✅ |
| 소속 에픽 | `PATCH` `{ epicId }` | ✅ |
| 첨부 | `POST .../attachments` | ✅ |
| 팀에 올리기 | `POST .../promote` | ✅ |
| 승인 (스냅샷 발행) · 반려(사유) | `/approve` · `/reject` | ✅ |
| 원래 것 / 고치는 중 토글 · 대조 | `GET .../diff` | ✅ |
| 스냅샷 이력 · 그때 것 보기 | `/snapshots` · `/snapshots/:sid` | ✅ |
| 수정본 버리기 · 문서 삭제 | `DELETE .../revision` · `DELETE /api/docs/:id` | 🔧 |

### `skills` 스킬 (4장)

| 컨트롤 | API | |
|---|---|---|
| 목록 (공통/내 것) | `GET /api/skills?scope=` | ✅ |
| 실행 · 복제 | `POST /api/skills/:id/run` · `/clone` | ✅ |
| 지난 산출물로 초안 | `POST /api/skills/draft-from-artifacts` | 🔧 |
| 단계 추가·삭제·정렬 · 4항목 편집 | `PATCH /api/skills/:id` | ✅ |
| 검사 (줄·사유) | `POST .../validate` | ✅ |
| 한 번 돌려보기 | `POST .../dry-run` | ✅ |
| 저장 · 전원 배포 · 내리기 | `POST/PATCH` · `POST/DELETE .../publish` | ✅ |

### `flow` 리포트 (4장) · `releases` 릴리스 (3장) · `trace` 실행 이력 (3장)

| 컨트롤 | API | |
|---|---|---|
| 지표 7종 · 기준 전환 | `GET /api/reports/:kind` | ✅ |
| 꺾임 사건 · 이슈 이동 | `GET /api/reports/events` | ✅ |
| 회고 초안 · 개인 문서 저장 | `POST /api/reports/retro-draft` · `POST /api/docs` | ✅ |
| 지표 내보내기 | `POST /api/reports/:kind/export` | 🔧 |
| 릴리스 CRUD · 상태 전이 | `/api/releases` | ✅ |
| 이슈 담기·빼기 (양방향) | `POST/DELETE /api/releases/:id/issues` · `PATCH /api/issues/:id` | ✅ |
| 설명 초안 · 확정 | `POST .../notes-draft` · `PATCH` | ✅ |
| 실행 목록 · 상세 · 도구 호출 펼치기 | `GET /api/runs` · `/api/runs/:id` | ✅ |
| 그때 것 보기 (문서·스킬) | `/docs/:id/snapshots/:sid` · `/skills/:id/versions/:v` | 🔧 |
| 전체 이력 조회 (팀장 이상) | `GET /api/audit` | ✅ |

### `calendar` 캘린더 (3장)

| 컨트롤 | API | |
|---|---|---|
| 월/주 뷰 · 레이어 | `GET /api/calendar?from=&to=` | ✅ |
| 일정 CRUD · 참석자 | `/api/calendar/events` | ✅ |
| 이슈·에픽 걸기 | `POST .../links` | ✅ |
| 마감 드래그 변경 | `PATCH /api/issues/:id` `{ dueOn }` | 🔧 |
| 스프린트 이벤트 자동 등록 | `POST /api/sprints/:id/start` 부수효과 | ✅ |

### `project-settings` 프로젝트 설정 (12장) · `org` 조직 설정 (1장)

| 탭 | API | |
|---|---|---|
| 일반 · 새 프로젝트 | `GET/PATCH /api/projects/:id` · `POST /api/projects` | 🔧 |
| 상태 · 저장 영향 | `GET/PUT .../statuses` · `POST .../statuses/impact` | ✅ |
| 워크플로 · 전이 상세 · 영향 | `GET/PUT .../workflow` · `POST .../workflow/impact` | ✅ |
| 이슈 타입 | `.../issue-types` | ✅ |
| 필드 | `.../fields` | ✅ |
| 화면 배치 · 미리보기 | `GET/PUT .../screens/:typeId` | ✅ |
| 보드 (스윔레인·WIP·퀵필터·카드 필드) | `GET/PUT .../board-config` | ✅ |
| 권한 (면역 행 없음) | `GET/PUT .../permissions` | ✅ |
| 알림 | `GET/PUT .../notifications` | ✅ |
| 자동화 · 시험 실행 · 이력 | `.../rules` · `/dry-run` · `/executions` | ✅ |
| 컴포넌트 | `.../components` | ✅ |
| 공통 스킬 배포·내리기 | `POST/DELETE /api/skills/:id/publish` | ✅ |

### 셸 · 통합 검색 · 내 설정

| 컨트롤 | API | |
|---|---|---|
| 통합 검색 · 키 직행 · 최근 검색 | `GET /api/search` · `/search/recent` | 🔧 |
| 레일 이동 · 권한별 숨김 | `GET /api/me`의 `permissions` | ✅ |
| 상단 «실행 N» · «대기 N» | 이벤트 스트림 | ✅ |
| 내 설정 4탭 | `/api/me/*` | 🔧 |

---

## 2. API → 화면 (고아 점검)

| API | 대응 화면 | |
|---|---|---|
| `GET /api/issues/:id/calendar-links` | 이슈 한 장 사이드의 «관련 일정» | 🔧 화면 추가 |
| `POST /api/skills/draft-from-artifacts` | 스킬 편집기의 «이 산출물들로 초안» | 🔧 행 추가 |
| 그 외 전 행 | 대응 화면 있음 | ✅ |

---

## 3. 이번에 메운 것 (🔧 18건)

| # | 무엇 | 왜 빠졌나 |
|---|---|---|
| 1 | 통합 검색 · 키 직행 · 최근 검색 | 셸 기능이라 화면 목록에서 누락 |
| 2 | 내 설정 4탭 (프로필·테마·알림 구독·프라이버시) | 12순위라 초안에서 미룸 |
| 3 | 홈 위젯 구성 | 같음 |
| 4 | 에픽 삭제 | 생성만 쓰고 삭제를 안 씀 |
| 5 | 저장 조건 삭제 | 생성·공유만 씀 |
| 6 | 열 구성·정렬 저장 | 개인 설정으로 분류 안 함 |
| 7 | 첨부 삭제·내려받기 | 업로드만 씀 |
| 8 | 워처 목록 | 토글만 씀 |
| 9 | 스프린트 목록·편집 | 생성·시작·닫기만 씀 |
| 10 | 백로그 순위 | 드래그를 UI로만 생각함 |
| 11 | 세션 닫기·이름 변경 | 열기만 씀 |
| 12 | 코드 인덱스 상태·재색인 | 화면엔 있었는데 API를 안 씀 |
| 13 | 탐색 중단 | 같음 |
| 14 | 파일 내용 조회 | 영향 목록 클릭의 착지점 |
| 15 | 수정본 버리기 · 문서 삭제 | 승인 경로만 씀 |
| 16 | 지표 내보내기 | 목록 내보내기만 씀 |
| 17 | 그때의 스킬 버전 | 문서 스냅샷만 씀 |
| 18 | 마감 드래그 변경 · 새 프로젝트 | 화면엔 있었는데 API를 안 씀 |

---

## 4. 4건 처리 결과 (2026-08-19 확정)

| # | 내용 | 결정 · 처리 |
|---|---|---|
| **F-1** | 오프라인 편집 처리 | **보류 후 재전송.** 네트워크 오류면 보내지 않고 로컬 보류함에 남기고, 복구되면 **대상을 다시 조회한 뒤** 등록한다. 별도 sync 엔드포인트 없이 **원래 변이 API를 그대로** 호출한다. 충돌은 자동 병합하지 않고 카드로 묻는다 |
| **F-2** | 이슈 한 장의 «관련 일정» | 화면에 추가. `GET /api/issues/:id/calendar-links`가 착지점 |
| **F-3** | 스킬의 «이 산출물들로 초안» | API-MAP §8에 행 추가 |
| **F-4** | 최근 검색 삭제 | **API에서 뺀다.** 최근 N건이 자동으로 갱신되므로 삭제 컨트롤이 필요 없다 |

### 함께 확정된 것 — 저장 시점

| 방식 | 어디에 |
|---|---|
| **즉시 저장** | 이슈 필드 · 코멘트 · 담당 · 상태 · 라벨 · 마감 · 커스텀 필드 · 워치/투표 · 개인 설정 |
| **명시적 저장 + 영향 요약 + 되돌리기** | 상태 정의 · 워크플로 · 이슈 타입 · 필드 · 화면 배치 · 보드 · 권한 · 알림 · 자동화 |

기준 — **여러 값이 한 덩어리로 의미를 갖는가.** 워크플로의 중간 상태가 팀 전체에 적용되면 안 되므로 명시적 저장이고, 이슈 제목 하나는 그 자체로 완결되므로 즉시 저장이다.

---

## 5. 판정

| 항목 | 결과 |
|---|---|
| 화면 컨트롤 → API 대응 | **전건 대응** · 🔧 20건 메움 |
| API → 화면 대응 | **고아 0건** |
| 오류 코드 ↔ 화면 문구 | 11종 1:1 확정 |
| 면역 행위의 API 표현 불가 | 권한 API 요청 스키마에 **존재하지 않음** |
| 기록 쓰기 API 부재 | `PATCH`/`DELETE` 미정의 확인 |

**미해결 0건.** 화면 컨트롤과 API가 양방향으로 전부 대응합니다. 서버 구현에 들어갈 수 있습니다.

남은 화면 작업 — 이슈 한 장에 «관련 일정»·«시작/종료 예정일» 추가, 상단에 «보내지 못한 변경 N건» 배지와 보류함 추가.
