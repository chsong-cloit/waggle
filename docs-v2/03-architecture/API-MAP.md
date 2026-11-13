---
title: API 계약 — 접점 대응표
status: 확정 (전 기능)
created: 2026-08-19
---

# API 계약 — 접점 대응표

> **단계 ④의 정본.** 화면의 컨트롤 하나하나가 어떤 API를 부르는지의 대응표입니다.
> 게이트 — **기획서·와이어프레임의 모든 컨트롤이 여기 대응 행을 가져야** 서버 구현에 들어갑니다.
> 대응 행이 없는 컨트롤은 «부를 것이 없는 버튼»이고, 대응 화면이 없는 API는 «아무도 안 쓰는 API»입니다.

## 0. 공통 규약

| 항목 | 규약 |
|---|---|
| 기본 경로 | `/api` |
| 인증 | 세션 토큰(Bearer). 미인증은 `401` + 재로그인 유도 |
| 식별자 | ULID. 이슈는 **표시 키**(`WGL-142`)를 별도로 갖고 조회에 쓸 수 있다 |
| 시각 | ISO-8601 UTC 저장 · 표시 TZ `Asia/Seoul` |
| 오류 | `{ code, message, detail? }` — **code로 분기하고 message를 화면에 그대로 쓴다** |
| 목록 | 커서 페이지네이션 `?cursor=&limit=` · 응답 `{ items, nextCursor }` |
| 변이 | REST. 동시 편집은 `version` 낙관적 잠금 → 충돌 시 `409 conflict` |
| **저장 시점** | **항목별로 다르다** — 아래 표 |
| **오프라인** | **보내지 않고 로컬에 보류.** 복구되면 **대상을 다시 조회한 뒤** 등록한다 (§0-1) |
| 실시간 | 사용자당 이벤트 스트림 1개 `GET /api/stream` (SSE). 변이는 REST만 |
| 권한 | 권한 스킴(R-22) 위반은 `403 forbidden`. **UI는 애초에 컨트롤을 렌더하지 않는다** |
| 기록 | 모든 변이는 서버가 기록을 **같은 트랜잭션에서** 남긴다. 기록 실패 시 변이 롤백 + `500 audit_failed` |

### 0-1. 보류와 재전송

네트워크 오류로 실패한 변이는 **버리지 않고 로컬 보류함**에 남는다. 연결이 돌아오면 아래 순서로 등록한다.

| 단계 | 내용 |
|---|---|
| ① 재조회 | 대상의 현재 상태를 `GET`으로 다시 읽는다 — **오래된 버전으로 덮어쓰지 않기 위해서** |
| ② 판정 | 대상 없음 → `target_gone` · 남이 안 바꿈 → 그대로 전송 · 남이 바꿈 → **충돌 카드**(자동 병합 금지) |
| ③ 전송 | 원래 변이 API를 그대로 호출한다 — **별도 sync 엔드포인트를 두지 않는다** |
| ④ 정리 | 성공하면 보류함에서 내린다. 사용자가 «버리기»를 누르기 전까지 지우지 않는다 |

보류 항목은 **앱을 껐다 켜도 남는다.** 상단에 «보내지 못한 변경 N건»으로 보이고 «지금 보내기»로 수동 재전송할 수 있다.

### 저장 시점 — 두 가지뿐

| 방식 | 어디에 | 왜 |
|---|---|---|
| **즉시 저장** | 이슈 필드 · 코멘트 · 담당 · 상태 · 라벨 · 마감 · 커스텀 필드 값 · 워치·투표 · 개인 설정 | 값 하나가 그 자체로 완결된다. «저장» 버튼이 있으면 안 누르고 나가서 잃는다 |
| **명시적 저장** | 상태 정의 · 워크플로 · 이슈 타입 · 필드 · 화면 배치 · 보드 · 권한 · 알림 · 자동화 | **여러 값이 한 덩어리로 의미를 갖는다.** 중간 상태가 팀 전체에 적용되면 안 된다. 저장 전 **영향 요약**이 뜬다 |

명시적 저장 화면은 «되돌리기»(직전 판)를 함께 갖는다. 즉시 저장 항목은 되돌리기 대신 **활동 이력**이 그 역할을 한다.

### 오류 코드 — 화면 문구와 1:1

| code | HTTP | 화면 문구 | 쓰는 곳 |
|---|---|---|---|
| `unreachable` | — (네트워크) | 서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요. | 로그인 · 전 화면 저하 |
| `deferred` | — (클라이언트) | 보내지 못했습니다 — 연결되면 다시 보냅니다. | 오프라인 중 편집 |
| `target_gone` | 404 | 대상이 사라졌습니다. | 재전송 시 |
| `invalid_credentials` | 401 | 아이디 또는 비밀번호가 올바르지 않습니다. | 로그인 |
| `account_disabled` | 403 | 이 계정은 사용할 수 없습니다. 관리자에게 문의하세요. | 로그인 |
| `session_expired` | 401 | 세션이 만료되어 다시 로그인해야 합니다. | 전 화면 |
| `forbidden` | 403 | 이 화면은 <역할> 이상만 볼 수 있습니다. | URL 직접 진입 |
| `conflict` | 409 | 다른 사람이 먼저 수정했습니다. 최신 내용을 불러옵니다. | 전 편집 |
| `transition_denied` | 422 | (검증 항목 목록을 detail로) | 상태 전이 |
| `no_grounds` | 200 + 본문 | 근거 없음 | 전 AI 산출 |
| `ai_unavailable` | 503 | AI가 연결되지 않았습니다. 관리자에게 문의하세요. | 전 AI 실행 |
| `out_of_scope` | 403 | 승인 범위 밖입니다 — <경로> | 로컬 도구 |
| `audit_failed` | 500 | 기록에 실패해 실행을 중단했습니다. | 전 변이 |

---

## 1. 로그인 · 세션 — 화면 `entry`

| 컨트롤 | 메서드 · 경로 | 요청 | 응답 | 오류 | 불변식 |
|---|---|---|---|---|---|
| «로그인» | `POST /api/auth/login` | `{ loginId, password }` | `{ token, user{ id,name,role }, landing }` | `invalid_credentials` · `account_disabled` · `unreachable` | 오류 코드가 **서로 다름**(R-1) |
| 앱 부팅 시 세션 확인 | `GET /api/me` | — | `{ user, team{ name }, aiConnected }` | `session_expired` | 유효하면 로그인 화면을 **렌더하지 않는다** |
| «로그아웃» | `POST /api/auth/logout` | — | `204` | — | 응답 후 로컬 캐시 삭제 |

**`landing`** — 서버가 착지를 정한다: `{ kind: "home" }` 또는 `{ kind: "return", to }`. 팀 구성 여부 분기는 **없다**(서버 구축 시점에 이미 구성).
**서버 주소·팀·AI·모델·계정 API는 없다** — 앱이 설정하지 않는다.

---

## 2. 홈 — 화면 `home`

| 컨트롤 | 메서드 · 경로 | 요청 | 응답 | 비고 |
|---|---|---|---|---|
| 화면 진입 | `GET /api/home` | — | `{ waiting[], myIssues[], schedule[], sprint }` | **섹션별로 부분 실패 허용** — 실패 섹션은 `null` + `errors[]` |
| 대기 인라인 «승인» | `POST /api/inbox/:id/approve` | — | `{ item }` | **대상을 실제로 처리한다.** 2026-11-10 — 그 자리에서 처리하던 유일한 대상(팀 문서 승격 `promotion`)이 없어졌다. 라우트는 남아 있고, 옛 승격 요청 줄은 «이미 끝난 줄» 로 닫기만 한다(`already_settled`) |
| 대기 인라인 «반려» | `POST /api/inbox/:id/reject` | `{ reason }` | `{ item }` | **사유 필수** — 빈값은 `422`. 사유는 작성자의 «나를 기다리는 것» 에 그대로 간다 |
| «스탠드업» (R-147) | `GET /api/me/standup?tz=` | — | `{ date, since, sinceLabel, did[], today[], blocked[], text, channels[] }` — 줄은 `{ tag?, issueKey, title, note }` | **내 것만.** 기록에서 뽑는다(모델 없음). `channels` 는 스탠드업을 받는 채팅방 — 없으면 화면에 보내는 단추가 없다 |
| «{채팅방} 에 보내기» (R-147) | `POST /api/me/standup/post?tz=` | `{ channelId, text }` | `{ channel }` | 스탠드업을 받기로 하지 않은 채팅방 · 채팅방이 받지 않음은 `422` + 사유. 감사 `messenger.standup_posted`(글자 수만) |

> **승인 단추는 처리할 수 있는 줄에만 붙는다.** `GET /api/home` 의 `waiting[].inlineApprovable`
> 이 그것을 정하고, 참이 되는 것은 `kind: "promotion"` 뿐이다. 결과 알림(«팀 문서가
> 되었습니다»)에 승인 단추를 달면 사람은 이미 끝난 일을 승인하게 된다.
> **2026-11-10** — 문서 승인 절차를 없애서 `promotion` 줄이 더는 생기지 않는다(열려 있던 줄은 마이그레이션
> `20261110000000_doc_no_review` 가 닫았다). 지금은 인라인 «승인»·«반려» 가 붙는 줄이 없다.
| 대기 항목 클릭 | (클라이언트 라우팅) | — | — | `item.deepLink`가 처리 지점을 준다 |
| 일정 «이슈로» / «에픽으로» | `POST /api/issues` / `POST /api/epics` | `{ ..., source:{ kind:"calendar", eventId } }` | `{ item }` | **근거에 원본 일정 링크**가 붙는다 |
| AI 미연결 배너 | `GET /api/me` 의 `aiConnected` | — | — | **재연결 API 없음** — 서버 설정이다 |

**부분 실패 규약** — 한 섹션이 실패해도 200으로 응답하고 그 섹션만 `null`이다. 착지 화면이 통째로 죽지 않는다(R-3).

---

## 2-1. 통합 검색 — 셸

| 컨트롤 | 메서드 · 경로 | 요청 | 응답 | 비고 |
|---|---|---|---|---|
| 검색 입력 (`/`) | `GET /api/search?q=&types=&cursor=` | — | `{ groups[{ type, items[], nextCursor, partial }] }` | 유형 — `epic` `issue` `doc` `skill`. **낱말로 나눠 찾고 점수로 줄 세운다**(R-141). 줄마다 `match: { field, text }`(제목 말고 다른 자리에서 맞았을 때 화면이 보인다 — `field`: `title` · `description` · `summary` · `keywords` · `heading` · `body`). `partial` — 전부 맞은 것이 없어 일부 맞은 것을 냈다 |
| 이슈 키 직행 | 같은 API | `q=WGL-142` | `{ redirect:{ type:"issue", id } }` | 키 형식이면 바로 이동 |
| 최근 검색 | `GET /api/search/recent` | — | `{ items[] }` | 개인 · 최근 N건 자동 갱신 (삭제 컨트롤 없음) |
| «새 이슈» 의 비슷한 이슈 (R-142) | `GET /api/search/similar-issues?title=&exceptId=` | — | `[{ id, key, title, status, done }]` | 다섯 건까지 · 열린 것 먼저. 낱말이 하나뿐이면 빈 목록 |

**권한 범위** — 남의 세션·남의 개인 문서는 결과에 **포함되지 않는다**(서버가 거른다).

---

## 2-2. 내 설정 — 화면 `me`

| 컨트롤 | 메서드 · 경로 | 요청 | 비고 |
|---|---|---|---|
| 프로필 | `PATCH /api/me/profile` | `{ displayName, avatar }` | |
| 테마 | `PATCH /api/me/preferences` | `{ theme:"light"\|"dark"\|"system" }` | 즉시 반영 · 재로그인 후 유지 |
| 알림 구독 | `GET/PUT /api/me/notifications` | `{ subscriptions[{ event, enabled }] }` | **스킴이 안 보낸 것은 `enabled` 변경 불가** — 응답에 `blockedByScheme:true` |
| 프라이버시 | `PATCH /api/me/preferences` | `{ presenceOptOut }` | |
| 홈 위젯 구성 | `PUT /api/me/home-layout` (읽기는 `GET /api/me` 의 `homeLayout`) | `{ widgets[{ id, order }] }` | 주 열의 절(`waiting`·`myIssues`·`schedule`)만 대상 — 「이번 스프린트」는 레일 카드라 제외. **«나를 기다리는 것»은 제거 불가** — 서버가 강제 |

---

---

## 3. 에픽 — 화면 `epics`

| 컨트롤 | 메서드 · 경로 | 요청 | 응답 | 불변식 |
|---|---|---|---|---|
| 시간축 로드 | `GET /api/epics?from=&to=` | — | `{ items[] }` — 각 항목에 `progress{ done,total,size,category }` · `delay` · `deps[]` · `releaseMarkers[]` | 진척은 **완료 범주 기준** 집계 |
| 기간 범위 전환 | 같은 API의 `from/to` | — | — | 클라이언트 재요청 |
| «새 에픽» | `POST /api/epics` | `{ title, description? }` | `{ epic }` | 제목만 필수 · **담당·우선순위 필드 없음**(R-28) |
| 기간 지정 (드래그·입력 공통) | `PATCH /api/epics/:id` | `{ startsOn, endsOn, version }` | `{ epic }` | `409 conflict` |
| 상세 편집 | `PATCH /api/epics/:id` | `{ goal?, scope?, dod?, version }` | `{ epic }` | |
| 의존 추가·제거 | `POST/DELETE /api/epics/:id/deps` | `{ dependsOn }` | `{ deps }` | 순환 의존은 `422` |
| 에픽 삭제 | `DELETE /api/epics/:id` | `{ childAction:"detach"\|"delete", confirmKey }` | `204` | 하위 처리 **먼저** 확인 · 자동 승인 면역 |
| **«AI로 채우기»** | `POST /api/epics/:id/draft` | `{ fields:["goal","scope","dod"], instruction? }` | `{ runId, drafts[{ field, text, items?, reason?, grounds[] }] }` | 세 칸을 **한 번의 호출로 함께** 낸다 — 따로 부르면 세 칸이 같은 문장이 된다 · 완료 조건은 `text` 가 아니라 **`items[]`**(체크 가능한 항목 2~5개) · **근거 없는 항목은 `text:null, reason:"no_grounds"`** · 지시문·다른 칸을 되풀이한 항목은 `reason:"echo"` 로 버린다 |
| 팀 문서 0건 판정 | `GET /api/epics/:id/draft/eligibility` | — | `{ ok:false, reason:"no_team_docs" }` | 버튼 비활성 근거 |
| 근거 칩 → 문단 | `GET /api/grounds/:id` | — | `{ docId, snapshotId, anchor, quote }` | **인용 문단**을 준다 (이름만 주지 않는다) |

> **근거 칩에는 `label` 이 같이 온다.** 초안·후보 응답의 `grounds[]` 는 저장된
> `refId`(= `스냅샷#앵커` 같은 기계 주소) 말고 «문서이름 § 문단제목» 을 함께 싣는다.
> 화면이 `refId` 를 그대로 찍으면 칩에 ULID 가 보이고, 「어느 팀 문서 어느 문단에서
> 왔나」(R-16)를 확인하려면 되짚기까지 가야 한다 — 그 자리에서 확인하라고 만든 칩이
> 확인을 미루게 된다.
| 근거 → 실행 | `GET /api/runs/:runId` | — | `{ run }` | 실행 이력으로 |
| 초안 «넣기» | `PATCH /api/epics/:id` | `{ goal, groundsRef, version }` | `{ epic }` | 근거가 함께 저장된다 |
| 초안 «버리기» | (클라이언트) | — | — | 10초 되돌리기 |
| **«이슈로 쪼개기»** | `POST /api/epics/:id/split` | `{ instruction? }` | `{ runId, candidates[{ title, description, dod, size, type, grounds[], duplicateOf? }] }` | **아무것도 생성하지 않는다** · 후보는 제목뿐이 아니라 **설명·완료 조건까지** 온다 |
| 후보 중복 재판정 | `POST /api/epics/:id/split/dedupe` | `{ candidates[] }` | `{ candidates[] }` | 제목 수정 시 |
| «선택한 N건 만들기» | `POST /api/issues/bulk` | `{ epicId, items[], runId }` | `{ items[], undoToken }` | **원자적** · 근거 부착 |
| 생성 «되돌리기» | `POST /api/issues/bulk/undo` | `{ undoToken }` | `204` | 10초 |

---

## 4. 이슈 목록 — 화면 `issues`

| 컨트롤 | 메서드 · 경로 | 요청 | 응답 |
|---|---|---|---|
| 목록 조회 | `POST /api/issues/query` | `{ where, orderBy, columns, cursor, limit }` | `{ items[], total, nextCursor }` |
| 조건 빌더 ↔ 텍스트 | `POST /api/issues/query/parse` | `{ text }` 또는 `{ where }` | `{ where, text, errors[{ token, offset, message }] }` |
| **자연어 → 조건** | `POST /api/issues/query/draft` | `{ prompt }` | `{ runId, where, text, explain[{ phrase, expr }] }` |
| 조건 저장 | `POST /api/saved-queries` | `{ name, where }` | `{ item }` |
| 조건 공유 토글 | `PATCH /api/saved-queries/:id` | `{ shared }` | `{ item }` |
| 조건 구독 | `POST /api/saved-queries/:id/subscribe` | — | `204` |
| 조건 복제 | `POST /api/saved-queries/:id/clone` | — | `{ item }` |
| 일괄 편집 | `POST /api/issues/bulk-update` | `{ ids[], patch }` | `{ succeeded[], skipped[{ id, reason }] }` |
| 내보내기 | `POST /api/issues/export` | `{ where, columns, format:"csv" }` | 파일 스트림 |
| 열 구성·정렬 저장 | `PUT /api/me/list-layout` | `{ columns[], orderBy }` | 개인 설정 |
| 조건 삭제 | `DELETE /api/saved-queries/:id` | — | 만든 사람만 |

**일괄 편집은 부분 성공**이다 — 전이 조건·검증에 걸린 건은 `skipped`로 사유와 함께 돌려준다(R-60).

---

## 5. 이슈 한 장 — 화면 `issue`

| 컨트롤 | 메서드 · 경로 | 요청 | 비고 |
|---|---|---|---|
| 상세 로드 | `GET /api/issues/:key` | — | `key`는 `WGL-142` 또는 ULID. 응답에 **위로 가는 길**(`parent{key,title,level,type}` · `epic{key,title}`)과 `children[]` 이 함께 온다 — 없으면 화면이 계층을 못 그린다 |
| 필드 편집 (제목·설명·완료 조건·크기 등) | `PATCH /api/issues/:id` | `{ patch, version }` | `409 conflict` |
| 담당 배정 · «나에게» | `PATCH /api/issues/:id` | `{ assigneeId }` | 홈의 «내 이슈»에 즉시 |
| **상위 에픽 배정** | `PATCH /api/issues/:id` | `{ epicId }` | 하위 트리 **에픽 스코프 재계산** · 열린 세션에 갱신 이벤트 |
| 상태 전이 | `POST /api/issues/:id/transition` | `{ to, version }` | 실패 시 `422 transition_denied` + `detail.failed[]` |
| 예외 전이 | `POST /api/issues/:id/transition` | `{ to, override:{ reason } }` | **사유 필수** |
| 커스텀 필드 값 | `PATCH /api/issues/:id/fields/:fieldId` | `{ value }` | 화면 배치가 노출하는 것만 |
| **새 이슈** | `POST /api/issues` | `{ type, title, description?, epicId?, sprintId?, assigneeId? }` | 제목만 필수. 화면 `issues` 의 «새 이슈» |
| 하위 이슈 등록 | `POST /api/issues` | `{ parentId, title, description?, assigneeId?, priority?, size?, startsOn?, dueOn? }` | **타입은 서버가 `subtask`로 강제**. 상태·에픽은 부모를 상속하고 **스프린트는 상속하지 않는다**(판·용량 이중 계수) |
| **«AI로 하위태스크 쪼개기»** | `POST /api/issues/:id/split` | `{ instruction? }` | `{ runId, candidates[{ title, description, dod, size, grounds[], duplicateOf? }] }` — 에픽 쪼개기와 **같은 절차** · 타입 칸은 없다(항상 `subtask`) · **아무것도 생성하지 않는다** |
| 근거 0건 판정 | `GET /api/issues/:id/split/eligibility` | — | `{ ok:true, reason:"no_grounds", needsInstruction:true }` — 읽을 본문이 없으면 «AI에게 시킬 말»을 요구한다 |
| «선택한 N건 만들기» | `POST /api/issues/:id/split/create` | `{ items[] }` | `{ items[], undoToken }` — **원자적** · 상태·에픽은 부모 상속 |
| 생성 «되돌리기» | `POST /api/issues/split/undo` | `{ undoToken }` | `204` · 10초 |
| 하위 순서 | `POST /api/issues/:id/reorder-children` | `{ order[] }` | 백로그와 **같은 `rank`** 에 저장한다. 이 부모의 자식만 다시 매긴다 |
| 링크 추가·제거 | `POST/DELETE /api/issues/:id/links` | `{ type, targetId }` | 자기참조·중복 `422` |
| 활동 이력 | `GET /api/issues/:id/activity` | `?actor=&field=&from=&to=` | **사람·전이 후처리·AI·자동화 병합** |
| 코멘트 | `GET/POST /api/issues/:id/comments` | `{ body, mentions[] }` | 멘션 → 알림 |
| 코멘트 수정·삭제 | `PATCH/DELETE /api/comments/:id` | | 본인만(권한 스킴 예외) |
| 첨부 | `POST /api/issues/:id/attachments` | multipart | 클립보드 이미지 포함 |
| 워치·투표 | `POST/DELETE /api/issues/:id/watch` · `/vote` | — | |
| 복제·보관·삭제 | `POST /api/issues/:id/clone` · `/archive` · `DELETE /api/issues/:id` | 삭제는 `{ subtaskAction, confirmKey }` | **삭제는 자동 승인 면역** |
| «AI로 채우기» | `POST /api/issues/:id/draft` | `{ fields:["description","dod"] }` | **담당·라벨·우선순위 안 건드림** |
| «크기 추정» | `POST /api/issues/:id/estimate` | — | 근거 없으면 `{ size:null, reason:"no_grounds" }` |
| AI 관여 요약 | `GET /api/issues/:id/ai-summary` | — | 실행 수 · 반영 초안 · 실행 링크 |
| 첨부 삭제·내려받기 | `DELETE /api/attachments/:id` · `GET /api/attachments/:id` | — | 활동 이력에 남음 |
| 워처 목록 | `GET /api/issues/:id/watchers` | — | 수 클릭 시 |
| 관련 일정 | `GET /api/issues/:id/calendar-links` | — | 캘린더 연결의 역방향 |

---

### 5-1. «개발» 절 — 코드 저장소에서 붙은 것 (R-135 · R-136)

| 컨트롤 | 메서드 · 경로 | 응답 · 게이트 |
|---|---|---|
| «개발» 절 | `GET /api/issues/:id/code-refs` | `{ connected, refs: CodeRefView[] }` — `connected: false` 이고 비었으면 화면은 절을 그리지 않는다 |
| «연결 끊기» | `DELETE /api/issues/:id/code-refs/:refId` | 다음 동기화에서 다시 붙지 않는다 |
| 「AI에게 맡기기」 자리 (R-148) | `GET /api/issues/:id/delegation` | `{ enabled, repos[{ id, provider, repo }], current: DelegationView \| null, blocked, canStop }` — `enabled: false` 이거나 `repos` 가 비고 `current` 가 없으면 화면은 자리를 그리지 않는다. `current.sessionId` 는 맡긴 사람에게만 온다 |
| 「AI에게 맡기기」 · 「다시 맡기기」 (R-148) | `POST /api/issues/:id/delegation` `{ connectionId }` | `DelegationView`(`state: 'preparing'`). 권한 스킴의 `issue_edit`. 쓰기 토큰 없는 저장소 · 에픽 · 끝난 이슈 · 프로젝트의 상한은 `422` + 사유, 이미 맡겨져 있으면 `409`. 준비는 잡 큐(`delegation.prepare`)에 넣는다. 감사 `delegation.started` |
| 「그만두기」 (R-148) | `POST /api/issues/:id/delegation/stop` | 맡긴 사람 · 팀장 · 관리자. 도는 턴을 멈추고 작업 공간을 지운다. 도는 맡김이 없으면 `422`. 감사 `delegation.stopped` |
| «팀 문서에 비춰 보기» (R-139) | `POST /api/issues/:id/code-refs/:refId/review` | 동기 — `CodeReview`(`findings[]` 에 근거 필수 · `dropped` · `reason` · `partial` · `outdated` · `runId`). PR 이 아니면 `422`, 호스트가 변경을 안 주면 `422` + 사유, AI 미연결 `503 ai_unavailable`. 결과는 `code-refs` 의 그 줄 `review` 에도 실린다 |
| (화면 없음 — 호스트가 부른다) | `POST /api/hooks/repo/:hookId` | **로그인 없이** 받는다. GitHub 은 `X-Hub-Signature-256`(HMAC), GitLab 은 `X-Gitlab-Token` 으로 확인 — 틀리면 `401`. 모르는 사건은 `{ ignored: true }` |

### 5-2. «오류» 절 — 오류 추적 도구에서 온 것 (R-146)

| 컨트롤 | 메서드 · 경로 | 응답 · 게이트 |
|---|---|---|
| «오류» 절 | `GET /api/issues/:id/errors` | `{ errors[{ id, source{ name, provider }, title, level, culprit, environment, url, count, firstSeenAt, lastSeenAt, regressedAt }] }` — 비었으면 화면은 절을 그리지 않는다 |
| (화면 없음 — 도구가 부른다) | `POST /api/hooks/errors/:hookId` | **로그인 없이** 받는다. Sentry 는 `Sentry-Hook-Signature`(HMAC-SHA256 16진수), 직접 보내기는 `x-waggle-signature: sha256=…`. 서명이 틀리면 `401`. `{ ignored, issueKey? }` — 이슈로 세울 일이 아니면 `ignored: true` |

## 6. 보드 — 화면 `board`

| 컨트롤 | 메서드 · 경로 | 비고 |
|---|---|---|
| 보드 로드 | `GET /api/board?sprintId=&swimlane=&filters=` | 열은 **상태 정의에서** 온다 |
| 카드 이동 (드래그·키보드·메뉴 공통) | `POST /api/issues/:id/transition` | §5와 동일 경로 |
| 스윔레인 기준 | 클라이언트 → 재조회 | 기본값은 보드 설정 |
| 퀵필터 | 클라이언트 → 재조회 | `total`/`filtered` 함께 반환 |
| 스프린트 생성 | `POST /api/sprints` | `{ name, startsOn, endsOn, goal }` |
| 스프린트 담기·빼기 | `PATCH /api/issues/:id` `{ sprintId }` 또는 `POST /api/sprints/:id/issues` | **드래그 외 경로 필수** |
| 용량 비교 | `GET /api/sprints/:id/capacity` | 담긴 크기 + 지난 N회 처리량 |
| 스프린트 시작 | `POST /api/sprints/:id/start` | 진행 중 중복은 `422` · **캘린더 이벤트 자동 생성** |
| 스프린트 닫기 | `POST /api/sprints/:id/close` | `{ carryOver:[{ issueId, to }] }` |
| 스프린트 목록·전환 | `GET /api/sprints?state=` | 계획·진행·종료 |
| 스프린트 편집 | `PATCH /api/sprints/:id` | 이름·기간·목표 |
| 백로그 순위 | `POST /api/backlog/reorder` | `{ items:[{ id, order }] }` — 드래그·메뉴 공통 경로. **`rank` 에 저장한다(`priority` 아님)** |
| 백로그 목록 | `GET /api/backlog` | 스프린트 미배정 · 순위 순. 화면 `backlog`. **줄은 이슈 단계만** — 부모가 살아 있는 하위태스크는 부모 줄의 `children:{total,done}` 으로 접힌다 |
| 스프린트에 담긴 것 | `GET /api/sprints/:id/issues` | 순위 순. 백로그와 **같은 줄 규칙**(이슈 단계 + `children`) · 용량도 같은 규칙으로 센다 |
| 스프린트 삭제 | `DELETE /api/sprints/:id` | 담긴 이슈는 **백로그로 돌아간다**. 진행 중이면 `422` |

---

## 7. 코딩 세션 — 화면 `code-session`

| 컨트롤 | 메서드 · 경로 | 비고 |
|---|---|---|
| 세션 목록 | `GET /api/sessions?kind=code` | **소유자 필터를 서버가 강제** |
| 세션 열기 | `POST /api/sessions` | `{ kind:"code", epicId }` → 컨텍스트 자동 적재 |
| 컨텍스트 조회 | `GET /api/sessions/:id/context` | `{ docs[{ id, title, snapshotAt }], issues[], comments[], notes[], codeIndex, conventions[] }` |
| 실린 항목 원문 | `GET /api/docs/:id/snapshots/:snapshotId` | |
| 턴 전송 | `POST /api/sessions/:id/turns` (SSE 스트리밍) | `{ text }` → 토큰·도구 호출 이벤트 |
| 턴 중단 | `POST /api/sessions/:id/turns/:turnId/cancel` | |
| 계획 모드 토글 | `PATCH /api/sessions/:id` `{ planMode }` | 켜면 **쓰기 도구가 유효 집합에서 빠진다** |
| 계획 승인 | `POST /api/turns/:turnId/plan/approve` | `{ steps[] }` — **자동 승인 면역** |
| 변경 반영 | `POST /api/turns/:turnId/edits/:editId/apply` | `{ excludeLines[] }` |
| 변경 건너뛰기 | `POST /api/turns/:turnId/edits/:editId/decline` | 파일에 쓰지 않는다 → `{ declined:true, next }`. 감사 `coding.edit_declined` (2026-11-10 추가) |
| 자동 승인 토글 | `PATCH /api/sessions/:id` `{ autoApprove }` | **세션 스코프** |
| 명령 승인 | `POST /api/turns/:turnId/commands/:cmdId/approve` | 비가역은 자동 승인 무시 |
| 검증 루프 제어 | `POST /api/turns/:turnId/verify/stop` | |
| 체크포인트 목록·되돌리기 | `GET /api/sessions/:id/checkpoints` · `POST /api/checkpoints/:id/revert` | 부작용은 안 되돌아감 고지 |
| 장기 프로세스 | `GET /api/sessions/:id/processes` · `POST /api/processes/:id/stop` | 출력은 스트림 |
| 프로세스 제안 시작 · 건너뛰기 | `POST /api/turns/:turnId/processes/:artifactId/start` · `…/decline` | 건너뛰면 띄우지 않는다 → `{ declined:true, next }`. 감사 `coding.process_declined` (건너뛰기는 2026-11-10 추가) |
| 로컬 접근 승인 | `GET/POST /api/sessions/:id/grants` | `{ path, mode:"read"|"write" }` |
| 승인 철회·권한 변경 | `PATCH/DELETE /api/grants/:id` | **다음 턴부터 적용** |
| 제외 경로 | `GET/POST/DELETE /api/grants/exclusions` | 기본 목록은 서버 소유 |
| 차단 기록 | `GET /api/sessions/:id/denied-access` | |
| 완료 조건 대조 반영 | `POST /api/turns/:turnId/dod/apply` | `{ artifactId, ids[] }` — **자동 승인 면역**. `met` 인 것만 켜진다 |
| 이슈 코멘트 제안 수락 | `POST /api/turns/:turnId/comments/:artifactId/apply` | **자동 승인 면역**. 쓰기는 `comment.service` 로 |
| 상태 이동 제안 수락 | `POST /api/turns/:turnId/transitions/:artifactId/apply` | **자동 승인 면역**. 전이 검증은 그대로 돈다. 제안 뒤 상태가 바뀌었으면 `422 conflict` |
| 상태 이동(사람이 화면에서) | `POST /api/issues/:id/transition` | **AI가 직접 못 부른다** — 제안만 낸다(§7.1) |
| 세션이 가리키는 이슈 | `PATCH /api/sessions/:id` `{ currentIssueId }` | 맥락 맨 앞에 실린다. `null` 이면 안 가리킴 |
| 고를 수 있는 이슈 | `GET /api/sessions/:id/issues` | 세션 경계(에픽이냐 이슈 하나냐)를 서버가 안다 |
| 이어가기 메모 | `POST /api/sessions/:id/resume-note` | 개인 문서 레일 |
| 세션 닫기·보관 | `POST /api/sessions/:id/close` | 남은 프로세스 처리 지정 |
| 세션 메뉴 → 인계 남기기 (R-143) | `GET /api/sessions/:id/handoff` | `{ text, issue: { id, key, title } \| null }` — 기록에서 지은 초안(모델 없음). 아무것도 쓰지 않는다. 주인만(403) |
| 인계 창 «이슈에 남기기» (R-143) | `POST /api/sessions/:id/handoff` `{ text }` | `{ issueKey, commentId }` — 그 세션이 가리키는 이슈에 주인 이름의 코멘트. 이슈 없음 · 빈 글 · 20,000자 초과는 422. 감사 `coding.handoff_posted`(본문 없음) |
| 정보 판 «팀 컨벤션 N» (R-144) | `GET /api/sessions/:id/context` 의 `conventions: [{ rule }]` | 프로젝트에서 바로 읽는다 — 턴이 싣는 것과 같은 목록 |
| 프로젝트 설정 «팀 컨벤션» 탭 (R-144) | `GET /api/projects/:projectId/conventions` | `{ rules[{ id, rule, source, createdBy, createdAt }], candidates[{ id, rule, sessions, proposedBy, proposedAt }], canEdit }` — 컨벤션은 누구나, `candidates` 는 팀장·관리자만(팀원에게는 빈 목록) |
| «새 컨벤션» · «더하기» | `POST /api/projects/:projectId/conventions` `{ rule }` | 팀장·관리자(403). 같은 문장 · 50개 초과는 422. 감사 `convention.added` |
| 줄의 «고치기» · «삭제» | `PATCH /api/conventions/:id` `{ rule }` · `DELETE /api/conventions/:id` | 감사 `convention.updated`(고치기 전 문장) · `convention.removed`(지운 문장) |
| 내 설정 «컨벤션 후보» (R-144) | `GET /api/me/convention-candidates` | `[{ id, rule, state, sessions, evidence[{ sessionId, sessionTitle, text, at }], createdAt, proposedAt }]` — **내 것만.** 넘긴 것은 내려오지 않는다 |
| «팀 컨벤션으로 제안» · «넘기기» | `POST /api/convention-candidates/:id/propose` `{ rule }` · `…/dismiss` | 주인만(남의 것은 404). 이미 제안·넘긴 것은 422. 제안은 감사 `convention.proposed`(문장 · 세션 수 — 근거는 싣지 않는다) |
| «받아들이기» · «받지 않기» | `POST /api/convention-candidates/:id/accept` `{ rule? }` · `…/decline` | 팀장·관리자(403). 제안되지 않은 후보는 404, 이미 처리한 것은 422. 감사 `convention.accepted` · `convention.declined` |
| 세션 이름 변경 | `PATCH /api/sessions/:id` `{ title }` | 자동 생성 이름 덮어쓰기 |
| 코드 인덱스 상태·재색인 | `GET /api/sessions/:id/index` · `POST .../index/rebuild` | 진행률 · 저하 여부 |
| 탐색 중단 | `POST /api/turns/:turnId/probes/stop` | |
| 파일 내용 조회 | `GET /api/sessions/:id/file?path=` | 승인 범위 밖은 `403 out_of_scope` |

> **2026-11-10 — 승인이 끝나면 AI 가 이어 간다.** 편집 반영·건너뛰기, 명령 승인·건너뛰기, MCP 호출 승인·건너뛰기,
> 프로세스 시작·건너뛰기의 응답에 `next: { turnId, seq } | null` 이 붙는다. 마지막 턴의 편집·명령·MCP·프로세스 카드가
> 전부 처리되고 사람이 실행한 것이 하나라도 있으면 서버가 「승인한 것을 처리했습니다. 결과를 확인하고 이어서 진행하세요.」
> 턴을 열고 그 턴을 `next` 로 준다(계획 승인과 같은 방식). 전부 건너뛰었으면 `null`.
>
> **앱에 닿지 못한 승인은 `500` 이 아니라 `422`**(`validation_failed`)다 — 사유(앱이 꺼져 있다 · 그 폴더를 열고 있지 않다 ·
> 파일에 쓰지 못했다 · 명령을 돌리지 못했다)를 `detail` 에 그대로 싣는다.
>
> **세션 시작 순서** — 화면은 `POST /api/sessions` 직후 작업 폴더를 건다(`POST /api/sessions/:id/grants`
> `{ path, mode:"write", tier:"work" }` — 물려받은 폴더와 다르면 물려받은 것을 `DELETE /api/grants/:id` 로 거둔 뒤).
> 그다음에 첫 턴(`POST /api/sessions/:id/turns`)을 보낸다.

**로컬 도구는 서버가 실행하지 않는다** — 데스크탑 앱이 실행하고 결과를 보고한다. 보고 실패 = 실행 실패.

연결은 **앱이 서버로 나가서** 만든다(A-14) — 서버에 앱의 주소를 두지 않는다.

| 무엇 | 엔드포인트 | 보내는 것 | 받는 것 | 비고 |
|---|---|---|---|---|
| 붙기 | `POST /api/broker/hello` | `{ workdir }` | `{ ok }` | 승인한 폴더를 함께 알린다 |
| 일 받기 | `POST /api/broker/commands?wait=` | — | `{ commands[], reconnect? }` | 롱폴(최대 25초). `reconnect` 는 «서버가 잊었으니 다시 인사하라» |
| 결과 보고 | `POST /api/broker/results` | `{ results[] }` | `204` | 실패도 결과다 — 안 오는 것과 구분된다 |
| 떠나기 | `POST /api/broker/bye` | — | `204` | 기다리던 명령을 즉시 끊는다 |

인증은 **로그인 세션 토큰**이다. 브로커 전용 열쇠는 없다.

---

## 8. 일반 세션 · 스킬 — 화면 `general-session` · `skills`

| 컨트롤 | 메서드 · 경로 | 비고 |
|---|---|---|
| 세션 열기 | `POST /api/sessions` `{ kind:"general", epicId }` | 로컬 폴더 API 없음 |
| 참조 범위 좁히기 | `PATCH /api/sessions/:id/context` `{ includeIssueIds[] }` | |
| 스킬 목록 | `GET /api/skills` | `scope=team|mine` |
| 스킬 실행 | `POST /api/skills/:id/run` | `{ sessionId, inputs }` |
| 지난 산출물로 초안 | `POST /api/skills/draft-from-artifacts` | `{ artifactIds[] }` → 공통 구조 추출 · 단계 초안 |
| 되묻기 응답 | `POST /api/runs/:id/answer` | `{ stepId, value }` |
| 격리 실행 | `POST /api/runs/:id/sandbox` | 네트워크 차단 · 코드 함께 반환 |
| 결과 저장 | `POST /api/docs` `{ state:"personal", ... }` | 근거 부착 |
| «코드 저장소도 읽기» (R-140) | `PUT /api/doc-sessions/:id/read-code` `{ on }` | 세션 주인만. 연결된 저장소가 없는데 켜면 `422`. `GET /api/doc-sessions/:id` 가 `readCode` · `codeRepos[]` 를 준다 — `codeRepos` 가 비면 화면은 그 체크를 그리지 않는다. 켠 뒤의 턴은 근거에 `repo_code`(refId = 호스트의 파일 주소 `#L시작-L끝`), 실행 단계에 «저장소 코드 …» 를 남긴다 |
| 스킬 생성·편집 | `POST/PATCH /api/skills` | |
| 검사 | `POST /api/skills/:id/validate` | `{ errors[{ line, message }] }` |
| 시험 실행 | `POST /api/skills/:id/dry-run` | **저장되지 않는다** |
| 전원 배포·내리기 | `POST/DELETE /api/skills/:id/publish` | **관리자만** |

---

## 9. 팀 문서 — 화면 `knowledge`

> **2026-11-10 개정** — 문서 승인 절차를 없앴다(A-8 개정). 없어진 라우트: `POST /api/docs/:id/promote` · `…/approve` ·
> `…/reject` · `…/withdraw` · `GET /api/docs/:id/diff` · `GET /api/docs/:id/snapshots` · `DELETE /api/docs/:id/revision`.
> 표는 지금 있는 라우트다.

| 컨트롤 | 메서드 · 경로 | 불변식 |
|---|---|---|
| 목록 · 찾기 | `GET /api/docs?state=&epicId=&authorId=&q=` | 개인 문서는 소유자만. `q` 가 있으면 제목·본문·요약·핵심어·절 제목에서 찾고 어디서 맞았는지(`match`)를 준다 |
| 문서 올리기 | `POST /api/docs` `{ title?, epicId?, state?, content? \| file? }` | `state` 는 `personal`(기본) \| `team` — **올릴 때 고른다.** `file`(`{ filename, mimeType?, contentBase64 }`, 한 건 10MB)을 주면 **그 파일이 문서**다: 제목을 비우면 파일 이름, 본문은 파일에서 꺼낸 글. 응답의 `file.readable`·`file.partial` 이 글을 얼마나 읽었는지 말한다. 팀 문서면 그 자리에서 **스냅샷(게시본) 발행** |
| 상세 | `GET /api/docs/:id` | 본문 · 파일(`file`) · 지금 게시본의 절·요약·핵심어 · **`stale`**(가리키는 코드가 바뀌었으면 `{ paths, repo, sha, url, detectedAt }`, 아니면 `null` — R-138). 목록의 줄에는 `stale: boolean` |
| «확인했습니다» (R-138) | `POST /api/docs/:id/stale/confirm` | 팀 누구나. 서 있는 표시가 없으면 `422`. 감사 `doc.stale_confirmed` |
| 고치기 | `PATCH /api/docs/:id` `{ title?, content?, state?, epicId?, version }` | 제목 · 본문 · **소속 에픽**(`epicId`, `null` = 전체 공통) · **자리**(`state` — 개인 ↔ 팀, **작성자만**, 아니면 `403`). 팀 문서는 본문이 달라지면 **새 게시본**이 서고 바로 팀에 나간다. `version` 이 다르면 `422 conflict` |
| 파일 바꾸기 | `POST /api/docs/:id/file` `{ filename, mimeType?, contentBase64, version }` | 본문이 새 파일에서 꺼낸 글로 바뀐다. 팀 문서면 새 게시본. 앞 파일 행은 삭제한다 |
| 딸린 파일 | `GET/POST /api/docs/:id/attachments` | **본문으로 안 실린다** — 요약만. 문서 자체인 파일은 목록에서 뺀다(상세의 `file`) |
| 요약 다시 읽기 | `POST /api/docs/:id/digest` | 지금 게시본의 요약·핵심어. 개인 문서(게시본 없음)는 `404 no_snapshot` |
| 저장 이력 | `GET /api/docs/:id/history` | 팀에 나간 판마다 한 줄(`published`) + 승인 시절의 반려(`rejected`, 옛 기록). **이력은 이 하나다** |
| 근거 칩 → 문단 | `GET /api/docs/snapshot/:snapshotId/section/:anchor` | 그 게시본의 그 절. 문서를 볼 수 있는 사람에게만 |
| 문서 삭제 | `DELETE /api/docs/:id` | 작성자. **팀 문서는 팀장·관리자도.** 파일·딸린 파일 행도 같이 삭제한다 |

**AI가 읽는 것은 스냅샷뿐이다.** 팀 문서를 올리거나 저장한 판(게시본)이 그 스냅샷이고, 개인 문서는 스냅샷이 없어 팀의 컨텍스트에 실리지 않는다.

바깥 도구(MCP 호스트 `POST /api/mcp`)의 문서 도구는 여섯이다 — `list_docs` · `search_docs` · `read_doc` · `create_doc` · `update_doc` · `publish_doc`.
`create_doc` · `update_doc` 은 **개인 문서만** 만들고 고치고, 팀 문서는 `publish_doc` 으로 올리고 고친다(올리는 순간 팀에 나간다).
같은 자리에 일 도구 넷이 있다 — `my_work`(이번 스프린트 · 내 이슈) · `start_work`(이슈·에픽 정하기 → 담당·스프린트·«진행 중») ·
`update_work`(완료 조건 · 코멘트) · `finish_work`(완료 조건 · 코멘트 · 다음 단계로). 화면이 부르는 REST 경로는 없다 — MCP 로만 닿는다.

---

## 10. 리포트 · 릴리스 · 실행 이력 · 캘린더

| 컨트롤 | 메서드 · 경로 | 비고 |
|---|---|---|
| 지표 | `GET /api/reports/:kind?sprintId=&epicId=&componentId=` | `kind`: burndown·throughput·cfd·control·epic·version·sprint. **하루는 그 날의 끝으로 센다** — 시작으로 세면 오늘 한 일이 오늘 칸에 안 잡힌다. `throughput` 의 «완료»는 상태 이력의 완료 시각 기준(만든 날 아님) |
| 꺾임 사건 | `GET /api/reports/events?on=` | 그날의 이슈 추가·상태 전이·예외 완료. **이슈의 생성 시각과 활동 이력에서 읽는다** — `AuditEvent` 에는 이슈 생명주기를 쓰는 코드가 없다. 전이 행은 `detail.from`·`detail.to` 와 완료에서 나온 이동인지(`detail.back`)를 함께 준다 |
| 회고 초안 | `POST /api/reports/retro-draft` | **사실만** · 근거 필수 |
| 릴리스 CRUD | `GET/POST/PATCH /api/releases` | |
| 이슈 담기·빼기 | `POST/DELETE /api/releases/:id/issues` | 이슈의 `fixVersion`과 **양방향** |
| 설명 초안 | `POST /api/releases/:id/notes-draft` | 완료 이슈 근거 |
| 실행 목록·상세 | `GET /api/runs` · `GET /api/runs/:id` | 스냅샷·스킬·입력·도구 호출·승인. `kind` 는 `epic_draft`·`split`·`subtask_split`·`issue_draft`·`issue_estimate`·`sprint_plan`·`session_turn`·`query_draft`·`skill_draft` |
| 산출물 «썼다» 표시 | `POST /api/runs/:runId/artifacts/:artifactId/accept` | `204`. 초안을 화면이 제 API 로 반영할 때(에픽 PATCH 등) 서버는 그 사실을 모른다 — 반영한 화면이 여기를 두드린다. 서버가 직접 만드는 것(후보 → 이슈 생성)은 그 자리에서 스스로 표시한다 |
| 전체 이력 | `GET /api/audit?from=&to=&actor=&action=` | **팀장 이상** |
| 캘린더 | `GET /api/calendar?from=&to=` | 팀 일정 + **이슈 기간 레이어**(기간 막대 · 종료일만이면 점) |
| 일정 CRUD | `POST/PATCH/DELETE /api/calendar/events` | |
| 일정 ↔ 이슈 연결 | `POST /api/calendar/events/:id/links` | 상호 표시 |
| 기간 변경 (막대 드래그·날짜 입력 공통) | `PATCH /api/issues/:id` `{ startsOn, dueOn }` | 활동 이력에 남음 · 시작>종료는 `422` |
| 그때의 스킬 | `GET /api/skills/:id/versions/:v` | 실행 당시 판 |
| 지표 내보내기 | `POST /api/reports/:kind/export` | CSV · 이미지 |

**기록에는 쓰기 API가 없다.** `PATCH`/`DELETE`가 존재하지 않는다 — 권한이 아니라 **경로 부재**(R-10).

---

## 11. 프로젝트 설정 · 조직 설정

| 탭 | 메서드 · 경로 | 게이트 |
|---|---|---|
| 일반 | `GET/PATCH /api/projects/:id` | |
| 새 프로젝트 | `POST /api/projects` `{ name, key }` | **기본 상태 3개 자동 생성** · 키 중복 `409` |
| 상태 | `GET/PUT /api/projects/:id/statuses` | 완료 범주 0개면 `422` · 이슈 남은 상태 삭제는 `moveTo` 필수 |
| 상태 저장 영향 | `POST /api/projects/:id/statuses/impact` | 저장 전 미리보기 |
| 워크플로 | `GET/PUT /api/projects/:id/workflow` | 전이·조건·검증·후처리 한 덩어리 |
| 워크플로 영향 | `POST /api/projects/:id/workflow/impact` | «이슈 12건의 상태가 바뀝니다» |
| 이슈 타입 | `GET/POST/PATCH /api/projects/:id/issue-types` | **레벨은 standard·subtask만** |
| 필드 | `GET/POST/PATCH/DELETE /api/projects/:id/fields` | 삭제 시 값 보존 경고 |
| 화면 배치 | `GET/PUT /api/projects/:id/screens/:typeId` | 필수 필드 숨김 `422` |
| 보드 | `GET/PUT /api/projects/:id/board-config` | |
| 권한 | `GET/PUT /api/projects/:id/permissions` | **면역 행위는 페이로드에 존재하지 않는다** |
| 알림 | `GET/PUT /api/projects/:id/notifications` | |
| 알림 › 채팅방으로 보내기 (R-145) | `GET/POST /api/projects/:id/messenger-channels` `{ provider, name, url, events[] }` | 팀장·관리자(403). `[{ id, provider, name, urlHint, events, enabled, lastOkAt, lastError }]` — **주소는 내려가지 않는다.** 루프백·링크 로컬·메타데이터 주소 `422` · 다섯 개 초과 `422` |
| 채팅방 고치기 · 해제 | `PATCH /api/messenger-channels/:id` `{ name?, url?, events?, enabled? }` · `DELETE …` | 감사 `messenger.updated`(`changed`) · `messenger.disconnected` — 주소는 싣지 않는다 |
| 시험 메시지 보내기 | `POST /api/messenger-channels/:id/test` | `{ ok, message }` — api 가 그 자리에서 보내 본다. 못 보내도 200 이고 사유가 온다 |
| 자동화 | `GET/POST/PATCH /api/projects/:id/rules` | 초안은 `enabled:false` 강제 |
| 자동화 시험 | `POST /api/rules/:id/dry-run` | 영향만 반환 |
| 자동화 이력 | `GET /api/rules/:id/executions` | |
| 컴포넌트 | `GET/POST/PATCH/DELETE /api/projects/:id/components` | |
| 조직 — 공통 스킬 | `GET /api/skills?scope=team` · `POST /api/skills/:id/publish` | **관리자만** |
| 오류 추적 (R-146) | `GET/POST /api/projects/:id/error-sources` `{ provider, name, minLevel, secret? }` | **팀장·관리자만.** `sentry` 는 `secret`(Client Secret) 필수 — 되돌려주지 않는다. `generic` 은 Waggle 이 만든 `hookSecret` 을 **한 번** 돌려준다. 세 개 초과 `422` |
| 오류 추적 — 고치기 · 해제 | `PATCH /api/error-sources/:id` `{ name?, minLevel?, enabled? }` · `DELETE …` | 해제해도 이미 만든 이슈는 남는다 |
| 오류 추적 — 비밀 값 | `POST /api/error-sources/:id/hook-secret` `{ secret? }` | `sentry` 는 새 `secret` 필수(`422`), `generic` 은 새 값을 만들어 한 번 돌려준다 |
| 코드 저장소 (R-134) | `GET/POST /api/projects/:id/repos` · `PATCH/DELETE /api/repos/:id` | **팀장·관리자만**. 연결 전에 저장소에 닿는지 확인 — 못 닿으면 `422` + 사유. 응답에 토큰이 없다. `hookSecret` 은 만든 응답에만 |
| 코드 저장소 — 쓰기 토큰 (R-148) | `PATCH /api/repos/:id` `{ writeToken }` · `GET /api/delegation` | 넣기 전에 닿는지와 가지를 올릴 수 있는지 본다 — 아니면 `422` + 사유. `null` 이면 지운다. 응답에는 `canWrite` 만 있다(토큰은 다시 내려가지 않는다). `GET /api/delegation` 은 `{ enabled }` — 서버에 작업 공간이 켜져 있는가 |
| 코드 저장소 — 옮길 상태 (R-136) | `PATCH /api/repos/:id` `{ onOpen, onMerge }` | `{ kind: 'auto' \| 'off' \| 'status', statusId }` — 고른 상태가 이 프로젝트 것이 아니면 `422` |
| 코드 저장소 — 확인 · 맞추기 (R-137) | `POST /api/repos/:id/probe` · `POST /api/repos/:id/sync` | 맞추기는 잡 큐(`repo.sync`)에 넣고 돌아온다 — 결과는 목록의 `syncState` · `syncedAt` · `lastError` |
| 코드 저장소 — 웹훅 비밀 값 (R-134) | `POST /api/repos/:id/hook-secret` | 새 값을 **한 번** 돌려준다 |

**없는 API** — 팀 생성·AI 엔드포인트·모델 선택·계정 발급·역할 변경. 서버 구축 시점에 정해진다.

---

## 12. 실시간 이벤트

`GET /api/stream` (SSE) — 사용자당 1개. envelope `{ v, type, payload }`.

| type | 언제 | 화면 반응 |
|---|---|---|
| `run.progress` | 턴·실행 진행 | 세션 스트리밍 · 상단 «실행 N» |
| `run.done` / `run.failed` | 종료 | 홈 대기 · 발생원 화면 |
| `approval.created` | 승인 요청 발생 | 홈 상단 고정 · 상단 «대기 N» |
| `approval.resolved` | 처리됨 | 목록에서 내림 |
| `issue.changed` | 이슈 변경 | 보드·목록·상세 갱신 |
| ~~`doc.approved`~~ | ~~스냅샷 발행~~ | 2026-11-10 — 문서 승인이 없어졌다. 서버는 이 이름을 내보내지 않고, 게시본 발행을 알리는 이벤트는 아직 없다 |
| `sprint.changed` | 시작·닫힘 | 보드·홈·캘린더 |
| `ai.availability` | AI 연결 상태 | 배너 표시·자동 소멸 |

---

## 13. 대응 게이트 — 착수 전 확인

| 확인 | 상태 |
|---|---|
| 와이어프레임 81장의 모든 컨트롤이 대응 행을 갖는가 | [API-REVIEW.md](../04-spec/API-REVIEW.md) |
| 대응 화면이 없는 API가 있는가 | 같은 문서 §2 |
| 오류 코드가 화면 문구와 1:1인가 | §0 표로 확정 |
| 면역 행위가 API 페이로드에서 표현 불가능한가 | §11 권한 API — 면역 행위는 요청 스키마에 **존재하지 않는다** |
| 기록 쓰기 API가 존재하지 않는가 | §10 확정 — `PATCH`/`DELETE` 미정의 |
