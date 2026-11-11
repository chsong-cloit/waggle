# 프로세스 지도 — 코드 추적 관찰 모음

기준: 작업 트리(브랜치 `feat/mcp-shared-browser-skill-package`, 미커밋 변경 포함), 2026-10-12.
읽기 전용 추적 결과다. [확정]은 코드에서 직접 확인, [추측]은 런타임 미검증.
경로 약칭: `M/` = `apps/server/src/modules/`.

## 01 시스템 구성
- [확정] pg-boss 는 package.json 에만 있고 import 0건, `JobsModule` 은 빈 `@Module({})` — `M/jobs/jobs.module.ts:8`
- [확정] worker 는 AppModule 전체를 올리고 60초 setInterval 로 대기만 — `apps/server/src/entry/worker.ts:19-35`
- [확정] LLM 호출 대부분이 api 안 `void runTurn` / 요청 안 await — `M/code-session/code-session.service.ts:566`, `M/session/doc-session.service.ts:234` (A-2 어긋남)
- [확정] 빈 모듈 8개(run·safety·agent·jobs·grant·verify·convention·code-index), 아무도 import 안 함
- [확정] BrokerHub 큐·대기자가 api 메모리 — `M/broker/broker.hub.ts:18-21,78-81`
- [확정] `.env.example:64` SANDBOX_URL=:8080, 실제 sandbox 는 :8100 — `sandbox/server.mjs:30`
- [확정] SESSION_SECRET 은 서명이 아니라 암호화 키 파생 — 바꾸면 저장된 LLM 키·MCP 헤더 복호화 불가 — `apps/server/src/secret-box.ts:19`
- [확정] 웹 SPA 운영 서빙 주체가 compose 에 없음
- [확정] 데스크톱 `waggle:begin-auth` 루프백 리스너는 preload 에 노출 안 된 죽은 코드 — `apps/desktop/src/main/index.ts:374-424`
- [확정] AGENTS.md 의 「worker = 잡 워커(pg-boss)」, 「safety 는 @Global」, `RunService.start()`, `general-session.service.ts` 는 코드에 없음

## 02 인증·권한
- [확정] 서버가 역할을 강제하지 않는 라우트: 프로젝트 생성/수정, `PUT …/workflow`, `PUT …/statuses`, 스프린트 생성/시작/종료, 권한 스킴 저장, 규칙 CRUD — `M/work/project.controller.ts:21-77`, `M/work/issue.controller.ts:311-328`, `M/automation/operation.controller.ts:15-50`
- [확정] PermissionScheme 은 `/me` 표시용 투영뿐, 행위 단위 평가 없음 (A-13.1 미구현) — `M/auth/auth.service.ts:202-217`
- [확정] grants 모양 3가지(밑줄형 action→roles / 점형 role→actions) 혼재 — `M/automation/operation.service.ts:24-28`, `M/work/project.service.ts:127-140`
- [확정] 로그인 시도 제한·잠금 없음, 비활성 계정은 비번 확인 전 403 → 계정 존재 노출 — `auth.service.ts:63-75`
- [확정] 만료된 auth_session 행을 지우는 코드 없음
- [확정] UI 전역 401 처리 없음 — `packages/ui/src/lib/api.ts:76-79`
- [확정] 프로젝트 멤버십 개념 없음, 「현재 프로젝트」= 가장 먼저 만든 것 — `M/work/current-project.ts:15-21`
- [확정] 감사(audit_event) 기록처는 4곳뿐: 문서 반려, MCP host 쓰기, coding.safety_override 2곳

## 03 실시간 알림(SSE)
- [확정] 첫 접속·새로고침은 cursor null → 그 사용자 outbox 전체를 처음부터 재생 — `M/inbox/sse.service.ts:47-62`
- [확정] sse_outbox 를 지우는 코드 없음 → 무한 증가
- [확정] `sprint` 이벤트는 보드·백로그가 구독하지만 발행처 없음 — `packages/ui/src/screens/board.tsx:141`
- [확정] 연결 뒤 세션 만료·비활성화돼도 계속 전송, 401 이면 재시도만 반복 — `packages/ui/src/lib/stream.ts:94,122-128`
- [확정] broadcast 는 실패를 삼키고, inbox·mention emit 은 500 으로 올림 → DB 쓰기 뒤 500 — `doc.service.ts:235,261-274`
- [확정] 폴링 setInterval 겹침 방지 없음 [추측: 중복 전송]
- [추측] raw writeHead 라 @fastify/cors 헤더가 빠져 패키징 데스크톱에서 스트림만 CORS 실패 가능
- [확정] 코딩 세션 진행은 SSE 가 아니라 UI 폴링(700ms~4s)

## 04 이슈 생성
- [확정] 부모 없는 subtask 생성 가능: canBeChildOf 는 epicId 있을 때만 — `M/work/issue.service.ts:47-56`
- [확정] clone 은 parentId 미복사, remove detach 는 level 유지 → 고아 subtask — `issue.service.ts:481-500,541-546`
- [확정] epicId 직접 쓰기 5곳(patch·bulk·자동화 set_field·EpicAi.bulkCreate·SprintAi.commit), 에픽 존재/level 검증 없음
- [확정] 키 발급 코드 5벌 복제, issue.created 발화는 6경로 중 1곳
- [확정] 낙관적 잠금이 CAS 아님(읽고 비교 후 update where id) — `issue.service.ts:374-384`
- [확정] 프로젝트 생성 ~10번 쓰기 비트랜잭션 → 반쪽이면 영구 409, 동시 같은 키는 P2002→500 — `M/work/project.service.ts:61-154`
- [확정] work·automation·calendar 컨트롤러는 body 를 any 로 받음(ZodPipe 없음)

## 05 상태 전이
- [확정] override.reason 만 있으면 role 조건·검증기 전부 건너뜀, 대상 상태의 프로젝트 소속도 미확인 — `M/work/transition.service.ts:108-117,141-144`
- [확정] 상태 저장(PUT /statuses)이 status.deleteMany → Transition FK CASCADE 로 전이 전멸, 사라진 상태의 이슈는 고아 statusId — `M/work/status.service.ts:58`, `schema.prisma:165-166,255`
- [확정] WorkflowService.put 은 deleteMany + 순차 create 비트랜잭션 — `M/work/workflow.service.ts:57-93`
- [확정] 트랜잭션 구간 모든 예외를 「후처리 실패 422」로 포장 — `transition.service.ts:223-230`
- [확정] AI statusChoices 는 role 없이 조회 → member 기준 — `M/code-session/agent.service.ts:2743`
- [확정] issue_transition 산출물은 prisma 직접 생성 → Provenance 없음(A-12 우회) — `agent.service.ts:1735-1744`
- [확정] 확정 시 status Activity 두 줄 — `code-session.service.ts:1234-1240`
- [확정] contracts 후처리 4종 중 set_done_at 만 실행, 나머지 무시 — `transition.service.ts:450-458`
- [확정] WorkflowService.evaluateConditions/Validators 는 호출처 없는 죽은 코드

## 06 스프린트·보드·캘린더
- [추측] 닫는 스프린트 자신을 이월 대상으로 고를 수 있음(usable = closed 아님뿐) — `M/work/sprint.service.ts:177-180`
- [확정] start/close 상태 가드 없음, 단일 active 는 조회 후 갱신 — `sprint.service.ts:85-104`
- [확정] 보드 filters JSON 이 Prisma where 에 그대로 펼쳐짐(projectId 등 덮어쓰기) — `issue.controller.ts:332`, `sprint.service.ts:240`
- [확정] sprintId 비면 프로젝트 전체 이슈 — `sprint.service.ts:238`
- [확정] 이월은 Activity 없음
- [확정] 캘린더 스프린트 이벤트는 저장이 아닌 조회 시 합성, M365 어댑터 없음 — `M/calendar/calendar.service.ts:31-65`
- [확정] 합성 id 로 PATCH/DELETE 하면 500, 구간을 덮는 이벤트 누락 — `calendar.service.ts:17-28,91,96`

## 07 자동화
- [확정] 루프 차단은 도달 불가 코드(액션이 fire 하는 서비스를 안 부름) — `M/automation/rule-runner.service.ts:58,68-74`
- [확정] 미지원 액션 kind 는 ok + 「건너뜀」 문자열로 기록 — `rule-runner.service.ts:158`
- [확정] dry-run 은 trigger.filter 만 계산, 실제 실행은 condition 평가 — `operation.service.ts:131` vs `rule-runner.service.ts:81`
- [확정] set_field 값 검증 없음, 액션 여럿 일부 적용 후 실패 가능
- [확정] 공유 필드를 사람 클릭 없이 씀, AuditEvent 없이 Activity 만 (스키마 주석과 어긋남) — `schema.prisma:386-387`
- [확정] 규칙 CRUD 역할 검사 없음, updateRule/removeRule 은 projectId 무시
- [확정] comment 액션 authorId 빈 문자열 — `rule-runner.service.ts:185`

## 08 에픽·이슈 AI
- [확정] AI 호출이 HTTP 요청 안에서 동기 실행
- [확정] 이슈 split · 스프린트 plan · 에픽 draft 는 LLM 실패를 빈 후보로 삼키고 Run done — `M/work/issue-ai.service.ts:137-149`, `sprint-ai.service.ts:130-151`, `epic-ai.service.ts:233`
- [확정] accept 는 클라이언트 주장: runId 소속·주체 미검증, UI 는 실패를 숨김 — `M/llm/run.service.ts:230-237`, `packages/ui/src/screens/epics.tsx:708`
- [확정] GET /api/runs/:runId · /api/grounds/:id 소유자 검사 없음 — `M/work/epic-ai.controller.ts:114-122`
- [확정] bulkCreate 가 IssueService 우회(에픽 level·Activity·fire 없음) — `epic-ai.service.ts:453-485`
- [확정] undo 는 10초 인메모리 Map, 토큰 소유자 미검증
- [확정] 구형 issue draft 근거 = 실은 것 전부(인용 아님), `new RunService(prisma)` DI 우회 — `issue.service.ts:799,844-853`
- [확정] AI 유래 표시가 이슈에 남지 않음(actorKind human)

## 09 문서 생명주기
- [확정] 상태 personal·review·team(문자열, CHECK 없음) + 보조축 승인본 유무·수정본 유무 — `schema.prisma:599`
- [확정] review 철회 경로 없음, promote 뒤 알림 실패 시 review 고착 — `M/knowledge/doc.service.ts:226,233,249-274`
- [확정] PATCH 는 personal 이 아니면 누구나 수정 가능, review 중에도 — `doc.service.ts:176-190`
- [확정] discardRevision 은 권한 검사 없음 — `doc.service.ts:634-652`
- [확정] 자기 문서 자기 승인 차단 없음 — `doc.service.ts:297-305`
- [확정] 삭제는 물리 삭제 + 스냅샷·절 cascade → 과거 근거 칩 gone, 첨부는 고아 — `doc.service.ts:193-202`
- [확정] 보관(archived) 상태 없음, UI 에 삭제 호출처 없음

## 10 문서 승인 · 요약(DocDigest)
- [확정] approve 비트랜잭션(스냅샷 → 절 N → schedule → doc update) — `doc.service.ts:309-346`
- [확정] 상태 확인과 쓰기 사이 잠금 없음 → 동시 승인 시 스냅샷 2개
- [확정] 승인은 클릭 시점 doc.body 를 스냅샷 → 팀장이 본 본문과 다를 수 있음(TOCTOU)
- [확정] 「최신 승인본」 정의 두 벌: approvedAt desc vs currentSnapshotId
- [확정] 웹 경로 승인·승격·삭제에 audit_event 없음, 반려 감사는 마지막 비트랜잭션 — `doc.service.ts:393`
- [확정] 요약 선점 후 프로세스가 죽으면 pending 영구 고착(백필은 null 만) — `M/knowledge/doc-digest.service.ts:159`
- [확정] 모델 실패 시 plain 으로 ready — redigest 가 좋은 요약을 덮어쓸 수 있음, 권한 검사 없음 — `doc-digest.service.ts:99,113-116`, `doc.controller.ts:30`
- [확정] schedule 이 doc.update 앞 → 고아 스냅샷 색인 — `doc.service.ts:336<339`
- [확정] 스냅샷 불변은 관례뿐(DB 제약 없음, 색인이 같은 행 UPDATE)

## 11 AI 에 문서 싣기
- [확정] 렌더 단계에서 절당 1,200자로 조용히 자름 — 「고정=절 전부」「펼치기 16,000자」가 실제와 다름 — `M/llm/grounding.ts:254`
- [확정] epic draft 근거 0이면 선별 기록 없이 반환, split 0건도 recordStep 없음 — `epic-ai.service.ts:125-135,277-288`
- [확정] 코딩 세션 contextItem take:80 orderBy 없음 → 고정 문서 유실 가능 — `agent.service.ts:2549-2552`
- [확정] 코딩 세션에 개인 문서 초안 본문·search_docs 초안 스니펫 실림(A-8) — `code-session.service.ts:1857-1865`, `M/knowledge/doc-search.ts:118`
- [확정] DOC_EXPAND_MAX=0 이어도 1건 펼쳐짐 — `M/llm/doc-context.ts:386-388`
- [확정] 근거 의미 두 벌: 문서 세션 = 실은 것 전부, 에픽/이슈 = 인용한 것
- [추측] 매 호출이 범위 안 모든 승인본 절 본문을 읽음 — `M/llm/doc-selector.ts:43-56`

## 12 통합 검색
- [확정] 에픽·이슈 검색에 권한 범위 필터 없음 — `M/search/search.service.ts:36-50`
- [확정] 순위 없음(orderBy 없음), cursor 무시, nextCursor 항상 null
- [확정] q 없으면 500, q='' 이면 전부 매치 + 이력 저장 — `search.service.ts:21`
- [확정] 이력 쓰기 실패가 검색 전체를 실패시킴, 중복 저장
- [확정] 이슈 키 redirect 는 이력 미저장
- [추측] 스냅샷 500건 선취가 옛 버전 스냅샷에 소비돼 문서 누락 — `doc-search.ts:64-74`

## 13 첨부 요약
- [확정] 첨부 GET/DELETE/digest 에 소유·범위 검사 없음 → 문서 세션 데이터(A-10) 우회 — `M/work/issue.controller.ts:193-207`, `M/attachment/attachment.controller.ts:25`
- [추측] 클라이언트 mimeType 그대로 inline 서빙 → text/html·svg 스크립트 실행 — `issue.controller.ts:204-205`
- [추측] Fastify bodyLimit 미설정 → 기본 1MiB 면 base64 10MB 상한에 도달 전 413 — `apps/server/src/entry/api.ts:19-26`
- [확정] pending 복구 없음(재시작 시 영구 「읽는 중」)
- [확정] guessMime 두 벌, 세션 업로드 기본 text/plain 이라 xlsx 가 text 로 분류
- [확정] 문서 첨부 업로드에 작성자·상태 검사 없음 → 승인 경로 밖에서 AI 맥락 주입 — `doc.service.ts:591-619`
- [확정] 문서 삭제 시 첨부 정리 없음, 파일 put/release 경쟁 구간
- [확정] 요약·추출은 Run 이력 없음

## 14 문서 세션 한 턴
- [확정] 적재가 3종이 아님(요청·문서 절·요약줄·이슈·첨부·앞 대화·그림), 개인 메모는 안 실음 (A-9)
- [확정] 이슈 고정은 에픽 범위 미검증 — `doc-session.service.ts:494-497,541-553`
- [확정] 근거 = 실은 절 전부라 A-12 가드가 절대 안 걸림 — `doc-session.service.ts:370`
- [확정] seq=count+1 동시 요청 → P2002 → 500, 같은 세션 동시 실행 가드 없음
- [확정] 취소가 진행 중 runTurn 을 못 멈추고 done 으로 덮음 — `doc-session.service.ts:104-120,372-373`
- [확정] 전개된 스킬 본문이 다음 턴에 사라짐 — `doc-session.service.ts:577-583`
- [확정] lastVisionNote 싱글턴 필드 경쟁 — `run.service.ts:301,312`
- [확정] POST /runs/:id/sandbox 소유자 검사 없음 — `run.service.ts:415-451`

## 15 실행 상태
- [확정] Run 상태는 running·done·failed 만 사용, queued·awaiting·cancelled 미사용 — 취소는 failed+terminalReason
- [확정] 재개·잔존 정리 없음 → 재시작 후 running 영구
- [확정] cancelled 뒤 done 으로 덮어쓰기 허용(where id 만)
- [확정] POST /runs/:id/answer 는 queued 단계 필요 → 정상 흐름 도달 불가
- [확정] Run.skillVersionId 아무도 안 씀
- [확정] 코딩 루프 상한(반복·150회)에서 멈춰도 턴 done
- [확정] Approval·RunAttempt·LlmUsage 모델은 코드에서 0회 사용

## 16 코딩 세션 에이전트 루프
- [확정] 취소가 루프를 못 멈춤 → 취소 뒤에도 자동 쓰기·명령·브라우저 계속, 끝에 done — `code-session.service.ts:938-951`, `agent.service.ts:1074-1079`
- [확정] 재시작 후 running 턴 고아 → 새 입력은 steer 큐에만 쌓임 — `code-session.service.ts:506-523`
- [확정] 승인은 대기가 아닌 후속 호출 — 결과가 다음 턴 history 에 안 들어감 — `agent.service.ts:2096-2135`
- [확정] 실패한 턴의 messages 저장 안 됨
- [확정] MAX_HOPS 자연 소진 시 아무 기록 없이 종료, break 시 tool 응답 없는 tool_calls 저장 [추측: 다음 턴 400]
- [확정] 도구 인자 JSON 파싱 실패 → {} 로 실행 — `agent.service.ts:983`
- [확정] LLM 타임아웃 60초가 스트림 본문까지 덮음
- [확정] 인덱스·repo-map 엔드포인트 소유자 검사 없음(A-10) — `code-session.controller.ts:93-96,138-162`
- [확정] 스크린샷 base64 가 messages 에 저장

## 17 도구 승인 게이트
- [확정] Browser(…)·run_verify 의 ask 규칙 무효, deny 만 동작 — `agent.service.ts:1640-1654`
- [확정] Read 규칙 주어는 args.path 뿐 → paths·queries·read_image·probe 우회 — `M/code-session/permissions.ts:155`
- [확정] 규칙 파일 읽기 실패 = fail-open — `agent.service.ts:2372-2380`
- [확정] 경로 정규화 없음, 박힌 보호 경로 ^ 앵커 → `src/../.git` 우회 — `permissions.ts:50-53`
- [확정] run_verify 화이트리스트가 find -delete·eslint --fix 등 통과 — `M/code-session/verify.ts:24-33`
- [확정] 팀 훅(.waggle/hooks.json) 명령은 승인 없이 사용자 PC 에서 실행, 훅 실패 = 통과
- [확정] MCP 도구는 PreToolUse 훅·decide 를 안 거침
- [확정] applyEdit·approveCommand·approveMcpCall·approveProcess 에 accepted·runId 소속 검사 없음 → 더블클릭 이중 실행 — `code-session.service.ts:1263,1319,1355,862`
- [확정] 계획 모드는 도구 목록 필터일 뿐 실행 시 검사 없음
- [확정] 파일 쓰기·명령 실행·계획 승인에 audit_event 없음

## 18 브로커 왕복
- [확정] at-most-once: poll 이 splice 로 빼고 확인 없음 — `broker.hub.ts:140`
- [확정] 앱이 모르는 op 가 오면 safeParse 가 배치 전체 거부 → 백오프 — `apps/desktop/src/main/broker-agent.ts:671`
- [확정] 서버 타임아웃 후에도 큐에 남아 앱이 나중에 실행(cancel op 없음) — `broker.hub.ts:252-255`
- [확정] 보고 실패 = 서버만 실패 처리, 로컬 부작용은 남음(A-14 부분) — `code-session.service.ts:1293-1302`
- [확정] 승인 폴더 문자열을 main 이 검증 안 함 — `apps/desktop/src/main/index.ts:469-476`
- [확정] heavy 레인 2칸에 exec·search·훅·git·run_verify 몰림 → 줄에서 150초 소진
- [확정] 401 이면 폴 루프 영구 정지, live 프로세스·MCP 미정리
- [추측] 같은 사용자 앱 두 대 → 한 큐 경쟁, hello 가 폴더 목록 덮음
- [확정] hub.call 은 오프라인이면 동기 throw → .catch 무력 — `broker.hub.ts:229`

## 19 공유 브라우저
- [확정] CDP 미사용·루프백 자동·쿠키 값/eval 별도 게이트는 지켜짐
- [확정] deny 무늬가 정규화 전 원문에 걸림 → 스킴 없는 주소로 우회 — `permissions.ts:150`
- [확정] 콘솔·네트워크·사람 조작 로그가 오리진별로 안 갈리고 안 지워짐 → 비승인 사이트 기록이 AI 에 — `apps/desktop/src/main/browser-view.ts:99-101,732-768`
- [확정] 이동 이후 경계 검사 없음(will-navigate 없음), window.open 도 같은 뷰로 — `browser-view.ts:309-312`
- [추측] 승인된 외부 페이지가 localhost 로 리다이렉트하면 자동 허용 → 루프백 서비스로 프롬프트 주입
- [확정] 「AI에 넘기기」는 클릭 순간의 URL 오리진으로 확정 — `browser-view.ts:459-472`
- [확정] needs 는 대기가 아니라 failed 스텝 — 서버는 스위치 변화를 모름, UI 문구 「이어서 합니다」와 다름
- [확정] 값·스크립트 스위치 하나가 쿠키 값과 eval 을 함께 엶
- [확정] navigate 시간 상한 없음, BROWSER_ACTION_TIMEOUT_MS 는 사실상 미사용
- [추측] 새 페이지 로드 직후 actingUntil=0 → AI 이동이 사람 것으로 기록

## 20 MCP 등록
- [확정] SSRF 방어 없음: 개인 등록은 역할 검사 없이 임의 URL — `contracts/src/mcp.ts:42,64`
- [확정] URL 만 바꾸면 저장된 Authorization 헤더가 새 주소로 전송 — `M/mcp/mcp-server.service.ts:109-117`
- [확정] update 는 MCP_SERVERS 이름 충돌 검사 없음 → 배포 관리 서버 가로채기 — `mcp-server.service.ts:104-106,169-170`
- [확정] Patch url 스킴 검사 없음, 비밀 삭제 경로 없음
- [확정] 복호화 실패 → {} 로 조용히 진행(인증 헤더 없이 호출)
- [확정] MCP_SERVERS autoApprove 기본 true, 파싱 실패는 조용히 [] — `mcp-server.service.ts:309-313`
- [확정] probe 는 저장 후에만 가능

## 21 MCP 도구 호출
- [확정] 승인 결과가 모델로 돌아가는 경로 없음 — `code-session.service.ts:1389-1396`
- [확정] MCP 카드에 거절 경로 없음(실행 버튼만) → 영구 대기
- [확정] approveMcpCall 이 artifact 를 turn 에 묶지 않고 중복 실행 미차단 — `code-session.service.ts:1355`
- [확정] 감사 기록 없음(자동·승인 모두)
- [확정] readOnlyHint 는 서버 자기 선언, autoApprove 는 서버 단위 — `M/mcp/mcp.client.ts:186,196`
- [확정] load 캐시가 실패 결과를 고정, forget 호출처 없음 → 무한 증가·설정 변경 미반영 — `mcp.client.ts:171-176,208`
- [확정] 로드 실패는 Logger.warn 뿐, 세션에 안 보임
- [확정] result.isError 를 성공으로 처리 — `mcp.client.ts:224-228`
- [확정] stdio signature 가 env 키만 봄 → 토큰 교체가 최대 ~11분 반영 안 됨 — `apps/desktop/src/main/mcp-stdio.ts:52`
- [확정] 데스크톱은 서버가 준 command 를 대조 없이 spawn — `broker-agent.ts:392-407`
- [추측] child.stdin error 핸들러 없음 → EPIPE 로 main 크래시

## 22 MCP host
- [확정] 해시 저장·폐기 후 행 유지·read 토큰 쓰기 도구 제외·승인 도구 없음은 지켜짐
- [확정] update_doc 으로 남의 team/review 문서 draft 본문 교체 가능 + 승인 TOCTOU — `doc.service.ts:176-190,308-313`
- [확정] 「범위 규칙 한 벌」은 사실과 다름: list·mine·visibleDocWhere 세 식
- [확정] 감사가 쓰기 뒤 비트랜잭션 → 기록 실패 시 AI 가 재시도해 create_doc 중복 — `M/mcp-host/docs-mcp.service.ts:131-132`
- [확정] 읽기 도구는 감사 없음, 토큰 만료 없음
- [확정] Origin 검사는 hostname 만 비교

## 23 스킬 가져오기·시드·전개
- [확정] 공개 스킬은 소유자가 새 판을 올리면 재승인 없이 전원에게 반영 — `M/skill/skill.service.ts:130-154`
- [확정] 머리말 origin 이 출처보다 우선 → 「Waggle」 그룹으로 위장 가능 — `skill.service.ts:320`
- [확정] Skill 이름 유일 제약 없음, 가져오기 락 없음
- [확정] create·update·versions 컨트롤러 Zod 없음 → steps 비배열이면 validate 500
- [확정] 가져오기 부분 반영(스킬마다 별도 트랜잭션)
- [확정] 시드 루프에 스킬 단위 try/catch 없음 → 한 장 실패로 나머지 미적재, 256000자 초과 파일 무음 제외 — `M/skill/seed-skill.service.ts:89-97,208`
- [확정] 시드에서 지운 스킬은 DB 에 남음, 시드 행은 admin 도 unpublish 만
- [확정] 「필요한 값 묻기」는 서버 단계가 아니라 프롬프트 문장
- [확정] 단계 0개면 validate valid, check 는 기계 검증 없음
- [확정] draftFromArtifacts 가 artifactIds 소유 미검사, join('\\n') 리터럴 — `skill.service.ts:397-409`
- [확정] publish·import 감사 없음
