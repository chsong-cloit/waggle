# Jira 패리티 구현 상태 (FR-29~36)

> **2026-08-19 개정 2** — P0·P1·P2 대부분 완료. FR-29~36 패리티 사실상 마감.
> P0(권한·알림 스킴), P1(저장 필터 삭제·공유, 릴리스 아이템 배정, 커스텀 필드 UI),
> P2(자동화 발화, 에픽 로드맵, 릴리스 노트 AI, 자연어→규칙 AI) 배선.
> 검증: typecheck 4패키지 통과, E2E 16/16 스위트 통과
> (`fr36.schemes`·`fr34.automation`·`parity-p1`·`parity-p2-ai` 신규).
> 이전 기준: `74cd7bd` (2026-08-18 20:01) 코드 전수 조사.

## 요약

| 계층 | 구현됨 | 미구현 |
|------|--------|--------|
| contracts (스키마) | FR-29~36 전부 | — |
| Prisma (모델/마이그레이션) | FR-29~36 전부 | — |
| server (서비스/API) | FR-29~36 전부 | — |
| UI (화면/hook/컴포넌트) | FR-29~36 전부 (로드맵·커스텀 필드 탭 포함) | — |
| 실제 적용(배선) | 권한·알림 스킴, 자동화 발화, AI 초안 전부 | — |

**패리티가 마감됐다.** 저장만 되고 안 읽히던 설정(권한·알림 스킴)은 실제 검사·발송에 물렸고,
hook 만 있던 반쪽 기능(저장 필터 삭제·릴리스 아이템 배정)은 서버·UI 양단이 채워졌으며,
임시 구현이던 자동화 트리거는 실제로 발화·실행된다. 로드맵 뷰와 AI 초안(릴리스 노트·자연어→규칙)도 붙었다.

남은 것은 아래 «후속 폴리시»뿐이다(패리티 필수 아님).

1. **반쪽 배선** — hook 함수는 있는데 서버 라우트도 UI 호출부도 없는 기능 2건(저장 필터 삭제, 릴리스 아이템 배정).
2. **자동화 트리거 발화** — 이벤트 → 잡 큐 → 런 레일 (P2, 구조적으로 가장 무겁다).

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
- [x] 워치한 이슈 변경 시 노티 발송 — **FR-36 알림 스킴 적용으로 해소.** 기본 스킴이 `item_status_changed`·`item_updated → watchers` 규칙을 가지며 `NotifyService` 가 워처를 조회해 발송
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

## FR-36: 권한·알림 스킴 ✅ (2026-08-19 배선 완료)

### 백엔드 ✅
| 항목 | 파일 | 상태 |
|------|------|------|
| contracts·Prisma·CRUD API | `permission_scheme`, `notification_scheme`, `scheme.service.ts` | ✅ |
| 역할 축 | `ProjectMember.role`(owner/admin/member/viewer), `Project.createdBy`, 마이그레이션 `20260818100000_project_member_role` | ✅ |
| **권한 스킴 적용** | `ProjectService.effectivePermissions`·`assertPermission` — 역할→권한을 저장 스킴(없으면 `DEFAULT_ROLE_PERMISSIONS`)으로 푼다 | ✅ |
| 변이 라우트 게이트 | item(create/edit/transition)·sprint_manage·board_edit·workflow_edit·release_manage·automation_manage·project_admin 이 `assertPermission` 경유 | ✅ |
| 내 권한 조회 | `GET /api/projects/:id/my-permissions` → `ProjectPermissions` (UI 렌더 근거를 서버와 일치) | ✅ |
| 멤버 역할 변경 | `POST /api/projects/:id/members/:userId/role` (`project_admin` 필요, 마지막 owner 강등 금지) | ✅ |
| **알림 스킴 적용** | `NotifyService.dispatchSchemeNotification` — work-graph 이벤트 구독 → 스킴 규칙으로 수신자 해석 | ✅ |
| 이벤트 발행 | work_item.created/updated/status_changed/assigned, sprint.started/closed, release.created (**커밋 이후**) | ✅ |
| 보고자 축 | `WorkItem.reporter*` — 알림 스킴 `recipientType: 'reporter'` 가 읽는다 | ✅ |
| 단일 출처 | `DEFAULT_ROLE_PERMISSIONS`·`DEFAULT_NOTIFICATION_RULES` 를 서버 기본 스킴·UI 폴백·실제 판정이 공유 (admin `workflow_edit`·`item_delete` 드리프트 제거) | ✅ |
| E2E | `test/fr36.schemes.e2e.mjs` — 권한 거부·역할 승격·저장 스킴이 기본값 덮음·배정 알림 발화·행위자 제외 | ✅ |

실제 권한 검사는 더 이상 `assertMember` 이진 판정이 아니다. 관리 화면의 역할×권한 매트릭스와
이벤트→수신자 매핑이 런타임 동작을 실제로 좌우한다 — 화면이 실제와 다른 상태를 보여주던 문제 해소.

### 프론트엔드 ✅
`use-schemes.ts`(기본표를 컨트랙트 단일 출처로 정렬) + `scheme-panel.tsx` + `admin.tsx` 탭.
`inbox.tsx` 에 워크 그래프 노티 4종 칩(`item_assigned`/`item_changed`/`sprint_changed`/`release_created`)·`/releases` 딥링크 추가.

### 남은 폴리시 (P2 이하)
- [x] UI 가 `my-permissions` 를 읽어 버튼 가시성을 서버 판정과 맞추기 — `useMyPermissions` 훅으로 스프린트·릴리스·자동화·보드 설정 컨트롤을 권한 없는 사용자에게 감춘다(서버는 여전히 강제)
- [ ] 코멘트·멘션 발생원(`INERT_NOTIFICATION_EVENTS`) — 워크 그래프에 기능 추가 시 함께 발화

---

## 화면(NavRail) 현황

| ScreenId | 라벨 | 파일 | Jira 대응 | 이슈 |
|----------|------|------|-----------|------|
| `board` | 스프린트 보드 | `sprint-board.tsx` | Board + Backlog 탭 | 없음 |
| `detail` | 작업 상세 | `work-item-detail.tsx` | Issue Detail | 없음 |
| `issues` | 이슈 트래킹 | `issues.tsx` | Issues & Filters | 없음 (삭제·공유 토글 추가) |
| `reports` | 리포트 | `reports.tsx` | Reports | 없음 |
| `releases` | 릴리스 | `releases.tsx` | Releases | 없음 (아이템 배정·노트 AI 추가) |
| `roadmap` | 로드맵 | `roadmap.tsx` | Roadmap | 없음 (신설) |
| `admin` | 기록 · 설정 | `admin.tsx` | Project Settings | 없음 (커스텀 필드 탭 추가) |
| `my-chat` | 내 AI 챗 | `my-chat.tsx` | (Jira 외) | 없음 |

---

## 전체 미구현 항목 (우선순위 순)

### P0 — 저장되지만 적용되지 않는 설정 (관리 화면이 거짓 신호를 준다) ✅ 완료 (2026-08-19)
1. ~~**권한 스킴 적용**~~ — 역할×권한 매트릭스가 실제 권한 검사를 좌우한다 (`ProjectService.assertPermission`, 변이 라우트 게이트, `my-permissions`)
2. ~~**알림 스킴 적용**~~ — 노티 수신자를 스킴 규칙으로 결정 (`NotifyService.dispatchSchemeNotification`, 워치 노티 포함). 검증: `fr36.schemes.e2e.mjs`

### P1 — 반쪽 배선 ✅ 완료 (2026-08-19)
3. ~~**저장 필터 삭제**~~ — `POST /saved-filters/:id/delete` + `SavedFilterService.remove` + issues 화면 삭제 버튼
4. ~~**릴리스 아이템 배정/해제**~~ — `POST /releases/:id/items`·`/items/:itemId/delete` + `ReleaseService.addItem/removeItem` + releases 화면 배정 피커. 검증: `parity-p1.e2e.mjs`
5. ~~**커스텀 필드 정의 관리 UI**~~ — admin 에 «커스텀 필드» 탭 (`use-custom-fields`)

### P2 — 확장 기능 ✅ 대부분 완료 (2026-08-19)
6. ~~**자동화 트리거 실제 발화**~~ — 이벤트 구독 → 조건 대조 → 액션 실행(전이·배정·라벨·포인트·노티), automationRuleId 표식으로 루프 방지. 검증: `fr34.automation.e2e.mjs`. (잡 큐·런 레일 경유는 미채택 — 다루는 액션이 전부 우회 불가 아님이라 동기 실행이 맞다.)
7. ~~**에픽 타임라인(로드맵 뷰)**~~ — `roadmap` 화면. 날짜 축이 없어 진행도 막대로 그린다(완료 판정은 StatusCategory)
8. ~~**릴리스 노트 AI 초안**~~ — `POST /releases/:id/notes/draft` (`LlmGateway.chat`, 포함 항목만 근거). 검증: `parity-p2-ai.e2e.mjs`
9. ~~**AI 자연어→자동화 규칙 초안**~~ — `POST /automation-rules/draft` → 파싱된 초안으로 폼 프리필(저장은 사람이). 검증: `parity-p2-ai.e2e.mjs`
10. ~~**저장 필터 공유 토글**~~ — `POST /saved-filters/:id/share` (작성자만) + issues 화면 토글

### 후속 폴리시 (패리티 필수 아님)
- ~~UI 가 `my-permissions` 를 읽어 버튼 가시성을 서버 판정과 맞추기~~ — 완료 (`useMyPermissions`, sprint/release/automation/board 컨트롤 게이트)
- 코멘트·멘션 발생원(`INERT_NOTIFICATION_EVENTS`) — 워크 그래프에 코멘트 기능 추가 시 함께 발화
- 자동화를 잡 레일로 옮기기 — AI 관여 액션(예: AI 초안 생성 액션)이 생기면 런 경유가 필요해진다
- 릴리스 노트·자연어 규칙 초안의 provenance 영속화 (현재는 전이 초안이라 저장 시점에만 근거가 남음)
