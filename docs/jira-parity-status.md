# Jira 패리티 구현 상태 (FR-29~36)

> `74cd7bd` 기준 (2026-08-18 20:01). 코드 전수 조사 결과.
> 직전 개정(16:22)은 커밋 `499f51e`·`74cd7bd` 이전이라 P0 3건·P1 3건을 실제보다 낮게 적고 있었다.

## 요약

| 계층 | 구현됨 | 미구현 |
|------|--------|--------|
| contracts (스키마) | FR-29~36 전부 | — |
| Prisma (모델/마이그레이션) | FR-29~36 전부 (16 모델) | — |
| server (서비스/API) | FR-29~36 전부 (49 엔드포인트) | **저장 필터 삭제, 릴리스 아이템 배정** |
| UI (화면/hook/컴포넌트) | FR-29~36 주요 표면 전부 | 커스텀 필드 **정의** 관리 UI |
| 실제 적용(배선) | — | **권한 스킴, 알림 스킴, 자동화 트리거 발화** |

**핵심 문제가 바뀌었다.** 이전 개정의 문제는 "API는 있는데 UI가 없다"였고 그건 해소됐다.
지금 남은 문제는 두 종류다.

1. **저장은 되는데 아무도 안 읽는 설정** — 권한 스킴·알림 스킴. 관리자가 값을 바꿔도 런타임 동작이 변하지 않는다.
2. **반쪽 배선** — hook 함수는 있는데 서버 라우트도 UI 호출부도 없는 기능 2건.

---

## FR-29: 구조화 질의 + 저장 필터 (JQL 상당)

### 백엔드 ⚠️
| 항목 | 파일 | 상태 |
|------|------|------|
| contracts 스키마 | `contracts/src/work-item.ts` — `StructuredQuery`, `QueryCondition`, `QueryOperator`, `QueryField`, `SavedFilter`, `CreateSavedFilter` | ✅ |
| Prisma 모델 | `saved_filter` | ✅ |
| 서버 서비스 | `saved-filter.service.ts` — 목록/생성/구조화 질의 실행 | ✅ |
| API 엔드포인트 | `GET /api/projects/:id/saved-filters`, `POST .../saved-filters`, `POST /api/projects/:id/query` | ✅ |
| 저장 필터 삭제 | — | ❌ **라우트·서비스 메서드 없음** |

### 프론트엔드 ✅
| 항목 | 파일 | 상태 | 비고 |
|------|------|------|------|
| hook | `use-saved-filters.ts` | ⚠️ | 목록·생성 ✅. `remove()`는 존재하나 **없는 엔드포인트를 부르고 호출부도 없음** |
| 화면 | `issues.tsx` | ✅ | 저장 필터 선택 + 조건 빌더 |
| JQL 조건 빌더 | `issues.tsx:445~` | ✅ | 필드·연산자·값 조합, 조건 추가/삭제, 저장 |

### 미구현
- [ ] 저장 필터 삭제 — 서버 `POST /api/projects/:id/saved-filters/:filterId/delete` + `SavedFilterService.remove()` + `issues.tsx` 삭제 버튼 (hook `remove()`는 이미 이 경로를 가정하고 있음)
- [ ] 저장 필터 공유 토글 UI (생성 시 `shared` 지정은 되나 사후 변경 불가)

---

## FR-30: 워크플로 커스터마이징

### 백엔드 ✅
| 항목 | 파일 | 상태 |
|------|------|------|
| contracts 스키마 | `WorkflowConfig`, `TransitionRule`, `UpdateWorkflowConfig`, `StatusCategory` | ✅ |
| Prisma 모델 | `workflow_config` | ✅ |
| 서버 서비스 | `workflow.service.ts` — 설정 조회/갱신(upsert), 전이 검증 | ✅ |
| API 엔드포인트 | `GET /api/projects/:id/workflow`, `PUT /api/projects/:id/workflow` | ✅ |

### 프론트엔드 ✅
| 항목 | 파일 | 상태 | 비고 |
|------|------|------|------|
| hook | `use-workflow.ts` | ✅ | 설정 로드·갱신 |
| 컴포넌트 | `workflow-panel.tsx` | ✅ | 상태 집합 편집, 전이 규칙 from→to 편집, 상태 카테고리 지정 |
| 보드 연동 | `sprint-board.tsx`, `use-board.ts` | ✅ | 보드 열이 `WorkflowConfig.states`에서 옴 |

### 이슈
- 없음. (상태 리터럴 하드코딩 금지 규칙은 `AGENTS.md` 워크 그래프 절 참조)

---

## FR-31: 이슈 모델 확장 (5종)

### 백엔드 ✅
| 항목 | 파일 | 상태 |
|------|------|------|
| contracts 스키마 | `IssueLink`, `LinkType`, `ActivityEntry`, `Watch`, `Vote`, `CustomFieldDef`, `CustomFieldType` | ✅ |
| Prisma 모델 | `issue_link`, `activity_log`, `watch`, `vote`, `custom_field_def`, `custom_field_value` | ✅ |
| 서버 서비스 | `issue-extension.service.ts` | ✅ |
| 활동 이력 자동 기록 | `work-item.service.ts:299` → `issueExt.recordActivity(tx, ...)` | ✅ |

### 프론트엔드 ⚠️
| 항목 | 파일 | 상태 | 비고 |
|------|------|------|------|
| hook | `use-issue-extension.ts` | ✅ | 활동·워치·투표·링크·커스텀 필드 값 |
| 컴포넌트 | `activity-log.tsx`, `issue-links-panel.tsx` | ✅ | |
| 화면 | `work-item-detail.tsx` | ✅ | 워치/투표, 3탭, 하위 항목 섹션 |
| 커스텀 필드 **값** 편집 | `work-item-detail.tsx:450` `CustomFieldValueEditor` | ✅ | 타입별 입력 + 삭제 |
| 커스텀 필드 **정의** 관리 | — | ❌ | `GET/POST /api/projects/:id/custom-fields`를 **UI가 아무도 안 부름** |

### 미구현
- [ ] 커스텀 필드 정의 목록/생성 UI — 프로젝트 설정(`admin.tsx` 또는 `settings.tsx`) 탭. 서버는 이미 있음
- [ ] 워치한 이슈 변경 시 노티 발송 — FR-36 알림 스킴 적용과 같이 처리해야 함 (`notification_scheme`에 `recipientType: 'watchers'` 규칙이 이미 있으나 발송이 안 읽음)
- [ ] `use-issue-extension.ts:68` 주석 정리 — "워치·투표는 404(미구현)" 라 적혀 있으나 서버에 `GET /watchers`·`GET /votes` 둘 다 있음

---

## FR-32: 보드 고도화 (스윔레인·WIP·퀵필터)

### 백엔드 ✅ / 프론트엔드 ✅
`board-config.service.ts` + `use-board.ts` + `sprint-board.tsx`(`BoardConfigPanel`). 스윔레인·WIP 초과 경고·퀵필터 전부 동작.

### 이슈
- ~~백로그 중복~~ — 해소됨. `backlog.tsx` 삭제, `screens.ts`·`App.tsx` 참조 0건. 백로그는 `sprint-board.tsx`의 탭
- ~~백로그 탭이 가짜~~ — 해소됨. 드래그 배정(`onDragStart`/`dropTarget`)으로 스프린트↔백로그 이동 구현

---

## FR-33: 리포트 (번다운/벨로시티/누적 흐름도)

### 백엔드 ✅ / 프론트엔드 ✅
`report.service.ts` + `use-reports.ts` + `report-view.tsx`(SVG 차트 3종) + `reports.tsx`.
리포트 축이 `WorkflowConfig`의 상태 집합을 따르도록 `74cd7bd`에서 재편됨.

### 이슈
- 없음. (컨트롤 차트는 FR-33 원문에 있으나 v1 범위에서 빠짐 — 필요 시 별도 스토리)

---

## FR-34: 자동화 규칙

### 백엔드 ⚠️
| 항목 | 파일 | 상태 |
|------|------|------|
| contracts·Prisma·CRUD API | `automation_rule`, `automation_execution`, `automation.service.ts` | ✅ |
| **트리거 실제 발화** | `automation.service.ts:115~` | ❌ **임시 구현** — 매칭 규칙을 찾아 `pending` 실행 레코드만 만들고 끝. 잡 큐·런 레일 연동 없음 |

### 프론트엔드 ✅
`use-automation.ts` + `automation-panel.tsx`(규칙 목록·토글·실행 이력) + `sprint-board.tsx` 자동화 버튼.

### 미구현
- [ ] 트리거 발화 — 이벤트 → 규칙 매칭 → 잡 큐 적재 → 런 레일 실행 (AD-22: 실행은 런, 액션은 게이트 경유)
- [ ] 루프 방지 — origin 체인·빈도 상한 (Epic 18 수용 기준)
- [ ] 권한 게이트(FR-22) 통과 — 우회 불가 액션은 자동화로 자동 확정되지 않아야 함
- [ ] AI 자연어→규칙 초안 생성

---

## FR-35: 릴리스와 컴포넌트

### 백엔드 ⚠️
`release.service.ts` — 릴리스 목록/생성, 컴포넌트 목록/생성 ✅.
**릴리스에 아이템 배정하는 라우트·서비스 메서드가 없다** ❌.

### 프론트엔드 ⚠️
| 항목 | 파일 | 상태 | 비고 |
|------|------|------|------|
| hook | `use-releases.ts` | ⚠️ | 조회·생성 ✅. `addItemToRelease()`는 **없는 엔드포인트를 부르고 호출부도 없음** |
| 화면 | `releases.tsx` | ✅ | 릴리스/컴포넌트 탭, 상태 칩, 생성 폼 |

### 미구현
- [ ] 릴리스 아이템 배정/해제 — 서버 `POST /api/projects/:id/releases/:releaseId/items` + 해제 라우트 + `ReleaseService` 메서드 + `releases.tsx` UI (hook `addItemToRelease()`가 이미 이 경로를 가정)
- [ ] 에픽 타임라인(로드맵 뷰) — 코드 없음
- [ ] 릴리스 노트 AI 초안 생성 — 코드 없음

---

## FR-36: 권한·알림 스킴

### 백엔드 ⚠️
| 항목 | 파일 | 상태 |
|------|------|------|
| contracts·Prisma·CRUD API | `permission_scheme`, `notification_scheme`, `scheme.service.ts` | ✅ |
| **권한 스킴 적용** | — | ❌ `permissionScheme` 참조가 `scheme.service.ts` **밖에 0건** |
| **알림 스킴 적용** | — | ❌ `notificationScheme` 참조가 `scheme.service.ts` **밖에 0건** |

현재 실제 권한 검사는 `ProjectService.assertMember()` 하나뿐이다 — **프로젝트 멤버냐 아니냐의 이진 판정**.
역할×권한 매트릭스를 admin UI에서 저장해도 API 동작은 달라지지 않는다.
인증 자체가 없는 건 아니지만, 관리 화면이 **실제와 다른 상태를 보여준다**.

### 프론트엔드 ✅
`use-schemes.ts` + `scheme-panel.tsx`(역할×권한 매트릭스, 이벤트→수신자 매핑) + `admin.tsx` 탭.

### 미구현
- [ ] 권한 스킴 적용 — `assertMember` 위에 역할×권한 판정을 얹고, 변이 라우트가 이를 경유하게 함
- [ ] 알림 스킴 적용 — `notify.service.ts` 하드코딩 수신자 로직을 스킴 규칙 평가로 교체 (`recipientType: watchers/assignee/reporter/role`)

---

## 화면(NavRail) 현황

| ScreenId | 라벨 | 파일 | Jira 대응 | 이슈 |
|----------|------|------|-----------|------|
| `board` | 스프린트 보드 | `sprint-board.tsx` | Board + Backlog 탭 | 없음 |
| `detail` | 작업 상세 | `work-item-detail.tsx` | Issue Detail | 없음 |
| `issues` | 이슈 트래킹 | `issues.tsx` | Issues & Filters | 저장 필터 삭제 버튼 없음 |
| `reports` | 리포트 | `reports.tsx` | Reports | 없음 |
| `releases` | 릴리스 | `releases.tsx` | Releases | 아이템 배정 UI 없음 |
| `admin` | 기록 · 설정 | `admin.tsx` | Project Settings | 커스텀 필드 정의 탭 없음 |
| `my-chat` | 내 AI 챗 | `my-chat.tsx` | (Jira 외) | 없음 |

---

## 전체 미구현 항목 (우선순위 순)

### P0 — 저장되지만 적용되지 않는 설정 (관리 화면이 거짓 신호를 준다)
1. **권한 스킴 적용** — 역할×권한 매트릭스를 실제 권한 검사에 연결
2. **알림 스킴 적용** — 노티 발송 수신자를 스킴 규칙으로 결정 (워치 노티가 여기 딸려 온다)

### P1 — 반쪽 배선 (hook만 있고 서버·UI 양단이 빈 기능)
3. **저장 필터 삭제** — 서버 라우트 + 서비스 메서드 + 삭제 버튼
4. **릴리스 아이템 배정/해제** — 서버 라우트 + 서비스 메서드 + 배정 UI
5. **커스텀 필드 정의 관리 UI** — 서버는 있고 UI만 없음

### P2 — 확장 기능
6. **자동화 트리거 실제 발화** — 이벤트 → 잡 큐 → 런 레일 (AD-22, 루프 방지 포함). 이 에픽에서 구조적으로 가장 무겁다
7. **에픽 타임라인(로드맵 뷰)**
8. **릴리스 노트 AI 초안**
9. **AI 자연어→자동화 규칙 초안**
10. **저장 필터 공유 토글**
