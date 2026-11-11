# 실행 이력 (`trace`) — 추가분

> 이 화면의 배치·문구 원본은 시안(`design-system/screens/trace/`)과 지금 `trace.tsx` 의 화면 문자열이다.
> 이 문서는 **그 위에 더하는 것만** 적는다(2026-10-20, 사용자 확정 「이름표를 기획서에 먼저 적고 반영」).

## 0. 한 줄

감사 기록 표의 «행위» 칸이 기록 이름(`coding.edit_applied`)이 아니라 사람이 읽는 이름표로 보인다.

## 1. 왜

감사 기록이 공유 상태를 바꾸는 행위 전부로 넓어지면서(T-3X) 행위가 50종을 넘었는데, 화면의 이름표는
여섯 개뿐이었다. 나머지는 기록 이름이 그대로 떠서 팀장이 «누가 무엇을 했나» 를 읽지 못한다.
`doc.promoted` 는 아무도 적지 않는 이름이라 뺀다(승인은 `doc.approved`).

## 6. 데이터

- 행위 이름 집합의 출처는 contracts `AUDIT_ACTION_TARGET` 하나다. 이름표 표는 화면에 두고(문구는 화면 몫),
  **집합에 있는데 이름표가 없는 행위가 없도록** 타입으로 묶는다(`Record<AuditAction, string>`) — 새 행위가
  생기면 이 표에 이름표를 먼저 적어야 화면이 빌드된다.
- 누가 했는지는 지금처럼 주체 칸이 말한다(사람 이름 · «AI» · «자동화»). 이름표에 주체를 넣지 않는다 —
  같은 «파일 편집 반영» 을 사람이 눌렀는지 AI 가 자동 승인으로 했는지는 주체 칸이 가른다.

### 6-2. 실행 상세 · 거르개 (2026-10-24 추가 — 화면 자동 시험이 잡은 결함)

- **«승인 당시 원문»** 의 응답 모양은 contracts `RunArtifactGrounds`(`packages/contracts/src/run.ts`) 하나다 —
  `GET /api/runs/:id/grounds/:artifactId` 가 근거마다 `then`(그 실행이 읽은 승인본의 그 절) · `now`(그 문서의
  **지금 승인본**에서 같은 제목의 절) · `nowMissing`(`doc` | `section`)을 준다. 판마다 `approvedAt` 이 같이 온다.
  예전에는 화면이 `{ then, now }` 를, 서버가 `{ grounds: [{ body }] }` 를 보고 있어 두 칸이 늘 비어 있었다.
  - 대조할 수 있는 근거는 승인본을 읽은 것(`doc_section` · `doc_summary`)뿐이다 — 버튼도 그 근거에만 선다.
  - 지금 판의 절은 **제목**으로 찾는다(같은 제목이 여럿이면 같은 앵커). 앵커는 승인본 안의 순서라 앞에 절이
    하나 끼면 다른 절을 가리킨다. 같은 제목의 절이 없으면 «없음» 이다 — 비슷한 자리의 다른 절을 대신 보이지 않는다.
  - 범위·권한은 실행 상세와 같다(`runFor … 'see'` — 남의 세션 실행은 없는 것이다, A-10). «지금» 은 팀에 나온
    승인본(`PUBLISHED_DOC_WHERE`)만 본다.
  - 2026-11-10 — 문서 승인이 없어졌다. 이 절과 §7-2 의 «승인본» 은 이제 **게시본**(팀 문서를 올리거나 저장한 판)이고
    `approvedAt` 은 그 판을 저장한 때다. 응답 모양과 화면 문구(«승인 당시 원문» · «{시각} 승인본» 등)는 바뀌지 않았다.
- **실행 목록 줄**은 `originTitle`(에픽 제목 · 이슈 키 · 스프린트 이름 · 세션 제목)을 함께 받는다. 지금 이름이다.
  대상이 없어졌거나 이름이 비었으면 `null` — 화면은 종류만 적는다.
- **끝난 까닭**(`run.terminalReason`)은 기록 이름이면 사람 말로 옮긴다 — 표는 contracts `RUN_REASON_LABEL`
  (세션 화면도 같은 표를 쓸 수 있게). 표에 없는 값은 원문 그대로 둔다(이미 사람 말이거나 새 이름이다).
- **거르개 질의** — AI 실행은 `GET /api/runs?actorId=&kind=&from=`, 전체 기록은 `GET /api/audit?actor=&action=&from=`.
  «기간» 은 오늘부터 거슬러 세므로 끝(`to`)은 보내지 않는다. 날짜로 읽히지 않는 `from`·`to` 는 400(`validation_failed`).
- 산출물은 **만든 순서**(`createdAt`, 같으면 id)로, 근거는 id 순으로 온다(`RunService.getRun`).

## 7. 마이크로카피 — 감사 행위 이름표 전수

| 행위 | 이름표 |
|---|---|
| `doc.created` | 문서 만듦 |
| `doc.updated` | 문서 고침 |
| `doc.published` | 팀 문서로 올림 |
| `doc.unpublished` | 개인 문서로 돌림 |
| `doc.review_requested` | 검토 요청 |
| `doc.review_withdrawn` | 검토 요청 취소 |
| `doc.approved` | 문서 승인 |
| `doc.rejected` | 문서 반려 — 사유 있음 |
| `doc.deleted` | 문서 지움 |
| `doc.revision_discarded` | 수정본 버림 |
| `skill.published` | 스킬 배포 |
| `skill.unpublished` | 스킬 배포 내림 |
| `skill.imported` | 스킬 가져옴 |
| `skill.version_added` | 스킬 새 판 |
| `skill.deleted` | 스킬 지움 |
| `mcp_server.created` | MCP 서버 등록 |
| `mcp_server.updated` | MCP 서버 고침 |
| `mcp_server.deleted` | MCP 서버 지움 |
| `account.created` | 팀원 추가 |
| `account.updated` | 팀원 정보 바꿈 |
| `account.invited` | 초대 다시 만듦 |
| `account.invite_accepted` | 초대 수락 |
| `account.password_changed` | 비밀번호 바꿈 |
| `access_token.created` | 접근 토큰 만듦 |
| `access_token.revoked` | 접근 토큰 끊음 |
| `permission_scheme.saved` | 권한 스킴 저장 |
| `notification_scheme.saved` | 알림 스킴 저장 |
| `rule.created` | 자동화 규칙 만듦 |
| `rule.updated` | 자동화 규칙 고침 |
| `rule.deleted` | 자동화 규칙 지움 |
| `rule.applied` | 자동화 규칙 적용 |
| `project.created` | 프로젝트 만듦 |
| `project.updated` | 프로젝트 설정 바꿈 |
| `statuses.saved` | 상태 저장 |
| `workflow.saved` | 워크플로 저장 |
| `sandbox.requested` | 격리 실행 |
| `coding.safety_override` | 안전 차단 통과 |
| `coding.edit_applied` | 파일 편집 반영 |
| `coding.command_approved` | 명령 실행 |
| `coding.command_declined` | 명령 건너뜀 |
| `coding.edit_declined` | 파일 편집 건너뜀 |
| `coding.mcp_call_approved` | MCP 도구 호출 |
| `coding.mcp_call_declined` | MCP 도구 호출 건너뜀 |
| `coding.mcp_call_auto_approved` | MCP 도구 자동 호출 |
| `coding.bypass_changed` | 권한 무시 모드 바꿈 |
| `coding.plan_approved` | 계획 승인 |
| `coding.plan_rejected` | 계획 다시 |
| `coding.process_started` | 프로세스 시작 |
| `coding.process_declined` | 프로세스 건너뜀 |
| `coding.issue_comment_applied` | 이슈에 남김 |
| `coding.issue_transition_applied` | 상태 이동 |
| `coding.dod_applied` | 완료 조건 반영 |
| `coding.checkpoint_reverted` | 복원 지점 되돌림 |
| `coding.worktree_created` | 작업 사본 만듦 |
| `coding.worktree_applied` | 작업 사본 가져옴 |
| `coding.worktree_discarded` | 작업 사본 버림 |
| `work.started` | 작업 시작 |
| `work.dod_checked` | 완료 조건 켬 |
| `work.commented` | 이슈에 코멘트 남김 |
| `work.moved` | 상태 옮김 |
| `grant.created` | 로컬 폴더 승인 |
| `grant.updated` | 로컬 폴더 권한 바꿈 |
| `grant.revoked` | 로컬 폴더 승인 철회 |

- 2026-11-10 — 문서 승인 절차를 없앴다. `doc.review_requested` · `doc.review_withdrawn` · `doc.approved` · `doc.rejected` ·
  `doc.revision_discarded` 는 **더는 적히지 않는다**(contracts `LEGACY_AUDIT_ACTIONS`). 옛 기록 줄을 읽어야 하므로 이름표는
  그대로 둔다 — 빼면 옛 줄이 기록 이름 그대로 뜬다. 지금 적히는 문서 행위는 `doc.created`(화면에서 올린 팀 문서 · 바깥 도구가
  만든 개인 문서) · `doc.updated`(팀 문서 저장 · 바깥 도구가 고친 개인 문서) · `doc.published` · `doc.unpublished` · `doc.deleted` 다.
- 버리는 문구 — 「문서 승격 승인」(`doc.promoted`, 아무도 적지 않는 이름) · 「이슈 생성」「상태 전이」「예외 전이」
  (`issue.*` — 감사 기록에 적히지 않는 이름이다. `/api/audit` 는 `audit_event` 만 읽고, 그 이름이 실제로 나오는
  리포트 사건 줄은 `flow.tsx` 가 자기 표로 그린다. 쓰이지 않는 이름표라 뺀다).

## 7-2. 마이크로카피 — 실행 상세 · 거르개 (2026-10-24 추가)

**거르개** (머리줄, 시안 순서 그대로 «기간 · 사람 · 행위»)

| 자리 | 문구 |
|---|---|
| 기간 거르개 이름(접근성) | 기간 |
| 기간 선택지 | 기간 전체 · 오늘 · 최근 7일 · 최근 30일 |
| 전체 기록의 «행위» 선택지 | 행위 전체 + §7 감사 행위 이름표 전수(같은 글자) |
| AI 실행의 «행위» 선택지 | 행위 전체 + 실행 종류 표(`RUN_KIND_LABEL`) — 지금 그대로 |

**실행 목록 줄 · 실행 상세 머리**

| 자리 | 문구 |
|---|---|
| 목록 줄 첫 줄 · 상세 머리(`h2`) | {실행 종류} · {대상} — 대상을 모르면 {실행 종류} 만 (시안 «에픽 채우기 · 온보딩 개선») |
| 목록 줄 둘째 줄 | {시각} · {실행 상태} — 지금 그대로 |

**«승인 당시 원문» 대조** (시안 Trace2)

| 자리 | 문구 |
|---|---|
| 버튼 | 승인 당시 원문 — 문서 근거(문서 절 · 문서 요약)에만 |
| 대조 판 머리 | {문서 제목} · {절 제목} + «이 실행이 읽은 내용» |
| 칸 이름(접근성 이름도 같다) | 승인 당시 · 지금 |
| 칸 옆 판 표시 | {시각} 승인본 |
| 그때 판이 없음(문서 삭제로 승인본까지 지워짐) | 내용이 없습니다. — 지금 그대로 |
| 지금 판이 없음 — 승인본이 없다 | 지금은 승인본이 없습니다. |
| 지금 판이 없음 — 그 절이 없다 | 지금 승인본에는 이 절이 없습니다. |

- 버리는 문구 — «지금 판을 가져오지 못했습니다.» (지금 판이 없는 까닭은 위 둘 중 하나다. 불러오기 실패는 서버가 준 문구로 대조 판 자리에 뜬다.)

**끝난 까닭** — 기록 이름 → 사람 말. 문구는 같은 사유를 먼저 말하던 화면·서버의 것을 그대로 쓴다.

| 기록 이름 | 문구 | 출처 |
|---|---|---|
| `llm_failed` | AI 호출이 실패했습니다. 잠시 뒤 다시 시도하세요. | 에픽 · 이슈 · 보드 (쪼개기 빈 사유) |
| `llm_error` | AI 호출이 실패했습니다. 관리자에게 문의하세요. | 에픽 (AI 초안 사유) |
| `unparsable` · `llm_format` · `llm_parse_error` | AI 답을 읽지 못했습니다. 다시 시도하세요. | 에픽 · 이슈 · 보드 |
| `no_output` · `expand_again` | AI 가 답을 내지 못했습니다. 다시 시도하세요. | 에픽 (AI 초안 사유 `llm_empty`) |
| `cancelled` | 사람이 이 턴을 중단했습니다. | 코딩 세션 기록(«사람이 이 턴을 중단했습니다 — 여기까지 한 것만 남았습니다») |
| 그 밖 | 원문 그대로 | 이미 사람 말이다(«서버가 다시 시작되어 멈췄습니다» · 모델 왕복 상한 등) |

## 9. 수용 기준

- [ ] 감사 기록 표의 행위 칸에 기록 이름(영문)이 하나도 보이지 않는다.
- [ ] contracts 에 행위를 하나 더하고 이름표를 빼먹으면 UI 타입 검사가 실패한다.
- [ ] «승인 당시 원문» 을 누르면 «승인 당시» 칸에 그 실행이 읽은 승인본의 그 절이, «지금» 칸에 지금 승인본의 같은 절이 뜬다.
      문서가 그 뒤 다시 승인됐으면 두 칸이 다르고, 칸 옆에 각 판의 승인 시각이 붙는다.
- [ ] «전체 기록» 에서 «사람» · «행위» · «기간» 을 고르면 그 조건의 기록만 남는다.
- [ ] 실행 상세의 끝난 까닭에 기록 이름(`llm_format` 등)이 그대로 뜨지 않는다.
- [ ] 실행 목록 줄 · 실행 상세의 절 · «승인 당시 / 지금» 칸이 접근성 이름으로 서로 구별된다.
- [ ] 실행 상세의 산출물은 만든 순서다 — 문서 세션에서 나중에 누른 격리 실행 결과가 답 위에 서지 않는다.
