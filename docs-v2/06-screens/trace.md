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

## 7. 마이크로카피 — 감사 행위 이름표 전수

| 행위 | 이름표 |
|---|---|
| `doc.created` | 문서 만듦 |
| `doc.updated` | 문서 고침 |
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
| `coding.mcp_call_approved` | MCP 도구 호출 |
| `coding.mcp_call_declined` | MCP 도구 호출 건너뜀 |
| `coding.mcp_call_auto_approved` | MCP 도구 자동 호출 |
| `coding.plan_approved` | 계획 승인 |
| `coding.plan_rejected` | 계획 다시 |
| `coding.process_started` | 프로세스 시작 |
| `coding.issue_comment_applied` | 이슈에 남김 |
| `coding.issue_transition_applied` | 상태 이동 |
| `coding.dod_applied` | 완료 조건 반영 |
| `coding.checkpoint_reverted` | 복원 지점 되돌림 |
| `coding.worktree_created` | 작업 사본 만듦 |
| `coding.worktree_applied` | 작업 사본 가져옴 |
| `coding.worktree_discarded` | 작업 사본 버림 |
| `grant.created` | 로컬 폴더 승인 |
| `grant.updated` | 로컬 폴더 권한 바꿈 |
| `grant.revoked` | 로컬 폴더 승인 철회 |

- 버리는 문구 — 「문서 승격 승인」(`doc.promoted`, 아무도 적지 않는 이름) · 「이슈 생성」「상태 전이」「예외 전이」
  (`issue.*` — 감사 기록에 적히지 않는 이름이다. `/api/audit` 는 `audit_event` 만 읽고, 그 이름이 실제로 나오는
  리포트 사건 줄은 `flow.tsx` 가 자기 표로 그린다. 쓰이지 않는 이름표라 뺀다).

## 9. 수용 기준

- [ ] 감사 기록 표의 행위 칸에 기록 이름(영문)이 하나도 보이지 않는다.
- [ ] contracts 에 행위를 하나 더하고 이름표를 빼먹으면 UI 타입 검사가 실패한다.
