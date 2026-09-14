# 백엔드 잔여 과제 — API-MAP 대조 결과

> ## ⚠ 이 문서는 stale이다 (2026-08-21 재판정)
>
> 아래 54건 중 **대부분이 이미 구현됐다.** 2026-08-21 실측(컨트롤러 데코레이터 → 등록 라우트 **201개**)에서
> §1 검색 · §2 내 설정 · §3 이슈 AI · §4 이슈 질의 · §5~§8 코딩 세션·grants 17개 · §9~§10 스킬·런 ·
> §11 문서 · §12~§14 리포트·릴리스·감사 · §15~§16 스프린트·캘린더가 **전부 존재**로 확인됐다.
> 실제 잔여는 **§17 프로젝트 설정의 일부**(`issue-types` POST/PATCH · `components` PATCH/DELETE ·
> `permissions`/`notifications`의 `PUT` 동사)와 **경로 명명 불일치**뿐이다.
>
> **재판정 정본**: [`02-ux/DESIGN-BACKEND-XREF.md` §6](../02-ux/DESIGN-BACKEND-XREF.md)
> 이 문서를 근거로 «아직 없다»고 판단하지 말 것. 아래는 2026-08-20 시점의 기록으로만 남긴다.

> 2026-08-20 기준. API-MAP 209행 vs 실제 등록 라우트(docker logs 147개) 교차 검증.
> false-positive 404(리소스 없음 vs 라우트 없음) 감별 완료.
> 최종 누락 **54개 라우트**, 영역별 16그룹.

## 분류 기준

| 등급 | 의미 | 작업량 |
|---|---|---|
| **A** | 서비스 메서드 있음, 컨트롤러 라우트만 추가 | 최소 |
| **B** | 서비스 메서드 + 컨트롤러 라우트 둘 다 필요 | 중간 |
| **C** | Prisma 모델 + 마이그레이션 + 서비스 + 컨트롤러 | 최대 |

---

## 1. 검색 (2개) — 🆕 신규 모듈

> API-MAP §2-1. 통합 검색은 현재 서비스·컨트롤러·모듈 전부 없음.

| 라우트 | 등급 | 내용 | 불변식 |
|---|---|---|---|
| `GET /api/search?q=&types=&cursor=` | C | 에픽·이슈·문서·스킬 통합 검색. `types` 파라미터로 유형 필터. 이슈 키 형식(`WGL-142`)이면 `redirect` 반환 | 남의 세션·남의 개인 문서는 결과에서 **제외** (서버가 거름) |
| `GET /api/search/recent` | C | 개인 최근 검색 N건 자동 갱신. 삭제 컨트롤 없음 | |

**필요 모델**: `SearchHistory` (userId, query, types, createdAt) — **스키마에 없음, 마이그레이션 필요**

**서비스**: `search.service.ts` 신규 작성
- `search(query, types, cursor, userId)` — 4유형 동시 검색, 권한 필터, 커서 페이지네이션, 키 직행 판정
- `recent(userId)` — 최근 검색 이력

**컨트롤러**: `search.controller.ts` 신규

---

## 2. 내 설정 (4개) — auth 서비스 확장

> API-MAP §2-2. `auth.service.ts`에 `login`/`me`/`logout`만 있음. 설정 관련 메서드 없음.

| 라우트 | 등급 | 내용 | 불변식 |
|---|---|---|---|
| `PATCH /api/me/profile` | B | 표시명·아바타 수정 | |
| `PATCH /api/me/preferences` | B | 테마(light/dark/system)·프라이버시(presenceOptOut) | 즉시 반영, 재로그인 후 유지 |
| `GET /api/me/notifications` | B | 알림 구독 목록. 스킴이 안 보낸 이벤트는 `enabled` 변경 불가 → `blockedByScheme:true` | |
| `PUT /api/me/home-layout` | B | 홈 주 열 절의 차례(`waiting`·`myIssues`·`schedule`). «나를 기다리는 것»은 **제거 불가** — 서버가 강제 | |

**필요 작업**:
- `auth.service.ts`에 `updateProfile`, `updatePreferences`, `getNotifications`, `updateHomeLayout` 메서드 추가
- `auth.controller.ts`에 4개 라우트 추가
- User 모델에 `displayName`, `avatar`, `theme`, `presenceOptOut`, `homeLayout` 필드 확인 — **필드 존재 여부 확인 필요**

---

## 3. 이슈 AI (2개) — issue 서비스 확장

> API-MAP §5. `issue.service.ts`에 `aiSummary` 메서드는 있으나 `draft`, `estimate` 없음.

| 라우트 | 등급 | 내용 | 불변식 |
|---|---|---|---|
| `POST /api/issues/:id/draft` | B | 이슈 AI로 채우기. `fields:["description","dod"]`. 담당·라벨·우선순위 **안 건드림** | 근거 없으면 `{ text:null, reason:"no_grounds" }`. AI 미연결 503 |
| `POST /api/issues/:id/estimate` | B | 크기 추정. 에픽 하위 이슈 기반 | 근거 없으면 `{ size:null, reason:"no_grounds" }` |

**필요 작업**:
- `issue.service.ts`에 `draft(id, userId, fields)` 메서드 추가 — RunService.createRun 호출, 근거 부착
- `issue.service.ts`에 `estimate(id, userId)` 메서드 추가
- `issue.controller.ts`에 2개 라우트 추가

---

## 4. 이슈 질의 (2개) — query 서비스 재작성

> API-MAP §4. `query.service.ts`에 메서드 **0개** — 파일은 있으나 빈 골격.

| 라우트 | 등급 | 내용 | 불변식 |
|---|---|---|---|
| `POST /api/issues/query/draft` | B | 자연어→조건 AI 초안. `{ runId, where, text, explain[{phrase,expr}] }` | 근거 필수 |
| `POST /api/issues/export` | B | CSV 내보내기. `{ where, columns, format:"csv" }` → 파일 스트림 | |

**필요 작업**:
- `query.service.ts`에 `draft(prompt, userId)` 메서드 추가 — RunService 경유
- `query.service.ts`에 `export(where, columns, userId)` 메서드 추가 — CSV 스트림 반환
- `issue.controller.ts`에 2개 라우트 추가

---

## 5. 코딩 세션 — 컨텍스트·인덱스 (3개)

> API-MAP §7. `code-session.service.ts`에 `buildContext` 메서드는 있으나 컨트롤러 라우트 없음. `code-index.service.ts`에 `build`는 있으나 `rebuild` 없음.

| 라우트 | 등급 | 내용 | 불변식 |
|---|---|---|---|
| `GET /api/sessions/:id/context` | A | 컨텍스트 조회 — `{ docs[{id,title,snapshotAt}], issues[], comments[], notes[], codeIndex, conventions[] }` | 서비스 메서드 `buildContext` 있음 |
| `POST /api/sessions/:id/index/rebuild` | B | 인덱스 재색인. 진행률·저하 여부 반환 | `codeIndex.rebuild()` 메서드 추가 필요 |
| `POST /api/sessions/:id/resume-note` | B | 이어가기 메모 저장 (개인 문서 레일) | |

**필요 작업**:
- `code-session.controller.ts`에 `GET /sessions/:id/context` 라우트 추가 (서비스 `buildContext` 호출)
- `code-index.service.ts`에 `rebuild(sessionId)` 메서드 추가
- `code-session.service.ts`에 `saveResumeNote(sessionId, note)` 메서드 추가
- `code-session.controller.ts`에 2개 라우트 추가

---

## 6. 코딩 세션 — 턴 제어 (6개)

> API-MAP §7. 턴 상세 제어. 현재 `createTurn`, `listTurns`만 있고 턴 중간 제어 전부 없음.
> **가장 큰 구멍** — 코딩 세션의 핵심 인터랙션이 동작하지 않음.

| 라우트 | 등급 | 내용 | 불변식 |
|---|---|---|---|
| `POST /api/sessions/:id/turns/:turnId/cancel` | B | 턴 중단 | |
| `POST /api/turns/:turnId/plan/approve` | B | 계획 승인 — `{ steps[] }` | **자동 승인 면역** — 자동 승인 켜도 사람이 누름 |
| `POST /api/turns/:turnId/edits/:editId/apply` | B | 변경 반영 — `{ excludeLines[] }` | 줄 제외, 폴더 밖 거부, 외부 변경 충돌 |
| `POST /api/turns/:turnId/commands/:cmdId/approve` | B | 명령 승인 | 비가역은 자동 승인 무시 |
| `POST /api/turns/:turnId/verify/stop` | B | 검증 루프 중단 | |
| `POST /api/turns/:turnId/probes/stop` | B | 병렬 탐색 중단 | |

**필요 작업**:
- `code-session.service.ts`에 6개 메서드 추가: `cancelTurn`, `approvePlan`, `applyEdit`, `approveCommand`, `stopVerify`, `stopProbes`
- **새 컨트롤러**: `turn.controller.ts` — `/api/turns/:turnId/*` 라우트는 기존 `code-session.controller.ts`와 경로가 다름
- 또는 `code-session.controller.ts`에 턴 라우트 추가

---

## 7. 코딩 세션 — 보조 (3개)

| 라우트 | 등급 | 내용 | 불변식 |
|---|---|---|---|
| `GET /api/sessions/:id/denied-access` | B | 차단 기록 — 승인 범위 밖 접근 이력 | |
| `GET /api/sessions/:id/file?path=` | B | 파일 내용 조회 | 승인 범위 밖은 `403 out_of_scope` |
| `POST /api/checkpoints/:id/revert` | A | 체크포인트 되돌리기 | 부작용은 안 되돌아감 고지. 서비스 `revertCheckpoint` 있음 |

**필요 작업**:
- `code-session.service.ts`에 `listDeniedAccess`, `readFile` 메서드 추가
- `code-session.controller.ts`에 3개 라우트 추가 (체크포인트 되돌리기는 서비스에 `revertCheckpoint` 있음)

---

## 8. 로컬 승인 — grants CRUD (5개)

> API-MAP §7. 현재 `grantAccess`, `listGrants`, `revokeGrant` 있으나 제외 경로·승인 철회 라우트 없음.

| 라우트 | 등급 | 내용 | 불변식 |
|---|---|---|---|
| `GET /api/grants/exclusions` | B | 제외 경로 목록 (기본 목록은 서버 소유) | |
| `POST /api/grants/exclusions` | B | 제외 경로 추가 | |
| `DELETE /api/grants/exclusions` | B | 제외 경로 제거 | |
| `PATCH /api/grants/:id` | B | 승인 철회·권한 변경 (read→write) | **다음 턴부터 적용** |
| `DELETE /api/grants/:id` | A | 승인 삭제 | 서비스 `revokeGrant` 있음 |

**필요 모델**: `ExclusionPath` (projectId, path, createdBy, createdAt) — **스키마에 없음**. 단, seed에 `기본 제외 경로`가 있으므로 하드코딩된 배열일 수 있음 — 확인 필요

**필요 작업**:
- `code-session.service.ts`에 `listExclusions`, `addExclusion`, `removeExclusion`, `updateGrant` 메서드 추가
- `code-session.controller.ts`에 5개 라우트 추가

---

## 9. 스킬 (4개)

> API-MAP §8. `skill.service.ts`에 `list`, `create`, `update`, `addVersion`, `test`, `publish` 있으나 `run`, `validate`, `getVersion`, `draftFromArtifacts` 없음.

| 라우트 | 등급 | 내용 | 불변식 |
|---|---|---|---|
| `POST /api/skills/:id/run` | B | 스킬 실행 — `{ sessionId, inputs }`. 세션 내에서 실행 | |
| `POST /api/skills/:id/validate` | B | 검사 — `{ errors[{line, message}] }`. 형식 위반 시 어느 줄이 왜 틀렸는지 | |
| `GET /api/skills/:id/versions/:v` | B | 그때의 스킬 버전 — 실행 당시 판 재현 | |
| `POST /api/skills/draft-from-artifacts` | B | 산출물→공통 구조 추출→단계 초안 — `{ artifactIds[] }` | 근거 필수 |

**필요 작업**:
- `skill.service.ts`에 `run(id, sessionId, inputs, userId)`, `validate(id)`, `getVersion(id, v)`, `draftFromArtifacts(artifactIds, userId)` 메서드 추가
- `skill.controller.ts`에 4개 라우트 추가

---

## 10. 런 — 되묻기·격리 실행 (2개)

> API-MAP §8. `run.service.ts`에 `createRun`, `callLlm` 등 있으나 `answer`, `sandbox` 없음.

| 라우트 | 등급 | 내용 | 불변식 |
|---|---|---|---|
| `POST /api/runs/:id/answer` | B | 되묻기 응답 — `{ stepId, value }` | |
| `POST /api/runs/:id/sandbox` | B | 격리 실행 — 네트워크 차단, 코드 함께 반환 | 네트워크 차단 |

**필요 작업**:
- `run.service.ts`에 `answer(runId, stepId, value)`, `sandbox(runId)` 메서드 추가
- 컨트롤러 라우트 추가 — 현재 `run.service.ts`에 직접 라우트가 있거나 `epic-ai.controller.ts`에 일부 있음. 신규 `run.controller.ts` 또는 기존 컨트롤러 확장

---

## 11. 팀 문서 (2개)

> API-MAP §9. `doc.service.ts`에 `update`, `remove` 등 있으나 첨부·수정본 버리기 없음.

| 라우트 | 등급 | 내용 | 불변식 |
|---|---|---|---|
| `POST /api/docs/:id/attachments` | C | 문서 첨부 — **본문으로 안 실림** (링크로만) | |
| `DELETE /api/docs/:id/revision` | C | 수정본 버리기 — 원본만 남음 | |

**필요 모델**: `DocAttachment` (docId, filename, mimeType, size, createdAt) — **스키마에 없음, 마이그레이션 필요**
**수정본**: `Doc.body` 자체가 수정본 역할 (승인 전까지). `revision` 삭제는 body를 마지막 승인본으로 되돌리는 것.

**필요 작업**:
- `DocAttachment` 모델 + 마이그레이션
- `doc.service.ts`에 `addAttachment`, `discardRevision` 메서드 추가
- `doc.controller.ts`에 2개 라우트 추가

---

## 12. 리포트 (4개)

> API-MAP §10. `report-release.service.ts`에 `metrics`, `trend` 있으나 라우트가 `/api/projects/:id/reports/metrics` 형태.
> API-MAP은 `GET /api/reports/:kind` 형태. **경로 불일치**.

| 라우트 | 등급 | 내용 | 불변식 |
|---|---|---|---|
| `GET /api/reports/:kind` | B | 지표 7종 — `kind`: burndown·throughput·cfd·control·epic·version·sprint. `?sprintId=&epicId=&componentId=` | |
| `GET /api/reports/events?on=` | B | 꺾임 사건 — 이슈 추가·상태 역행·예외 완료 | |
| `POST /api/reports/retro-draft` | B | 회고 초안 — **사실만** (평가·해석 금지). 근거 필수 | |
| `POST /api/reports/:kind/export` | B | 지표 내보내기 — CSV·이미지 | |

**필요 작업**:
- `report-release.service.ts`에 `getReport(kind, params)`, `getEvents(on)`, `retroDraft(sprintId, userId)`, `exportReport(kind, params)` 메서드 추가
- `insight.controller.ts`에 4개 라우트 추가 (기존 `/api/projects/:id/reports/metrics`와 병행 또는 통합)

---

## 13. 릴리스 (3개)

> API-MAP §10. `report-release.service.ts`에 `listReleases`, `createRelease`, `updateRelease` 있으나 컨트롤러 라우트가 `/api/projects/:id/releases` 형태.
> API-MAP은 `GET /api/releases` (프로젝트 ID 없음). **경로 불일치**.

| 라우트 | 등급 | 내용 | 불변식 |
|---|---|---|---|
| `GET /api/releases` | A | 릴리스 목록 | 서비스 `listReleases` 있음 |
| `PATCH /api/releases/:id` | A | 릴리스 편집 | 서비스 `updateRelease` 있음 |
| `POST /api/releases/:id/notes-draft` | B | 설명 초안 — 완료 이슈 근거 | 근거 필수 |

**필요 작업**:
- `insight.controller.ts`에 `GET /api/releases`, `PATCH /api/releases/:id` 라우트 추가 (서비스 메서드 있음)
- `report-release.service.ts`에 `notesDraft(releaseId, userId)` 메서드 추가
- `insight.controller.ts`에 `POST /api/releases/:id/notes-draft` 라우트 추가

---

## 14. 감사 로그 (1개)

> API-MAP §10. `execution-history.service.ts`에 `list` 있으나 일반 실행 이력용. 감사 로그(전체 변이 이력)는 별개.

| 라우트 | 등급 | 내용 | 불변식 |
|---|---|---|---|
| `GET /api/audit?from=&to=&actor=&action=` | B | 전체 이력 조회 — **팀장 이상**. 기록에는 쓰기 API 없음 | 기록 `PATCH`/`DELETE` **경로 부재** (권한이 아니라 경로 자체가 없음) |

**필요 작업**:
- `execution-history.service.ts`에 `auditLog(from, to, actor, action, userRole)` 메서드 추가 — 권한 체크(팀장 이상)
- `insight.controller.ts`에 `GET /api/audit` 라우트 추가

---

## 15. 스프린트 (2개)

> API-MAP §6. `sprint.service.ts`에 `list`, `create`, `start`, `close`, `assign`, `board` 있으나 `capacity`, `reorderBacklog` 없음.

| 라우트 | 등급 | 내용 | 불변식 |
|---|---|---|---|
| `GET /api/sprints/:id/capacity` | B | 용량 — 담긴 크기 합계 + 지난 N회 처리량 | |
| `POST /api/backlog/reorder` | B | 백로그 순서 — `{ order[] }`. 드래그·메뉴 공통 경로 | 드래그 전용 조작 금지 |

**필요 작업**:
- `sprint.service.ts`에 `capacity(sprintId)` — 담긴 이슈 크기 합계 + 지난 스프린트 처리량 조회
- `sprint.service.ts`에 `reorderBacklog(order[])` — 백로그 순서 저장
- `issue.controller.ts` 또는 신규 라우트에 2개 추가

---

## 16. 캘린더 (1개)

> API-MAP §10. `calendar.service.ts`에 `list`, `createEvent`, `updateEvent`, `removeEvent` 있으나 연결 없음.

| 라우트 | 등급 | 내용 | 불변식 |
|---|---|---|---|
| `POST /api/calendar/events/:id/links` | B | 일정↔이슈 연결 — `{ issueId }`. 상호 표시 | CalendarLink 모델 있음 |

**필요 작업**:
- `calendar.service.ts`에 `linkIssue(eventId, issueId)` 메서드 추가
- `calendar.controller.ts`에 라우트 추가

---

## 17. 프로젝트 설정 (9개) — 가장 많음

> API-MAP §11. `project.service.ts`에 `get`, `patch`만 있음. `status.service.ts`에 `list`, `replace`, `impact` 있음.
> 이슈 타입·화면 배치·보드 설정·컴포넌트·권한·알림 라우트 전부 없음.

| 라우트 | 등급 | 내용 | 불변식 |
|---|---|---|---|
| `POST /api/projects` | C | 새 프로젝트 — `{ name, key }`. **기본 상태 3개 자동 생성** | 키 중복 `409` |
| `GET /api/projects/:id/issue-types` | C | 이슈 타입 목록 | 레벨은 standard·subtask만 |
| `GET /api/projects/:id/screens/:typeId` | B | 화면 배치 — 타입별 필드 배치 | ScreenLayout 모델 있음 |
| `PUT /api/projects/:id/screens/:typeId` | B | 화면 배치 저장 | 필수 필드 숨김 `422` |
| `GET /api/projects/:id/board-config` | A | 보드 설정 — 스윔레인·WIP·퀵필터·카드 필드 | BoardConfig 모델 있음 |
| `PUT /api/projects/:id/board-config` | A | 보드 설정 저장 | |
| `GET /api/projects/:id/components` | A | 컴포넌트 목록 | Component 모델 있음 |
| `POST /api/projects/:id/components` | A | 컴포넌트 생성 | |
| `PUT /api/projects/:id/permissions` | A | 권한 스킴 저장 | **면역 행위는 페이로드에 존재하지 않는다**. 현재 `POST`로 구현됨, `PUT` 필요 |
| `PUT /api/projects/:id/notifications` | A | 알림 스킴 저장 | 현재 `POST`로 구현됨, `PUT` 필요 |

**필요 모델**: `IssueType` — **스키마에 없음, 마이그레이션 필요**. 단, seed에 `기본 이슈 타입 4개`가 있으므로 하드코딩일 수 있음 — 확인 필요
**필요 모델**: `CustomField` — **스키마에 없음**. `CustomFieldValue`는 있으나 부모 `CustomField` 모델이 없음 — `board-advanced.service.ts`에서 `createCustomField`를 호출하는데 모델이 없으면 에러

**필요 작업**:
- `IssueType` 모델 + 마이그레이션 (또는 기존 하드코딩 확인)
- `CustomField` 모델 + 마이그레이션
- `project.service.ts`에 `createProject`, `listIssueTypes`, `getScreen`, `putScreen`, `getBoardConfig`, `putBoardConfig`, `listComponents`, `createComponent` 메서드 추가
- `project.controller.ts`에 9개 라우트 추가
- `operation.controller.ts`의 `POST /permission-scheme`, `POST /notification-scheme` → `PUT`으로 변경 (API-MAP 정의)

---

## 횡단 — 스키마 마이그레이션 필요 모델

| 모델 | 영역 | 필요 이유 |
|---|---|---|
| `SearchHistory` | 검색 | 최근 검색 이력 저장 |
| `IssueType` | 프로젝트 설정 | 이슈 타입 CRUD (또는 기존 하드코딩 확인) |
| `CustomField` | 프로젝트 설정/보드 | 커스텀 필드 정의 (CustomFieldValue의 부모) |
| `DocAttachment` | 팀 문서 | 문서 첨부 파일 메타데이터 |
| `ExclusionPath` | 로컬 승인 | 제외 경로 목록 (또는 하드코딩) |

---

## 우선순위 (임계경로 기준)

| 순서 | 영역 | 라우트 수 | 등급 | 이유 |
|---|---|---|---|---|
| 1 | 코딩 세션 턴 제어 | 6 | B | 코딩 세션 핵심 인터랙션, 가장 큰 구멍 |
| 2 | 코딩 세션 컨텍스트·보조·승인 | 8 | A+B | 세션 기본 동작 |
| 3 | 프로젝트 설정 | 9 | A+B+C | 설정 탭 8종 중 9개 라우트 |
| 4 | 리포트·릴리스·감사 | 8 | A+B | 리포트 지표 7종 + 감사 |
| 5 | 이슈 AI·질의 | 4 | B | AI 채우기·추정·자연어 질의 |
| 6 | 스킬·런 | 6 | B | 스킬 실행·검사·되묻기·격리 |
| 7 | 검색·내 설정 | 6 | B+C | 신규 모듈 + auth 확장 |
| 8 | 스프린트·캘린더·문서 | 5 | A+B+C | 용량·백로그·연결·첨부 |
| **총** | | **54** | | |
