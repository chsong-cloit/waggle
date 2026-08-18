# Jira 패리티 구현 상태 (FR-29~36)

> 2026-08-18 기준. 코드 전수 조사 결과.

## 요약

| 계층 | 구현됨 | 미구현 |
|------|--------|--------|
| contracts (스키마) | FR-29~36 전부 | — |
| Prisma (모델/마이그레이션) | FR-29~36 전부 (16 모델) | — |
| server (서비스/API) | FR-29~36 전부 (49 엔드포인트) | — |
| UI (화면/hook/컴포넌트) | 부분 구현 | **워크플로 구성 UI, 백로그 탭 정리, 커스텀 필드 값 편집 UI** |

**핵심 문제**: API와 데이터 모델은 전부 있지만, 사용자가 쓸 수 있는 UI가 매칭되지 않는 항목이 있음.

---

## FR-29: 구조화 질의 + 저장 필터 (JQL 상당)

### 백엔드 ✅
| 항목 | 파일 | 상태 |
|------|------|------|
| contracts 스키마 | `contracts/src/work-item.ts` — `StructuredQuery`, `QueryCondition`, `QueryOperator`, `QueryField`, `SavedFilter`, `CreateSavedFilter` | ✅ |
| Prisma 모델 | `saved_filter` | ✅ |
| 서버 서비스 | `saved-filter.service.ts` — 목록/생성/구조화 질의 실행(QueryCondition→Prisma where 번역) | ✅ |
| API 엔드포인트 | `GET /api/projects/:id/saved-filters`, `POST /api/projects/:id/saved-filters`, `POST /api/projects/:id/query` | ✅ |

### 프론트엔드 ⚠️
| 항목 | 파일 | 상태 | 비고 |
|------|------|------|------|
| hook | `use-saved-filters.ts` | ✅ | 목록 조회·생성 |
| 화면 | `issues.tsx` | ⚠️ | 저장 필터 선택 UI는 있으나, JQL 빌더(조건 조합 UI) 없음 — 현재는 드롭다운 필터만 |
| 컴포넌트 | — | ❌ | **JQL 조건 빌더 컴포넌트 없음** — 필드/연산자/값을 조합해 QueryCondition을 만드는 UI |

### 미구현
- [ ] JQL 조건 빌더 UI — 필드 선택 → 연산자 선택 → 값 입력 → 조건 추가 → 저장
- [ ] 저장 필터 삭제 UI
- [ ] 저장 필터 공유 토글 UI

---

## FR-30: 워크플로 커스터마이징

### 백엔드 ✅
| 항목 | 파일 | 상태 |
|------|------|------|
| contracts 스키마 | `WorkflowConfig`, `TransitionRule`, `UpdateWorkflowConfig` | ✅ |
| Prisma 모델 | `workflow_config` | ✅ |
| 서버 서비스 | `workflow.service.ts` — 설정 조회/갱신(upsert), 전이 검증 | ✅ |
| API 엔드포인트 | `GET /api/projects/:id/workflow`, `PUT /api/projects/:id/workflow` | ✅ |

### 프론트엔드 ❌
| 항목 | 파일 | 상태 | 비고 |
|------|------|------|------|
| hook | — | ❌ | **use-workflow.ts 없음** |
| 화면 | — | ❌ | **워크플로 구성 화면 없음** — 상태 다이어그램, 전이 규칙 편집 UI |
| 컴포넌트 | — | ❌ | **전이 규칙 에디터 없음** — from→to 테이블, 조건 편집 |

### 미구현
- [ ] `use-workflow.ts` hook
- [ ] 워크플로 구성 패널 — 상태 간 전이 규칙 시각화 + 편집
- [ ] 전이 규칙 추가/삭제 UI
- [ ] 전이 조건 편집 UI (담당자 있어야 함 등)
- [ ] 보드에서 상태 전이 시 워크플로 규칙 검증 연동

---

## FR-31: 이슈 모델 확장 (5종)

### 백엔드 ✅
| 항목 | 파일 | 상태 |
|------|------|------|
| contracts 스키마 | `IssueLink`, `LinkType`, `CreateIssueLink`, `ActivityEntry`, `Watch`, `Vote`, `CustomFieldDef`, `CustomFieldType`, `CreateCustomField` | ✅ |
| Prisma 모델 | `issue_link`, `activity_log`, `watch`, `vote`, `custom_field_def`, `custom_field_value` | ✅ |
| 서버 서비스 | `issue-extension.service.ts` — 활동 이력, 워치 토글/목록, 투표 토글/집계, 이슈 링크 CRUD, 커스텀 필드 정의 | ✅ |
| API 엔드포인트 | `GET/POST /api/work-items/:id/activity`, `/watch`, `/watchers`, `/vote`, `/votes`, `/links`, `POST /api/work-items/:id/links/:linkId/delete`, `GET/POST /api/projects/:id/custom-fields` | ✅ |

### 프론트엔드 ⚠️
| 항목 | 파일 | 상태 | 비고 |
|------|------|------|------|
| hook | `use-issue-extension.ts` | ✅ | 활동 이력, 워치, 투표, 이슈 링크 |
| 컴포넌트 | `activity-log.tsx` | ✅ | 타임라인 형태 |
| 컴포넌트 | `issue-links-panel.tsx` | ✅ | blocks/relates/duplicates/clones |
| 화면 | `work-item-detail.tsx` | ✅ | 워치/투표 버튼, 3탭(설명/활동/링크) |
| 커스텀 필드 값 편집 | — | ❌ | **커스텀 필드 정의 목록/생성 UI는 있으나, 이슈별 값 편집 UI 없음** |
| 활동 이력 기록 | — | ❌ | **서버에 기록 로직 있으나, work-item.service.ts update 시 ActivityLog 작성 안 됨** — issue-extension.service.ts에 recordActivity 메서드는 있으나 호출 안 됨 |

### 미구현
- [ ] 커스텀 필드 정의 목록/생성 UI (프로젝트 설정 화면)
- [ ] 이슈별 커스텀 필드 값 편집 UI (work-item-detail.tsx)
- [ ] 활동 이력 자동 기록 — WorkItemService.update()에서 IssueExtensionService.recordActivity() 호출 연동
- [ ] 워치한 이슈 변경 시 노티 발송 (FR-17 연동)

---

## FR-32: 보드 고도화 (스윔레인·WIP·퀵필터)

### 백엔드 ✅
| 항목 | 파일 | 상태 |
|------|------|------|
| contracts 스키마 | `BoardConfig`, `SwimlaneField`, `QuickFilter`, `UpdateBoardConfig` | ✅ |
| Prisma 모델 | `board_config` | ✅ |
| 서버 서비스 | `board-config.service.ts` — GET/PUT | ✅ |
| API 엔드포인트 | `GET/PUT /api/projects/:id/board-config` | ✅ |

### 프론트엔드 ✅
| 항목 | 파일 | 상태 | 비고 |
|------|------|------|------|
| hook | `use-board.ts` | ✅ | 보드 설정 로드, updateBoardConfig, swimlaneValue |
| 화면 | `sprint-board.tsx` | ✅ | 스윔레인 렌더링, WIP 제한 표시/초과 경고, 퀵필터 버튼 |
| 보드 설정 패널 | `sprint-board.tsx` 내 `BoardConfigPanel` | ✅ | 스윔레인 필드 선택, WIP 입력, 퀵필터 관리 |

### 이슈
- [ ] 백로그 탭 중복 — `sprint-board.tsx`에 `Tab = 'board' | 'backlog'`이 있는데 별도 `backlog.tsx`를 만들어 NavRail에 등록함. 백로그는 보드의 탭이지 별도 내비 항목이 아님 (Jira 구조 위반)
- [ ] 백로그 탭이 진짜 Jira 백로그가 아님 — 단순 `sprintId === null` 필터링만 하고, 스프린트 플래닝(좌측 스프린트 컬럼 + 드래그 배정)이 없음

---

## FR-33: 리포트 (번다운/벨로시티/누적 흐름도)

### 백엔드 ✅
| 항목 | 파일 | 상태 |
|------|------|------|
| contracts 스키마 | `ReportType`, `BurndownPoint`, `VelocityEntry`, `CumulativeFlowPoint` | ✅ |
| 서버 서비스 | `report.service.ts` — 번다운, 벨로시티, 누적 흐름도 데이터 집계 | ✅ |
| API 엔드포인트 | `GET /api/projects/:id/reports/burndown`, `/velocity`, `/cumulative-flow` | ✅ |

### 프론트엔드 ✅
| 항목 | 파일 | 상태 | 비고 |
|------|------|------|------|
| hook | `use-reports.ts` | ✅ | 리포트 타입별 지연 로딩 |
| 컴포넌트 | `report-view.tsx` | ✅ | SVG 차트 3종 (번다운 선형, 벨로시티 막대, 누적 흐름 영역) |
| 화면 | `reports.tsx` | ✅ | 리포트 타입 메뉴, 스프린트 선택, 차트 영역 |

### 이슈
- 없음

---

## FR-34: 자동화 규칙

### 백엔드 ✅
| 항목 | 파일 | 상태 |
|------|------|------|
| contracts 스키마 | `AutomationRule`, `TriggerType`, `AutomationActionType`, `CreateAutomationRule`, `UpdateAutomationRule`, `AutomationExecution` | ✅ |
| Prisma 모델 | `automation_rule`, `automation_execution` | ✅ |
| 서버 서비스 | `automation.service.ts` — 규칙 CRUD, 실행 이력, 트리거 발화(임시: pending 레코드 적재) | ✅ |
| API 엔드포인트 | `GET/POST /api/projects/:id/automation-rules`, `PUT /api/automation-rules/:ruleId`, `GET /api/automation-rules/:ruleId/executions` | ✅ |

### 프론트엔드 ✅
| 항목 | 파일 | 상태 | 비고 |
|------|------|------|------|
| hook | `use-automation.ts` | ✅ | 규칙 목록, 생성, 토글, 실행 이력 |
| 컴포넌트 | `automation-panel.tsx` | ✅ | 규칙 목록, 토글 스위치, AI 초안 배지, 실행 이력 |
| 화면 | `sprint-board.tsx`에 자동화 버튼 | ✅ | 보드 설정 옆 |

### 이슈
- [ ] 실제 트리거 발화 로직 — 이벤트 버스 수신 → 규칙 매칭 → 잡 큐 적재 → 실행. 현재는 pending 레코드만 만들고 잡 레일(FR-16) 연동 안 됨
- [ ] 권한 게이트(FR-22) 통과 로직 — 자동화 액션이 권한 게이트를 거치는 로직
- [ ] AI 자연어→규칙 초안 생성

---

## FR-35: 릴리스와 컴포넌트

### 백엔드 ✅
| 항목 | 파일 | 상태 |
|------|------|------|
| contracts 스키마 | `Release`, `ReleaseState`, `CreateRelease`, `Component`, `CreateComponent` | ✅ |
| Prisma 모델 | `release`, `component` | ✅ |
| 서버 서비스 | `release.service.ts` — 릴리스 목록/생성, 컴포넌트 목록/생성 | ✅ |
| API 엔드포인트 | `GET/POST /api/projects/:id/releases`, `GET/POST /api/projects/:id/components` | ✅ |

### 프론트엔드 ✅
| 항목 | 파일 | 상태 | 비고 |
|------|------|------|------|
| hook | `use-releases.ts` | ✅ | 릴리스·컴포넌트 조회, 릴리스 생성 |
| 화면 | `releases.tsx` | ✅ | 릴리스/컴포넌트 탭, 상태 칩, 생성 폼 |

### 미구현
- [ ] 릴리스에 아이템 배정/해제 UI
- [ ] 에픽 타임라인(로드맵 뷰) — 에픽 기간·의존 관계 시각화
- [ ] 릴리스 노트 AI 초안 생성

---

## FR-36: 권한·알림 스킴

### 백엔드 ✅
| 항목 | 파일 | 상태 |
|------|------|------|
| contracts 스키마 | `Permission`, `PermissionScheme`, `UpdatePermissionScheme`, `NotificationEvent`, `NotificationRule`, `NotificationScheme`, `UpdateNotificationScheme` | ✅ |
| Prisma 모델 | `permission_scheme`, `notification_scheme` | ✅ |
| 서버 서비스 | `scheme.service.ts` — 권한 스킴 CRUD, 알림 스킴 CRUD | ✅ |
| API 엔드포인트 | `GET/PUT /api/projects/:id/permission-scheme`, `GET/PUT /api/projects/:id/notification-scheme` | ✅ |

### 프론트엔드 ✅
| 항목 | 파일 | 상태 | 비고 |
|------|------|------|------|
| hook | `use-schemes.ts` | ✅ | 권한·알림 스킴 로드/갱신 |
| 컴포넌트 | `scheme-panel.tsx` | ✅ | 역할×권한 매트릭스, 이벤트→수신자 매핑 |
| 화면 | `admin.tsx`에 권한·알림 탭 | ✅ | |

### 미구현
- [ ] 권한 스킴 실제 적용 — API 요청 시 권한 검증 로직에 연동 (현재는 스킴 저장만 되고, 실제 권한 검사에 안 쓰임)
- [ ] 알림 스킴 실제 적용 — 노티 발송 시 스킴 규칙에 따라 수신자 결정 (현재는 notify.service.ts의 하드코딩 로직)

---

## 화면(NavRail) 현황

| ScreenId | 라벨 | 파일 | Jira 대응 | 이슈 |
|----------|------|------|-----------|------|
| `board` | 스프린트 보드 | `sprint-board.tsx` | Board + Backlog 탭 | 백로그 탭이 가짜 (필터링만) |
| `backlog` | 백로그 | `backlog.tsx` (삭제됨) | — | **중복 — 제거 필요**. screens.ts, App.tsx에 남아있음 |
| `detail` | 작업 상세 | `work-item-detail.tsx` | Issue Detail | ✅ |
| `issues` | 이슈 트래킹 | `issues.tsx` | Issues & Filters | ✅ (JQL 빌더 없음) |
| `reports` | 리포트 | `reports.tsx` | Reports | ✅ |
| `releases` | 릴리스 | `releases.tsx` | Releases | ✅ |
| `admin` | 기록 · 설정 | `admin.tsx` | Project Settings | 워크플로 구성 탭 없음 |

---

## 전체 미구현 항목 (우선순위 순)

### P0 — 구조 문제 (즉시 수정)
1. **백로그 중복 제거** — `backlog.tsx` 삭제됨, screens.ts/App.tsx 정리 필요
2. **백로그 탭 진짜 구현** — `sprint-board.tsx` 백로그 탭을 Jira 백로그(스프린트 플래닝)로 재작성: 좌측 스프린트 컬럼 + 우측 백로그 리스트 + 드래그 배정
3. **워크플로 구성 UI** — `use-workflow.ts` + 워크플로 패널 (admin 화면 또는 별도)

### P1 — 기능 연동
4. **활동 이력 자동 기록** — WorkItemService.update()에서 ActivityLog 작성
5. **커스텀 필드 값 편집 UI** — work-item-detail.tsx에서 커스텀 필드 값 입력
6. **JQL 조건 빌더 UI** — 필드/연산자/값 조합 UI
7. **권한 스킴 실제 적용** — API 권한 검증에 연동
8. **알림 스킴 실제 적용** — 노티 발송 시 수신자 결정에 연동

### P2 — 확장 기능
9. **자동화 트리거 실제 발화** — 이벤트 버스 → 잡 큐 → 실행
10. **에픽 타임라인(로드맵 뷰)**
11. **릴리스 노트 AI 초안**
12. **AI 자연어→자동화 규칙 초안**
