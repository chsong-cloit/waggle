import { z } from 'zod'

/**
 * 감사 기록(`audit_event`) — **누가 · 무엇을 · 무엇에** 했나.
 *
 * 기록은 append-only 다. 앱 롤에는 UPDATE·DELETE 권한이 없다(A-7) — 고치거나 지우는 길은
 * 코드가 아니라 DB 가 막는다. 그리고 **기록 실패 = 행위 실패**다: 행위와 같은 트랜잭션에
 * 적거나, 트랜잭션에 담을 수 없는 행위(격리 실행·브로커)는 행위 **전**에 적고 실패하면
 * 행위를 하지 않는다. 적는 자리는 서버의 `AuditService` 하나다.
 *
 * 행위명은 **닫힌 목록**이다. 아무 문자열이나 받으면 같은 일이 자리마다 다른 이름으로
 * 남고(`doc.approve` · `doc.approved` · `docApproved`), 「누가 승인했나」를 찾는 조회가 하나를
 * 빠뜨린다. 이름은 `<무엇>.<과거분사>` — 이미 쓰던 `doc.rejected` · `doc.review_requested` 와 같은 체계.
 *
 * **쓰는 자리가 없는 이름은 넣지 않는다.** 목록에만 있는 이름은 기록 화면의 거르개에서
 * 골라도 늘 빈 목록인 선택지가 된다 — 그건 「기록이 없다」는 거짓말이다.
 */

/**
 * 누가 했나. `ai` 는 사람 토큰을 든 바깥 AI(MCP)·세션의 에이전트, `automation` 은 자동화 규칙.
 * `ai` 의 `actorId` 는 그 AI 를 부린 사람(토큰 주인·세션 주인)이다 — 요청 문맥으로 채우지 않으므로 직접 준다.
 */
export const AuditActorKind = z.enum(['human', 'ai', 'automation', 'system'])
export type AuditActorKind = z.infer<typeof AuditActorKind>

/**
 * 무엇에 했나 — `target_id` 가 가리키는 표.
 *
 * `issue` 는 이슈(코딩 세션이 옮겨 적은 코멘트·전이·완료 조건, 자동화 규칙이 바꾼 칸),
 * `grant` 는 로컬 폴더 승인(`local_grant`), `session` 은 세션(`work_session`) — 세션 하나에 걸린
 * 행위(격리 트리 정리·체크포인트 되돌리기·프로세스 띄우기)처럼 따로 가리킬 행이 없는 것이다.
 * 세션은 개인 소유라(A-10) 기록에는 id 와 개수·경로만 남는다 — 대화·파일 내용은 싣지 않는다.
 */
export const AuditTargetKind = z.enum([
  'doc', 'skill', 'mcp_server', 'user', 'access_token', 'project', 'rule', 'run', 'artifact',
  'issue', 'grant', 'session', 'repo', 'convention', 'messenger', 'error_source',
])
export type AuditTargetKind = z.infer<typeof AuditTargetKind>

/**
 * 행위명 → 그 행위가 가리키는 대상. **목록은 이 표 하나다** — 행위명 enum 도 여기서 나온다.
 *
 * 대상까지 묶는 이유: `doc.approved` 를 `skill` 로 적는 실수는 컴파일러가 못 잡고, 적힌 뒤에는
 * 고칠 수 없다(append-only). 그래서 적기 전에 거절한다.
 */
export const AUDIT_ACTION_TARGET = {
  // ── 팀 문서 (`knowledge/doc.service.ts`, 바깥 도구 `mcp-host/docs-mcp.service.ts`)
  'doc.created': 'doc',              // 문서를 올렸다 — 화면에서 올린 팀 문서, 바깥 도구(MCP)가 만든 개인 문서
  'doc.updated': 'doc',              // 팀 문서를 고쳤다(새 게시본) · 바깥 도구(MCP)가 개인 문서를 고쳤다
  'doc.published': 'doc',            // 개인 문서를 팀 문서로 올렸다 — 그 자리에서 게시본이 선다
  'doc.unpublished': 'doc',          // 팀 문서를 개인 문서로 돌렸다 — 팀에서 사라진다
  'doc.deleted': 'doc',
  // 문서가 가리키는 코드가 저장소에서 바뀌었다(`knowledge/doc-stale.service.ts`) — 행위자 `system`, `detail.paths` · `detail.repo`.
  // 팀에 나온 문서에만 서므로 제목을 실어도 된다(개인 문서는 애초에 견주지 않는다).
  'doc.stale_flagged': 'doc',
  'doc.stale_confirmed': 'doc',      // 사람이 읽어 보고 «확인했습니다» — 문서는 그대로 맞다
  // 승인 절차가 있던 때의 행위 — **더는 적히지 않는다.** 옛 기록을 읽어야 하므로 이름은 남긴다(A-7 · 기록은 지우지 않는다).
  'doc.review_requested': 'doc',     // 검토 요청(승격)
  'doc.approved': 'doc',             // 승인 → 새 승인본(스냅샷)
  'doc.rejected': 'doc',             // 반려 — `detail.reason` 이 이력에 뜬다
  'doc.revision_discarded': 'doc',   // 수정본 버리기 — 본문을 승인본으로 되돌렸다
  'doc.review_withdrawn': 'doc',     // 검토 요청 취소

  // ── 스킬 (`skill/skill.service.ts`)
  'skill.published': 'skill',
  'skill.unpublished': 'skill',
  'skill.imported': 'skill',         // 묶음 가져오기 — 스킬 한 장에 한 줄
  'skill.version_added': 'skill',
  'skill.deleted': 'skill',

  // ── MCP 서버 등록 (`mcp/mcp-server.service.ts`) — 비밀 값은 적지 않는다(이름만)
  'mcp_server.created': 'mcp_server',
  'mcp_server.updated': 'mcp_server',
  'mcp_server.deleted': 'mcp_server',

  // ── 계정 (`auth/auth.service.ts`) · 개인 접근 토큰 (`auth/access-token.service.ts`)
  'account.created': 'user',         // 팀원 추가(초대가 함께 만들어진다)
  'account.updated': 'user',         // 이름·역할·사용 여부
  'account.invited': 'user',         // 초대를 다시 만들었다 — 비밀번호를 잊었을 때도 이 길이다
  'account.invite_accepted': 'user', // 본인이 초대로 비밀번호를 정했다
  'account.password_changed': 'user',
  'access_token.created': 'access_token',
  'access_token.revoked': 'access_token',

  // ── 운영 스킴·자동화 (`automation/operation.service.ts`)
  'permission_scheme.saved': 'project',
  'notification_scheme.saved': 'project',
  'rule.created': 'rule',
  'rule.updated': 'rule',
  'rule.deleted': 'rule',
  // 규칙이 이슈를 바꿨다 — 액션 하나에 한 줄(`automation/rule-runner.service.ts`, 행위자 `automation`)
  'rule.applied': 'issue',

  // ── 프로젝트 설정 (`work/project.service.ts` · `status.service.ts` · `workflow.service.ts`)
  'project.created': 'project',
  'project.updated': 'project',
  'statuses.saved': 'project',
  'workflow.saved': 'project',

  // ── 실행
  'sandbox.requested': 'run',        // 사람이 누른 격리 실행 — 실행 **전**에 적는다(`llm/run.service.ts`)

  // ── 코딩 세션 — 사람이 누른 승인 카드 (`code-session/code-session.service.ts`)
  //    바깥 일(브로커 쓰기·명령·MCP 호출)은 행위 **전**에, DB 쓰기는 같은 트랜잭션에 적는다.
  //    명령 원문·인자 값·MCP 인자 값·파일 본문은 싣지 않는다 — 프로그램 이름·해시·길이·개수·경로만.
  //
  //    **카드 없이 지나간 것도 같은 이름이다**(`code-session/agent.service.ts`) — 파일에 쓴 일·명령을 돌린
  //    일은 누가 통과시켰든 같은 행위다. 이름을 가르면 「이 파일에 무엇이 쓰였나」를 찾는 조회가 한쪽을
  //    빠뜨린다. 가르는 것은 행위자다: `actorKind: 'ai'` · `actorId` 는 세션 주인 · `detail.via` 가
  //    무엇이 사람 대신 통과시켰는지(`auto_approve` 세션 자동 승인 · `allow_rule` 권한 규칙 · `verify` 확인 명령 목록).
  //    `detail` 의 나머지 칸은 사람 경로와 같은 모양이다(`code-session/audit-detail.ts`).
  'coding.safety_override': 'artifact', // 안전 차단이 걸린 변경·명령을 사람이 눌러 통과시켰다
  'coding.edit_applied': 'artifact',    // 제안된 변경을 파일에 썼다 — 사람이 «반영», 또는 자동 승인·allow 규칙
  'coding.edit_declined': 'artifact',   // 제안된 변경을 사람이 «건너뛰기» — 파일에 쓰지 않았다
  'coding.command_approved': 'artifact', // 명령을 돌렸다 — 사람이 «실행», 또는 allow 규칙·확인 명령(`run_verify`)
  'coding.command_declined': 'artifact',
  'coding.mcp_call_approved': 'artifact',
  'coding.mcp_call_declined': 'artifact',
  // 등록의 «자동 승인»으로 MCP 도구를 사람 없이 불렀다 — 카드(산출물)가 서지 않아 세션을 가리킨다.
  // 실행 단계는 `runId` · `stepId` 로 짚는다. 읽기 전용이라고 밝힌 도구는 읽기라 적지 않는다.
  'coding.mcp_call_auto_approved': 'session',
  'coding.bypass_changed': 'session',   // 세션의 «권한 무시» 모드를 켜거나 껐다 — `detail.on`. 켠 뒤로 승인 없이 나간 것은 `detail.via: 'bypass'`
  'coding.plan_approved': 'artifact',
  'coding.plan_rejected': 'artifact',
  'coding.process_started': 'session',  // 끝나지 않는 프로세스를 띄웠다 — 제안 카드로든 직접이든
  'coding.process_declined': 'artifact', // 제안된 프로세스를 사람이 «건너뛰기» — 띄우지 않았다
  'coding.issue_comment_applied': 'issue',
  'coding.handoff_posted': 'issue',     // 세션 주인이 인계 글을 이슈의 코멘트로 남겼다 — `detail.sessionId` · 글자 수(본문은 싣지 않는다)
  'coding.issue_transition_applied': 'issue',
  'coding.dod_applied': 'issue',
  'coding.checkpoint_reverted': 'session',
  // 격리 트리(작업 사본)를 만들었다(`code-session/agent.service.ts` 의 `enter_worktree`) — 카드 없이
  // `git worktree add -B` 를 돌리므로 브로커 실행 **전**에 적는다. `-B` 는 같은 이름 브랜치를 리셋한다.
  // 행위자는 `ai`(세션 주인), detail 은 브랜치·경로뿐이다.
  'coding.worktree_created': 'session',
  'coding.worktree_applied': 'session', // 격리 트리의 변경을 사람의 트리로 옮기고 정리했다
  'coding.worktree_discarded': 'session',

  // ── 바깥 도구가 이슈를 움직였다 (`mcp-host/work-mcp.service.ts`) — 개인 접근 토큰으로 붙은 Claude Code · Cursor.
  //    행위자는 `ai`(토큰 주인), `detail.via: 'mcp'` · `detail.tokenId` 가 어느 토큰인지. 쓰기는 `work` 서비스의
  //    트랜잭션이라 같이 묶지 못한다 — 쓰기 **전**에 적는다. 요청 원문·코멘트 본문은 싣지 않는다(길이·개수만).
  'work.started': 'issue',           // 작업 시작(`start_work`) — 이슈를 세우거나 이어 «진행 중» 으로. `detail.created`
  'work.dod_checked': 'issue',       // 완료 조건을 켰다 — `detail.turned`
  'work.commented': 'issue',         // 코멘트를 남겼다
  'work.moved': 'issue',             // 상태를 다음 단계로 옮겼다(`finish_work`)

  // ── 코드 저장소 (`repo/repo.service.ts` · `repo/repo-sync.service.ts`) — F-16.
  //    **토큰과 웹훅 비밀 값은 싣지 않는다.** 호스트·저장소 이름·무엇이 바뀌었는지만.
  'repo.connected': 'repo',          // 저장소를 연결했다
  'repo.updated': 'repo',            // 토큰 · 옮길 상태 · 웹훅 비밀 값을 바꿨다 — `detail.changed`
  'repo.disconnected': 'repo',       // 연결을 해제했다 — 붙어 있던 브랜치·커밋·PR 도 함께 지워진다
  // 저장소의 사건(PR 열림 · 머지)이 이슈를 옮겼다. 행위자는 `system`, `detail.via: 'repo'` ·
  // `detail.event` 가 열림인지 머지인지 · `detail.ref` 가 어느 PR 인지. 쓰기는 `work` 의 전이 서비스가 하므로 그 **전에** 적는다.
  'repo.issue_moved': 'issue',
  'repo.ref_unlinked': 'issue',      // 이슈에 붙은 브랜치·커밋·PR 을 사람이 뗐다 — `detail.ref`

  // ── 이슈를 AI에게 맡기기 (`delegation/delegation.service.ts`) — R-148 · T-20.
  //    **서버가 팀의 저장소에 쓰는 유일한 자리다** — 올리기와 PR 열기는 호스트를 부르기 «전» 에 적는다.
  //    토큰 · 파일 내용 · 세션의 대화는 싣지 않는다. 저장소 · 가지 · 파일 수 · 세션 id 만.
  'delegation.started': 'issue',     // 사람이 이슈를 AI에게 맡겼다 — `detail.repo` · `detail.branch` · `detail.sessionId`
  'delegation.pushed': 'issue',      // 가지에 커밋을 올린다. 행위자는 `ai`(세션 주인) · `detail.files` 는 개수
  'delegation.opened': 'issue',      // 그 가지로 PR(MR)을 연다. 행위자는 `ai`
  'delegation.stopped': 'issue',     // 사람이 그만뒀다

  // ── 팀 컨벤션 (`convention/convention.service.ts`) — R-144. 컨벤션은 팀이 함께 보는 글이라 문장을 싣는다.
  //    **후보의 근거(세션에서 한 말)는 싣지 않는다** — 세션은 개인 소유다(A-10).
  'convention.added': 'convention',     // 팀장·관리자가 직접 적었다
  'convention.updated': 'convention',   // 문장을 고쳤다
  'convention.removed': 'convention',   // 지웠다
  'convention.proposed': 'convention',  // 팀원이 되풀이한 정정을 다듬어 팀에 제안했다 — 대상은 후보 id
  'convention.accepted': 'convention',  // 제안된 후보를 받아들여 컨벤션이 됐다 — `detail.candidateId`
  'convention.declined': 'convention',  // 제안된 후보를 받지 않았다 — 대상은 후보 id

  // ── 메신저 연동 (`messenger/messenger.service.ts`) — R-145. **웹훅 주소는 싣지 않는다**(그 자체가 비밀이다) —
  //    어느 메신저 · 채팅방 이름 · 호스트 · 무엇을 보내는지만.
  'messenger.connected': 'messenger',     // 채팅방을 걸었다
  'messenger.updated': 'messenger',       // 이름 · 주소 · 보낼 일 · 켜고 끔을 바꿨다 — `detail.changed`
  'messenger.disconnected': 'messenger',  // 연결을 해제했다

  // 팀원이 자기 스탠드업을 채팅방에 보냈다(`inbox/standup.service.ts` · R-147) — 대상은 그 채팅방.
  // 글은 싣지 않는다(글자 수만) — 바깥으로 나간 것이 있었다는 사실을 남긴다. 보내기 **전에** 적는다.
  'messenger.standup_posted': 'messenger',

  // ── 오류 추적 연동 (`error-source/error-source.service.ts`) — R-146. 웹훅 비밀 값은 싣지 않는다.
  'error_source.connected': 'error_source',     // 오류 추적 도구를 걸었다
  'error_source.updated': 'error_source',       // 이름 · 받을 수준 · 켜고 끔 · 비밀 값을 바꿨다 — `detail.changed`
  'error_source.disconnected': 'error_source',  // 연결을 해제했다 — 세운 이슈는 남는다
  // 도구가 알린 오류로 버그 이슈를 세웠다. 행위자는 `system`, `detail.via: 'error_source'` · 어느 도구 · 어느 오류 묶음.
  // 쓰기는 `work` 의 이슈 서비스가 하므로 그 **전에** 적는다. 오류 메시지 본문은 싣지 않는다(비밀이 섞일 수 있다).
  'error_source.issue_created': 'error_source',

  // ── 로컬 폴더 승인 (`code-session/code-session.service.ts`) — 경로·권한만
  'grant.created': 'grant',          // 승인 · 새 세션이 앞 세션의 승인을 물려받은 것도
  'grant.updated': 'grant',          // 읽기 ↔ 쓰기
  'grant.revoked': 'grant',          // 철회 · 지우기(`detail.deleted`)
} as const satisfies Record<string, AuditTargetKind>

export type AuditAction = keyof typeof AUDIT_ACTION_TARGET

/**
 * **더는 적히지 않는 행위** — 그 기능이 없어졌지만 옛 기록에는 남아 있는 이름.
 *
 * 기록은 지우지 않으므로(A-7) 이름과 이름표는 남긴다 — 빼면 옛 줄이 기록 화면에서 영문 이름 그대로 뜬다.
 * 서버 코드가 이 이름을 새로 적으면 안 된다(시험 `audit.unit.ts` 가 «목록의 행위는 어딘가에서 적힌다» 에서 이것만 뺀다).
 */
export const LEGACY_AUDIT_ACTIONS: readonly AuditAction[] = [
  'doc.review_requested', 'doc.approved', 'doc.rejected', 'doc.revision_discarded', 'doc.review_withdrawn',
]
export const AuditAction = z.enum(Object.keys(AUDIT_ACTION_TARGET) as [AuditAction, ...AuditAction[]])

/**
 * 기록 한 줄의 입력. 서버는 **이 스키마로 파싱한 뒤에만** 적는다 — 파싱이 실패하면 기록
 * 실패이고, 그러면 행위도 없던 일이 된다.
 *
 * - `actorId` — 비우면(`undefined`) 지금 요청의 로그인 사용자로 채운다(사람 행위만).
 *   요청 밖(부팅·잡)에서 사람 행위를 적을 때는 직접 준다. 정말 모르면 `null`.
 * - `detail` — 행위마다의 사정. **비밀 값은 넣지 않는다**(헤더·환경값·토큰 원문·비밀번호).
 */
export const AuditEventInput = z
  .object({
    action: AuditAction,
    actorKind: AuditActorKind,
    actorId: z.string().min(1).nullable().optional(),
    targetKind: AuditTargetKind,
    targetId: z.string().min(1),
    runId: z.string().min(1).optional(),
    stepId: z.string().min(1).optional(),
    skillVersionId: z.string().min(1).optional(),
    detail: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .superRefine((e, ctx) => {
    const want = AUDIT_ACTION_TARGET[e.action]
    if (e.targetKind !== want) {
      ctx.addIssue({
        code: 'custom',
        path: ['targetKind'],
        message: `${e.action} 의 대상은 ${want} 입니다(받은 것: ${e.targetKind}).`,
      })
    }
  })
export type AuditEventInput = z.infer<typeof AuditEventInput>
