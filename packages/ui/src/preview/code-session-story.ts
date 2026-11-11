/**
 * 코딩 세션 스토리의 고정 데이터 — 승인 카드와, 그 카드가 선 세션 한 장.
 *
 * 승인 카드는 데스크탑 앱이 붙은 턴에서만 생긴다. 브라우저 화면 시험(`e2e/code-session.spec.ts`)이
 * «자동화 못 함» 으로 비워 둔 자리라, 이 카드들을 눈으로 볼 길이 스토리뿐이다.
 *
 * **`payload` 는 서버가 짓는 모양 그대로다** — 제안을 세우는 자리(`agent.service.ts`)와 사람이 누른 뒤 덧붙이는
 * 칸(`code-session.service.ts` 의 `settled` · `declined`). 서버가 안 주는 칸을 여기서 채우면 스토리가 실제보다
 * 좋아 보인다 — 화면이 읽지만 서버가 안 주는 칸(명령의 `cwd` · `effect`)은 비워 둔다.
 */
import { ERROR_MESSAGE } from '@waggle/contracts'
import * as f from './fixtures'
import { MockProblem, route } from './mock-api'
import { mock, openAt } from './story'

export interface Card {
  id: string
  kind: string
  payload: Record<string, unknown>
  accepted: boolean
  grounds: Array<{ id: string; kind: string; refId: string; quote: string }>
}

const card = (id: string, kind: string, payload: Record<string, unknown>): Card => ({ id, kind, payload, accepted: false, grounds: [] })

/** 사람이 누른 때 — 서버가 `humanAt` · `declinedAt` 으로 남긴다. */
const AT = '2026-08-26T01:05:00.000Z'

// ────────────────────────── 카드 — 대기 ──────────────────────────

/** 편집 제안 — 미리보기와 같은 것. 파일 전체가 오고 접는 일은 화면이 한다. */
const edit: Card = f.codeEdit

/** 보호 경로의 편집 — 사유가 자물쇠 줄로 붙는다(`permissions.ts`). */
const editGuarded: Card = card('ca-6', 'edit', {
  ...f.codeEdit.payload,
  path: '.env.example',
  why: '새 환경 변수 이름을 본보기 파일에 더함',
  lines: [
    { kind: 'same', text: 'DATABASE_URL=', no: 1 },
    { kind: 'same', text: 'LLM_BASE_URL=', no: 2 },
    { kind: 'add', text: 'DOC_DIGEST=on', no: 3 },
  ],
  safetyBlock: '«.env.example» 는 보호 경로입니다. 자동 승인과 무관하게 사람이 확인해야 합니다.',
})

const command: Card = card('cc-1', 'command', {
  command: 'pnpm --filter @waggle/ui typecheck',
  args: ['--filter', '@waggle/ui', 'typecheck'],
  why: '고친 화면이 타입 검사를 지나는지 확인',
  irreversible: false,
})

/** 분류표가 «되돌릴 수 없음» 으로 본 명령 — 자동 승인이 켜져 있어도 사람이 누른다. */
const irreversible: Card = card('cc-2', 'command', {
  command: 'git push --force origin feat/readme-status',
  args: ['push', '--force', 'origin', 'feat/readme-status'],
  why: '되돌린 커밋을 원격 브랜치에 반영',
  irreversible: true,
})

/** 권한 규칙이 막아 세운 명령 — 사유가 자물쇠 줄로 붙는다(`permissions.ts`). */
const guarded: Card = card('cc-3', 'command', {
  command: 'rm -rf apps/server/dist',
  args: ['-rf', 'apps/server/dist'],
  why: '옛 빌드 산출물 정리',
  irreversible: true,
  safetyBlock: '되돌릴 수 없거나 위험한 명령입니다. 자동 승인과 무관하게 사람이 확인해야 합니다.',
})

const mcp: Card = card('cm-1', 'mcp_call', {
  server: 'sentry',
  serverId: 'mcp-3',
  tool: 'update_issue',
  toolName: 'mcp_sentry_update_issue',
  args: { issueId: 'WAGGLE-UI-4F', status: 'resolved' },
})

const process: Card = card('cp-1', 'process', {
  command: 'pnpm --filter @waggle/ui dev',
  why: '고친 화면을 띄워 눈으로 확인합니다.',
})

const plan: Card = card('cl-1', 'plan', {
  steps: [
    { text: 'README 의 에픽 상태 표를 AGENTS.md 기준으로 맞춘다', files: ['README.md'] },
    { text: '검증 섹션의 단언 수·스위트 수를 고친다', files: ['README.md'] },
    { text: '미해결 목록에서 끝난 항목을 뺀다', files: ['README.md', 'AGENTS.md'] },
  ],
  verify: ['pnpm check'],
})

// ────────────────────────── 카드 — 사람이 누른 뒤 ──────────────────────────

/** 실행·반영·시작 — 서버가 결과를 덧붙이고(`settled`) `accepted` 를 켠다. */
const accepted = (c: Card, extra: Record<string, unknown> = {}): Card => ({
  ...c, accepted: true, payload: { ...c.payload, ...extra, humanAt: AT },
})
/** 건너뛰기 — `accepted` 는 그대로, `declined` 가 붙는다. */
const declined = (c: Card): Card => ({ ...c, payload: { ...c.payload, declined: true, declinedAt: AT } })

/** 명령을 돌린 결과 — 앱이 돌려준 그대로(`broker.exec`). */
const RAN_OK = {
  exitCode: 0,
  stdout: '> @waggle/ui@0.0.0 typecheck\n> tsc --noEmit && tsc --noEmit -p e2e\n',
  stderr: '',
  durationMs: 8412,
  timedOut: false,
}
const RAN_FAILED = {
  exitCode: 2,
  stdout: '> @waggle/ui@0.0.0 typecheck\n> tsc --noEmit && tsc --noEmit -p e2e\n',
  stderr: "src/screens/code-session.tsx(1028,17): error TS2339: Property 'truncated' does not exist on type 'IndexStatus'.",
  durationMs: 7930,
  timedOut: false,
}
const PUSHED = {
  exitCode: 0,
  stdout: '',
  stderr: 'To github.com:waggle/waggle.git\n + 3a87e0f...6eff696 feat/readme-status -> feat/readme-status (forced update)',
  durationMs: 2204,
  timedOut: false,
}
const MCP_RESULT = { content: [{ type: 'text', text: 'WAGGLE-UI-4F 를 resolved 로 바꿨습니다.' }] }

/** 카드를 눌렀을 때 서버가 덧붙이는 것 — 스토리 안에서 «대기» 카드를 누르면 이 결과로 바뀐다. */
const ON_ACCEPT: Record<string, Record<string, unknown>> = {
  [command.id]: { result: RAN_OK },
  [irreversible.id]: { result: PUSHED },
  [guarded.id]: { result: { exitCode: 0, stdout: '', stderr: '', durationMs: 31, timedOut: false } },
  [mcp.id]: { result: MCP_RESULT },
}

export const cards = {
  edit: { pending: edit, guarded: editGuarded, applied: accepted(edit), declined: declined(edit) },
  command: {
    pending: command,
    ran: accepted(command, { result: RAN_OK }),
    ranFailed: accepted(command, { result: RAN_FAILED }),
    declined: declined(command),
  },
  irreversible: {
    pending: irreversible,
    guarded,
    ran: accepted(irreversible, { result: PUSHED }),
    declined: declined(irreversible),
  },
  mcp: {
    pending: mcp,
    called: accepted(mcp, { result: MCP_RESULT }),
    declined: declined(mcp),
    /** 불렀는데 실패했다 — 서버는 사유를 카드에 남기고 다시 누를 수 있게 놓아 준다. */
    failed: { ...mcp, payload: { ...mcp.payload, error: 'sentry 가 401 을 돌려줬습니다 — 토큰이 만료됐습니다.', humanAt: AT } },
  },
  process: { pending: process, started: accepted(process), declined: declined(process) },
  plan: {
    pending: plan,
    approved: accepted(plan),
    rejected: { ...plan, payload: { ...plan.payload, rejected: true } },
  },
}

// ────────────────────────── 세션 한 장 ──────────────────────────

export const SESSION_ID = 'se-1'
const TURN_ID = 'ct-1'
const RUN_ID = 'cr-1'

const READ_STEPS = [
  { id: 'cs-1', seq: 1, kind: 'read', label: 'README.md 읽음 (218줄)', state: 'done', detail: null },
  { id: 'cs-2', seq: 2, kind: 'read', label: 'AGENTS.md 읽음 (96줄)', state: 'done', detail: null },
]

/** 서버의 `awaitsHuman`(`pending.ts`)과 같은 판정 — 목록의 «승인 대기 N» 이 카드와 어긋나지 않게. */
const awaits = (c: Card) => c.kind !== 'answer' && !c.accepted && c.payload.declined !== true && c.payload.rejected !== true

/** 앱이 돌려준 실패를 서버가 옮기는 모양 — 422 · 사유는 `detail` 에(`CodeSessionService.localFailure`). */
const refused = (detail: string) => new MockProblem(422, { code: 'validation_failed', message: ERROR_MESSAGE.validation_failed, detail })

interface SessionOptions {
  /** 이 턴에서 사람이 한 말. */
  input?: string
  /** 답 한 줄 — 카드 위에 선다. */
  answer?: string
  /** 이 턴에 선 카드들. */
  cards?: Card[]
  /** 카드를 눌러도 앱에 닿지 못한다 — 서버가 이 사유로 거절한다(카드 아래에 뜬다). */
  refuse?: string
  /** 이 세션에 걸린 폴더. 비우면 «작업 폴더 없음». */
  grants?: unknown[]
  /** 턴이 없는 세션 — 방금 만든 것. */
  empty?: boolean
}

/**
 * 세션 한 장을 연다 — 끝난 턴 하나에 카드들. **누르면 그 카드만 바뀐다**: 가짜 서버가 이 스토리가 떠 있는
 * 동안만 카드의 상태를 든다. 승인이 끝난 뒤 AI 가 이어 가는 것(`continueAfter`)은 흉내 내지 않는다.
 */
export function openSession({
  input = 'README 를 AGENTS.md 기준으로 맞춰 줘',
  answer = 'README 를 읽고 고칠 곳을 정리했습니다. 아래 제안을 확인하세요.',
  cards: initial = [],
  refuse,
  grants = f.codeGrants,
  empty = false,
}: SessionOptions = {}): void {
  let list: Card[] = [card('ca-1', 'answer', { text: answer }), ...initial]
  let granted = grants
  const change = (id: string | undefined, to: (c: Card) => Card) => {
    list = list.map((c) => (c.id === id ? to(c) : c))
    return { ok: true }
  }
  const press = (id: string | undefined, to: (c: Card) => Card) => (refuse ? refused(refuse) : change(id, to))
  const planId = () => list.find((c) => c.kind === 'plan')?.id

  openAt(`#/code-session?session=${SESSION_ID}`)
  mock(
    route('GET /api/sessions', () => [
      { ...f.sessions[0], id: SESSION_ID, running: false, pendingCount: empty ? 0 : list.filter(awaits).length },
      { ...f.sessions[2], pendingCount: 0 },
    ]),
    route('GET /api/sessions/:id/turns', empty ? [] : [
      { id: TURN_ID, seq: 1, input, runId: RUN_ID, state: 'done', createdAt: '2026-08-26T01:00:00.000Z' },
    ]),
    route('GET /api/runs/:id', () => ({
      id: RUN_ID, kind: 'session_turn', state: 'done', terminalReason: null,
      startedAt: '2026-08-26T01:00:00.000Z', endedAt: '2026-08-26T01:00:48.000Z',
      steps: READ_STEPS,
      artifacts: list,
    })),
    // 웹으로 열었어도 그 사람의 앱이 붙어 있으면 폴더 칩은 멀쩡하다(A-14) — 서버가 아는 대로
    route('GET /api/sessions/:id/context', { ...f.codeContext, broker: { attached: true } }),
    route('GET /api/sessions/:id/grants', () => granted),
    // 띠에서 폴더를 고르면 그 폴더가 걸린다 — 칩과 띠가 따라 바뀐다
    route('POST /api/sessions/:id/grants', (_m: RegExpMatchArray, body: unknown) => {
      const { path } = JSON.parse(String(body ?? '{}')) as { path?: string }
      granted = [{ id: 'g-new', path: path ?? '', mode: 'write', tier: 'work', grantedAt: AT, revokedAt: null }]
      return granted[0]
    }),
    route('GET /api/sessions/:id/checkpoints', []),
    route('GET /api/sessions/:id/processes', []),

    route('POST /api/turns/:turn/plan/approve', () => press(planId(), accepted)),
    route('POST /api/turns/:turn/plan/reject', () => change(planId(), (c) => ({ ...c, payload: { ...c.payload, rejected: true } }))),
    // 반영(apply) · 실행(approve) · 시작(start) 은 앱에 닿아야 하고, 건너뛰기(decline) 는 서버에서 끝난다
    route('POST /api/turns/:turn/:group/:id/:act', (m: RegExpMatchArray) => (m[4] === 'decline'
      ? change(m[3], declined)
      : press(m[3], (c) => accepted(c, ON_ACCEPT[c.id])))),
  )
}

// ────────────────────────── 도는 중인 턴 ──────────────────────────

/**
 * 도는 턴 — 생각이 자라고, 할 일이 서고, 답이 쓰이는 중이다. 입력 자리는 «지시 추가» · «멈춤» 이 된다.
 * «멈춤» 을 누르면 서버가 하는 대로 턴은 `cancelled`, 실행은 사유 `cancelled` 로 닫힌다.
 */
export function openRunningSession(): void {
  const started = new Date(Date.now() - 95_000).toISOString()
  let stopped = false

  openAt(`#/code-session?session=${SESSION_ID}`)
  mock(
    route('GET /api/sessions', () => [
      { ...f.sessions[0], id: SESSION_ID, running: !stopped, pendingCount: 0 },
      { ...f.sessions[2], pendingCount: 0 },
    ]),
    route('GET /api/sessions/:id/turns', () => [
      { id: TURN_ID, seq: 1, input: '색인이 저하 상태일 때 화면이 그 사실을 말하게 해 줘', runId: RUN_ID, state: stopped ? 'cancelled' : 'running', createdAt: started },
    ]),
    route('GET /api/runs/:id', () => ({
      id: RUN_ID, kind: 'session_turn',
      state: stopped ? 'failed' : 'running', terminalReason: stopped ? 'cancelled' : null,
      startedAt: started, endedAt: stopped ? new Date().toISOString() : null,
      steps: [
        {
          id: 'cs-1', seq: 1, kind: 'think', label: '생각하는 중', state: 'done', startedAt: started, endedAt: new Date(Date.parse(started) + 21_000).toISOString(),
          detail: { text: '색인 상태는 `GET /api/sessions/:id/index` 가 준다. 화면은 state 를 라벨로만 바꾸고 있다.\n저하일 때 문자열 검색으로 내려가는 것은 서버가 이미 한다 — 화면이 그 사실을 말하지 않을 뿐이다.' },
        },
        { id: 'cs-2', seq: 2, kind: 'read', label: 'packages/ui/src/screens/code-session.tsx 읽음 (3,106줄)', state: 'done', detail: null, startedAt: new Date(Date.parse(started) + 21_000).toISOString(), endedAt: new Date(Date.parse(started) + 24_000).toISOString() },
        { id: 'cs-3', seq: 3, kind: 'step', label: '심볼 찾기 — INDEX_STATE_LABEL', state: stopped ? 'failed' : 'running', detail: null, startedAt: new Date(Date.parse(started) + 24_000).toISOString(), endedAt: null },
      ],
      artifacts: [
        card('ca-t', 'todos', {
          todos: [
            { text: '색인 상태를 읽는 자리 찾기', state: 'done' },
            { text: '저하 상태 문구 넣기', state: 'doing' },
            { text: '타입 검사 돌리기', state: 'todo' },
          ],
        }),
        card('ca-1', 'answer', {
          text: '색인 상태는 정보 판의 «코드 색인» 줄에서 그립니다. 저하일 때는 라벨만 바뀌고 있어서',
          streaming: !stopped,
        }),
      ],
    })),
    route('GET /api/sessions/:id/context', { ...f.codeContext, broker: { attached: true } }),
    route('GET /api/sessions/:id/checkpoints', []),
    route('POST /api/sessions/:id/turns/:turn/cancel', () => { stopped = true; return { ok: true } }),
    // 도는 중에 보낸 말은 새 턴이 아니라 끼어들기다 — 서버가 그렇게 알려 준다
    route('POST /api/sessions/:id/turns', { steered: true, note: '지금 하던 일은 그대로 두고, 다음 판단부터 이 말이 반영됩니다.' }),
    route('POST /api/turns/:turn/probes/stop', { ok: true }),
  )
}
