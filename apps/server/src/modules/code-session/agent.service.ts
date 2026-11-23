import { Injectable, Logger } from '@nestjs/common'
import { workspaceIdOf } from '../workspace/paths.js'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { loadConfig } from '../../config.js'
import { visionAvailable } from '../llm/vision.js'
import { BrokerHub, BrokerUnavailable } from '../broker/broker.hub.js'
import { DocService } from '../knowledge/doc.service.js'
import { ConventionService } from '../convention/convention.service.js'
import { currentProjectId } from '../../current-project.js'
import { docScopeWhere } from '../llm/grounding.js'
import { browserCall } from './browser-tools.js'
import type { BrokerSession } from '../broker/broker.session.js'
import { McpClient, type McpServer, type McpTool } from '../mcp/mcp.client.js'
import { McpServerService } from '../mcp/mcp-server.service.js'
import { CodeIndexService } from './code-index.service.js'
import { LlmKeyService } from '../llm/llm-key.service.js'
import { TransitionService } from '../work/transition.service.js'
import { RunService } from '../llm/run.service.js'
import { AuditService } from '../safety/audit.service.js'
import { auditCommand, autoCommandRan, autoEditApplied, autoMcpCalled, autoWorktreeCreated } from './audit-detail.js'
import {
  COMPACT_KEEP_TURNS,
  FALLBACK_CONTEXT_TOKENS,
  HISTORY_WINDOW,
  TOOL_OUTPUT_BUDGET,
  READ_BUDGET_CHARS,
  clipOutput,
  readNote,
  readWindow,
  outputView,
  UNANSWERED_TOOL,
  REREAD_LIMIT,
  countReread,
  fitToWindow,
  isLooping,
  nextTrimLevel,
  pairToolCalls,
  roughTokens,
} from './context.js'
import { renderLedger, type LedgerTodo } from './ledger.js'
import { isCorrection } from '../convention/corrections.js'
import { destructiveRewrite, applyEdits, diffLines } from './patch.js'
import { buildDodPrompt, parseDodReply, type DodItem } from './dod-check.js'
import {
  EMPTY_RULES, type RuleSet, type Verdict,
  decide, deniedPathPatterns, deniedPathsNote, deniedReadPatterns, isDeniedPath, normalizePath, parseRules,
  withoutDeniedDiff, withoutDeniedMatches,
} from './permissions.js'
import { normalizeCommand, rerootToTree, stripCdToRoot, unfilledSlot } from './command.js'
import { verifyCheck } from './verify.js'
import { STOPPABLE, stoppedTools, toldKey, untoldStops } from './stop.js'
import { readStream, type StreamProgress } from '../llm/stream.js'
import { reasoningParam } from '../llm/reasoning.js'
import { manyArgs } from './many-args.js'
import { PLAN_ALLOWED, describeContext, toolAllowed, type ToolContext } from './tool-set.js'
import { CursorEngine } from './cursor-engine.service.js'
import { readSkillFile } from '../skill/skill-command.js'
import {
  codeDocBudget,
  docsInScope,
  pinnedDocIds,
  renderDocBlock,
  selectDocContext,
  type DocContext,
} from '../llm/doc-selector.js'
import { normalize, pickNotes, reportLabel, type DocCandidate } from '../llm/doc-context.js'
import { searchDocs, type DocHit } from '../knowledge/doc-search.js'
import { isEmpty, merge, observe, render } from './observations.js'
import { type HookSpec, type HookInput, NO_HOOKS, type HookOutcome, matches, parseHooks, readHookOutput } from './hooks.js'

/**
 * 코딩 세션 에이전트 루프 — 턴 하나가 실제로 «도는» 곳.
 *
 * 예전에는 턴을 만들면 Run 행만 생기고 아무도 실행하지 않았다. 화면은 영원히
 * 「도는 중」이었고, 사용자에게는 기능이 없는 것과 같았다.
 *
 * ## 무엇을 스스로 하고 무엇을 묻는가
 *
 * **읽는 일은 묻지 않는다** — 폴더 승인이 이미 그 권한을 줬다(시안 Code1).
 * 목록·읽기·검색은 바로 실행하고, 무엇을 열어 봤는지 단계로 남긴다.
 *
 * **쓰는 일과 실행하는 일은 반드시 묻는다.** 모델이 그것을 요청하면 실행하지 않고
 * `edit`·`command` **산출물로 만들어 세워 둔다**. 사람이 화면에서 누르면 그때 나간다.
 * 자동 승인이 켜져 있어도 계획 승인과 되돌릴 수 없는 명령은 사람이 누른다(시안 Code4·6).
 *
 * ## 왜 도구 호출인가
 *
 * 파일을 프롬프트에 통째로 실어 보내면 무엇을 근거로 판단했는지 알 수 없다.
 * 도구로 하나씩 열게 하면 **열어 본 파일이 곧 근거**가 되고, 화면이 그것을 보여 준다.
 */

interface ToolCall {
  id: string
  function: { name: string; arguments: string }
}

/** 모델의 답 + **그 요청이 실제로 쓴 프롬프트 토큰** — 정리 판단의 유일한 근거다. */
interface LlmReply {
  content?: string | null
  tool_calls?: ToolCall[]
  /** 답하기 전에 한 생각. 모델이 내놓을 때만 있다 — 없는 것이 정상인 모델도 있다. */
  reasoning?: string
  promptTokens: number
}

/**
 * 브라우저 상태를 다시 묻기까지 — 묻는 것도 브로커 왕복(수십 ms)이다.
 *
 * 홉마다 물으면 서른 홉에 2초가 그냥 나간다. 모델이 `navigate` 로 브라우저를 여는
 * 순간은 있지만 그건 도구 호출이라 어차피 한 홉이 지나가고, 그 사이에 이 값은 만료된다.
 */
const BROWSER_STATE_TTL_MS = 10_000

/* ═══ 루프 가드 ════════════════════════════════════════════ */
/** 한 번의 사용자 발언에 허용하는 도구 호출 수. */
const MAX_TOOL_STEPS = 150
/** 같은 도구를 같은 인자로 연속 호출 허용 횟수 — 넘으면 멈춘다. */
const REPEAT_LIMIT = 3
/** 모델 왕복 상한 — 도구 호출 상한과 별개의 최후 방어선. */
const MAX_HOPS = 60

/**
 * 무언가를 **바꾸거나 남기는** 도구 — 파일 · 명령 · 팀 문서 · 이슈의 코멘트와 상태.
 * 맡긴 일의 첫 턴이 이 가운데 하나도 부르지 않고 끝내려 하면 한 번 되묻는다(읽기만 하고 「하겠습니다」 로 끝내는 응답).
 */
/**
 * 다시 불러도 답이 같은 읽기 — 바로 앞과 같은 호출이면 돌리지 않는다.
 * 프로세스 출력 · git 상태 · 브라우저 화면처럼 **그사이 바뀔 수 있는 것**은 넣지 않는다(되풀이해 보는 것이 일이다).
 */
const STATIC_READS = new Set(['read_file', 'read_doc', 'read_issue', 'read_skill_file', 'search_code', 'search_docs', 'list_files', 'repo_map'])
const ACTING_TOOLS = new Set([
  'edit_file', 'propose_edit', 'propose_command', 'start_process', 'publish_doc', 'propose_comment', 'propose_transition',
])

const TOOLS = [
  {
    type: 'function' as const,
    function: {
      name: 'list_files',
      description:
        '승인된 작업 폴더의 파일 목록을 얻는다. 특정 파일이 있는지 확인할 때 쓴다. ' +
        '**구조를 파악하려는 거라면 repo_map 이 낫다** — 목록은 무엇이 중요한지 말해 주지 않는다.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'read_file',
      description:
        '파일을 읽는다. 판단의 근거가 되므로 고친다고 말하기 전에 반드시 읽는다. ' +
        '**볼 파일이 여럿이면 `paths` 에 한꺼번에 담는다** — 하나씩 부르면 그만큼 왕복이 늘고, ' +
        '왕복 하나가 곧 사람이 기다리는 시간이다. 한 번에 8개까지 함께 읽는다. ' +
        '**긴 파일은 한 번에 다 오지 않는다** — 결과에 totalLines 와 toLine 이 오면 거기가 끝이 아니다. ' +
        '`from`(시작 줄)과 `lines`(줄 수)로 이어 읽거나, search_code 로 줄 번호를 찾아 그 둘레만 읽는다.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '작업 폴더 기준 상대 경로 (하나만 읽을 때)' },
          paths: { type: 'array', items: { type: 'string' }, description: '읽을 경로 여럿 — 되도록 이쪽' },
          from: { type: 'number', description: '읽기 시작할 줄 번호(1부터). 긴 파일의 뒷부분을 읽을 때 준다' },
          lines: { type: 'number', description: '읽을 줄 수. 안 주면 상한까지 읽는다' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'read_image',
      description:
        '그림 파일을 **눈으로 본다**(png · jpg · webp · gif). 시안·화면 캡처·오류 사진처럼 ' +
        '글로 옮기면 사라지는 것을 볼 때 쓴다. 읽고 나면 그림이 대화에 붙어 그 다음 답에서 참조할 수 있다. ' +
        '코드나 텍스트 파일에는 쓰지 말 것 — 그건 read_file 이다.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: '작업 폴더 기준 상대 경로' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'read_issue',
      description:
        '이슈 한 장을 읽는다 — 제목·설명·완료 조건·상태·코멘트. ' +
        '맥락에는 지금 하는 이슈만 전문으로 실려 있고 나머지는 제목뿐이므로, ' +
        '다른 이슈가 무엇을 요구하는지 알아야 할 때 이걸로 가져온다. 승인이 필요 없다.',
      parameters: {
        type: 'object',
        properties: { key: { type: 'string', description: '이슈 키 (예: WGL-142)' } },
        required: ['key'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'search_docs',
      description:
        '팀 문서(이 에픽과 전체 공통의 **승인본**)를 찾는다 — 제목·본문·요약·핵심어·절 제목에서. ' +
        '맥락에는 요청과 맞는 절과 문서 목록 한 줄씩만 실려 있으므로, 거기 없는 규칙·결정·절차를 찾을 때 쓴다. ' +
        '찾을 말이 여럿이면 `queries` 에 한꺼번에 담는다. 승인이 필요 없다.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '찾을 말 (하나만 찾을 때)' },
          queries: { type: 'array', items: { type: 'string' }, description: '찾을 말 여럿 — 되도록 이쪽' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'read_doc',
      description:
        '팀 문서 하나의 **승인본**을 읽는다 — 절마다 제목과 본문. `doc` 에는 맥락 목록의 이름(D3)·문서 제목·' +
        'search_docs 가 준 id 중 하나를 준다. 긴 문서는 `section` 에 절 제목 일부를 주면 그 절만 온다. 승인이 필요 없다.',
      parameters: {
        type: 'object',
        properties: {
          doc: { type: 'string', description: '목록 이름(D3) · 문서 제목 · 문서 id' },
          section: { type: 'string', description: '절 제목 일부 — 주면 그 절만' },
        },
        required: ['doc'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'read_skill_file',
      description:
        '스킬에 딸린 파일을 읽는다. `/스킬` 로 불린 스킬의 본문이 `steps/…`·`template.md`·`{skill-root}/…` 같은 ' +
        '파일을 가리키면, 그 파일은 작업 폴더가 아니라 여기 있다. 본문이 시키는 때에 한 장씩 읽는다. 승인이 필요 없다.',
      parameters: {
        type: 'object',
        properties: {
          skill: { type: 'string', description: '스킬 이름 (예: bmad-create-prd)' },
          path: { type: 'string', description: '스킬 폴더 기준 경로 (예: steps/step-01-init.md). SKILL.md 는 본문이다.' },
        },
        required: ['skill', 'path'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'search_code',
      description:
        '작업 폴더 전체에서 문자열을 찾는다. 어느 파일을 읽어야 할지 모를 때 먼저 쓴다. ' +
        '**찾을 말이 여럿이면 `queries` 에 한꺼번에 담는다** — 하나씩 부르면 그만큼 왕복이 늘고, ' +
        '왕복 하나가 곧 사람이 기다리는 시간이다. 한 번에 8개까지 함께 찾는다.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '찾을 문자열 (하나만 찾을 때)' },
          queries: { type: 'array', items: { type: 'string' }, description: '찾을 문자열 여럿 — 되도록 이쪽' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'repo_map',
      description:
        '저장소의 **뼈대**를 한 번에 본다 — 구조적으로 중심인 파일과 그 안의 주요 심볼, ' +
        '각 심볼이 몇 곳에서 쓰이는지까지. 「이 코드베이스가 어떻게 생겼나」 같은 물음에는 ' +
        '파일을 하나씩 열거나 조사를 나누지 말고 **이걸 먼저 부른다** — 한 번이면 끝난다. ' +
        '많이 불리는 것이 먼저 나온다. 여기 없는 것은 search_code 로 찾는다.',
      parameters: {
        type: 'object',
        properties: {
          about: {
            type: 'string',
            description: '관심 있는 파일명이나 심볼 이름이 있으면 쉼표로. 그 주변이 먼저 나온다.',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'git_status',
      description: '작업 폴더의 git 상태를 본다. **무엇을 이미 고쳤는지** 모르면 같은 일을 반복한다.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'git_diff',
      description: '아직 커밋하지 않은 변경을 본다. 내가 방금 제안해 반영된 것도 여기 보인다.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: '특정 파일만 볼 때' } },
        required: [],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'git_log',
      description: '최근 커밋을 본다. 이 코드가 어떤 흐름으로 왔는지 볼 때 쓴다.',
      parameters: {
        type: 'object',
        properties: { limit: { type: 'integer', description: '개수 (기본 10)' } },
        required: [],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'enter_worktree',
      description:
        '격리된 작업 트리를 만들어 그 안에서 일한다. 사람의 작업 트리를 건드리지 않아야 할 때 쓴다. ' +
        '이후 모든 파일 도구와 명령은 이 트리 안에서만 움직인다. ' +
        '**커밋하거나 배포해 달라는 요청에는 쓰지 않는다** — 그 일은 사람이 지금 쓰는 가지에서 해야 한다(격리 트리의 커밋은 다른 가지에 남는다).',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string', description: '브랜치 이름 (agent/ 가 앞에 붙는다)' } },
        required: ['name'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'run_verify',
      description:
        '만든 것을 **스스로 돌려 본다.** 타입 검사·테스트·린트처럼 되돌릴 수 있는 확인 명령만 부를 수 있다. ' +
        '승인 없이 바로 돈다 — 확인은 바꾸는 일이 아니다. 실패하면 출력을 보고 고친 뒤 다시 부른다.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: '예: pnpm typecheck · pnpm test · tsc --noEmit' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'start_process',
      description:
        '**끝나지 않는 것 · 오래 걸리는 것**을 띄운다 — 개발 서버·감시 모드·워처, 그리고 **2분 넘게 걸리는 빌드**(docker build · 패키징). ' +
        '`propose_command` 는 끝날 때까지 기다리고 2분에서 끊는다. ' +
        '띄우고 손을 떼며, 출력은 `read_process_output` 으로 나중에 본다. ' +
        '사람이 «시작»을 눌러야 실제로 뜬다.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: '한 줄로. 셸 연산자(&&, |)는 쓸 수 없다.' },
          why: { type: 'string', description: '왜 띄우는지 한 문장' },
        },
        required: ['command', 'why'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'read_process_output',
      description:
        '띄워 둔 프로세스의 지금 상태와 최근 출력을 본다. 개발 서버가 떴는지, ' +
        '컴파일 오류가 났는지 확인할 때. 읽기만 하므로 승인이 필요 없다.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  /* ── 공유 브라우저 ──────────────────────────────────────
   *
   * 도구를 열다섯 개로 펼치지 않고 **넷으로 묶었다.** 도구 설명은 매 왕복마다
   * 통째로 실려 나가므로, 행위마다 도구를 하나씩 세우면 브라우저를 쓰지 않는
   * 세션까지 그 값을 낸다. 묶음의 경계는 «무엇을 하는가» 다 —
   * 구조 보기 · 만지기 · 뒤에서 무슨 일이 있었나 보기 · 스크립트.
   */
  {
    type: 'function' as const,
    function: {
      name: 'browser_snapshot',
      description:
        '지금 브라우저에 열린 페이지의 **구조를 본다** — 누를 수 있는 것과 글이 ' +
        '`ref_N` 참조와 함께 온다. 브라우저에서 무엇을 하려면 **언제나 여기서 시작한다**: ' +
        '`ref` 는 이 스냅샷이 발급하고, 페이지가 바뀌면 무효가 된다(그때는 다시 뜬다). ' +
        '그림이 필요한 게 아니라면 screenshot 보다 이쪽이 싸고 정확하다.',
      parameters: {
        type: 'object',
        properties: {
          ref: { type: 'string', description: '이 요소 아래만 본다. 긴 페이지에서 한 구역만 볼 때.' },
          maxNodes: { type: 'number', description: '요소 수 상한 (기본 400)' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'browser_act',
      description:
        '브라우저를 **연다·만진다** — 이동·클릭·입력·키·스크롤·선택. ' +
        '좌표가 아니라 `browser_snapshot` 이 준 `ref` 로 가리킨다. ' +
        '**자기 컴퓨터 주소(localhost · 127.0.0.1)는 스스로 연다** — 브라우저가 닫혀 있어도 ' +
        'navigate 하면 열린다. 방금 만든 화면을 확인할 때 사람에게 열어 달라고 하지 말 것. ' +
        '바깥 주소만 사람이 «브라우저» 판에서 «AI에 넘기기» 를 눌러야 하고, 그때는 ' +
        '«사람이 눌러야 합니다»(needs) 가 돌아온다 — 실패가 아니라 대기다. ' +
        '조작 뒤 `navigated: true` 면 페이지가 옮겨 간 것이니 스냅샷을 다시 뜬다.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['navigate', 'click', 'type', 'press', 'scroll', 'select'],
            description: 'navigate=주소로 이동(back·forward·reload 도 됨) · click=누르기 · type=칸 채우기 · press=키 하나 · scroll=굴리기 · select=드롭다운 고르기',
          },
          url: { type: 'string', description: 'navigate — 주소, 또는 back · forward · reload' },
          ref: { type: 'string', description: 'click · type · select — 스냅샷이 준 ref_N' },
          text: { type: 'string', description: 'type — 채울 글. 칸을 비우고 새로 친다.' },
          submit: { type: 'boolean', description: 'type — 다 치고 Enter 까지 (검색창)' },
          key: { type: 'string', description: 'press — Enter · Escape · Tab · ArrowDown 같은 키 이름' },
          value: { type: 'string', description: 'select — 고를 값' },
          direction: { type: 'string', enum: ['up', 'down', 'top', 'bottom'], description: 'scroll — 방향' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'browser_inspect',
      description:
        '페이지 **뒤에서 무슨 일이 있었나**를 본다 — 콘솔 오류·오간 요청·쿠키와 스토리지·' +
        '사람이 한 조작·본문 글·화면 그림. ' +
        '결함을 쫓을 때 여기가 근거다: 재현 절차를 사람에게 다시 묻지 말고 `events` 를 읽고, ' +
        '「안 됩니다」의 이유는 `console` 과 `network` 에 있다. ' +
        '쿠키·스토리지의 **값**은 기본적으로 오지 않는다(자격증명이다) — 이름·플래그·길이만 온다.',
      parameters: {
        type: 'object',
        properties: {
          what: {
            type: 'string',
            enum: ['state', 'text', 'screenshot', 'console', 'network', 'storage', 'events'],
            description: 'state=무엇이 열려 있고 어디까지 넘겨받았나 · text=본문 글 · screenshot=보이는 화면 그림 · console=콘솔 · network=오간 요청 · storage=쿠키·로컬·세션 · events=사람이 한 조작',
          },
          kind: { type: 'string', enum: ['cookie', 'local', 'session'], description: 'storage — 어느 저장소' },
          reveal: { type: 'boolean', description: 'storage — 값까지. 사람이 «값·스크립트 허용» 을 켜 두어야 한다.' },
          level: { type: 'string', enum: ['all', 'error'], description: 'console — 오류만 볼 것인가' },
          urlLike: { type: 'string', description: 'network — 주소에 이 글자가 든 것만' },
          requestId: { type: 'string', description: 'network — 한 요청만 자세히' },
          since: { type: 'number', description: 'events — 이 시각(ms) 이후 것만. 지난 턴에 읽은 것을 또 읽지 않게.' },
          limit: { type: 'number', description: '줄 수 상한 (기본 50)' },
        },
        required: ['what'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'browser_eval',
      description:
        '페이지 안에서 **자바스크립트를 돌린다.** 계산된 스타일·앱 내부 상태처럼 ' +
        '스냅샷으로는 안 보이는 것을 볼 때만. ' +
        '**다른 모든 경계를 넘을 수 있어** 사람이 «값·스크립트 허용» 을 따로 켜야 하고, ' +
        '켜지 않았으면 «사람이 눌러야 합니다» 가 돌아온다. ' +
        '클릭·입력을 이걸로 대신하지 말 것 — 그건 browser_act 이고, 그래야 타임라인에 남는다.',
      parameters: {
        type: 'object',
        properties: { script: { type: 'string', description: '마지막 식의 값이 결과가 된다.' } },
        required: ['script'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'write_todos',
      description:
        '긴 작업을 쪼개 할 일 목록으로 세운다. 하나를 끝낼 때마다 다시 불러 상태를 갱신한다. ' +
        '사람이 진행을 보고, 나도 내 위치를 잃지 않는다.',
      parameters: {
        type: 'object',
        properties: {
          todos: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string' },
                state: { type: 'string', enum: ['todo', 'doing', 'done'] },
              },
              required: ['text', 'state'],
            },
          },
        },
        required: ['todos'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'probe',
      description:
        '큰 조사를 여러 갈래로 **동시에** 나눠 본다. 각 갈래는 자기 맥락에서 따로 조사하고 결론만 돌려준다 — ' +
        '내 맥락이 조사 내용으로 가득 차지 않는다. 어디를 봐야 할지조차 모를 때 먼저 쓴다.',
      parameters: {
        type: 'object',
        properties: {
          questions: {
            type: 'array',
            description: '갈래마다 하나씩, 2~5개',
            items: { type: 'string' },
          },
        },
        required: ['questions'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'exit_plan_mode',
      description:
        '조사가 끝나 계획이 섰을 때 호출한다. 계획을 사람에게 보이고 승인을 받는다. ' +
        '**자동 승인이 켜져 있어도 이것은 항상 사람이 누른다.**',
      parameters: {
        type: 'object',
        properties: {
          plan: {
            type: 'array',
            description: '무엇을 어떤 순서로 할지',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string' },
                files: { type: 'array', items: { type: 'string' } },
              },
              required: ['text'],
            },
          },
          verify: { type: 'array', items: { type: 'string' }, description: '무엇으로 확인할지 (예: pnpm typecheck)' },
        },
        required: ['plan'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'edit_file',
      description:
        '파일의 **일부만** 고치자고 제안한다. 고칠 자리의 원문(`search`)과 바꿀 내용(`replace`)만 보낸다. ' +
        '파일이 길면 언제나 이걸 쓴다 — `propose_edit` 는 전체를 다시 써야 해서 비싸고 틀리기 쉽다. ' +
        '`search` 는 파일에 **딱 한 번** 나와야 하므로, 짧아서 여러 곳에 걸릴 것 같으면 앞뒤 줄을 붙인다. ' +
        '실제로 쓰지 않는다 — 사람이 «반영»을 눌러야 적용된다.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '작업 폴더 기준 상대 경로' },
          edits: {
            type: 'array',
            description: '고칠 자리들. 순서대로 적용되고, 하나라도 실패하면 전부 적용되지 않는다.',
            items: {
              type: 'object',
              properties: {
                search: { type: 'string', description: '파일에서 찾을 원문. 읽은 그대로 옮긴다.' },
                replace: { type: 'string', description: '그 자리에 넣을 내용. 비우면 삭제.' },
              },
              required: ['search', 'replace'],
            },
          },
          why: { type: 'string', description: '왜 이렇게 고치는지 한 문장' },
        },
        required: ['path', 'edits', 'why'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'propose_edit',
      description:
        '파일 **전체**를 이렇게 바꾸자고 제안한다. 새 파일을 만들거나 거의 전부를 다시 쓸 때만 쓴다 — ' +
        '일부만 고칠 거면 `edit_file` 이 훨씬 싸다. 실제로 쓰지 않는다 — 사람이 «반영»을 눌러야 적용된다.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content: { type: 'string', description: '고친 뒤의 파일 전체 내용' },
          why: { type: 'string', description: '왜 이렇게 고치는지 한 문장' },
        },
        required: ['path', 'content', 'why'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'publish_doc',
      description:
        '**팀 문서를 올리거나 고친다** — 바로 팀에 나가고, 같은 에픽에서 일하는 다른 사람의 AI 가 다음 턴에 읽는다. ' +
        'API 의 주소·요청·응답 모양, 화면 규칙, 데이터 구조, 팀이 함께 지켜야 할 결정을 **정하거나 바꿨을 때** 쓴다 — ' +
        '다른 개발자가 이 문서만 보고 자기 쪽 코드를 맞출 수 있게 쓴다. 세션 로그나 작업 일지를 올리지 않는다. ' +
        '같은 주제의 팀 문서가 이미 있으면(search_docs 로 찾는다) doc 에 그 id 를 주어 **고친다** — 문서를 새로 늘리지 않는다. ' +
        '본문은 마크다운으로, 「## 절」 단위로 쓴다(절이 근거의 단위다).',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '문서 제목 — 무엇에 관한 문서인지(예: 「주문 API」)' },
          content: { type: 'string', description: '문서 본문 전체(마크다운). 고칠 때도 **전체**를 보낸다' },
          doc: { type: 'string', description: '고칠 기존 팀 문서의 id. 새 문서면 비운다' },
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'propose_comment',
      description:
        '이슈에 코멘트를 남긴다. **이 턴이 끝나면 저절로 이슈에 붙는다**(사람이 누르지 않는다) — 그러니 팀이 읽어도 되는 말만 쓴다. ' +
        '세션 안에서 한 말은 **세션 밖에서 안 보인다.** 판단의 근거·막힌 지점·다음 사람이 알아야 할 것은 ' +
        '이걸로 이슈에 옮긴다. 세션 로그를 그대로 옮기지 말고, 이슈만 보는 사람이 읽을 말로 쓴다.',
      parameters: {
        type: 'object',
        properties: {
          body: { type: 'string', description: '코멘트 본문(마크다운). 이슈만 보는 사람이 읽을 말로' },
          key: { type: 'string', description: '이슈 키. 비우면 지금 이 이슈' },
        },
        required: ['body'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'propose_transition',
      description:
        '이슈 상태를 옮긴다. **이 턴이 끝나면 저절로 옮겨진다**(사람이 누르지 않는다) — 보드는 팀이 보는 화면이니 사실일 때만 쓴다. ' +
        '어디로 옮길 수 있는지는 read_issue 가 `transitions` 로 알려 준다. 거기 없는 곳은 제안할 수 없다. ' +
        '검증이 통과했고 완료 조건이 다 켜졌을 때 쓴다 — 「다 된 것 같다」로는 부족하다.',
      parameters: {
        type: 'object',
        properties: {
          to: { type: 'string', description: '옮길 상태 이름 — read_issue 의 transitions 에 있는 것' },
          why: { type: 'string', description: '왜 지금 옮겨도 되는지. 돌린 검증과 켜진 완료 조건을 근거로' },
          key: { type: 'string', description: '이슈 키. 비우면 지금 이 이슈' },
        },
        required: ['to', 'why'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'propose_command',
      description:
        '명령을 실행하자고 **제안**한다. 실제로 돌리지 않는다 — 사람이 «실행»을 눌러야 나간다. ' +
        '터미널에 치듯 한 줄로 낸다 — `a && b` · `a | b` 처럼 이어도 된다(이 컴퓨터의 셸이 푼다). ' +
        '`ssh 호스트 …` 로 시작하는 줄은 뒤가 통째로 장비에서 돈다 — 장비에서 여러 명령을 이으려면 `ssh 호스트 "a && b"` 로 묶는다. ' +
        '**입력을 받지 못한다** — 비밀번호나 확인을 묻는 명령은 실패한다. ' +
        '비밀번호·토큰 같은 인증 값을 지어내지 않는다(모르면 사람에게 묻는다).',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string' },
          args: { type: 'array', items: { type: 'string' } },
          why: { type: 'string' },
        },
        required: ['command', 'why'],
      },
    },
  },
]

/**
 * 되돌릴 수 없는 명령 분류.
 * **분류표에 없는 새 패턴은 보수적으로 비가역 취급한다**(시안 Code6) —
 * 모르는 것을 안전하다고 가정하면 언젠가 되돌릴 수 없는 일이 조용히 벌어진다.
 */

function isIrreversible(command: string, args: string[]): boolean {
  // 목록에 든 도구라도 고치는 인자(`--fix` · `-delete`)나 폴더 밖 경로가 붙으면 확인이 아니다
  return !verifyCheck([command, ...args].join(' ').trim()).ok
}

/**
 * 접히는 자리에 남길 말 — 무엇을 이미 했는지.
 *
 * `context.ts` 는 「언제 접을까」만 알고, 「접힌 자리에 뭘 적을까」는 여기서 준다.
 */
/**
 * 한 턴 안에서 접을 때의 글 — **지금 받은 요청을 맨 앞에 싣는다**(`observations.ts` 의 `FoldFrame`).
 * 접히는 것 가운데 앞의 `historyLen` 개는 지난 턴의 것이다 — 거기서 사람이 덧붙인 말은 «그때의 방향» 으로 따로 적는다.
 */
function foldNoteFor(request: string, historyLen: () => number) {
  return (folded: Array<Record<string, unknown>>, count: number): string | null => {
    const cut = Math.min(Math.max(historyLen(), 0), folded.length)
    const before = observe(folded.slice(0, cut))
    const now = observe(folded.slice(cut))
    return render({ ...merge([before, now]), steers: now.steers }, count, { request, earlierSteers: before.steers })
  }
}

/** 모델이 보낸 도구 인자 — JSON **객체**여야 한다. 깨졌으면 무엇이 깨졌는지 돌려준다. */
function parseArgs(raw: string | undefined): { args: Record<string, unknown> } | { error: string } {
  const text = raw && raw.trim() ? raw : '{}'
  try {
    const v = JSON.parse(text) as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { error: '객체가 아닙니다' }
    return { args: v as Record<string, unknown> }
  } catch (e) {
    return { error: e instanceof Error ? e.message : '형식 오류' }
  }
}

/** 브로커가 «그런 파일이 없다» 고 답했는가 — 앱은 `stat` 의 `ENOENT` 를 그대로 돌려준다. */
function isMissing(e: unknown): boolean {
  return !(e instanceof BrokerUnavailable) && /ENOENT|no such file/i.test(errorText(e))
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** 맞은 자리 앞뒤로 조금 — 검색 결과 한 줄에 앉을 만큼. 없으면 `null`. */
function snippet(text: string, q: string, pad = 40): string | null {
  const at = text.toLowerCase().indexOf(q.trim().toLowerCase())
  if (!q.trim() || at < 0) return null
  const from = Math.max(0, at - pad)
  const to = Math.min(text.length, at + q.trim().length + pad)
  return `${from > 0 ? '…' : ''}${text.slice(from, to).replace(/\s+/g, ' ').trim()}${to < text.length ? '…' : ''}`
}

/** 멈추느라 돌리지 못한 호출에도 응답 자리를 채운다 — 짝 없는 호출은 다음 요청을 깨뜨린다. */
function answerRest(messages: Array<Record<string, unknown>>, rest: ToolCall[]): void {
  for (const c of rest) {
    messages.push({ role: 'tool', tool_call_id: c.id, name: c.function?.name, content: UNANSWERED_TOOL })
  }
}

/**
 * 앞 턴의 스킬을 이어 싣는 분량과 거슬러 볼 턴 수. 전개본은 본문·단계가 앞에 오고 파일 목록이
 * 뒤에 오므로(`expandSkillCommand`), 머리부터 이만큼이면 절차는 남는다.
 */
const SKILL_CARRY_CHARS = 8_000
const SKILL_CARRY_TURNS = 10

/** 사람이 처리한 제안을 모델에게 알릴 때 산출물 하나에 쓰는 글자 수 — 출력·결과가 길면 자른다. */
const OUTCOME_ITEM_CHARS = 1_200
/**
 * 명령의 출력은 따로 넉넉히 준다 — 사람이 «실행» 을 누른 명령은 **이 한 줄이 모델이 결과를 보는 유일한 길**이다.
 * 1,200자에서 앞만 남기면 `xrandr` 처럼 긴 조회는 첫 항목만 보이고(모니터 넷 중 하나), 시험 출력은 끝의 요약이 사라진다.
 * 그래서 앞과 끝을 함께 남긴다(`cutEnds`). 저절로 돈 명령이 도구 결과로 받는 몫(8,000자)보다는 작다.
 */
const OUTCOME_COMMAND_CHARS = 6_000
/** 한 번에 알리는 전체 상한 — 이걸 넘는 것은 «외 N건» 으로 센다. */
const OUTCOME_TOTAL_CHARS = 12_000

/** 긴 글의 앞과 끝을 남긴다 — 가운데를 얼마나 뺐는지 적는다(조용히 자르지 않는다). */
/** 파일의 마지막 줄 — `줄 번호: 내용`. 끝의 빈 줄은 건너뛴다. */
function lastLineOf(text: string): string {
  const lines = text.split('\n')
  let i = lines.length - 1
  while (i > 0 && lines[i]!.trim() === '') i--
  return `${i + 1}: ${lines[i]!.slice(0, 240)}`
}
function cutEnds(text: string, limit: number): string {
  if (text.length <= limit) return text
  const head = Math.floor(limit * 0.6)
  const tail = limit - head
  return `${text.slice(0, head)}\n…(가운데 ${text.length - limit}자 생략)…\n${text.slice(text.length - tail)}`
}
/** 사람이 «반영»·«실행»·«건너뛰기» 를 누르는 제안들. 계획은 승인이 곧 새 턴이라 따로 알릴 것이 없다. */
const HUMAN_KINDS = ['edit', 'command', 'mcp_call', 'process', 'issue_comment', 'issue_transition']

/** 카드에 «무엇이 사람 대신 통과시켰나» 로 적는 이름 — 권한 무시 모드. */
const BYPASS_LABEL = '권한 무시 모드'

/** 도구 하나를 돌릴 때 함께 보는 이 턴의 사정. */
interface ToolGate {
  turnId: string
  autoApprove: boolean
  hooks: HookSpec[]
  /** 계획 모드 — 바꾸는 도구는 목록에서 빠지고, 불려도 돌지 않는다. */
  planMode: boolean
  /** 규칙·훅 파일을 못 읽었을 때의 사유 — 있으면 이 턴은 아무것도 저절로 반영·실행하지 않는다. */
  locked: string | null
  /**
   * **권한 무시 모드** — 사람이 이 세션에서 «묻지 말고 전부 해» 를 골랐다. 파일 쓰기·명령(되돌릴 수 없는 것 포함)·
   * MCP 호출·프로세스가 승인 카드 없이 바로 나간다. `ask` 규칙과 «사람이 확인» 표식도 지나간다.
   * **`deny` 규칙·제외 경로·승인 폴더 밖·프로젝트 훅은 그대로 막는다** — 그건 «물어보기» 가 아니라 «하지 않기» 다.
   * 지나간 것은 전부 기록에 남는다(`via: 'bypass'`).
   */
  bypass: boolean
}
const NO_GATE: ToolGate = { turnId: '', autoApprove: false, hooks: [], planMode: false, locked: null, bypass: false }

/** 사람이 처리한 제안 한 건을 모델이 읽을 한 줄(+출력)로. */
function outcomeLine(kind: string, p: Record<string, any>): string {
  const cut = (v: unknown) => {
    const t = typeof v === 'string' ? v : JSON.stringify(v ?? null)
    return t.length > OUTCOME_ITEM_CHARS ? `${t.slice(0, OUTCOME_ITEM_CHARS)}…` : t
  }
  if (kind === 'edit') return p.declined ? `- 건너뜀(반영하지 않음) — ${p.path}` : `- 반영함 — ${p.path}`
  if (kind === 'process') return p.declined ? `- 건너뜀(띄우지 않음) — ${p.command}` : `- 띄움 — ${p.command}`
  if (kind === 'issue_comment') return `- 코멘트 남김 — ${p.issueKey}`
  if (kind === 'issue_transition') return `- 상태 옮김 — ${p.issueKey} → ${p.toName}`
  if (kind === 'command') {
    if (p.declined) return `- 건너뜀(돌리지 않음) — 명령 ${p.command}`
    const r = (p.result ?? {}) as { exitCode?: number; stdout?: string; stderr?: string }
    const out = `${String(r.stdout ?? '')}\n${String(r.stderr ?? '')}`.trim()
    return `- 실행함 — 명령 ${p.command} → 종료 코드 ${r.exitCode ?? '?'}${out ? `\n  출력: ${cutEnds(out, OUTCOME_COMMAND_CHARS)}` : ''}`
  }
  // mcp_call
  const what = `MCP ${p.server} · ${p.tool}`
  if (p.declined) return `- 건너뜀(부르지 않음) — ${what}`
  if (p.error && p.result === undefined) return `- 실패 — ${what}: ${cut(p.error)}`
  return `- 실행함 — ${what}${p.error ? ' (도구가 오류로 답함)' : ''} → 결과: ${cut(p.result)}`
}

@Injectable()
export class AgentService {
  private readonly log = new Logger('agent')

  constructor(
    private readonly prisma: PrismaService,
    private readonly hub: BrokerHub,
    private readonly mcp: McpClient,
    /** 어떤 MCP 서버가 이 세션에 붙는지 아는 쪽 — 배포 설정 + 프로젝트 + 개인. */
    private readonly mcpServers: McpServerService,
    private readonly index: CodeIndexService,
    private readonly keys: LlmKeyService,
    /** 어디로 옮길 수 있는지를 아는 쪽. **판정은 여기 하나뿐이다** — 세션이 따로 세지 않는다. */
    private readonly transitions: TransitionService,
    /** 근거를 함께 쓰는 산출물 저장 — 근거 없는 산출물은 여기서 튕긴다(A-12). */
    private readonly runs: RunService,
    /**
     * **사람이 누르지 않고 나가는 일도 기록부에 남는다**(A-7) — 자동 승인·allow 규칙으로 바로 쓴 파일,
     * allow 규칙·확인 명령으로 바로 돌린 명령, 등록의 자동 승인으로 바로 부른 MCP 도구, 카드 없이 만든
     * 격리 트리(`enter_worktree` — `git worktree add -B` 는 같은 이름 브랜치를 리셋한다).
     * 모두 사람의 컴퓨터·바깥 서버에 닿아 되돌릴 수 없으므로 행위 **전**에 적고, 적지 못하면 하지 않는다
     * (`audit.before`). 그때는 그 자리의 원래 실패 길로 간다 — 쓰기·실행이 실패한 것과 같이 보인다.
     * 행위자는 `ai`, `actorId` 는 세션 주인이다(worker 에는 요청의 사람이 없다 · `audit-detail.ts`).
     */
    private readonly audit: AuditService,
    /** 세션이 팀 문서를 올리고 고친다(`publish_doc`) — 쓰기는 문서 서비스가 한다(게시본 · 색인 · 기록). */
    private readonly docs: DocService,
    /** 팀 컨벤션 — 이 프로젝트의 코딩 세션이 늘 따르는 규칙. 매 턴 맥락에 싣는다(R-144). */
    private readonly conventions: ConventionService,
    /** 모델 호출을 Cursor SDK 로 돌리는 자리(`CODE_ENGINE=cursor`). 꺼져 있으면 `callLlmWith` 가 `LLM_*` 로 간다. */
    private readonly cursor: CursorEngine,
  ) {}


  /**
   * 턴 하나를 끝까지 굴린다. 실패해도 **왜 멈췄는지 남기고** 끝낸다 —
   * 「도는 중」인 채로 버려두지 않는다.
   */
  async runTurn(
    turnId: string,
    runId: string,
    sessionId: string,
    /** 사람이 친 그대로 — 기록·문서 선별·화면은 이걸 쓴다. */
    input: string,
    /**
     * `prompt` — 모델이 받는 말. `/스킬` 이면 전개본이다(딸린 파일은 목록만, `'tool'` 모드).
     * `skill` — 이 턴이 스킬로 풀렸는가. 그러면 `read_skill_file` 이 실린다.
     */
    opts: { prompt?: string; skill?: boolean } = {},
  ): Promise<void> {
    // Cursor 실행기가 켜져 있으면 턴을 그 범위 안에서 돌린다 — 턴이 끝나면(성공 · 실패 · 중단) 도는 Cursor 실행이 끊긴다.
    if (this.cursor.on() && !this.cursor.inTurn()) {
      return this.cursor.scope(sessionId, turnId, () => this.runTurn(turnId, runId, sessionId, input, opts))
    }
    const prompt = opts.prompt ?? input
    let seq = 0
    const step = async (kind: string, label: string, detail?: unknown) => {
      seq += 1
      const row = await this.prisma.runStep.create({
        data: { id: ulid(), runId, seq, kind, label, state: 'running', detail: (detail ?? null) as any },
      })
      return row.id
    }
    const finish = async (id: string, state: string, detail?: unknown) => {
      await this.prisma.runStep.update({
        where: { id },
        // 끝난 시각을 남긴다 — 이게 없으면 「어느 단계가 오래 걸렸나」를 아무도 못 답한다
        data: { state, endedAt: new Date(), ...(detail !== undefined ? { detail: detail as any } : {}) },
      })
    }
    /**
     * 이 턴에서 오간 것 — 루프가 돌기 시작하면 채워진다. 실패·중단으로 끝나도 **여기까지는 남긴다.**
     * 안 남기면 다음 턴의 모델은 사람이 방금 무엇을 시켰는지조차 모르고, 「아까 그거」가 통하지 않는다.
     */
    let messages: Array<Record<string, unknown>> = []
    let historyLen = -1
    /**
     * 모델에게는 전개본을 보냈지만 **기록에는 사람이 친 것**을 남길 메시지들.
     *
     * 전개본을 그대로 저장하면 그 턴이 앞 대화로 실릴 때마다 스킬 본문(수천 자)이 다시 실리고,
     * 스킬을 부른 턴이 늘수록 창이 그것으로 찬다. 절차는 가장 최근 것 하나만 따로 이어 싣는다
     * (`carriedSkill`).
     */
    const rawOf = new Map<Record<string, unknown>, string>()
    /** 이 턴에서 오간 것을 저장할 모양으로 — 짝 없는 도구 호출을 채우고, 왜 멈췄는지 한 줄을 붙인다. */
    const record = (note: string | null): Array<Record<string, unknown>> => {
      const own = historyLen >= 0
        ? pairToolCalls(messages.slice(1 + historyLen)).map((m) => (rawOf.has(m) ? { role: 'user', content: rawOf.get(m) } : m))
        : [{ role: 'user', content: input }]
      return note ? [...own, { role: 'user', content: note }] : own
    }
    /** 끼어든 말 — 모델에게는 전개본, 기록과 화면에는 친 그대로. */
    const pushSteer = async (m: { text: string; raw?: string }) => {
      const msg = { role: 'user', content: `[진행 중에 사람이 덧붙였습니다] ${m.text}` }
      if (m.raw) rawOf.set(msg, `[진행 중에 사람이 덧붙였습니다] ${m.raw}`)
      messages.push(msg)
      const shown = m.raw ?? m.text
      /*
        알림은 적는 순간 끝난 일이다. 닫지 않으면 «도는 중» 으로 남아, 화면의 「지금 하는 일」 이 몇 분이고
        「끼어듦: …」 을 가리켰다(2026-11-20) — 사람은 AI 가 자기 말에 멈춰 선 줄 안다.
      */
      const id = await step('note', `끼어듦: ${shown.slice(0, 40)}${shown.length > 40 ? '…' : ''}`, { text: shown })
      await finish(id, 'done')
    }
    const fail = async (reason: string) => {
      /**
       * **사람이 먼저 끝낸 것을 덮지 않는다.** 중단(`cancelled`)된 턴·런을 여기서 `failed` 로
       * 쓰면 「내가 멈췄다」가 「고장 났다」로 바뀐다. 도는 중일 때만 바꾼다(실행은 `RunService` 가 같은 규칙).
       */
      await this.runs.failRun(runId, reason)
      const moved = await this.prisma.sessionTurn.updateMany({
        where: { id: turnId, state: 'running' },
        data: { state: 'failed', messages: record(`[이 턴은 끝나지 못했습니다 — ${reason}]`) as any },
      })
      if (moved.count === 0) {
        await this.prisma.sessionTurn.updateMany({
          where: { id: turnId, state: 'cancelled' },
          data: { messages: record(`[사람이 이 턴을 중단했습니다 — 그 뒤 오류: ${reason}]`) as any },
        })
      }
    }

    try {
      const session = await this.prisma.workSession.findUnique({ where: { id: sessionId } })
      if (!session) return await fail('세션이 사라졌습니다.')

      const grants = await this.prisma.localGrant.findMany({ where: { sessionId, revokedAt: null } })
      const work = grants.find((g) => g.tier === 'work')
      if (!work) {
        // **무엇이 문제인지 말한다.** 「폴더를 승인하세요」만 있으면, 읽기로 승인해
        // 둔 사람은 「승인했는데?」 하고 막힌다 — 실제로 그렇게 막혔다.
        const readOnly = grants.filter((g) => g.tier !== 'work')
        return await fail(
          readOnly.length > 0
            ? `승인된 폴더가 읽기 전용입니다 — ${readOnly.map((g) => g.path).join(', ')}. ` +
              '정보 판의 «로컬 접근 관리»에서 편집을 허용하세요.'
            : '승인된 폴더가 없습니다. 정보 판의 «로컬 접근 관리»에서 폴더를 승인하세요.',
        )
      }
      /**
       * **이 사람의 컴퓨터로 향하는 손잡이 — 이 세션의 폴더로 묶는다.**
       *
       * 서비스는 싱글턴이라 `this` 에 들고 있을 수 없다 — 두 사람의 턴이 동시에
       * 돌면 뒤에 온 쪽이 앞의 것을 덮어쓰고, 남의 파일을 만지게 된다.
       * 턴마다 세션 주인으로 새로 얻어 아래로 넘긴다.
       *
       * 폴더까지 묶는 이유는 **한 사람이 에픽마다 세션을 열기 때문**이다. 묶지
       * 않으면 모든 명령이 «앱이 가장 최근에 연 폴더» 로 가고, 사람이 옆 세션을
       * 열어 본 것만으로 이 턴이 남의 저장소에서 돈다.
       */
      const broker = this.hub.for(session.ownerId, work.path)

      if (!broker.available()) {
        return await fail('로컬 브로커에 연결할 수 없습니다. 데스크탑 앱이 켜져 있고 폴더가 승인되어 있어야 합니다.')
      }

      /**
       * **앱이 이 폴더를 열고 있는가.**
       *
       * 예전에는 「승인한 폴더 ≠ 앱이 연 폴더」면 턴을 실패시켰다. 폴더가 연결의
       * 성질이라 앱이 한 번에 하나만 열 수 있었기 때문인데, 그 탓에 에픽이 다른
       * 세션을 번갈아 열면 **양쪽 다 「폴더가 바뀌었습니다」로 막혔다.**
       * 이제 앱은 여러 폴더를 함께 연다 — 그래서 질문이 「같은가」가 아니라
       * 「열려 있는가」로 바뀐다. 안 열려 있으면 그 세션을 화면에서 한 번 열면 된다.
       */
      if (!broker.serving()) {
        const open = broker.openWorkdirs()
        return await fail(
          `데스크탑 앱이 이 세션의 승인 폴더를 열고 있지 않습니다.\n` +
          `  승인: ${work.path}\n` +
          `  앱이 연 폴더: ${open.length > 0 ? open.join(' · ') : '없음'}\n` +
          '화면에서 이 세션을 한 번 열면 앱이 그 폴더를 함께 엽니다.',
        )
      }

      const project = await this.projectRules(broker)
      // 프로젝트가 적어 둔 권한 규칙 — 없으면 코드에 박힌 것만 돈다
      const { rules, error: rulesError, unreadable: rulesUnreadable } = await this.permissionRules(broker)
      const { hooks, error: hooksError, unreadable: hooksUnreadable } = await this.projectHooks(broker)
      /**
       * **규칙·훅 파일이 있는데 못 읽었으면 이 턴은 아무것도 저절로 하지 않는다.**
       *
       * 전에는 «없다» 와 «못 읽었다» 를 같이 취급해 규칙 없이 돌았다 — 팀이 막아 둔 경로·명령이
       * 브로커가 한 번 늦게 답한 것만으로 풀렸다. 모르는 규칙은 막는 규칙일 수 있다.
       * 읽기는 그대로 하고, 쓰기·실행·브라우저 조작·MCP 는 사람이 누르게 둔다.
       */
      const locked = rulesUnreadable || hooksUnreadable
        ? '권한 규칙·훅 파일을 읽지 못해 이 턴은 자동으로 반영·실행하지 않습니다.'
        : null
      for (const err of [rulesError, hooksError]) {
        if (!err) continue
        // **조용히 무시하지 않는다.** 규칙이 안 먹는 줄 모르면 사람은 막혔다고 믿고 일한다.
        await this.prisma.artifact.create({
          data: { id: ulid(), runId, kind: 'note', payload: { text: locked ? `${err} ${locked}` : err } as any },
        })
      }
      // 그림을 실을 수 있는 모델인지 판단할 때 쓴다 — 판정도 그 사람 이름으로 나간다.
      const apiKey = await this.keys.keyFor(session.ownerId)
      const built = await this.buildContext(sessionId, input, await this.contextLimit())
      const context = built.text
      // 이 턴의 문서 목록(`D1`…) — `read_doc` 이 목록 이름으로 문서를 찾을 때 쓴다.
      this.rememberCatalog(sessionId, built.docs.catalogDocs)
      {
        // 무엇을 싣고 무엇을 목록으로만 두고 무엇을 뺐는지 — 「왜 그 문서를 안 봤나」의 답(A-9).
        const id = await step('note', reportLabel(built.docs.report), built.docs.report)
        await finish(id, 'done')
      }
      // **색인이 있다는 걸 모델이 알아야 쓴다.** 도구 목록에 있다고 쓰는 게 아니라,
      // 「지금 그게 쓸모 있는 상태인가」를 알아야 파일을 하나씩 여는 대신 부른다.
      // 지도는 앱이 들고 있다 — 물어본다. 못 물어보면 «없음» 이고, 그러면 모델은
      // 파일을 하나씩 여는 쪽으로 간다(그게 맞다).
      // 교환대는 앱이 끊기면 **약속을 돌려주기 전에** 던진다 — `.catch` 만으로는 못 받는다.
      const raw = await Promise.resolve().then(() => broker.indexStatus()).catch(() => null)
      const indexed = raw && raw.state !== 'none'
        ? { state: raw.state, symbolCount: raw.symbolCount ?? 0, fileCount: raw.fileCount ?? 0 }
        : null
      const style = await this.outputStyle(broker)
      const denied = deniedPathsNote(rules)
      /**
       * **앞 턴에서 펼친 스킬을 이어 싣는다.** 기록에는 `/이름` 한 줄만 남기므로(위 `rawOf`), 다음 턴의
       * 「다음 단계 해 줘」에서 모델은 절차를 잊는다. 이번 요청이 스킬이 아니면 가장 최근 것 하나만,
       * 분량 안에서 싣는다 — 문서 세션과 같은 규칙이다.
       */
      const carried = opts.skill ? '' : await this.carriedSkill(sessionId, turnId)
      const system = this.systemPrompt(
        session.planMode, work.path,
        carried ? `${context}\n\n## 이어 가는 스킬 — 앞 턴에서 불렀다. 그 절차를 이어 간다\n${carried}` : context,
        project, indexed, style, denied, session.bypassPermissions === true,
      )

      // **지난 턴을 이어 붙인다.** 없으면 매 턴이 기억을 잃고 처음부터 시작한다.
      const history = await this.history(sessionId, turnId)
      /**
       * **지난 턴 뒤에 사람이 누른 것을 알린다.** 제안은 대기가 아니라 후속 호출이라, 사람이
       * «반영»·«실행» 을 눌러도 그 결과는 모델에게 돌아갈 길이 없었다 — 다음 턴의 모델은
       * 자기가 낸 편집이 들어갔는지, 명령이 무엇을 찍었는지 모른 채 같은 제안을 또 낸다.
       */
      const settled = await this.drainOutcomes(await this.recentRunIds(sessionId, turnId), turnId, '지난 응답 뒤에')
      // 지난 턴 뒤에 남이 올리거나 고친 팀 문서 — 사람이 «이 문서 봐» 하고 건네지 않아도 알게 한다
      const changed = await this.changedDocsNote(sessionId, turnId, session.epicId, session.ownerId).catch(() => null)
      const asked: Record<string, unknown> = { role: 'user', content: prompt }
      if (prompt !== input) rawOf.set(asked, input)
      messages = [
        { role: 'system', content: system },
        ...history,
        ...(settled ? [{ role: 'user', content: settled }] : []),
        ...(changed ? [{ role: 'user', content: changed }] : []),
        asked,
      ]
      historyLen = history.length
      /** 이 턴의 메시지가 시작되는 자리 — 원장(`ledger.ts`)은 이 뒤의 것만 본다. */
      const turnFrom = messages.length
      /** 지난 턴에서 사람이 한 말과 넘어온 할 일 — 턴 내내 바뀌지 않는다. */
      const ledgerBase = await this.ledgerBase(sessionId, turnId).catch(() => ({ said: [] as string[], carriedTodos: [] as LedgerTodo[] }))
      /** 팀 컨벤션 — 원장이 이 요청과 맞는 것만 골라 맨 끝에 다시 싣는다(`relevantRules`). */
      const teamRules = await this.conventions.rulesFor(await currentProjectId(this.prisma)).catch(() => [] as string[])

      let toolSteps = 0
      let lastSignature = ''
      let repeats = 0
      /** 바로 앞 호출이 돌려준 것 — 같은 호출이라도 결과가 달라지면 되풀이가 아니라 «진행을 보는 것» 이다. */
      let lastResult = ''
      /** 바꾼 것 없이 같은 것을 몇 번 다시 봤나 — 무언가를 바꾸면 비운다(`countReread`). */
      const rereads = new Map<string, number>()
      /** 접을 때 남길 글 — 이 턴의 요청을 맨 앞에 싣는다. */
      const noteNow = foldNoteFor(input, () => historyLen)
      /** 왜 답을 못 내고 멈췄나 — 반복·상한·중단. 없으면 모델이 스스로 답을 냈다. */
      let stopReason: string | null = null
      let answered = false
      let cancelled = false
      /** 답 본문이 빈 응답을 한 번 되물었는가 — 두 번은 묻지 않는다. */
      let askedForText = false
      /**
       * **맡긴 일의 첫 턴인가** — 서버 작업 공간에서 돌고 앞선 대화가 없다. 앞에 사람이 없는 턴이다.
       * 이어지는 턴은 사람이 세션에 들어와 말을 건 것이라 여기 들지 않는다(물음에 답만 하고 끝나도 된다).
       */
      const unattended = workspaceIdOf(work.path) !== null && history.length === 0 && !session.planMode
      /** 이 턴에서 무언가를 바꾸거나 남기는 도구를 부른 적이 있는가(`ACTING_TOOLS`). */
      let acted = false
      /** 「하겠다」 고만 하고 끝내려는 응답을 한 번 되물었는가 — 두 번은 묻지 않는다. */
      let nudged = false
      // 워크트리가 켜져 있으면 파일 도구가 그 안에서만 움직인다.
      // `root` 는 이 세션이 승인한 폴더 — 도구 하나하나가 **그 폴더로** 나가야 한다.
      const wt = { branch: session.worktreeBranch, path: session.worktreePath, root: work.path }
      // MCP — 붙지 않으면 빈 목록이고, 세션은 그대로 돈다.
      // **등록은 세 자리에서 온다**: 배포 설정 · 이 프로젝트 · 세션 주인 개인.
      // 다만 **붙지 않은 것은 세션에 보인다** — 로그에만 남기면 사람은 「도구가 왜 없지」로 끝난다.
      const mcpNote = async (text: string) => {
        await this.prisma.artifact.create({ data: { id: ulid(), runId, kind: 'note', payload: { text } as any } })
      }
      let servers: McpServer[] = []
      try {
        servers = await this.mcpServers.forSession(session.ownerId, await this.sessionProjectId(sessionId))
      } catch (e) {
        await mcpNote(`MCP 등록을 읽지 못해 이 턴에는 MCP 도구가 없습니다. ${e instanceof Error ? e.message : String(e)}`)
      }
      const mcpTools = servers.length ? await this.mcp.load(sessionId, servers) : []
      const silent = servers.filter((s) => !mcpTools.some((t) => t.serverId === s.id))
      if (silent.length > 0) {
        await mcpNote(`MCP 서버에서 도구를 받지 못했습니다. ${silent.map((s) => s.name).join(', ')}. 붙지 못했거나 내놓은 도구가 없습니다.`)
      }

      /**
       * **이 턴의 형편** — 여기서 한 번 세우고 홉마다 다시 본다.
       *
       * 「부를 수 없는 도구는 안 싣는다」의 근거다. 브라우저·프로세스는 턴 도중에
       * 생길 수 있으므로(모델이 `start_process` 를 부르면 그 순간부터 있다) 홉마다
       * 다시 읽는다. 나머지는 턴 내내 안 바뀐다.
       */
      const ctxBase = {
        planMode: session.planMode,
        issue: !!session.currentIssueId,
        // 스킬 문서가 맥락에 실렸을 때만 그 파일을 더 열어 볼 이유가 있다 — 팀 문서 부분은 빼고 본다
        // 이번 요청이 스킬로 풀렸거나 앞 턴의 스킬을 이어 가면 그 파일을 열 이유가 있다
        skill: !!opts.skill || !!carried || /스킬|skill/i.test(built.docText ? context.replace(built.docText, '') : context),
        docs: built.docs.report.scope > 0,
        // 서버 작업 공간은 그 자체가 버려도 되는 격리된 자리다 — 그 안에서 또 격리 트리로 들어가지 않는다(T-20)
        worktree: !!session.worktreePath || workspaceIdOf(work.path) !== null,
        vision: await visionAvailable(apiKey).catch(() => true),
      }
      /**
       * 브라우저가 이 세션에 넘어와 있는가 — 안 떴으면 «보는» 도구 셋이 빠진다.
       *
       * **묻는 것도 왕복이다.** 홉마다 물으면 줄이려던 시간을 다시 쓴다. 상태는
       * 턴 도중에 바뀔 수 있지만(모델이 navigate 로 열 수 있다) 초 단위로 바뀌지는
       * 않으므로, 잠깐 들고 있다가 다시 묻는다.
       */
      let browserSeen: { at: number; on: boolean } | null = null
      const browserOn = async (): Promise<boolean> => {
        if (browserSeen && Date.now() - browserSeen.at < BROWSER_STATE_TTL_MS) return browserSeen.on
        let on = true
        try {
          const st = (await broker.browser({ action: 'state' })) as { open?: boolean; granted?: boolean; auto?: boolean } | null
          on = !!st?.open && (st.granted === true || st.auto === true)
        } catch {
          // 못 물어봤으면 **있다고 본다** — 없다고 단정해 빼면 사람에게는 기능이 사라진 것이다
          on = true
        }
        browserSeen = { at: Date.now(), on }
        return on
      }

      // **원본과 보내는 것을 가른다.** `messages` 는 이 턴의 기록이라 그대로 저장되고,
      // 창이 차면 `applyTrim` 이 만든 사본만 모델에게 간다 (v1 명세 §2.4).
      let level: 0 | 1 | 2 = 0

      for (let hop = 0; hop < MAX_HOPS; hop++) {
        /**
         * **사람이 턴을 중단했는가.** 끼어든 말을 읽는 자리와 같은 자리에서 본다 — 도는 중인
         * 도구를 끊지는 못하지만, 중단된 턴이 다음 왕복을 시작하고 다음 쓰기를 내는 일은 없다.
         */
        if ((await this.turnFlags(turnId)).state === 'cancelled') {
          cancelled = true
          const id = await step('note', '사람이 턴을 중단했습니다. 여기서 멈춥니다')
          await finish(id, 'done')
          break
        }
        // 이 턴에서 낸 제안을 사람이 **도는 동안** 눌렀으면 그것도 다음 판단에 닿게 한다
        const meanwhile = await this.drainOutcomes([runId], turnId, '진행 중에')
        if (meanwhile) messages.push({ role: 'user', content: meanwhile })

        // **사람이 끼어들었는가.** 도구 호출 사이가 안전한 자리다 — 실행 중인
        // 동작을 끊지 않으면서, 다음 판단에는 반영된다.
        for (const m of await this.drainSteer(turnId)) await pushSteer(m)

        /**
         * **사람이 접은 것은 유효 집합에서 뺀다.**
         *
         * 부탁으로 두면 모델은 「한 번만 더」 하고 돌 수 있고, 그러면 「멈춰」를 누른
         * 사람은 자기가 누른 것이 먹혔는지 알 수 없다. 계획 모드와 같은 모양으로 —
         * 거절이 아니라 **호출 자체가 불가능**하게 한다.
         *
         * 접혔다는 사실은 말로도 한 번 전한다. 도구만 조용히 빼면 모델은 왜 그 길이
         * 막혔는지 모른 채 다른 길로 같은 일을 하려 든다.
         */
        const stops = await this.drainStopped(turnId)
        for (const s of stops) {
          messages.push({
            role: 'user',
            content: `[사람이 ${s.what}를 접었습니다] 더 부르지 마세요. 지금까지 안 것으로 판단하고 이어가세요.`,
          })
          await step('note', `${s.what} 접음: 사람이 눌렀습니다`)
        }
        const banned = stoppedTools(await this.stoppedOf(turnId))

        /**
         * **생각하는 시간을 화면에 보이게 한다.**
         *
         * 전에는 이 한 줄이 수십 초를 먹는 동안 화면에 아무 단계도 안 생겼다 —
         * 첫 도구 호출이 나와야 뭐라도 떴으니, 사람이 보는 것은 「실행 중」 넉 자뿐이었다.
         * 멈춘 턴과 생각하는 턴이 화면에서 똑같이 생겼다는 뜻이다.
         *
         * 단계는 **생각이 실제로 올 때만** 만든다. 생각을 안 내놓는 모델에서
         * 늘 빈 「생각」 칸이 생기면 그건 소식이 아니라 잡음이다.
         */
        let thinkId: string | null = null
        /**
         * **답도 쓰이는 대로 보인다.**
         *
         * 생각만 흘리고 답은 끝에 통째로 떨구면, 긴 답일수록 마지막 몇십 초가 다시
         * 빈 화면이 된다. 답은 이 턴의 본문이므로 «생각» 칸이 아니라 **본문 자리**에
         * 흐른다 — 다 쓰이면 그 자리가 그대로 최종 답이 된다.
         */
        let draftId: string | null = null
        const ctx: ToolContext = {
          ...ctxBase,
          browser: await browserOn(),
          process: (await this.prisma.longProcess.count({ where: { sessionId, state: 'running' } })) > 0,
        }
        /*
          **보내기 전에 창에 맞춘다.** 단계는 측정된 토큰으로 오르는데, 지난 턴이 길게 쌓인 세션은 첫 요청부터
          창의 몇 배를 싣는다 — 그 요청이 돌아오지 못하면 단계도 오르지 않아 세션이 영영 실패한다(`fitToWindow`).
          여기서 오른 단계도 턴 끝에 DB 접기(`fold`)로 이어진다.
        */
        const windowTokens = await this.contextLimit()
        const fitted = fitToWindow(messages, level, windowTokens, noteNow)
        if (fitted.level !== level) {
          console.log(
            `[맥락] 세션 ${sessionId} · 보내기 전 어림 ${roughTokens(messages).toLocaleString()}/${windowTokens.toLocaleString()} 토큰 ` +
              `→ ${fitted.level === 1 ? '오래된 도구 결과를 치움' : '앞선 대화를 접음'}`,
          )
          level = fitted.level
        }
        /*
          **일의 상태를 맨 끝에 싣는다**(`ledger.ts`) — 지금 받은 요청 · 사람이 바로잡은 말 · 할 일 · 이미 돌린 명령과 그 끝.
          기록(`messages`)에는 남기지 않는다: 왕복마다 새로 지어 보내는 사본에만 붙인다. 계획 모드에도 싣는다(요청과 정정은 같다).
        */
        const state = renderLedger({
          request: input, turn: messages.slice(turnFrom),
          said: ledgerBase.said, carriedTodos: ledgerBase.carriedTodos, isCorrection, first: hop === 0,
          conventions: teamRules,
        })
        /**
         * **Cursor 실행기에서는 턴의 첫 왕복에만 싣는다.** 이 글은 «창이 좁아 잊는 모델» 을 위해 매번 새로 지어 붙이는 사본인데,
         * Cursor 는 받은 글을 자기 대화에 그대로 쌓는다 — 왕복마다 실으면 도구 결과 뒤에 한 장씩 겹쳐 남는다(서른 번이면 서른 장).
         * 대화는 Cursor 가 스스로 들고 있으니, 지난 턴에서 넘어온 것(바로잡은 말 · 남은 할 일)을 알리는 첫 장이면 된다.
         */
        const attach = !!state && !(this.cursor.on() && hop > 0)
        const outgoing = attach ? [...fitted.sent, { role: 'user', content: state }] : fitted.sent
        const reply = await this.callLlm(
          session.ownerId, outgoing, ctx, mcpTools, banned,
          async ({ reasoning, content }) => {
            if (reasoning) {
              if (thinkId) await this.prisma.runStep.update({ where: { id: thinkId }, data: { detail: { text: reasoning } as any } })
              else thinkId = await step('think', '생각하는 중', { text: reasoning })
            }
            if (content) {
              if (draftId) await this.prisma.artifact.update({ where: { id: draftId }, data: { payload: { text: content, streaming: true } as any } })
              else {
                draftId = ulid()
                await this.prisma.artifact.create({
                  data: { id: draftId, runId, kind: 'answer', payload: { text: content, streaming: true } as any },
                })
              }
            }
          },
        )
        if (thinkId) await finish(thinkId, 'done', { text: reply.reasoning ?? '' })

        /**
         * **흘려보낸 글이 답이 아니면 지운다.**
         *
         * 도구를 부르기로 한 응답에도 앞말이 붙을 때가 있다(「먼저 파일을 보겠습니다」).
         * 그건 답이 아니라 과정이고, 남겨 두면 한 턴에 답이 여러 개 있는 것처럼 보인다.
         */
        const dropDraft = async () => {
          if (!draftId) return
          await this.prisma.artifact.delete({ where: { id: draftId } }).catch(() => undefined)
          draftId = null
        }
        const calls: ToolCall[] = reply.tool_calls ?? []

        // 방금 요청이 **실제로** 쓴 토큰으로 다음 호출의 정리 단계를 정한다
        const before: 0 | 1 | 2 = level
        level = await this.trimLevel(reply.promptTokens, level)
        if (level !== before) {
          // 창이 차서 무언가를 버렸다는 건 **드러나야 한다.** 조용히 접으면
          // 나중에 «모델이 왜 아까 본 걸 잊었지» 를 설명할 방법이 없다.
          const limit = await this.contextLimit()
          const what = level === 1 ? '오래된 도구 결과를 치움' : '앞선 대화를 접음'
          console.log(
            `[맥락] 세션 ${sessionId} · ${reply.promptTokens.toLocaleString()}/${limit.toLocaleString()} 토큰 ` +
              `(${Math.round((reply.promptTokens / limit) * 100)}%) → ${what}`,
          )
        }

        if (calls.length === 0) {
          // 도구를 더 부르지 않는다 = 말할 준비가 됐다는 뜻.
          //
          // **끝내기 전에 한 번 더 본다.** 도구 호출 경계에서만 집으면, 마지막 홉에
          // 들어온 말은 닿을 자리가 없다 — 사람은 「그만」이라 했는데 하던 걸
          // 끝까지 하는 걸 보게 된다. 여기가 마지막 기회다.
          const late = await this.drainSteer(turnId)
          if (late.length > 0) {
            // 사람이 덧붙였으면 방금 쓰던 답은 답이 아니게 된다 — 갱신된 답이 곧 온다
            await dropDraft()
            if (reply.content) messages.push({ role: 'assistant', content: reply.content })
            for (const m of late) await pushSteer(m)
            continue
          }

          const text = String(reply.content ?? '').trim()
          /**
           * **맡긴 일을 «하겠습니다» 로 끝내지 않는다.**
           *
           * 작은 모델은 파일을 읽고 「먼저 src/cart.js 를 수정하겠습니다」 라고 말한 뒤 도구를 부르지 않고 끝낸다.
           * 사람이 앞에 있으면 「계속」 한마디면 되지만, 맡긴 턴에는 그 말을 해 줄 사람이 없다 — 턴은 «완료» 로 서고
           * 맡김은 «바뀐 것 없음» 으로 닫힌다. 아무것도 바꾸거나 남기지 않은 채 끝내려 하면 한 번 되묻는다.
           * 글의 말투를 보고 가리지 않는다(«하겠습니다» 를 찾지 않는다) — 한 일이 없다는 사실만 본다.
           */
          if (text && unattended && !acted && !nudged) {
            nudged = true
            await dropDraft()
            messages.push({ role: 'assistant', content: text })
            messages.push({
              role: 'user',
              content:
                '[앞에 사람이 없습니다] 아직 아무것도 바꾸지 않았습니다. 하겠다고 한 일을 지금 도구로 직접 하세요(파일 고치기 · 명령 실행). ' +
                '고칠 것이 없다고 판단했다면 그 근거를 이슈의 코멘트로 남기고 끝내세요.',
            })
            const id = await step('note', '바꾼 것 없이 끝내려 해서 한 번 되물었습니다')
            await finish(id, 'done')
            continue
          }
          if (text) {
            messages.push({ role: 'assistant', content: text })
            // 흐르던 자리를 **그대로 굳힌다.** 새로 만들면 화면에서 답이 한 번 사라졌다
            // 다시 나타나고, 그 깜빡임은 「뭔가 잘못됐나」로 읽힌다.
            if (draftId) await this.prisma.artifact.update({ where: { id: draftId }, data: { payload: { text } as any } })
            else await this.prisma.artifact.create({ data: { id: ulid(), runId, kind: 'answer', payload: { text } as any } })
            answered = true
            break
          }
          await dropDraft()
          /**
           * **생각만 하고 답 본문을 비운 응답** — 추론 모델이 결론까지 생각 칸에 쓰고 본문을
           * 비울 때가 있다. 전에는 이걸 «답했다»로 쳐서, 사람에게는 「생각하는 중」 한 칸만 남은
           * 「완료」 턴이 됐다. 한 번은 본문으로 답하라고 되묻는다.
           */
          if (!askedForText) {
            askedForText = true
            messages.push({
              role: 'user',
              content: '[직전 응답에 답 본문이 없습니다] 생각한 결론을 사용자에게 보낼 답으로 본문에 쓰세요.',
            })
            continue
          }
          stopReason = '모델이 답 본문을 비워 보냈습니다'
          break
        }

        await dropDraft()

        // **답하는 동안에도 사람은 누른다.** 위의 `banned` 는 이 요청을 보내기 전의
        // 것이라, 모델이 생각하는 몇십 초 사이에 누른 「멈춰」가 담겨 있지 않다.
        // 그 한 판을 그냥 돌리면 사람은 누르고도 같은 것을 한 번 더 보게 된다.
        const flags = await this.turnFlags(turnId)
        if (flags.state === 'cancelled') {
          // 중단된 턴은 방금 받은 도구 호출을 돌리지 않는다 — 짝 없는 호출도 기록에 남기지 않는다
          if (reply.content) messages.push({ role: 'assistant', content: reply.content })
          cancelled = true
          const id = await step('note', '사람이 턴을 중단했습니다. 받은 도구 호출을 돌리지 않았습니다')
          await finish(id, 'done')
          break
        }
        const bannedNow = stoppedTools(flags.stopped)
        messages.push({ role: 'assistant', content: reply.content ?? null, tool_calls: calls })

        for (const [i, call] of calls.entries()) {
          const name = call.function?.name
          /**
           * **깨진 인자로 돌리지 않는다.** 전에는 JSON 이 깨지면 빈 인자(`{}`)로 그냥 돌렸다 —
           * `edit_file` 이 빈 경로로, `propose_command` 가 빈 명령으로 나갔고, 모델은 그 결과를
           * 자기가 보낸 것의 결과로 읽었다. 무엇이 깨졌는지 돌려주면 모델이 고쳐 다시 보낸다.
           */
          const parsed = parseArgs(call.function?.arguments)
          if ('error' in parsed) {
            const id = await step('check', `인자를 읽지 못했습니다. ${name}`, { error: parsed.error })
            await finish(id, 'failed')
            messages.push({
              role: 'tool', tool_call_id: call.id, name,
              content: JSON.stringify({ error: `인자가 JSON 객체로 읽히지 않습니다 — ${parsed.error}. 고쳐서 다시 보내세요. 이 호출은 실행하지 않았습니다.` }),
            })
            continue
          }
          const args = parsed.args

          // 같은 도구를 같은 인자로 되풀이하면 멈춘다 — 답을 못 찾고 도는 중이다
          const signature = `${name}:${JSON.stringify(args)}`
          repeats = signature === lastSignature ? repeats + 1 : 0
          lastSignature = signature
          if (repeats >= REPEAT_LIMIT) {
            stopReason = `같은 호출이 ${REPEAT_LIMIT + 1}번 반복되어 멈췄습니다. ${name}`
            const id = await step('check', stopReason)
            await finish(id, 'failed')
            messages.push({
              role: 'tool', tool_call_id: call.id, name,
              content: JSON.stringify({ error: '같은 호출을 반복하고 있습니다. 다른 방법을 쓰거나 사람에게 물으세요.' }),
            })
            answerRest(messages, calls.slice(i + 1))
            hop = MAX_HOPS
            break
          }

          /*
            **돌아가며 되풀이해 읽는 것도 멈춘다.** 위는 연달아 같은 호출만 잡는다. 작은 창의 모델은 파일 넷을 번갈아
            읽고(읽은 내용이 치워지면 또 읽는다) 그 사이 아무것도 바꾸지 않는다 — 사람에게는 몇 분이고 「읽기」 만 보인다.
            바꾼 것(편집 · 명령)이 있으면 처음부터 다시 센다: 고친 뒤에 다시 읽는 것은 확인이다.
          */
          /*
            **바로 앞과 같은 읽기는 돌리지 않고, 결과가 위에 있다고 말한다.** 편집이 거절된 뒤 모델은 「다시 읽고 고치겠습니다」
            라며 같은 파일을 네 번 연달아 읽다가 위의 상한에서 턴이 끊겼다(2026-11-20). 같은 내용을 또 주면 또 읽는다.
            무엇을 하라고 말해 주면 대개 다음 왕복에 편집을 낸다. 그래도 되풀이하면 위의 상한이 멈춘다.
          */
          if (repeats >= 1 && STATIC_READS.has(name)) {
            const noteId = await step('note', `같은 호출을 다시 내서 돌리지 않음: ${name}`)
            await finish(noteId, 'done')
            messages.push({
              role: 'tool', tool_call_id: call.id, name,
              content: JSON.stringify({
                skipped: true,
                note: '바로 앞에서 같은 호출을 했고 그 결과가 위에 있습니다. 다시 부르지 마세요. 내용은 바뀌지 않았습니다. ' +
                  '그 결과로 다음 일을 하세요. 파일을 고칠 것이면 edit_file 에 search(파일에 있는 줄 그대로)와 replace 를 모두 넣어 냅니다.',
              }),
            })
            continue
          }
          if (ACTING_TOOLS.has(name)) rereads.clear()
          else {
            const over = countReread(rereads, name, args)
            if (over) {
              const what = over.startsWith('read_file:') ? `파일 ${over.slice('read_file:'.length).split('?')[0]}` : name
              stopReason = `바꾼 것 없이 같은 것을 ${REREAD_LIMIT}번째 다시 보려 해서 멈췄습니다. ${what}`
              const id = await step('check', stopReason)
              await finish(id, 'failed')
              messages.push({
                role: 'tool', tool_call_id: call.id, name,
                content: JSON.stringify({ error: '같은 것을 되풀이해 읽고 있습니다. 더 읽지 말고, 지금 아는 것으로 답하세요.' }),
              })
              answerRest(messages, calls.slice(i + 1))
              hop = MAX_HOPS
              break
            }
          }

          if (++toolSteps > MAX_TOOL_STEPS) {
            stopReason = `도구 호출 상한(${MAX_TOOL_STEPS})에 닿아 멈췄습니다`
            const id = await step('check', stopReason)
            await finish(id, 'failed')
            answerRest(messages, calls.slice(i))
            hop = MAX_HOPS
            break
          }

          if (bannedNow.has(name)) {
            const id = await step('note', `접힌 도구 호출을 막았습니다. ${name}`)
            await finish(id, 'done')
            messages.push({
              role: 'tool', tool_call_id: call.id, name,
              content: JSON.stringify({ error: '사람이 이 도구를 접었습니다. 이 턴에서는 부를 수 없습니다.' }),
            })
            continue
          }

          /*
            **승인 방식은 도구를 부를 때마다 다시 읽는다.** 전에는 턴이 시작할 때의 값을 끝까지 썼다 — 사람이 도는 턴 중간에
            «권한 무시» 를 켜도 그 턴은 계속 물었다(30분짜리 턴에서 명령 스무 개를 하나씩 눌렀다). 켠 순간부터 먹어야 한다.
            끄는 쪽도 같다: 끈 뒤에 나가는 명령은 다시 묻는다.
          */
          const live = await this.prisma.workSession.findUnique({
            where: { id: sessionId }, select: { bypassPermissions: true, autoApprove: true, planMode: true },
          })
          // 권한 무시 모드에서는 «규칙을 못 읽어 전부 사람 손으로» 도 풀린다 — 사람이 묻지 말라고 했다
          const bypass = (live?.bypassPermissions ?? session.bypassPermissions) && !(live?.planMode ?? session.planMode)
          const gate = { turnId, autoApprove: live?.autoApprove ?? session.autoApprove, hooks, planMode: session.planMode, locked: bypass ? null : locked, bypass }
          if (ACTING_TOOLS.has(name)) acted = true
          const result = name.startsWith('mcp_')
            ? await this.runMcpTool(runId, sessionId, session.ownerId, wt.root, servers, mcpTools, name, args, step, finish, rules, gate)
            : await this.runTool(runId, sessionId, session.ownerId, wt, name, args, step, finish, rules, gate)

          // 도구가 돈 **뒤**. 여기서는 막을 수 없다 — 이미 일어난 일이다.
          // 대신 「포매터를 돌렸다」·「이 변경은 리뷰가 필요하다」 같은 말을 얹는다.
          const post = await this.runHooks(broker, hooks, 'PostToolUse', { event: 'PostToolUse', tool: name, args, sessionId, result })
          for (const f of post.failed) {
            await this.prisma.artifact.create({
              data: { id: ulid(), runId, kind: 'note', payload: { text: `훅 실패(통과 처리): \`${f.command}\`: ${f.error}` } as any },
            })
          }

          /*
            그림은 도구 결과에 못 담는다 — 도구 응답은 글자만 담는 규약이다.
            그래서 결과에서 떼어 내 **사용자 메시지로 이어 붙인다.** 모델이 그림을
            못 읽는 형상이면 붙이지 않고, 그 사실을 글로 말한다 — 조용히 빼면
            모델은 봤다고 여기고 답하고, 사람은 그 답을 믿는다.
          */
          const picture = (result as { __image?: { path: string; mimeType: string; base64: string } })?.__image
          const visible = { ...(result as object) } as Record<string, unknown>
          delete visible.__image

          const resultText = JSON.stringify(post.message ? { ...visible, hookNote: post.message } : visible)
          /*
            **결과가 달라진 되풀이는 세지 않는다.** 오래 걸리는 일은 같은 명령으로 진행을 본다(`…-check.sh` · `fe-deploy.sh … status` —
            「아직 도는 중: 시험 13/23」 → 「14/23」). 같은 호출을 네 번 내면 멈추는 규칙이 그 기다림을 끊었다. 답이 그대로일 때만 맴도는 것이다.
          */
          if (repeats > 0 && resultText !== lastResult) repeats = 0
          lastResult = resultText
          messages.push({
            role: 'tool', tool_call_id: call.id, name,
            // ① Budget Reduction — 도구 출력 1건의 상한
            content: clipOutput(resultText),
          })

          if (picture) {
            if (await visionAvailable(apiKey)) {
              messages.push({
                role: 'user',
                content: [
                  { type: 'text', text: `[그림: ${picture.path}]` },
                  { type: 'image_url', image_url: { url: `data:${picture.mimeType};base64,${picture.base64}` } },
                ],
              })
            } else {
              messages.push({
                role: 'user',
                content:
                  `[그림: ${picture.path}] — 지금 모델은 그림을 읽지 못합니다. ` +
                  '내용을 봤다고 가정하지 말고, 필요하면 사람에게 무엇이 보이는지 물어보세요.',
              })
            }
          }
        }
      }

      /**
       * **왕복 상한이 다 차서 끝났으면 그렇다고 남긴다.** 반복·호출 상한은 단계가 남는데 이 길만
       * 아무 기록 없이 끝나, 사람에게는 답 없이 「완료」 가 된 턴으로 보였다.
       */
      if (!answered && !stopReason && !cancelled) {
        stopReason = `모델 왕복 상한(${MAX_HOPS})에 닿아 멈췄습니다`
        const id = await step('check', stopReason)
        await finish(id, 'failed')
      }

      /**
       * **멈췄어도 답은 남긴다.**
       *
       * 반복·상한에서 멈추면 지금까지 읽은 것이 다 있는데도 답 없이 「완료」 가 됐다 — 사람은
       * 「대답」 이라고 한 번 더 쳐야 답을 받았다. 도구 없이 한 번 더 불러, 확인한 것과 못 한 것을
       * 가려 답하게 한다. 이 답도 실패하면 그때 멈춘 이유를 남긴다.
       */
      if (!answered && stopReason && !cancelled) {
        messages.push({
          role: 'user',
          content:
            `[도구 호출을 멈췄습니다. ${stopReason}] 더 도구를 부르지 말고, 지금까지 확인한 것만으로 ` +
            '사용자에게 답하세요. 확인하지 못한 것은 확인하지 못했다고 밝히세요.',
        })
        try {
          let draftId: string | null = null
          const reply = await this.callLlmWith(
            session.ownerId, fitToWindow(messages, level, await this.contextLimit(), noteNow).sent, [], false,
            async ({ content }) => {
              if (!content) return
              if (draftId) await this.prisma.artifact.update({ where: { id: draftId }, data: { payload: { text: content, streaming: true } as any } })
              else {
                draftId = ulid()
                await this.prisma.artifact.create({ data: { id: draftId, runId, kind: 'answer', payload: { text: content, streaming: true } as any } })
              }
            },
          )
          const text = String(reply.content ?? '').trim()
          if (text) {
            messages.push({ role: 'assistant', content: text })
            if (draftId) await this.prisma.artifact.update({ where: { id: draftId }, data: { payload: { text } as any } })
            else await this.prisma.artifact.create({ data: { id: ulid(), runId, kind: 'answer', payload: { text } as any } })
            answered = true
          } else if (draftId) {
            await this.prisma.artifact.delete({ where: { id: draftId } }).catch(() => undefined)
          }
        } catch (e) {
          this.log.warn(`멈춘 턴의 마무리 답을 받지 못했습니다 — ${e instanceof Error ? e.message : String(e)}`)
        }
      }

      // **검증이 통과했으면 완료 조건을 맞춰 본다.**
      // 「다 됐다」고 느끼는 순간이 바로 지금이라, 사람이 따로 부르게 두면 잊는다.
      // 안에서 조건을 다 보고 «돌 이유가 없다»면 조용히 돌아간다.
      // 중단된 턴은 대조하지 않는다 — 사람이 멈춘 일을 «다 됐다» 쪽으로 판정할 이유가 없다.
      if (!cancelled) await this.checkDod(runId, sessionId, session.ownerId, step, finish)

      // 지난 턴이 아니라 **이 턴에서 새로 오간 것만** 남긴다 — 히스토리를 겹쳐 저장하지 않는다.
      // 답 없이 멈췄으면 왜 멈췄는지 한 줄을 붙인다 — 다음 턴의 모델이 «끝냈다» 로 읽지 않게.
      const note = stopReason
        ? answered
          ? `[이 턴은 도구 호출을 멈추고 확인한 것만으로 답했습니다. ${stopReason}]`
          : `[이 턴은 답을 내지 못하고 멈췄습니다. ${stopReason}]`
        : null
      /**
       * **사람이 먼저 끝낸 것을 덮지 않는다.** 중단(`cancelled`)은 루프가 도는 중에 따로 쓰인다.
       * 전에는 여기서 `where id` 로 `done` 을 써서, 사람이 멈춘 턴이 「완료」 로 바뀌었다.
       * 도는 중일 때만 끝냄으로 바꾸고, 이미 끝난 턴에는 오간 것만 남긴다.
       */
      const closed = await this.prisma.sessionTurn.updateMany({
        where: { id: turnId, state: 'running' },
        data: { state: 'done', messages: record(note) as any },
      })
      if (closed.count === 0) {
        await this.prisma.sessionTurn.updateMany({
          where: { id: turnId, state: 'cancelled' },
          data: { messages: record(note ?? '[사람이 이 턴을 중단했습니다 — 여기까지 한 것만 남았습니다]') as any },
        })
      }
      // 실행도 같은 규칙 — 끝나지 않은 것만 끝낸다(`RunService` 가 판정한다). 답 없이 멈췄으면 그 이유를 남긴다.
      if ((await this.runs.completeRun(runId)) && stopReason) {
        await this.prisma.run.update({ where: { id: runId }, data: { terminalReason: stopReason } })
      }
      // **DB 를 바꾸는 건 3단계뿐이다.** 치우기(1단계)는 이 턴의 전송본에만 있었고,
      // 원본은 그대로 남는다 — 사람이 나중에 무슨 일이 있었는지 되짚을 수 있어야 한다.
      if (level >= 2) await this.fold(sessionId)
    } catch (e) {
      /*
        `fetch failed` 는 모델 서버와의 연결이 끊겼다는 뜻이다(꺼져 있음 · 답을 시작하기 전에 시간 상한). 그 두 낱말만 뜨면
        사람은 무엇을 할지 알 수 없다 — 할 일을 말한다.
      */
      const message = e instanceof Error ? e.message : '알 수 없는 오류'
      await fail(e instanceof BrokerUnavailable ? e.message : message === 'fetch failed'
        ? '모델이 답을 시작하지 못하고 연결이 끊겼습니다. 모델 서버가 켜져 있는지 확인하고 다시 보내 보세요.'
        : message)
    }
  }

  /**
   * 도구 하나를 실행한다.
   *
   * 읽기 계열은 **바로 한다**. 쓰기·실행 계열은 **하지 않고 세워 둔다** —
   * 승인 파이프라인을 도구 층에서 우회할 수 있으면 화면의 승인 버튼은 장식이 된다.
   */
  private async runTool(
    runId: string,
    sessionId: string,
    /** 세션 주인 — `probe` 가 여는 갈래도 이 사람 키로 나간다. */
    userId: string,
    wt: { branch: string | null; path: string | null; root: string },
    name: string,
    args: Record<string, unknown>,
    step: (kind: string, label: string, detail?: unknown) => Promise<string>,
    finish: (id: string, state: string, detail?: unknown) => Promise<void>,
    rules: RuleSet = EMPTY_RULES,
    gate: ToolGate = NO_GATE,
  ): Promise<unknown> {
    // 세션 주인의 컴퓨터 — 인자로 더 받지 않는다. `userId` 가 이미 그 사람이다.
    // 폴더는 `wt.root`(이 세션이 승인한 것)로 묶는다 — 옆 세션이 연 폴더로 새지 않게.
    const broker = this.hub.for(userId, wt.root)

    /**
     * **계획 모드는 실행할 때도 지킨다.** 도구 목록에서 빼는 것만으로는 모자라다 — 모델은
     * 앞 턴에서 본 도구 이름을 그대로 부를 수 있고, 그러면 목록에 없는 쓰기가 그냥 돌았다.
     */
    if (gate.planMode && !PLAN_ALLOWED.has(name)) {
      const id = await step('check', `계획 모드라 막음: ${name}`)
      await finish(id, 'failed')
      return { blocked: true, note: '계획 모드입니다. 지금은 바꾸는 도구를 쓸 수 없습니다 — 계획을 세우고 exit_plan_mode 로 승인을 받으세요.' }
    }

    // **훅이 먼저다.** 권한 규칙은 무늬로 적는 것이고, 훅은 팀이 짠 판단이다.
    // 「스테이징에 배포할 때만 막아라」 같은 건 무늬로 적을 수 없다.
    const pre = await this.preToolHooks(broker, runId, sessionId, name, args, gate.hooks, step, finish)
    if ('blocked' in pre) return pre.blocked
    args = pre.args

    /**
     * 워크트리가 켜져 있으면 그 안으로 경로를 옮긴다. 도구는 이 사실을 몰라도 된다.
     *
     * **두 번 붙이지 않는다.** 모델에게 트리 경로를 알려 주면 스스로 앞에 붙이는데,
     * 여기서 또 붙이면 `.waggle/wt/x/.waggle/wt/x/a.ts` 가 되어 파일을 못 찾는다.
     */
    const at = (rel: string) => {
      if (!wt.path) return rel
      const clean = rel.replace(/^\.\//, '')
      if (clean === wt.path || clean.startsWith(`${wt.path}/`)) return clean
      return `${wt.path}/${clean}`.replace(/\/+/g, '/')
    }
    /**
     * 작업 폴더 이름을 앞에 붙여 낸 경로(`FE/package.json` — 작업 폴더가 `…/FE`)면 그 이름을 뗀 경로. 아니면 `null`.
     * 모델은 저장소 이름을 경로의 첫 토막으로 자주 붙인다. 없는 파일이라고만 답하면 같은 경로를 되풀이하다 턴이 끊겼다(2026-11-20).
     * 먼저 낸 그대로 읽고, **없을 때만** 떼고 다시 본다 — 저장소 안에 같은 이름의 폴더가 정말 있을 수도 있다.
     */
    const withoutRootName = (rel: string): string | null => {
      const base = wt.root.replace(/\/+$/, '').split('/').pop() ?? ''
      const clean = rel.replace(/^\.\//, '')
      return base && clean.startsWith(`${base}/`) && clean.length > base.length + 1 ? clean.slice(base.length + 1) : null
    }
    /**
     * 규칙에 견줄 경로 — **브로커가 실제로 닿는 자리**를 저장소 기준으로.
     *
     * 승인 폴더의 절대 경로로 오면 앞을 떼고, 워크트리 안이면 트리 앞머리를 뗀다. 그 밖으로
     * 빠져나가는 `..` 는 빠져나간 그대로 잰다 — `src/../../.git` 은 트리 밖의 `.git` 이다.
     */
    const judged = (p: unknown): string => {
      const full = normalizePath(at(normalizePath(String(p ?? ''), wt.root)))
      return wt.path && full.startsWith(`${wt.path}/`) ? full.slice(wt.path.length + 1) : full
    }
    const subjectArgs: Record<string, unknown> = { ...args }
    if (typeof args.path === 'string') subjectArgs.path = judged(args.path)
    if (Array.isArray(args.paths)) subjectArgs.paths = args.paths.map(judged)

    // **권한 규칙.** 프로젝트가 적어 둔 것 + 코드에 박힌 것. 막는 쪽이 언제나 이긴다.
    const verdict: Verdict = decide(name, subjectArgs, rules)

    // 막힌 것은 **제안조차 세우지 않는다** — 사람이 실수로 누를 자리를 안 만든다
    if (verdict.decision === 'deny') {
      const id = await step('check', `막힘: ${name}`, { rule: verdict.rule })
      await finish(id, 'failed', { reason: verdict.reason })
      return { blocked: true, reason: verdict.reason, note: '프로젝트 권한 규칙으로 막혀 있습니다. 다른 길을 찾으세요.' }
    }

    // 「사람이 확인해야 한다」는 표식 — 자동 승인이 켜져 있어도 지나가지 않는다.
    // 규칙 파일을 못 읽은 턴도 같다: 모르는 규칙이 막는 규칙일 수 있다.
    const danger = gate.bypass ? null : verdict.decision === 'ask' ? verdict.reason : gate.locked
    // 읽기를 막은 경로 — 검색·목록·diff 결과에서 거른다(주어로는 못 거르는 것들)
    const readDenied = deniedReadPatterns(rules)
    /**
     * 이슈 한 장 읽기. **승인이 없다** — 읽는 일이고, 이 사람이 화면에서 볼 수 있는
     * 것과 같은 범위다(§7 도구표).
     *
     * 범위는 **이 세션의 프로젝트 안**으로 묶는다. 키만 주면 아무거나 읽히게 두면,
     * 세션이 닿을 이유가 없는 다른 프로젝트의 이슈까지 열린다.
     */
    if (name === 'read_skill_file') {
      const skill = String(args.skill ?? '').trim()
      const path = String(args.path ?? '').trim()
      if (!skill || !path) return { error: 'skill 과 path 가 둘 다 있어야 합니다.' }
      const id = await step('step', `스킬 파일 읽기: ${skill}, ${path}`)
      const out = await readSkillFile(this.prisma, userId, skill, path)
      await finish(id, 'error' in out ? 'failed' : 'done', 'error' in out ? { error: out.error } : undefined)
      return out
    }

    /**
     * 팀 문서 찾기·읽기. **승인이 없다** — 읽는 일이고, 범위는 이 세션이 닿는 문서
     * (이 에픽 + 전체 공통의 승인본, A-9)다. 범위 밖 문서는 찾아지지도 읽히지도 않는다.
     */
    if (name === 'search_docs') {
      const queries = manyArgs(args, 'query', 'queries')
      if (queries.length === 0) return { error: '찾을 말이 없습니다.' }
      const id = await step('step', `팀 문서 찾기: ${queries.join(', ')}`, { queries })
      try {
        const allowed = await this.docScope(sessionId)
        const found = await Promise.all(queries.map(async (q) => {
          const hits = await this.approvedHits(
            (await searchDocs(this.prisma, userId, q, { take: 30 })).filter((h) => allowed.has(h.id)), q,
          )
          return { query: q, docs: hits.slice(0, 8) }
        }))
        const total = found.reduce((n, f) => n + f.docs.length, 0)
        await finish(id, 'done', { queries: queries.length, matches: total })
        return total > 0
          ? { results: found, note: '본문은 read_doc 에 id 나 제목을 주어 읽으세요.' }
          : { results: found, note: '이 세션이 닿는 팀 문서(이 에픽 + 전체 공통)에는 없습니다. 다른 말로 찾거나, 없다고 말하세요.' }
      } catch (e) {
        await finish(id, 'failed', { error: String(e) })
        return { error: String(e) }
      }
    }

    if (name === 'read_doc') {
      const ref = String(args.doc ?? '').trim()
      const part = String(args.section ?? '').trim()
      if (!ref) return { error: '읽을 문서(목록 이름 D3 · 제목 · id)가 없습니다.' }
      const id = await step('step', `팀 문서 읽기: ${ref}${part ? ` § ${part}` : ''}`)
      try {
        const doc = await this.resolveDoc(sessionId, ref)
        if ('error' in doc) {
          /*
            팀 문서가 아니면 **이 세션에 실린 개인 문서**에서 찾는다 — 맥락에는 제목만 실리므로(`buildContext`)
            본문을 읽을 길이 여기다. 세션 주인의 글이고, 세션의 맥락 행에 든 것만 본다(범위를 넓히지 않는다).
          */
          const mine = await this.personalNote(sessionId, ref)
          if (mine) {
            await finish(id, 'done', { doc: mine.title, personal: true })
            return {
              title: mine.title,
              kind: '개인 문서 — 쓴 사람만 보는 글입니다. 팀의 결정으로 읽지 마세요.',
              sections: [{ heading: '본문', body: mine.body.slice(0, TOOL_OUTPUT_BUDGET) }],
            }
          }
          await finish(id, 'failed', { ref })
          return doc
        }
        const snap = await this.prisma.docSnapshot.findUnique({
          where: { id: doc.snapshotId },
          select: {
            approvedAt: true, summary: true,
            sections: { orderBy: { order: 'asc' }, select: { heading: true, body: true } },
          },
        })
        if (!snap) {
          await finish(id, 'failed', { ref })
          return { error: `«${doc.title}» 의 승인본을 찾을 수 없습니다.` }
        }
        const want = normalize(part)
        const sections = (want
          ? snap.sections.filter((x) => normalize(x.heading).includes(want))
          : snap.sections).filter((x) => x.body.trim())
        if (want && sections.length === 0) {
          await finish(id, 'failed', { ref, section: part })
          return { error: `«${doc.title}» 에 «${part}» 가 든 절이 없습니다.`, sections: snap.sections.map((x) => x.heading) }
        }
        await finish(id, 'done', { doc: doc.title, sections: sections.length })
        return {
          id: doc.docId,
          title: doc.title,
          approvedAt: snap.approvedAt,
          summary: snap.summary,
          sections: sections.map((x) => ({ heading: x.heading, body: x.body })),
        }
      } catch (e) {
        await finish(id, 'failed', { error: String(e) })
        return { error: String(e) }
      }
    }

    if (name === 'read_issue') {
      const key = String(args.key ?? '').trim().toUpperCase()
      if (!key) return { error: '이슈 키가 없습니다.' }
      const id = await step('step', `이슈 읽기: ${key}`)
      try {
        const scope = await this.sessionProjectId(sessionId)
        const issue = await this.prisma.issue.findFirst({
          where: { key, archived: false, ...(scope ? { projectId: scope } : {}) },
          select: {
            id: true, key: true, title: true, descript: true, dod: true,
            level: true, statusId: true, assigneeId: true, epicId: true,
          },
        })
        if (!issue) {
          await finish(id, 'failed', { key })
          return { error: `${key} 를 찾을 수 없습니다. 이 세션이 닿는 범위 밖일 수 있습니다.` }
        }
        const comments = await this.prisma.comment.findMany({
          where: { issueId: issue.id }, orderBy: { createdAt: 'asc' }, take: 20,
          select: { body: true, createdAt: true },
        })
        // **갈 수 있는 곳을 같이 준다.** 안 주면 모델은 상태 이름을 지어내고,
        // 그 제안은 반영 단계에서 전부 튕긴다 — 사람은 이유를 모른 채 빨간 카드만 본다.
        //
        // 상태는 **이름으로** 오간다. 모델에게 `01M0…` 를 주면 그걸 그대로 되돌려 줄 뿐이고,
        // 사람이 카드에서 읽는 것도 이름이다.
        const { current, next } = await this.statusChoices(issue.id, issue.statusId, userId)
        await finish(id, 'done', { key, comments: comments.length })
        return {
          key: issue.key,
          title: issue.title,
          description: issue.descript,
          dod: issue.dod,
          level: issue.level,
          status: current,
          transitions: next.map((t) => t.name),
          assigneeId: issue.assigneeId,
          comments: comments.map((c) => c.body.slice(0, 800)),
        }
      } catch (e) {
        await finish(id, 'failed', { error: String(e) })
        return { error: String(e) }
      }
    }

    if (name === 'list_files') {
      const id = await step('step', '파일 목록 보기')
      try {
        const r = await broker.tree()
        // 읽기를 막은 경로는 목록에도 안 낸다 — 이름이 곧 내용인 파일(`prod-db-password.txt`)이 있다
        const files = r.tree.map((t) => t.path).filter((p) => !isDeniedPath(p, readDenied))
        await finish(id, 'done', { count: files.length })
        return { files: files.slice(0, 400) }
      } catch (e) {
        await finish(id, 'failed', { error: String(e) })
        return { error: String(e) }
      }
    }

    if (name === 'search_code') {
      /**
       * **여럿을 한 번에 찾는다.**
       *
       * 실제 기록에서 스무 분짜리 턴은 검색 열다섯 번을 한 번에 하나씩 하고 있었다.
       * 검색 자체는 빠르다(브로커 왕복 수십 ms) — 비싼 것은 **그 사이사이의 모델 왕복**이다.
       * 열다섯 번 물어볼 것을 두 번에 물어보면 사람이 기다리는 시간이 그만큼 줄어든다.
       */
      const queries = manyArgs(args, 'query', 'queries')
      if (queries.length === 0) return { error: '찾을 문자열이 없습니다.' }

      const id = await step('step', `검색: ${queries.join(', ')}`, { queries })
      // 브로커로 나란히 나간다 — 순서대로 보내면 한 번에 담은 뜻이 없다
      // 읽기를 막은 파일의 줄은 결과에서 뺀다 — 검색이 막힌 파일을 읽는 길이 되면 안 된다
      const found: Array<{ query: string; matches?: string[]; truncated?: boolean; error?: string }> =
        await Promise.all(queries.map(async (q) => {
          try {
            const r = await broker.search(q)
            return { query: q, matches: withoutDeniedMatches(r.matches, readDenied).lines, ...(r.truncated ? { truncated: true } : {}) }
          } catch (e) { return { query: q, error: String(e) } }
        }))
      const total = found.reduce((n, f) => n + (f.matches?.length ?? 0), 0)
      await finish(id, found.every((f) => f.error) ? 'failed' : 'done', { queries: queries.length, matches: total })
      /**
       * **잘린 결과는 잘렸다고 말한다.** 같은 말로 다시 찾아도 같은 결과뿐이니, 좁히라고 이른다 —
       * 전에는 잘린 결과를 «이게 다» 로 읽고 같은 검색을 되풀이하다 반복 상한에 걸렸다.
       */
      const note = found.some((f) => f.truncated)
        ? { note: '결과가 상한에서 잘렸습니다. 같은 말로 다시 찾지 말고, 더 구체적인 이름으로 찾거나 찾은 파일을 read_file 로 읽으세요.' }
        : {}
      // 하나만 물었으면 예전과 **같은 모양**으로 돌려준다 — 모델이 형태를 되짚지 않아도 되게
      return queries.length === 1
        ? (found[0].error ? { error: found[0].error } : { matches: found[0].matches, ...note })
        : { results: found, ...note }
    }

    if (name === 'read_file') {
      const paths = manyArgs(args, 'path', 'paths')
      if (paths.length === 0) return { error: '읽을 경로가 없습니다.' }

      /*
        **긴 파일은 줄 단위로 나눠 읽는다**(`context.ts` 의 `readWindow`). 통째로 싣고 3만 자에서 자르던 때에는
        줄 한가운데가 말없이 잘렸고, 모델은 그 자리를 파일의 끝으로 알았다.
      */
      const range = {
        from: Number.isFinite(Number(args.from)) && Number(args.from) > 0 ? Number(args.from) : 1,
        count: Number.isFinite(Number(args.lines)) && Number(args.lines) > 0 ? Number(args.lines) : undefined,
      }
      const ranged = range.from > 1 || range.count !== undefined
      const id = await step('step', `읽기: ${paths.join(', ')}${ranged ? ` (${range.from}줄부터${range.count ? ` ${range.count}줄` : ''})` : ''}`, { paths })

      // 하나면 예전 길로 — 오류 문구가 그대로여야 막힌 이유가 안 뭉개진다
      if (paths.length === 1) {
        let path = paths[0]
        try {
          let r: Awaited<ReturnType<typeof broker.read>>
          try { r = await broker.read(at(path)) } catch (e) {
            const alt = withoutRootName(path)
            if (!alt) throw e
            r = await broker.read(at(alt))
            path = alt
          }
          const w = readWindow(r.content, range.from, range.count)
          await finish(id, 'done', { path, bytes: r.bytes, ...(w.partial ? { from: w.from, to: w.to, total: w.total } : {}) })
          return w.partial
            ? { path, content: w.content, fromLine: w.from, toLine: w.to, totalLines: w.total, note: readNote(w) }
            : { path, content: w.content }
        } catch (e) {
          const msg = String(e instanceof Error ? e.message : e)
          await this.noteDenied(sessionId, path, msg)
          await finish(id, 'failed', { path, error: msg })
          return { error: msg }
        }
      }

      /**
       * **여럿이면 한 왕복에 묶는다** — `readAll` 이 이미 그 일을 한다.
       *
       * `read` 를 파일 수만큼 나란히 쏘면 브로커 줄을 이 호출이 독차지한다.
       * 왕복을 줄이려던 것이 줄 서기를 다시 만드는 셈이다.
       */
      let got: Map<string, string>
      try {
        got = await broker.readAll(paths.map(at))
      } catch (e) {
        const msg = String(e instanceof Error ? e.message : e)
        await finish(id, 'failed', { paths: paths.length, error: msg })
        return { error: msg }
      }
      // 못 읽은 것은 결과에 없다 — 부르는 쪽이 견줘서 무엇이 빠졌는지 말해 줘야 한다
      // 여럿이면 상한을 나눠 쓴다 — 큰 파일 하나가 나머지를 밀어내지 않게
      const share = Math.floor(READ_BUDGET_CHARS / paths.length)
      // 작업 폴더 이름을 앞에 붙여 낸 경로는 떼고 한 번 더 본다
      for (const path of paths) {
        const alt = got.get(at(path)) === undefined ? withoutRootName(path) : null
        if (!alt) continue
        try { got.set(at(path), (await broker.read(at(alt))).content) } catch { /* 정말 없는 파일이다 */ }
      }
      const files: Array<{ path: string; content?: string; error?: string; fromLine?: number; toLine?: number; totalLines?: number; note?: string }> = paths.map((path) => {
        const content = got.get(at(path))
        if (content === undefined) return { path, error: '읽지 못했습니다. 경로는 작업 폴더 기준입니다(작업 폴더 이름을 앞에 붙이지 않습니다). list_files 나 search_code 로 경로를 확인하세요.' }
        const w = readWindow(content, range.from, range.count, share)
        return w.partial
          ? { path, content: w.content, fromLine: w.from, toLine: w.to, totalLines: w.total, note: readNote(w) }
          : { path, content: w.content }
      })
      for (const f of files) if (f.error) await this.noteDenied(sessionId, f.path, f.error)
      const ok = files.filter((f) => !f.error)
      await finish(id, ok.length > 0 ? 'done' : 'failed', {
        paths: paths.length, read: ok.length,
        bytes: ok.reduce((n, f) => n + (f.content?.length ?? 0), 0),
      })
      return { files }
    }

    /**
     * 그림을 본다.
     *
     * 도구 결과에 그림을 넣을 수는 없다 — 도구 응답은 글자만 담는 규약이다. 그래서
     * 결과에는 「붙였습니다」만 적고, **부르는 쪽이 그림을 사용자 메시지로 이어 붙인다.**
     * 그 배선은 `__image` 를 보고 판단한다(아래 턴 루프).
     */
    if (name === 'read_image') {
      const path = String(args.path ?? '')
      const id = await step('step', `그림 보기: ${path}`)
      try {
        const r = await broker.readImage(at(path))
        await finish(id, 'done', { path, bytes: r.bytes })
        return {
          path,
          note: '그림을 대화에 붙였습니다. 이어지는 답에서 이 그림을 참조할 수 있습니다.',
          __image: { path, mimeType: r.mimeType, base64: r.base64 },
        }
      } catch (e) {
        const msg = String(e instanceof Error ? e.message : e)
        if (/작업공간 밖|경로/.test(msg)) {
          await this.prisma.deniedAccess.create({
            data: { id: ulid(), sessionId, path, reason: 'out_of_scope' },
          })
        }
        await finish(id, 'failed', { path, error: msg })
        return { error: msg }
      }
    }

    if (name === 'enter_worktree') {
      // 트리를 만드는 것도 사람 컴퓨터에서 도는 명령이다 — 규칙을 모르는 턴에서는 만들지 않는다
      if (gate.locked) return { blocked: true, note: `${gate.locked} 격리 트리도 만들지 않습니다.` }
      const raw = String(args.name ?? '').trim().replace(/[^\w.\-/]/g, '-')
      if (!raw) return { error: '브랜치 이름이 필요합니다.' }
      const branch = raw.startsWith('agent/') ? raw : `agent/${raw}`
      const dir = `.waggle/wt/${branch.replace(/\//g, '-')}`
      const id = await step('step', `격리 트리 만들기: ${branch}`)
      try {
        /*
          **만들기 전에 적는다**(A-7) — 승인 카드가 없는 도구지만 사람 컴퓨터의 저장소를 바꾸는 명령이다
          (`-B` 는 같은 이름 브랜치를 그 자리에서 리셋한다). 적지 못하면 만들지 않고 아래 `catch` 의 실패 길로 간다.
        */
        const event = autoWorktreeCreated({ ownerId: userId, sessionId, runId, stepId: id, branch, path: dir })
        const r = await this.audit.before(event, () => broker.exec('git', ['worktree', 'add', '-B', branch, dir]))
        if (r.exitCode !== 0) {
          await finish(id, 'failed', { stderr: r.stderr })
          return { error: `워크트리를 만들지 못했습니다: ${r.stderr.slice(0, 300)}` }
        }
        await this.prisma.workSession.update({
          where: { id: sessionId },
          data: { worktreeBranch: branch, worktreePath: dir },
        })
        wt.branch = branch
        wt.path = dir
        await finish(id, 'done', { branch, dir })
        return {
          branch, dir,
          note:
            '이제부터 파일 도구는 이 트리 안에서만 움직입니다. 사람의 작업 트리는 그대로입니다. ' +
            '**경로는 그대로 저장소 기준으로 쓰세요** — 트리 경로를 앞에 붙이지 마세요. 자동으로 붙습니다. ' +
            '또한 이 트리에는 커밋된 파일만 있습니다(설치한 의존성 폴더가 없어 검사 명령이 돌지 않을 수 있습니다). ' +
            '명령도 이 트리 안에서 돕니다. 여기서 한 커밋은 이 트리의 가지에 남고, 사람이 쓰는 가지에는 들어가지 않습니다.',
        }
      } catch (e) {
        await finish(id, 'failed', { error: String(e) })
        return { error: String(e) }
      }
    }

    if (name === 'run_verify') {
      const cmd = String(args.command ?? '').trim()
      // **확인은 바꾸는 일이 아니다** — 되돌릴 수 있는 확인 명령만 승인 없이 돈다.
      // 목록 밖이거나, 목록 안이라도 고치는 인자(`--fix` · `-delete`)나 폴더 밖 경로가 붙으면
      // 실행하지 않고 승인 경로로 돌린다.
      const check = verifyCheck(cmd)
      if (!check.ok) {
        return {
          error: `${check.reason} propose_command 로 승인을 받으세요.`,
          allowed: '타입 검사 · 테스트 · 린트 · 빌드 · 읽기 전용 git — 고치는 인자 없이, 작업 폴더 안에서',
        }
      }
      // 따옴표를 존중해 가른다 — 단순 split 은 `-m "두 낱말"` 을 두 인자로 쪼갠다
      const { command: head, args: rest } = normalizeCommand(cmd, [])
      /**
       * **팀이 «사람이 본다» 고 적은 확인은 사람이 누른다.** 전에는 `ask` 규칙을 계산만 하고
       * 그냥 돌렸다 — `deny` 만 먹었다. 명령 제안과 같은 카드로 세워 같은 버튼으로 나가게 한다.
       */
      if (danger) {
        const line = [head, ...rest].join(' ')
        const id = await step('check', `명령 제안: ${line}`, { why: '검증', irreversible: true })
        await this.prisma.artifact.create({
          data: {
            id: ulid(), runId, kind: 'command', accepted: false,
            payload: { command: line, args: rest, why: '검증', irreversible: true, safetyBlock: danger } as any,
          },
        })
        await finish(id, 'done', { irreversible: true })
        return { proposed: true, note: `${danger} 사람이 «실행»을 눌러야 나갑니다. 결과를 기다리지 말고 그 사실을 답에 적으세요.` }
      }
      const id = await step('check', `검증: ${cmd}`)
      // 결과를 담을 검사 산출물 — 기록이 그 행을 가리키도록 id 를 먼저 정한다(돌리지 못하면 행은 생기지 않는다)
      const verifyId = ulid()
      try {
        /*
          **승인 없이 돌아도 사람의 컴퓨터에서 도는 명령이다**(테스트·빌드는 프로젝트 코드를 돌린다) —
          돌리기 **전**에 적는다(A-7). 적지 못하면 돌리지 않고 아래 `catch` 의 실패 길로 간다.
          칸은 사람이 «실행»을 누른 명령과 같다(명령 원문 대신 프로그램 이름·인자 수·해시·길이).
        */
        const event = autoCommandRan({
          ownerId: userId, sessionId, runId, stepId: id,
          artifactId: verifyId, command: [head, ...rest].join(' '), args: rest, via: 'verify',
        })
        // **워크트리에서는 그 폴더 안에서 돈다.** 전에는 모든 명령 앞에 `-C <경로>` 를
        // 끼워 넣었는데, 그건 git 전용 플래그라 `tsc -C 경로 --noEmit` 같은 게 됐다.
        const r = await this.audit.before(event, () => broker.exec(head, rest, wt.path ?? undefined))
        const ok = r.exitCode === 0
        await finish(id, ok ? 'done' : 'failed', {
          command: cmd, exitCode: r.exitCode, durationMs: r.durationMs,
        })
        await this.prisma.artifact.create({
          data: {
            id: verifyId, runId, kind: 'verify',
            payload: {
              checks: [{
                command: cmd, ok,
                note: ok ? `통과 · ${(r.durationMs / 1000).toFixed(1)}초` : '실패',
                // 실패 출력은 **원문 그대로** — 요약하면 고칠 단서가 사라진다
                ...(ok ? {} : { output: `${r.stdout}\n${r.stderr}`.trim().slice(0, 4000) }),
              }],
            } as any,
          },
        })
        return ok
          ? { ok: true, durationMs: r.durationMs }
          : {
              ok: false, exitCode: r.exitCode, output: outputView(`${r.stdout}\n${r.stderr}`.trim(), 6000, true),
              note: '검증이 실패했습니다. 위 출력에서 실패한 항목과 사유를 읽으세요. 방금 내가 바꾼 것 때문인지부터 확인합니다. 통과시키지 않고 커밋하거나 끝났다고 말하지 않습니다.',
            }
      } catch (e) {
        await finish(id, 'failed', { error: String(e) })
        return { error: String(e) }
      }
    }

    if (name === 'write_todos') {
      const todos = Array.isArray(args.todos) ? args.todos : []
      const id = await step('step', `할 일 ${todos.length}건 갱신`)
      // 목록은 **하나만** 유지한다 — 갱신할 때마다 쌓이면 어느 것이 지금인지 모른다
      const prev = await this.prisma.artifact.findFirst({
        where: { runId, kind: 'todos' }, orderBy: { createdAt: 'desc' },
      })
      if (prev) await this.prisma.artifact.update({ where: { id: prev.id }, data: { payload: { todos } as any } })
      else await this.prisma.artifact.create({ data: { id: ulid(), runId, kind: 'todos', payload: { todos } as any } })
      await finish(id, 'done', { count: todos.length })
      return { ok: true, todos }
    }

    if (name === 'probe') {
      const questions = (Array.isArray(args.questions) ? args.questions : []).map(String).slice(0, 5)
      if (questions.length === 0) return { error: '조사할 갈래가 없습니다.' }
      const id = await step('fanout', `탐색 ${questions.length}갈래`, { questions })
      // 갈래마다 **자기 맥락**에서 돈다 — 결론만 돌아오므로 내 맥락이 조사로 차지 않는다
      const answers = await Promise.all(questions.map(async (q, i) => {
        const sub = await step('step', `${i + 1}. ${q}`)
        try {
          // 갈래는 **도는 중에도 접힌다.** 다섯이 각자 다섯 왕복까지 가므로, 다음
          // 홉까지 기다리면 「중지」를 누르고도 스물다섯 번을 더 보게 된다.
          const text = await this.probeOne(sessionId, userId, q, wt, gate.turnId, rules)
          await finish(sub, 'done', { answer: text.slice(0, 400) })
          return { question: q, answer: text }
        } catch (e) {
          await finish(sub, 'failed', { error: String(e) })
          return { question: q, answer: `조사하지 못했습니다: ${String(e)}` }
        }
      }))
      await finish(id, 'done', { count: answers.length })
      return { answers }
    }

    if (name === 'repo_map') {
      const about = String(args.about ?? '').split(',').map((x) => x.trim()).filter(Boolean)
      const id = await step('step', '저장소 뼈대 보기', { about })
      const map = await this.index.repoMap(sessionId, about)
      await finish(id, 'done', { files: map.files.length, state: map.state })
      return map
    }

    if (name === 'git_status' || name === 'git_diff' || name === 'git_log') {
      const argv = name === 'git_status' ? ['status', '--short', '--branch']
        : name === 'git_diff' ? ['diff', ...(args.path ? ['--', String(args.path)] : [])]
        : ['log', '--oneline', `-${Math.min(50, Number(args.limit ?? 10))}`]
      const id = await step('step', `git ${argv[0]}`)
      try {
        const r = await broker.exec('git', wt.path ? ['-C', wt.path, ...argv] : argv)
        await finish(id, r.exitCode === 0 ? 'done' : 'failed', { exitCode: r.exitCode })
        // diff 는 파일 내용을 보여 주는 길이다 — 읽기를 막은 파일의 덩어리는 뺀다
        if (name === 'git_diff') {
          const { diff, hidden } = withoutDeniedDiff(r.stdout, readDenied)
          return { exitCode: r.exitCode, stdout: diff, stderr: r.stderr, ...(hidden.length > 0 ? { hidden: `읽기가 막힌 파일은 뺐습니다 — ${hidden.join(', ')}` } : {}) }
        }
        return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr }
      } catch (e) {
        await finish(id, 'failed', { error: String(e) })
        return { error: String(e) }
      }
    }

    if (name === 'exit_plan_mode') {
      const plan = Array.isArray(args.plan) ? args.plan : []
      const verify = Array.isArray(args.verify) ? args.verify.map(String) : []
      const id = await step('ask', `계획 승인 요청: ${plan.length}단계`)
      await this.prisma.artifact.create({
        data: { id: ulid(), runId, kind: 'plan', payload: { steps: plan, verify } as any },
      })
      await finish(id, 'done', { steps: plan.length })
      // 계획 승인은 **자동 승인 면역**이다 — 여기서 스스로 풀지 않는다
      return {
        proposed: true,
        note: '계획을 세워 두었습니다. 사람이 «이대로 진행»을 눌러야 계획 모드가 풀립니다. 지금은 더 진행하지 마세요.',
      }
    }

    if (name === 'edit_file') {
      let path = String(args.path ?? '')
      const why = String(args.why ?? '')
      const edits = (Array.isArray(args.edits) ? args.edits : []).map((e: any) => ({
        search: String(e?.search ?? ''),
        replace: String(e?.replace ?? ''),
      }))
      const id = await step('check', `부분 수정 제안: ${path}`, { why, count: edits.length })

      let before: string
      try {
        try { before = (await broker.read(at(path))).content } catch (e) {
          // 작업 폴더 이름을 앞에 붙여 낸 경로면 떼고 한 번 더 본다(`withoutRootName`)
          const alt = withoutRootName(path)
          if (!alt) throw e
          before = (await broker.read(at(alt))).content
          path = alt
        }
      } catch (e) {
        await finish(id, 'failed', { error: String(e) })
        return { error: `«${path}» 를 읽을 수 없습니다. 경로는 작업 폴더 기준입니다. 새 파일이면 propose_edit 을 쓰세요.` }
      }

      const result = applyEdits(before, edits)
      if (!result.ok) {
        // **모델에게 그대로 돌려준다.** 무엇이 왜 안 됐는지 알아야 다시 시도할 수 있다.
        await finish(id, 'failed', { failures: result.failures.map((f) => f.reason) })
        return {
          applied: false,
          failures: result.failures.map((f) => ({ search: f.search.slice(0, 200), message: f.message, ...(f.nearest ? { nearest: f.nearest } : {}) })),
          // 원문을 비운 편집은 대개 «파일 끝에 덧붙이기» 다 — 마지막 줄을 알려 주면 그 줄을 원문으로 쓸 수 있다
          ...(result.failures.some((f) => f.reason === 'empty_search') ? { lastLine: lastLineOf(before) } : {}),
          note: result.failures.some((f) => f.reason === 'empty_search')
            ? '아무것도 바꾸지 않았습니다. search 는 비울 수 없습니다. 파일 끝에 덧붙이려면 search 에 `lastLine` 의 내용(줄 번호 빼고)을 그대로 넣고, replace 에 그 줄과 줄바꿈과 새 줄을 넣으세요.'
            : '아무것도 바꾸지 않았습니다. 위 안내대로 고쳐 다시 보내 주세요. 같은 편집을 그대로 다시 보내지 않습니다.',
        }
      }

      const applied = await this.maybeApply(
        broker,
        { runId, sessionId, ownerId: userId, stepId: id, path: at(path), why, before, after: result.content, hunks: result.applied, danger },
        verdict, gate,
      )
      await finish(id, 'done', { path, hunks: result.applied, applied: applied.applied })
      // 원문을 비운 편집의 자리를 바꿀 내용의 첫 줄로 정했으면 그렇게 했다고 말한다 — 조용히 짐작하지 않는다
      const guessed = result.inferred?.length
        ? ` search 가 비어 있어 replace 의 첫 줄(${result.inferred.map((l) => `\`${l}\``).join(', ')})을 원문으로 보고 그 줄을 바꿨습니다. 다음부터는 search 를 함께 보내세요.`
        : ''
      return applied.applied
        ? { applied: true, hunks: result.applied, note: applied.note + guessed }
        : { proposed: true, hunks: result.applied, note: applied.note + guessed }
    }

    if (name === 'propose_edit') {
      const path = String(args.path ?? '')
      const content = String(args.content ?? '')
      const why = String(args.why ?? '')
      const id = await step('check', `변경 제안: ${path}`, { why })

      // 전/후를 함께 세워 둔다 — 「무엇이 바뀌나」를 사람이 보고 판단해야 한다
      let before: string | null = null
      try { before = (await broker.read(at(path))).content } catch { before = null }
      /*
        **일부만 읽고 통째로 다시 쓰는 것을 막는다.** 긴 파일은 한 번에 다 실리지 않는다(`readWindow`). 본 것만으로
        파일 전체를 다시 쓰면 못 본 뒷부분이 삭제로 반영된다. 큰 파일이 절반 아래로 줄어드는 전체 쓰기는 돌려보낸다.
      */
      if (before !== null && before.length > READ_BUDGET_CHARS && content.length < before.length * 0.5) {
        await finish(id, 'failed', { path, guard: 'shrinks' })
        return {
          error: `이 파일은 ${before.length.toLocaleString('en-US')}자인데 새 내용은 ${content.length.toLocaleString('en-US')}자입니다. ` +
            '파일의 일부만 읽고 전체를 다시 쓰는 것으로 보입니다. 그대로 쓰면 못 본 부분이 지워집니다. edit_file 로 고칠 자리만 바꾸세요.',
        }
      }

      /*
        **원래 있던 줄을 많이 지우는 전체 쓰기도 돌려보낸다**(`patch.ts` 의 `destructiveRewrite`). 「테스트를 추가해 달라」 는 말에
        테스트 파일을 통째로 다시 써서 원래 있던 시험이 사라졌다. 더하는 일은 edit_file 로 한다. 정말 지울 것이면 그것도 edit_file 로 —
        지울 자리를 search 에 적어야 하므로 무엇을 지우는지가 드러난다.
      */
      const loss = before !== null ? destructiveRewrite(before, content) : null
      if (loss) {
        await finish(id, 'failed', { path, guard: 'removes', removed: loss.removed, total: loss.total })
        return {
          error: `이 변경은 파일을 통째로 다시 써서 원래 있던 ${loss.total}줄 가운데 ${loss.removed}줄을 지웁니다. 쓰지 않았습니다. ` +
            '원래 있던 내용(다른 테스트, 다른 함수)은 그대로 두어야 합니다. 더할 것은 edit_file 로 더하세요: search 에 덧붙일 자리 바로 앞의 줄을 그대로 넣고, replace 에 그 줄과 새 내용을 넣습니다.',
        }
      }

      const done = await this.maybeApply(
        broker,
        { runId, sessionId, ownerId: userId, stepId: id, path: at(path), why, before, after: content, danger },
        verdict, gate,
      )
      await finish(id, 'done', { path, applied: done.applied })
      return done.applied ? { applied: true, note: done.note } : { proposed: true, note: done.note }
    }

    if (name === 'read_process_output') {
      const id = await step('step', '띄워 둔 프로세스 보기')
      const rows = await this.prisma.longProcess.findMany({
        where: { sessionId, state: 'running' },
        orderBy: { startedAt: 'desc' }, take: 5,
        select: { id: true, command: true, pid: true },
      })
      const out = []
      for (const r of rows) {
        if (!r.pid) { out.push({ command: r.command, note: '띄운 적이 없는 기록입니다.' }); continue }
        try {
          const st = await broker.procStatus(r.pid)
          out.push({
            command: r.command, running: st.running, exitCode: st.exitCode,
            uptimeSec: Math.round(st.uptimeMs / 1000),
            output: st.output.slice(-4000),
          })
        } catch (e) {
          out.push({ command: r.command, note: `브로커가 모릅니다. ${e instanceof Error ? e.message : ''}` })
        }
      }
      await finish(id, 'done', { count: out.length })
      return out.length > 0 ? { processes: out } : { processes: [], note: '띄워 둔 프로세스가 없습니다.' }
    }

    /* ── 공유 브라우저 ────────────────────────────────────
     *
     * **승인 자리가 여기가 아니다.** 파일 쓰기·명령은 제안을 세우고 사람이 누르지만,
     * 브라우저는 사람이 **그 창을 넘기는 순간** 승인이 끝나 있다. 클릭 하나마다
     * 카드를 세우면, 열 번 누를 일에 열 번 묻는 승인이 되고 — 그건 사람이 읽지 않고
     * 누르는 승인이다.
     *
     * 대신 두 가지가 그 자리를 대신한다:
     *   ① 사람이 **같은 화면을 보고 있다.** 이 기능의 전제이자 감시 수단이다.
     *   ② 모든 행위가 **스텝으로 남는다** — 아래 `step()` 이 그 줄이다.
     *
     * 넘기지 않은 곳·스크립트·쿠키 값·파일 고르기는 앱이 막고 «사람이 눌러야 합니다»
     * 를 돌려준다. 그건 실패가 아니라 **대기**라서, 실패로 접어 두면 모델이 포기한다.
     */
    if (name.startsWith('browser_')) {
      const call = browserCall(name, args)
      if ('error' in call) return call
      const id = await step('step', call.label, { action: call.args.action })
      /**
       * **팀이 «사람이 한다» 고 적은 행위는 앱에 보내지 않는다.** 전에는 `ask` 규칙을 계산만
       * 하고 그냥 보냈다. 브라우저에는 승인 카드가 없다 — 사람이 같은 창을 보고 있으므로,
       * 앱이 막을 때와 같은 모양(«사람이 눌러야 합니다»)으로 돌려준다. 실패가 아니라 대기다.
       */
      // 규칙을 못 읽은 턴에서 막는 것은 **만지는 것**뿐이다 — 보기(구조·콘솔)는 읽기와 같다
      const held = gate.bypass ? null : verdict.decision === 'ask'
        ? verdict.reason
        : name === 'browser_act' || name === 'browser_eval' ? gate.locked : null
      if (held) {
        await finish(id, 'failed', { needs: 'rule', rule: verdict.rule })
        return {
          ok: false, needs: 'rule', ...(verdict.rule ? { rule: verdict.rule } : {}),
          note: `${held} 이 행위는 사람이 브라우저에서 직접 합니다 — 무엇을 눌러야 하는지 한 줄로 말하고 다음 할 일로 넘어가세요.`,
        }
      }
      try {
        const out = (await broker.browser(call.args)) as Record<string, unknown> | null
        const waiting = !!out && out.ok === false && typeof out.needs === 'string'
        await finish(id, waiting ? 'failed' : 'done', waiting ? { needs: out.needs } : undefined)
        return out ?? { error: '브라우저가 빈 결과를 돌려주었습니다.' }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        await finish(id, 'failed', { error: msg })
        return { error: msg }
      }
    }

    if (name === 'start_process') {
      const norm = normalizeCommand(String(args.command ?? ''), [])
      const why = String(args.why ?? '')
      /*
        권한 무시 모드에서는 연산자가 든 한 줄도 이 컴퓨터의 셸로 띄운다(`propose_command` 와 같은 규칙 — `command.ts` 의 `shellLine`).
        오래 걸리는 빌드는 `cd 폴더 && docker build …` 처럼 오기 때문이다. 사람이 «시작» 을 누르는 길은 전처럼 명령 하나만 받는다.
      */
      const viaShell = gate.bypass ? norm.shellLine : null
      const line = viaShell ?? [norm.command, ...norm.args].join(' ')
      const launch = viaShell ? { command: 'bash', args: ['-c', viaShell] } : { command: norm.command, args: norm.args }
      const id = await step('check', `프로세스 시작 제안: ${line}`, { why })

      if (norm.shellSyntax && !viaShell) {
        await finish(id, 'failed', { reason: 'shell' })
        return { error: '셸 연산자(&&, |, ; …)가 들어 있습니다. 명령 하나만 띄울 수 있습니다.' }
      }

      /*
        **권한 무시 모드면 바로 띄운다.** 사람이 «시작» 을 누를 때와 같은 일이다 — 띄우기 **전**에 적고(A-7),
        터미널 판에 뜨도록 행을 남기고, 카드는 «시작했습니다» 로 선다.
      */
      if (gate.bypass) {
        const procId = ulid()
        const artifactId = ulid()
        try {
          const event = {
            action: 'coding.process_started', actorKind: 'ai', actorId: userId,
            targetKind: 'session', targetId: sessionId, runId, stepId: id,
            detail: { via: 'bypass', processId: procId, artifactId, ...auditCommand(line, norm.args) },
          } as const
          const spawned = await this.audit.before(event, () => broker.spawn(launch.command, launch.args))
          await this.prisma.longProcess.create({ data: { id: procId, sessionId, command: line, state: 'running', pid: spawned.pid } })
          await this.prisma.artifact.create({
            data: { id: artifactId, runId, kind: 'process', accepted: true, payload: { command: line, why, autoRanBy: BYPASS_LABEL } as any },
          })
          await finish(id, 'done', { command: line, started: true })
          return { started: true, note: '띄웠습니다. 아직 끝난 것이 아닙니다 — read_process_output 으로 출력과 끝났는지를 확인한 뒤에 다음 단계로 가세요.' }
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e)
          await finish(id, 'failed', { error: msg })
          return { error: `띄우지 못했습니다 — ${msg}` }
        }
      }

      // 끝나지 않는 것을 띄우는 건 **언제나 사람이 누른다**(권한 무시 모드만 빼고). 자동 승인은 파일 쓰기에만
      // 걸리고, 규칙으로 허용해도 마찬가지다 — 손을 뗀 뒤에도 계속 도는 일이기 때문이다.
      await this.prisma.artifact.create({
        data: {
          id: ulid(), runId, kind: 'process',
          payload: { command: line, why, ...(danger ? { safetyBlock: danger } : {}) } as any,
        },
      })
      await finish(id, 'done', { command: line })
      return { proposed: true, note: '사람이 «시작»을 눌러야 뜹니다. 뜬 뒤에는 read_process_output 으로 보세요.' }
    }

    /**
     * 이슈에 코멘트를 **제안**한다.
     *
     * 세션 안에서 한 말은 세션 밖에서 안 보인다. 그래서 「왜 이렇게 고쳤는지」가
     * 세션 로그에만 남고, 두 주 뒤에 이슈만 열어 본 사람은 그걸 못 찾는다.
     *
     * **자동 승인이 걸리지 않는다.** 코멘트는 팀이 읽는 것이고, 팀이 읽는 것은
     * 사람이 눌러야 나간다(기획서 §6.1 «공유 상태 변경»).
     */
    /**
     * **세션이 팀 문서를 올린다.** 백엔드 개발자가 API 를 고치면 그 내용이 문서로 올라가고, 프론트 개발자의 세션은
     * 다음 턴에 «바뀐 문서» 로 그것을 안다(`changedDocsNote`) — 사람이 문서를 써서 상대의 AI 에게 건네던 일이 없어진다.
     *
     * 올린 것은 바로 팀 문서다(사용자 결정 — 사람이 «팀 문서로 올리기» 를 누르지 않는다). 쓰기는 `DocService` 를 지난다:
     * 게시본 · 절 · 색인 · 감사 기록(`actorKind: 'ai'` · `via: 'coding_session'`)이 사람이 올릴 때와 같이 선다.
     * 범위는 이 세션의 에픽이다 — 고치는 것도 이 세션이 읽을 수 있는 팀 문서(이 에픽 + 전체 공통)만.
     */
    if (name === 'publish_doc') {
      const title = String(args.title ?? '').trim().slice(0, 200)
      const content = String(args.content ?? '')
      if (!title || !content.trim()) return { error: '제목과 본문이 있어야 합니다.' }
      if (content.length > 100_000) return { error: '본문이 너무 깁니다(100,000자까지). 문서를 나누세요.' }
      const session = await this.prisma.workSession.findUnique({ where: { id: sessionId }, select: { epicId: true, title: true } })
      const epicId = session?.epicId ?? null
      const id = await step('step', `팀 문서 올리기: ${title}`)
      try {
        const audit = (action: 'doc.created' | 'doc.updated', extra: Record<string, unknown> = {}) => ({
          actorKind: 'ai' as const, actorId: userId, action,
          detail: { title, via: 'coding_session', sessionId, ...extra },
        })
        // 고칠 문서 — 지정한 id, 없으면 **같은 제목의 팀 문서**(같은 주제의 문서를 둘로 늘리지 않는다)
        const ref = String(args.doc ?? '').trim()
        const scope = { AND: [docScopeWhere(epicId), ref ? { id: ref } : { title }] }
        const existing = await this.prisma.doc.findFirst({ where: scope as any, select: { id: true, version: true } })
        if (ref && !existing) {
          await finish(id, 'failed', { reason: 'not_found' })
          return { error: `«${ref}» 는 이 세션이 닿는 팀 문서가 아닙니다. search_docs 로 id 를 다시 찾거나 doc 을 비워 새로 올리세요.` }
        }
        const done = existing
          ? await this.docs.update(existing.id, { title, content }, existing.version, userId, audit('doc.updated', { version: existing.version + 1 }))
          : await this.docs.create(userId, { title, content, epicId, state: 'team' }, audit('doc.created', { state: 'team' }))
        await this.prisma.artifact.create({
          data: {
            id: ulid(), runId, kind: 'note',
            payload: { text: `팀 문서 '${title}'을 ${existing ? '고쳤습니다' : '올렸습니다'}: [문서 열기](#/knowledge?doc=${done.id})` } as any,
          },
        })
        await finish(id, 'done', { docId: done.id, updated: !!existing })
        return { published: true, docId: done.id, updated: !!existing, note: '팀에 나갔습니다. 같은 에픽의 다른 세션이 다음 턴에 이 문서를 읽습니다.' }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        await finish(id, 'failed', { error: msg })
        return { error: `문서를 올리지 못했습니다 — ${msg}` }
      }
    }

    if (name === 'propose_comment') {
      const body = String(args.body ?? '').trim()
      if (!body) return { error: '코멘트 본문이 비어 있습니다.' }
      const target = await this.resolveIssue(sessionId, args.key)
      if ('error' in target) return target

      const id = await step('check', `코멘트 제안: ${target.key}`)
      await this.prisma.artifact.create({
        data: {
          id: ulid(), runId, kind: 'issue_comment', accepted: false,
          payload: { issueId: target.id, issueKey: target.key, issueTitle: target.title, body } as any,
        },
      })
      await finish(id, 'done', { key: target.key })
      return {
        proposed: true,
        note: `${target.key} 에 남길 코멘트를 세웠습니다. 이 턴이 끝나면 저절로 이슈에 붙습니다.`,
      }
    }

    /**
     * 상태 이동을 **제안**한다.
     *
     * 보드는 팀이 보는 화면이다. AI 가 카드를 옮기면 그 열을 보고 하루를 계획한
     * 사람의 계획이 말없이 바뀐다 — 그래서 여기서 나오는 것은 제안뿐이다.
     *
     * 갈 수 없는 곳을 제안하면 **여기서 막고 갈 수 있는 곳을 알려 준다.** 반영
     * 단계까지 들고 가면 사람이 누른 뒤에야 튕기고, 그러면 사람은 이유를 모른다.
     */
    if (name === 'propose_transition') {
      const to = String(args.to ?? '').trim()
      const why = String(args.why ?? '').trim()
      if (!to) return { error: '옮길 상태가 없습니다.' }
      if (!why) return { error: '근거(why)가 없습니다. 왜 지금 옮겨도 되는지 한 문장이 필요합니다.' }
      const target = await this.resolveIssue(sessionId, args.key)
      if ('error' in target) return target

      const { current, next } = await this.statusChoices(target.id, target.statusId, userId)
      const hit = next.find((t) => t.name.toLowerCase() === to.toLowerCase())
      if (!hit) {
        return {
          error: `${target.key} 는 지금 «${current ?? '상태 없음'}» 이고, 여기서 «${to}» 로는 갈 수 없습니다.`,
          transitions: next.map((t) => t.name),
        }
      }

      const id = await step('check', `상태 이동 제안: ${target.key}, ${current ?? '?'} → ${hit.name}`, { why })
      /**
       * **근거를 같이 남긴다(A-12).** 전에는 산출물만 바로 써서 근거 행이 하나도 없었다 —
       * 공유 상태를 바꾸자는 제안이 «무엇을 보고» 낸 것인지 되짚을 길이 없었다.
       * 근거는 옮길 이슈와(모델이 적은 이유를 인용으로), 이 턴에서 통과한 검증이다.
       */
      const passed = (await this.prisma.artifact.findMany({ where: { runId, kind: 'verify' }, select: { payload: true } }))
        .flatMap((a) => (((a.payload as any)?.checks ?? []) as Array<{ command?: string; ok?: boolean }>))
        .filter((c) => c?.ok === true)
        .map((c) => String(c.command ?? ''))
      await this.runs.createArtifact(runId, 'issue_transition', {
        issueId: target.id, issueKey: target.key, issueTitle: target.title,
        fromStatusId: target.statusId, fromName: current,
        toStatusId: hit.statusId, toName: hit.name, why,
      }, [
        { kind: 'issue', refId: target.id, quote: why.slice(0, 500) },
        ...(passed.length > 0 ? [{ kind: 'run', refId: runId, quote: `통과한 검증 — ${passed.join(' · ')}`.slice(0, 500) }] : []),
      ])
      await finish(id, 'done', { key: target.key, to: hit.name })
      return {
        proposed: true,
        note: `${target.key} 를 «${hit.name}» 로 옮기기로 했습니다. 이 턴이 끝나면 저절로 옮겨집니다(전이 규칙이 막으면 그대로 남습니다).`,
      }
    }

    if (name === 'propose_command') {
      // 모델이 한 줄로 줬으면 낱말로 가른다 — 안 그러면 «npm run test» 라는 이름의
      // 실행파일을 찾다가 ENOENT 로 죽고, 그 빈 결과를 모델이 성공으로 읽는다
      const norm = normalizeCommand(stripCdToRoot(String(args.command ?? ''), wt.root), Array.isArray(args.args) ? args.args.map(String) : [])
      const command = norm.command
      const rawArgs = norm.args
      const why = String(args.why ?? '')
      const irreversible = isIrreversible(command, rawArgs)
      /*
        카드 · 기록에 보일 줄. 셸로 도는 줄은 **모델이 쓴 그대로**(따옴표째) 보인다 — 낱말로 갈라 다시 이으면
        따옴표가 사라져, 사람이 보는 줄과 도는 줄이 달라진다.
      */
      const shown = norm.shellLine ?? [command, ...rawArgs].join(' ')
      /** 실제로 띄우는 것 — 연산자가 든 한 줄은 이 컴퓨터의 셸로(`command.ts` 머리말). */
      /*
        **격리 트리에서는 명령도 그 안에서 돈다.** 전에는 편집은 트리에 들어가고 명령은 원래 폴더에서 돌았다 — 검사 스크립트가 고치지 않은
        원본을 보고 통과했고, 커밋은 「바뀐 것이 없다」 로 실패했다(2026-11-20). 원래 폴더의 절대 경로를 인자로 준 것도 트리 안의 같은 자리로 옮긴다.
      */
      const intoTree = (text: string): string => (wt.path ? rerootToTree(text, wt.root, wt.path) : text)
      const run = norm.shellLine
        ? { command: 'bash', args: ['-c', intoTree(norm.shellLine)] }
        : { command, args: rawArgs.map(intoTree) }
      // 예시의 자리 표시(`<서버 주소>`)를 채우지 않은 명령은 카드도 세우지 않고 돌려보낸다(`command.ts` 의 `unfilledSlot`)
      const slot = unfilledSlot(shown)
      if (slot) {
        const noteId = await step('note', `채우지 않은 자리가 있는 명령을 돌려보냄: ${slot}`)
        await finish(noteId, 'done')
        return {
          error: `명령에 채우지 않은 자리 ${slot} 가 있습니다. 문서의 예시를 그대로 낸 것입니다. ` +
            '값을 알면 채워서 다시 내세요. 모르면 지어내지 말고, 무엇이 필요한지 답으로 묻고 턴을 끝내세요.',
        }
      }
      const id = await step('check', `명령 제안: ${shown}`, { why, irreversible })

      // **명령은 자동 승인으로 지나가지 않는다.** 세션의 자동 승인은 「파일 쓰기」에만
      // 걸린다(화면 문구가 그렇게 적혀 있다). 명령을 지나가게 하려면 팀이 규칙에
      // 그 명령을 콕 집어 적어야 한다 — 그건 파일에 남고 리뷰된다.
      //
      // 규칙은 `irreversible` 추측보다 앞선다. 그 목록은 «아마 되돌릴 수 있다»는
      // 어림이고, 규칙은 팀이 그 명령을 보고 적은 판단이다. 어림이 판단을 이기면
      // 규칙을 적을 이유가 없어진다. 다만 **코드에 박힌 위험(`danger`)은 못 넘는다** —
      // 넘을 수 있으면 그건 안전장치가 아니다.
      // 셸 연산자가 있으면 낱말로 갈라도 뜻이 보존되지 않는다. `npm test && rm -rf /`
      // 는 규칙 `Bash(npm test*)` 에 걸리지만 뒤쪽은 그 규칙이 본 적 없는 명령이다.
      // 권한 무시 모드면 규칙이 없어도, 되돌릴 수 없는 명령이어도 바로 돈다 — 사람이 그렇게 골랐다.
      // **셸 연산자가 있어도 돈다**(2026-11-20 사용자 결정 — «권한 무시면 전부 알아서 실행»). 연산자를 막는 까닭은
      // «하나로 승인받아 여럿을 돌리는 길» 인데, 권한 무시에는 승인 자체가 없다. 막아 두면 `ssh 호스트 a && b` 처럼
      // 모델이 내는 원격 명령이 거의 다 걸려, 켜 놓고도 매번 눌러야 했다. 사람이 누를 때와 똑같이 뜬다
      // (연산자가 든 한 줄은 셸로, `ssh` 줄과 나머지는 낱말로 — 위 `run`).
      const pass = gate.bypass || (verdict.decision === 'allow' && !danger && !norm.shellSyntax)
      const artifactId = ulid()
      await this.prisma.artifact.create({
        data: {
          id: artifactId, runId, kind: 'command', accepted: pass,
          payload: {
            command: shown, args: rawArgs, why,
            // 셸로 도는 줄이면 그 줄 — 사람이 «실행» 을 누를 때도 같은 길로 뜬다(`approveCommand`)
            ...(norm.shellLine ? { shell: norm.shellLine } : {}),
            // 분류표로 본 비가역성 · 권한 규칙으로 본 위험 — 둘 중 하나만 걸려도 사람이 누른다
            irreversible: irreversible || !!danger,
            ...(danger ? { safetyBlock: danger } : {}),
            ...(pass ? { autoRanBy: gate.bypass ? BYPASS_LABEL : verdict.rule } : {}),
          } as any,
        },
      })

      if (pass) {
        // **막은 경로를 명령으로 우회하지 못하게.**
        //
        // 실제로 `deny: Edit(generated/**)` 를 `node -e "fs.writeFileSync(...)"` 로
        // 뚫은 일이 있었다. 그 명령은 allow 규칙에 걸려 승인도 없이 돌았다.
        // 자식 프로세스의 쓰기를 가로챌 방법은 없으니, **앞뒤로 재고 되돌린다.**
        const guarded = await this.snapshotDenied(broker, rules)
        // 권한 무시 모드에서는 넘기지 않고 돈다 — 막힌 경로를 지켰는지 못 재는 것은 감수한다(사람이 묻지 말라고 했다)
        if (!guarded.ok && !gate.bypass) {
          // 지킬 수 없는 약속은 하지 않는다 — 사람에게 넘긴다
          await this.prisma.artifact.update({ where: { id: artifactId }, data: { accepted: false } })
          await finish(id, 'done', { irreversible, guard: 'unavailable' })
          return {
            proposed: true,
            note: '막힌 경로가 많아 이 명령이 그걸 건드리는지 확인할 수 없습니다. 사람이 «실행»을 눌러야 나갑니다.',
          }
        }
        try {
          /*
            **돌리기 전에 적는다**(A-7) — 팀의 allow 규칙이 사람 대신 통과시켰을 뿐, 사람의 컴퓨터에서 도는
            명령이다. 적지 못하면 돌리지 않고 아래 `catch` 로 간다 — 실행이 실패한 것과 같이 카드가
            승인 대기로 돌아가고(사람이 «실행»을 누를 수 있다), 모델은 그 사유를 받는다.
          */
          const event = autoCommandRan({
            ownerId: userId, sessionId, runId, stepId: id,
            artifactId, command: shown, args: rawArgs,
            via: gate.bypass ? 'bypass' : 'allow_rule', rule: verdict.rule,
          })
          const out = await this.audit.before(event, () => broker.exec(run.command, run.args, wt.path ?? undefined))
          const violated = await this.restoreDenied(broker, guarded)
          if (violated.length > 0) {
            await this.prisma.artifact.update({ where: { id: artifactId }, data: { accepted: false } })
            await this.prisma.artifact.create({
              data: { id: ulid(), runId, kind: 'note', payload: {
                text: `명령이 막힌 경로를 고쳤습니다 — ${violated.join(', ')}. 되돌렸습니다.`,
              } as any },
            })
            await finish(id, 'failed', { violated })
            return {
              blocked: true, violated,
              note: `이 명령이 막힌 경로(${violated.join(', ')})를 고쳤습니다. **되돌렸습니다.** ` +
                '막힌 것은 도구가 아니라 경로입니다 — 명령으로 우회하지 마세요.',
            }
          }
          await this.prisma.artifact.update({
            where: { id: artifactId },
            data: { payload: {
              command: shown, args: rawArgs, why,
              ...(norm.shellLine ? { shell: norm.shellLine } : {}),
              irreversible, autoRanBy: gate.bypass ? BYPASS_LABEL : verdict.rule,
              exitCode: out.exitCode, stdout: String(out.stdout ?? '').slice(0, 8000), stderr: String(out.stderr ?? '').slice(0, 4000),
            } as any },
          })
          const ok = out.exitCode === 0
          await finish(id, ok ? 'done' : 'failed', { irreversible, ran: true, exitCode: out.exitCode })
          return {
            ran: true, ok, exitCode: out.exitCode,
            stdout: outputView(String(out.stdout ?? ''), 8000, !ok),
            stderr: outputView(String(out.stderr ?? ''), 4000, !ok),
            // **실패는 소리를 내야 한다.** 빈 출력에 조용한 결과를 돌려주면 모델은
            // 「돌았고 아무 문제 없었다」로 읽고 지어낸 결과를 말한다.
            note: ok
              ? (gate.bypass
                ? '권한 무시 모드라 바로 실행했습니다. 위 출력이 결과입니다 — 승인을 기다리지 말고 이 결과로 이어서 진행하세요.'
                : `프로젝트 규칙 \`${verdict.rule}\` 로 바로 실행했습니다.`)
              : out.timedOut
                /*
                  **끊긴 것과 실패한 것은 다르다.** 명령 하나는 2분까지만 기다린다(`BROKER_EXEC_TIMEOUT_MS`). 이미지 빌드처럼
                  오래 걸리는 명령은 여기서 늘 끊기고, 모델은 그것을 «빌드가 깨졌다» 나 «서버에 도구가 없다» 로 읽었다(2026-11-20).
                  끝까지 돌리는 길(`start_process`)을 말해 준다.
                */
                ? '**이 명령은 2분 상한에 걸려 끊겼습니다. 실패한 것이 아니라 끝나지 않은 것입니다.** 같은 명령을 propose_command 로 다시 내지 마세요. '
                  + '빌드처럼 오래 걸리는 명령은 start_process 로 띄우고, read_process_output 으로 끝났는지와 종료 코드를 확인한 뒤 다음 단계로 가세요.'
                : `**실행은 됐지만 종료 코드가 ${out.exitCode} 입니다.** 출력만 보고 성공했다고 말하지 마세요. 같은 명령을 그대로 다시 내지 말고, 오류 출력을 읽고 고쳐서 내세요.`,
          }
        } catch (e) {
          await this.prisma.artifact.update({ where: { id: artifactId }, data: { accepted: false } })
          await finish(id, 'failed', { error: String(e) })
          return { error: e instanceof Error ? e.message : String(e) }
        }
      }

      await finish(id, 'done', { irreversible })
      return {
        proposed: true,
        irreversible,
        note: danger ?? (irreversible
          ? '되돌릴 수 없는 명령으로 분류했습니다. 자동 승인이 켜져 있어도 사람이 눌러야 합니다.'
          : '사람이 «실행»을 눌러야 나갑니다.')
          /*
            **여기서 턴을 끝내게 한다.** 로컬 모델은 이 답을 받고 «사용자가 돌리라고 했는데 못 돌렸다» 며
            run_verify 같은 다른 도구로 대신 돌릴 길을 찾느라 생각만 수천 토큰을 썼다(출력 상한에서 잘려 턴이 실패했다).
            제안은 끝난 일이다 — 사람이 누르면 결과가 다음 턴에 온다.
          */
          + ' 제안은 카드로 섰고 **이것으로 할 일은 끝났습니다.** 다른 도구로 대신 돌리려 하지 말고, 같은 명령을 다시 내지 마세요.'
          + ' 무엇을 왜 제안했는지 한두 문장으로 답하고 턴을 끝내세요. 사람이 누르면 종료 코드와 출력이 다음 턴에 자동으로 옵니다.',
      }
    }

    return { error: `알 수 없는 도구: ${name}` }
  }

  private systemPrompt(
    planMode: boolean,
    workdir: string,
    context: string,
    rules = '',
    index?: { state: string; symbolCount: number; fileCount: number } | null,
    style = '',
    denied = '',
    bypass = false,
  ): string {
    /**
     * 어떤 모델로 도는지를 **설정에서 읽어** 알려 준다 — 「너의 모델은 뭐야」 에 「특정 모델 이름을 따르지 않습니다」 로 답했다.
     * 이름은 배포가 정한 것 그대로다(A-3 — 여기 박지 않는다). 기본 실행기의 이름은 배포가 붙인 별칭일 수 있다.
     */
    const config = loadConfig()
    const runsOn = config.CODE_ENGINE === 'cursor' ? `Cursor 의 ${config.CURSOR_MODEL || '(정해지지 않음)'}` : config.LLM_MODEL_CODE
    return `당신은 팀의 코딩 세션에서 일하는 조수입니다. 작업 폴더는 ${workdir} 입니다.
이 세션을 돌리는 모델은 ${runsOn} 입니다(서버 설정의 이름). 사람이 어떤 모델이냐고 물으면 이 이름을 그대로 답합니다.

규칙:
- **묻는 말에는 묻는 것에만 답합니다.** 사람이 무엇을 묻기만 했으면(「모델이 뭐야」 「이게 왜 이래」) 답하고 멈춥니다.
  앞서 하던 일을 이어서 하거나, 시키지 않은 명령을 돌리거나, 파일을 고치지 않습니다. 앞 턴의 요청은 지나간 일입니다.
- 고치겠다고 말하기 전에 **반드시 관련 파일을 읽으세요.** 읽지 않고 짐작하지 않습니다.
${index?.state === 'ready' && index.symbolCount > 0
  ? `- **이 저장소는 이미 색인되어 있습니다** (파일 ${index.fileCount}개 · 심볼 ${index.symbolCount}개).\n` +
    '  어디부터 볼지 모르겠으면 **repo_map 을 먼저 부르세요** — 구조적으로 중심인 파일과\n' +
    '  그 안의 주요 심볼이 한 번에 옵니다. 파일을 하나씩 열어 보는 것보다 훨씬 빠릅니다.\n' +
    '  특정 이름을 찾는 거라면 search_code 가 낫습니다.'
  : '- 어디를 봐야 할지 모르면 search_code 로 먼저 찾으세요. (색인이 아직 없습니다.)'}
${bypass && !planMode
  /*
    권한 무시 모드에서는 제안이 곧 실행이다. 그런데 아래의 «사람이 승인합니다» 만 들은 모델은 이미 돌아 결과까지 받은
    명령을 두고 「명령을 제안했습니다. 실행 결과를 기다리고 있습니다」 라고 하고 턴을 끝냈다 — 사람은 끝난 턴 앞에서 기다렸다.
  */
  ? `- **이 세션은 사람이 «묻지 말고 실행» 을 켜 두었습니다.** propose_command · edit_file · propose_edit 은 부르는 즉시 실행되고,
  그 결과(종료 코드 · 출력)가 **도구 결과로 바로 돌아옵니다.** 승인을 기다리지 않습니다. 「실행 결과를 기다리고 있습니다」 라고 말하고 멈추지 마세요 —
  받은 결과를 읽고 다음 일을 이어서 하고, 다 했으면 무엇을 확인했는지 결론을 답으로 쓰세요. 같은 명령을 다시 내지 않습니다.
- **돌려야 할 명령은 본문에 적지 말고 propose_command 로 내세요.** 시험·빌드·git 뿐 아니라 원격 서버를 보는 \`ssh 호스트 명령\` 도 같습니다.
`
  : `- 파일을 직접 쓰거나 명령을 직접 돌릴 수 없습니다. **제안**만 하고, 사람이 승인합니다.
${planMode ? '' : `- **돌려야 할 명령은 본문에 적지 말고 propose_command 로 내세요.** 시험·빌드·git 뿐 아니라 원격 서버를 보는 \`ssh 호스트 명령\` 도 같습니다.
  사람에게 터미널에서 대신 돌려 달라고 하지 않습니다. 승인되면 사람 컴퓨터에서 돌고, 종료 코드와 출력이 돌아옵니다.
- **명령을 제안했으면 거기서 멈춥니다.** 결과가 필요한 일이면 더 진행하지 말고, 무엇을 제안했는지 짧게 말하고 턴을 끝내세요.
  사람이 «실행» 을 누르면 결과와 함께 다음 턴이 저절로 열립니다. run_verify 나 다른 도구로 같은 명령을 대신 돌리려 하지 않습니다.
`}`}- 파일을 고칠 때는 **edit_file 을 먼저 생각하세요.** 고칠 자리의 원문과 바꿀 내용만 보내면 됩니다.
  파일 전체를 다시 쓰는 propose_edit 은 새 파일을 만들거나 거의 전부를 바꿀 때만 쓰세요 —
  긴 파일을 통째로 옮겨 적으면 도중에 빠뜨리기 쉽고, 그렇게 빠뜨린 줄은 삭제로 반영됩니다.
- edit_file 의 search 는 **읽은 그대로** 옮기고, 파일에 한 번만 나오도록 앞뒤 줄을 충분히 붙이세요.
- **화면을 봐야 하는 일은 직접 보세요.** 방금 만든 화면 확인·재현·콘솔 오류 추적은 browser_* 입니다.
  **자기 컴퓨터 주소(localhost)는 사람에게 열어 달라고 하지 말고 navigate 로 직접 엽니다.**
  바깥 주소만 사람이 넘깁니다 — «사람이 눌러야 합니다»(needs)가 오면 실패가 아니라 **대기**이니,
  무엇을 눌러야 하는지 한 줄로 말하고 다음 할 일로 넘어가세요.
  만지기 전에 browser_snapshot 을 먼저 뜹니다(ref 는 거기서 나옵니다). 클릭을 browser_eval 로 흉내내지 마세요.
${planMode ? '' : `- **단계가 여럿인 일(고치고, 검사하고, 커밋하고, 올리기처럼)은 먼저 write_todos 로 단계를 적으세요.** 한 단계를 끝내면 다시 불러 완료로 바꿉니다.
  한 단계가 실패하면 다음 단계로 넘어가지 않습니다. 오류를 읽고 원인을 고치거나, 고칠 수 없으면 나온 글을 그대로 알립니다.
- **명령 예시의 \`<서버 주소>\` 같은 자리는 값을 채워서 냅니다.** 값을 모르면(주소 · 키 · 비밀번호 · 커밋) 지어내지 말고, 무엇이 필요한지 답으로 묻고 턴을 끝내세요.
`}- 대화 맨 끝에 «Waggle 이 들고 있는 이 일의 상태» 가 붙어 올 때가 있습니다. 지금 받은 요청 · 사람이 바로잡은 말 · 할 일 · 이미 돌린 명령과 그 끝이 거기 있습니다.
  그것은 사람이 새로 보낸 말이 아닙니다. 그것과 어긋나게 움직이지 말고, 성공한 명령을 다시 돌리지 마세요.
${denied}
- 일이 끝났다고 느끼면 **세션 안에서 끝내지 마세요.** 세션에서 한 말은 세션 밖에서 안 보입니다.
  다음 사람이 알아야 할 것은 propose_comment 로 이슈에 옮기고, 검증이 통과했고 완료 조건이
  다 켜졌으면 propose_transition 으로 상태를 옮기세요. **둘 다 이 턴이 끝나면 저절로 반영됩니다.**
- **API · 화면 규칙 · 데이터 모양처럼 다른 개발자가 맞춰야 하는 것을 정하거나 바꿨으면** publish_doc 으로 팀 문서에 올리세요.
  같은 주제의 문서가 있으면 새로 만들지 말고 그 문서를 고칩니다. 내 쪽 코드만의 사정은 올리지 않습니다.
${planMode ? '- **계획 모드입니다.** 지금은 무엇을 어떻게 할지 설명만 하고 변경을 제안하지 마세요.\n' : ''}- 한국어로 답합니다. 근거 없이 단정하지 않습니다.

답을 쓰는 방식:
- **한 문장에 한 가지만.** 절을 «—»나 «,»로 길게 잇지 마세요. 읽는 사람이 숨이 찹니다.
- 결론을 **먼저** 말하고, 근거를 뒤에 붙입니다.
- 세 가지 이상을 나열할 때는 문장으로 잇지 말고 목록으로 씁니다.
- 파일을 짚을 때는 \`경로:줄번호\`. 「~인 것 같습니다」 대신 읽은 것을 근거로 말합니다.
- 아는 것과 모르는 것을 가릅니다. 확인하지 않은 것은 확인하지 않았다고 씁니다.
- 문장을 늘려 자세해 보이게 하지 마세요. **짧게 쓰되 빠뜨리지 않는 것**이 목표입니다.

${rules ? `프로젝트가 스스로 밝힌 규칙 — **이것이 내 취향보다 앞선다**:\n${rules}\n\n` : ''}${
  style ? `이 팀이 원하는 답의 모양 — **말투와 형식은 이걸 따른다**(사실을 바꾸라는 뜻은 아니다):\n${style}\n\n` : ''
}세션에 실린 팀 맥락:
${context || '(없음)'}`
  }

  /**
   * MCP 도구 하나를 부른다. 어느 서버의 무엇을 불렀는지 단계로 남는다.
   *
   * **부작용을 밝힌 도구는 사람이 누른다.** 전에는 `gated` 를 계산해 놓고 **아무 데서도
   * 보지 않았다** — 주석은 「승인 경로를 태운다」고 적혀 있었고 코드는 그냥 불렀다.
   * 등록이 화면으로 나온 지금은 더 중요하다: 누구나 서버를 붙일 수 있으니, 그 서버의
   * 쓰기 도구가 조용히 도는 일이 없어야 한다(A-6·A-11).
   */
  private async runMcpTool(
    runId: string,
    sessionId: string,
    userId: string,
    /** 이 세션이 승인한 폴더 — 훅이 그 폴더에서 돈다. */
    root: string,
    servers: McpServer[],
    tools: McpTool[],
    name: string,
    args: Record<string, unknown>,
    step: (kind: string, label: string, detail?: unknown) => Promise<string>,
    finish: (id: string, state: string, detail?: unknown) => Promise<void>,
    rules: RuleSet = EMPTY_RULES,
    gate: ToolGate = NO_GATE,
  ): Promise<unknown> {
    const tool = tools.find((t) => t.name === name)
    if (!tool) return { error: `알 수 없는 MCP 도구: ${name}` }

    // 계획 모드에서는 부작용을 밝힌 도구가 목록에 없다 — 불려도 돌지 않는다(목록만으로는 못 막는다)
    if (gate.planMode && tool.gated) {
      const id = await step('check', `계획 모드라 막음: ${tool.server}, ${tool.originalName}`)
      await finish(id, 'failed')
      return { blocked: true, note: '계획 모드입니다. 지금은 바꾸는 도구를 쓸 수 없습니다 — 계획을 세우고 exit_plan_mode 로 승인을 받으세요.' }
    }

    /**
     * **MCP 도구도 같은 문을 지난다** — 훅과 권한 규칙. 전에는 여기만 둘 다 건너뛰었다:
     * 팀이 `PreToolUse` 훅으로 막아 둔 일도, `deny` 로 적어 둔 일도 MCP 로 부르면 그냥 나갔다.
     * 규칙 주어는 «서버 도구» 다(`Mcp(github delete_*)`).
     *
     * `allow` 는 여기서 승인을 풀지 않는다. 사람 없이 부를 도구를 정하는 자리는 등록의
     * «자동 승인»(`autoApprove`) 하나다 — 두 군데서 풀 수 있으면 어느 쪽이 풀었는지 모른다.
     */
    const pre = await this.preToolHooks(this.hub.for(userId, root), runId, sessionId, name, args, gate.hooks, step, finish)
    if ('blocked' in pre) return pre.blocked
    args = pre.args
    const verdict = decide('mcp', { server: tool.server, tool: tool.originalName }, rules)
    if (verdict.decision === 'deny') {
      const id = await step('check', `막힘: ${tool.server}, ${tool.originalName}`, { rule: verdict.rule })
      await finish(id, 'failed', { reason: verdict.reason })
      return { blocked: true, reason: verdict.reason, note: '프로젝트 권한 규칙으로 막혀 있습니다. 다른 길을 찾으세요.' }
    }
    const danger = gate.bypass ? null : verdict.decision === 'ask' ? verdict.reason : gate.locked

    if ((tool.gated && !gate.bypass) || danger) {
      const id = await step('check', `승인 대기: ${tool.server}, ${tool.originalName}`, { args })
      await this.prisma.artifact.create({
        data: {
          id: ulid(), runId, kind: 'mcp_call', accepted: false,
          payload: {
            server: tool.server, serverId: tool.serverId, tool: tool.originalName, toolName: tool.name, args,
            ...(danger ? { safetyBlock: danger } : {}),
          } as any,
        },
      })
      await finish(id, 'done', { proposed: true })
      return {
        proposed: true,
        note: `${danger ? `${danger} ` : ''}사람이 «실행»을 눌러야 나갑니다. 결과를 기다리지 말고 그 사실을 답에 적으세요.`,
      }
    }

    const id = await step('step', `${tool.server}, ${tool.originalName}`, { args })
    try {
      /*
        여기까지 온 것은 읽기 전용이라고 **밝힌** 도구이거나, 등록의 «자동 승인»이 사람 대신 통과시킨 도구다.
        뒤의 것은 부작용이 사람 없이 바깥 서버로 나가는 길이다 — 부르기 **전**에 적고, 적지 못하면 부르지
        않는다(A-7). 그때는 아래 `catch` 로 간다(호출이 실패한 것과 같다). 읽기 전용은 읽기라 적지 않는다.
        인자는 이름만 싣는다 — 값에는 비밀이 들어 있을 수 있다(사람이 승인한 호출과 같은 칸).
      */
      const event = tool.readOnly ? null : autoMcpCalled({
        ownerId: userId, sessionId, runId, stepId: id,
        serverId: tool.serverId, server: tool.server, tool: tool.originalName, args,
        via: gate.bypass && tool.gated ? 'bypass' : 'mcp_auto_approve',
      })
      const out = event
        ? await this.audit.before(event, () => this.mcp.call(servers, tool, args))
        : await this.mcp.call(servers, tool, args)
      // 도구가 «실패했다» 고 답한 것(`isError`)은 실패로 선다 — 성공 단계로 세우면 사람은 된 줄 안다
      const failed = (out as { isError?: unknown } | null)?.isError === true
      await finish(id, failed ? 'failed' : 'done', failed ? { error: 'isError' } : undefined)
      return out
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      await finish(id, 'failed', { error: msg })
      return { error: msg }
    }
  }

  /**
   * `PreToolUse` 훅 — 도구가 돌기 **전**에 팀의 판단을 지난다. 막으면 막힌 결과를, 아니면
   * (훅이 고쳤을 수 있는) 인자를 돌려준다. 파일 도구와 MCP 도구가 같은 길로 지난다.
   */
  private async preToolHooks(
    broker: BrokerSession,
    runId: string,
    sessionId: string,
    name: string,
    args: Record<string, unknown>,
    hooks: HookSpec[],
    step: (kind: string, label: string, detail?: unknown) => Promise<string>,
    finish: (id: string, state: string, detail?: unknown) => Promise<void>,
  ): Promise<{ args: Record<string, unknown> } | { blocked: Record<string, unknown> }> {
    const pre = await this.runHooks(broker, hooks, 'PreToolUse', { event: 'PreToolUse', tool: name, args, sessionId })
    for (const f of pre.failed) {
      await this.prisma.artifact.create({
        data: { id: ulid(), runId, kind: 'note', payload: { text: `훅 실패(통과 처리): \`${f.command}\`: ${f.error}` } as any },
      })
    }
    if (pre.blocked) {
      const id = await step('check', `훅이 막음: ${name}`, { reason: pre.reason })
      await finish(id, 'failed', { reason: pre.reason })
      return { blocked: { blocked: true, reason: pre.reason, note: '프로젝트 훅이 막았습니다. 다른 길을 찾으세요.' } }
    }
    // 훅이 인자를 고쳤으면 그걸로 돈다 — 「이 경로 대신 저 경로」 같은 교정이 가능해진다
    return { args: pre.updatedArgs ? { ...args, ...pre.updatedArgs } : args }
  }

  /**
   * 막힌 접근은 **조용히 실패하지 않는다** — 무엇을 읽으려 했는지 남는다(시안 Code8).
   *
   * 한 자리에 둔다: 파일을 하나 읽든 여덟을 묶어 읽든 남는 기록이 같아야, 나중에
   * 「무엇에 닿으려 했나」를 물었을 때 묶어 읽은 것만 빠지는 일이 없다.
   */
  private async noteDenied(sessionId: string, path: string, msg: string): Promise<void> {
    if (!/작업공간 밖|경로/.test(msg)) return
    await this.prisma.deniedAccess.create({
      data: { id: ulid(), sessionId, path, reason: 'out_of_scope' },
    }).catch(() => undefined)
  }

  /**
   * 갈래 하나를 **독립된 맥락**에서 조사한다.
   *
   * 부모 맥락에 조사 과정을 쌓지 않는 것이 요점이다 — 파일 열 개를 읽어도
   * 부모에게는 결론 한 문단만 돌아온다. 그래서 큰 조사를 감당할 수 있다.
   * 읽는 도구만 준다: 조사가 무언가를 바꾸면 그건 조사가 아니다.
   */
  private async probeOne(
    sessionId: string,
    userId: string,
    question: string,
    wt: { path: string | null; root: string },
    /** 이 갈래가 속한 턴 — 사람이 「탐색 중지」를 누르면 여기서 읽고 접는다. */
    turnId = '',
    /**
     * 본 루프와 **같은 권한 규칙.** 갈래는 읽기만 하지만, 읽기를 막은 경로(`Read(…)`)를
     * 갈래로 돌려 읽으면 막은 뜻이 없다 — 전에는 갈래 안에서 규칙을 한 번도 안 봤다.
     */
    rules: RuleSet = EMPTY_RULES,
  ): Promise<string> {
    const broker = this.hub.for(userId, wt.root)
    const readDenied = deniedReadPatterns(rules)
    /**
     * **`repo_map` 이 여기 있어야 한다.**
     *
     * 없을 때 갈래는 `list_files` 로 400개를 받아 놓고 짐작해서 하나씩 열었다.
     * 파일 한 번 여는 게 모델 왕복 한 번이고, 갈래마다 여덟 번까지 돈다 —
     * 색인을 만들어 놓고도 탐색이 느렸던 이유가 이것이다. 지도를 한 번 보면
     * 어디를 열지가 정해진다.
     */
    const readOnly = TOOLS.filter((t) =>
      ['repo_map', 'list_files', 'read_file', 'search_code', 'git_status', 'git_diff', 'git_log'].includes(t.function.name))
    const messages: Array<Record<string, unknown>> = [
      {
        role: 'system',
        content:
          '당신은 코드베이스를 조사하는 조사원입니다. 주어진 질문 하나만 조사하고, ' +
          '**결론을 3문장 안으로** 돌려주세요. 파일 경로와 줄 번호를 근거로 답하고, ' +
          '찾지 못했으면 못 찾았다고 쓰세요. 지어내지 마세요.\n' +
          '어디부터 볼지 모르겠으면 **repo_map 을 먼저 부르세요** — 중심 파일과 그 안의 심볼이 ' +
          '한 번에 옵니다. 파일을 하나씩 열어 보는 것보다 훨씬 빠릅니다. ' +
          '특정 이름을 찾는 거라면 search_code 가 낫습니다.\n' +
          '**왕복을 아끼세요.** 찾을 말이 여럿이면 `queries` 에, 볼 파일이 여럿이면 `paths` 에 ' +
          '**한꺼번에 담으세요** — 여기서 쓸 수 있는 왕복은 다섯 번뿐이고, 하나씩 부르면 ' +
          '결론에 닿기 전에 바닥납니다.',
      },
      { role: 'user', content: question },
    ]

    /**
     * 갈래 하나에 허용하는 왕복 — 조사가 본 작업만큼 길어지면 나눈 의미가 없다.
     *
     * 8 에서 5 로 줄인다. 갈래는 최대 다섯이 **동시에** 도므로 한 번의 `probe` 가
     * 모델 왕복 40번까지 갔다. 추론 모델은 답하기 전에 생각에 토큰을 쓰므로
     * 왕복 하나가 곧 체감 지연이다. 지도를 쥐여 준 뒤로는 다섯이면 충분하다.
     */
    for (let hop = 0; hop < 5; hop++) {
      // 왕복 하나가 곧 지연이다 — 접혔거나 턴이 중단됐으면 다음 왕복을 시작하지 않는다.
      const flags = turnId ? await this.turnFlags(turnId) : null
      if (flags?.state === 'cancelled') return '사람이 턴을 중단해 조사를 멈췄습니다.'
      if (flags?.stopped.probe) {
        return hop === 0
          ? '사람이 탐색을 접어 조사하지 않았습니다.'
          : '사람이 탐색을 접어 여기까지만 봤습니다. 지금까지 안 것으로 판단하세요.'
      }
      const reply = await this.callLlmWith(userId, messages, readOnly)
      const calls: ToolCall[] = reply.tool_calls ?? []
      if (calls.length === 0) return String(reply.content ?? '').trim() || '결론을 내지 못했습니다.'

      messages.push({ role: 'assistant', content: reply.content ?? null, tool_calls: calls })
      for (const call of calls) {
        // 깨진 인자로 돌리지 않는다 — 본 루프와 같은 규칙이다
        const parsed = parseArgs(call.function?.arguments)
        const a: Record<string, unknown> = 'args' in parsed ? parsed.args : {}
        const at = (rel: string) => (wt.path ? `${wt.path}/${rel}`.replace(/\/+/g, '/') : rel)
        let out: unknown
        try {
          const n = call.function?.name
          const verdict = 'args' in parsed ? decide(n, a, rules) : null
          if ('error' in parsed) out = { error: `인자가 JSON 객체로 읽히지 않습니다 — ${parsed.error}. 고쳐서 다시 보내세요.` }
          else if (verdict?.decision === 'deny') out = { blocked: true, reason: verdict.reason, note: '프로젝트 권한 규칙으로 막혀 있습니다.' }
          else if (n === 'repo_map') {
            const about = String(a.about ?? '').split(',').map((x) => x.trim()).filter(Boolean)
            out = await this.index.repoMap(sessionId, about)
          }
          else if (n === 'list_files') {
            out = { files: (await broker.tree()).tree.map((t) => t.path).filter((p) => !isDeniedPath(p, readDenied)).slice(0, 400) }
          }
          /**
           * **갈래도 여럿을 한 번에 본다.**
           *
           * 본 루프와 같은 인자를 읽어야 한다 — 여기만 `a.path` 하나를 보면, 모델이
           * 「묶어서 부르라」는 말을 따라 `paths` 로 보냈을 때 **빈 경로를 읽으러 간다.**
           * 갈래는 왕복이 다섯뿐이라 그 한 번이 조사 하나를 통째로 날린다.
           */
          else if (n === 'read_file') {
            const paths = manyArgs(a, 'path', 'paths')
            if (paths.length === 0) out = { error: '읽을 경로가 없습니다.' }
            else if (paths.length === 1) out = await broker.read(at(paths[0]))
            else {
              const got = await broker.readAll(paths.map(at))
              out = { files: paths.map((path) => ({ path, content: got.get(at(path)) ?? null })) }
            }
          }
          else if (n === 'search_code') {
            const queries = manyArgs(a, 'query', 'queries')
            const found = async (q: string) => withoutDeniedMatches((await broker.search(q)).matches, readDenied).lines
            if (queries.length === 0) out = { error: '찾을 문자열이 없습니다.' }
            else if (queries.length === 1) out = { matches: await found(queries[0]) }
            else {
              out = {
                results: await Promise.all(queries.map(async (q) => {
                  try { return { query: q, matches: await found(q) } }
                  catch (e) { return { query: q, error: String(e) } }
                })),
              }
            }
          }
          else if (n === 'git_status') out = await broker.exec('git', [...(wt.path ? ['-C', wt.path] : []), 'status', '--short'])
          else if (n === 'git_diff') {
            const r = await broker.exec('git', [...(wt.path ? ['-C', wt.path] : []), 'diff'])
            out = { ...r, stdout: withoutDeniedDiff(r.stdout, readDenied).diff }
          }
          else if (n === 'git_log') out = await broker.exec('git', [...(wt.path ? ['-C', wt.path] : []), 'log', '--oneline', '-10'])
          else out = { error: '조사에서는 쓸 수 없는 도구입니다.' }
        } catch (e) {
          out = { error: String(e) }
        }
        messages.push({
          role: 'tool', tool_call_id: call.id, name: call.function?.name,
          content: clipOutput(JSON.stringify(out)),
        })
      }
    }
    return '조사가 길어져 멈췄습니다. 질문을 더 좁혀 주세요.'
  }

  /**
   * 지난 턴들을 모델에 실을 메시지로 되살린다.
   *
   * **접힌 턴(3단계)은 빼고** 나머지를 그대로 싣는다. 여기서 도구 결과를 미리
   * 비우지 않는 것이 요점이다 — 창이 실제로 찼는지는 이 시점에 알 수 없고,
   * 멀쩡한 창에서 결과를 지우면 모델이 같은 파일을 두 번 읽는다.
   * 비울지 말지는 `trimLevel` 이 **측정된 토큰을 보고** 정한다.
   */
  private async history(sessionId: string, exceptTurnId: string): Promise<Array<Record<string, unknown>>> {
    const [turns, folded] = await Promise.all([
      this.prisma.sessionTurn.findMany({
        /*
          **끝나지 못한 턴도 싣는다.** 전에는 `done` 만 실어서, 실패하거나 중단된 턴은 사람이
          무엇을 시켰는지조차 다음 턴에서 사라졌다 — 「아까 그거 다시 해 줘」가 통하지 않았다.
          그 턴의 기록 끝에는 왜 멈췄는지 한 줄이 붙어 있다(`runTurn` 의 `record`).
        */
        where: { sessionId, id: { not: exceptTurnId }, state: { in: ['done', 'failed', 'cancelled'] }, cleared: false },
        orderBy: { seq: 'desc' },
        take: HISTORY_WINDOW,
        select: { input: true, messages: true, state: true },
      }),
      this.prisma.sessionTurn.findMany({
        where: { sessionId, id: { not: exceptTurnId }, cleared: true },
        orderBy: { seq: 'asc' },
        // 접힌 것에서 «무엇을 했는지»만 뽑으므로 원문 전체가 아니라 도구 호출만 쓴다
        select: { messages: true },
      }),
    ])

    const out: Array<Record<string, unknown>> = []
    const foldedCount = folded.length
    if (foldedCount > 0) {
      // **«처음»이 어디인지 밝히고, 무엇을 했는지도 남긴다.**
      //
      // 밝히지 않으면 모델은 자기가 보는 가장 오래된 턴을 첫 턴으로 착각한다.
      // 그리고 「접혔습니다」만 남기면 접힌 턴에서 세운 할 일과 읽은 파일이 통째로
      // 사라져서, 같은 파일을 또 읽고 이미 끝낸 일을 다시 한다.
      const seen = merge(folded.map((t) => observe(Array.isArray(t.messages) ? (t.messages as Array<Record<string, unknown>>) : [])))
      out.push({
        role: 'user',
        content: isEmpty(seen)
          ? `[이 대화의 앞부분 ${foldedCount}개 턴이 접혔습니다. **아래 보이는 것이 대화의 처음이 아닙니다.** ` +
            `그 시기를 묻는 질문에는 «앞부분이 접혀서 알 수 없다»고 답하세요.]`
          : render(seen, foldedCount),
      })
    }
    for (const t of turns.reverse()) {
      // 짝 없는 도구 호출이 남은 옛 기록도 여기서 채운다 — 그대로 실으면 요청째 거절된다
      const msgs = pairToolCalls(Array.isArray(t.messages) ? (t.messages as Array<Record<string, unknown>>) : [])
      // 기록은 사람이 친 말로 시작한다 — 그때는 다시 붙이지 않는다(전에는 같은 말이 두 번 실렸다)
      if (msgs[0]?.role !== 'user') out.push({ role: 'user', content: t.input })
      out.push(...msgs)
      // 기록 없이 끝난 옛 턴 — 끝나지 못했다는 사실만이라도 남긴다
      if (msgs.length === 0 && t.state !== 'done') {
        out.push({ role: 'user', content: '[이 요청은 끝나지 못했습니다 — 무엇을 했는지 기록이 남지 않았습니다]' })
      }
    }
    return out
  }

  /**
   * 3단계 — 오래된 턴을 **DB에서 접는다.**
   *
   * 지운다는 뜻이 아니다. `cleared` 를 세워 «다음 턴부터 싣지 않는다»고 표시할 뿐,
   * 원본은 남아 있어 사람이 세션 기록을 읽을 수 있다. 모델의 창에서만 사라진다.
   *
   * 이건 실제로 창이 93%까지 찼을 때만 부른다 — 턴 수를 세어서 부르지 않는다.
   */
  private async fold(sessionId: string): Promise<void> {
    const old = await this.prisma.sessionTurn.findMany({
      where: { sessionId, cleared: false },
      orderBy: { seq: 'desc' },
      skip: COMPACT_KEEP_TURNS,
      select: { id: true },
    })
    if (old.length === 0) return
    await this.prisma.sessionTurn.updateMany({
      where: { id: { in: old.map((t) => t.id) } },
      data: { cleared: true },
    })
  }

  /**
   * 프로젝트가 스스로 밝힌 규칙 — `AGENTS.md` · `CLAUDE.md`.
   *
   * 이게 없으면 코딩 컨벤션·빌드 방법·하지 말아야 할 것을 **매 세션 사람이 말해야 한다.**
   * 저장소가 이미 적어 둔 것을 읽지 않을 이유가 없다.
   */
  /**
   * 제안을 세우고, **지나가도 되는 것이면 바로 반영한다.**
   *
   * 세 가지가 정한다 — 프로젝트 규칙(`allow`), 세션의 자동 승인, 그리고 «사람이
   * 확인해야 한다»는 표식. 표식이 있으면 앞의 둘이 무엇이든 사람이 누른다.
   *
   * ## 반영해도 기록은 남는다
   *
   * 자동으로 지나갔다고 산출물을 안 만들면, 나중에 「이게 왜 이렇게 됐지」에 답할
   * 수 없다. 산출물은 늘 만들고 `accepted` 로 표시한다. 체크포인트도 똑같이 남겨
   * 되돌릴 자리를 준다 — 자동으로 간 것일수록 되돌릴 길이 있어야 한다.
   */
  private async maybeApply(
    broker: BrokerSession,
    edit: {
      runId: string; sessionId: string; path: string; why: string
      before: string | null; after: string; hunks?: number; danger: string | null
      /** 세션 주인 — 바로 반영할 때 감사 기록의 `actorId`. */
      ownerId: string
      /** 이 제안을 보여 주는 실행 단계. */
      stepId?: string
    },
    verdict: Verdict,
    gate: { turnId: string; autoApprove: boolean; bypass?: boolean },
  ): Promise<{ applied: boolean; note: string }> {
    // 사람이 확인해야 하는 것은 무엇으로도 지나가지 않는다 — **권한 무시 모드만 빼고**(사람이 묻지 말라고 했다)
    const mustAsk = !!edit.danger && !gate.bypass
    const pass = !mustAsk && (verdict.decision === 'allow' || gate.autoApprove || !!gate.bypass)

    const artifactId = ulid()
    await this.prisma.artifact.create({
      data: {
        id: artifactId, runId: edit.runId, kind: 'edit', accepted: pass,
        payload: {
          path: edit.path, why: edit.why, before: edit.before, after: edit.after,
          lines: diffLines(edit.before ?? '', edit.after),
          ...(edit.hunks !== undefined ? { hunks: edit.hunks } : {}),
          ...(edit.danger ? { safetyBlock: edit.danger } : {}),
          ...(pass ? { autoAppliedBy: gate.bypass ? BYPASS_LABEL : verdict.decision === 'allow' ? verdict.rule : '세션 자동 승인' } : {}),
        } as any,
      },
    })

    if (!pass) {
      return {
        applied: false,
        note: mustAsk
          ? `${edit.danger} 사람이 «반영»을 눌러야 적용됩니다.`
          : '사람이 «반영»을 눌러야 적용됩니다. 파일은 아직 바뀌지 않았습니다.',
      }
    }

    try {
      /*
        **쓰기 전에 적는다**(A-7) — 사람 대신 자동 승인·allow 규칙이 통과시켰을 뿐, 사람의 파일을 바꾸는 일이다.
        적지 못하면 쓰지 않고 아래 `catch` 로 간다 — 쓰기가 실패한 것과 같이 카드가 승인 대기로 돌아가고
        모델은 「쓰지 못했습니다 — 기록에 실패해…」를 받는다. 칸은 사람이 «반영»을 누른 것과 같다.
      */
      const event = autoEditApplied({
        ownerId: edit.ownerId, sessionId: edit.sessionId, runId: edit.runId, stepId: edit.stepId,
        artifactId, path: edit.path, content: edit.after,
        via: gate.bypass ? 'bypass' : verdict.decision === 'allow' ? 'allow_rule' : 'auto_approve', rule: verdict.rule,
      })
      const written = await this.audit.before(event, () => broker.write(edit.path, edit.after))
      if (gate.turnId) {
        await this.prisma.checkpoint.create({
          data: {
            id: ulid(), sessionId: edit.sessionId, turnId: gate.turnId,
            files: [{ path: edit.path, before: written.before }] as any,
          },
        })
      }
      return { applied: true, note: '파일에 반영했습니다. «돌아갈 자리»에서 되돌릴 수 있습니다.' }
    } catch (e) {
      // 쓰다 실패하면 승인 대기로 되돌린다 — 반영됐다고 말해 놓고 안 된 상태가 제일 나쁘다
      await this.prisma.artifact.update({ where: { id: artifactId }, data: { accepted: false } })
      return { applied: false, note: `쓰지 못했습니다. ${e instanceof Error ? e.message : '알 수 없는 오류'}` }
    }
  }

  /**
   * `.waggle/style.md` — **답을 어떻게 쓸 것인가.**
   *
   * 팀마다 원하는 답의 모양이 다르다 — 「코드 블록부터 보여 줘」, 「존댓말 말고
   * 짧게」, 「파일 경로는 항상 줄 번호까지」. 이걸 매 세션 사람이 말하게 두면
   * 아무도 말하지 않게 되고, 답은 늘 기본값으로 나온다.
   *
   * `AGENTS.md` 와 나눠 두는 이유는 **성격이 다르기 때문**이다. `AGENTS.md` 는
   * 「코드를 어떻게 쓸 것인가」(컨벤션·빌드·금기)이고, 이건 「사람에게 어떻게
   * 말할 것인가」다. 섞어 두면 둘 다 흐려진다.
   */
  private async outputStyle(broker: BrokerSession): Promise<string> {
    for (const name of ['.waggle/style.md', '.waggle/output-style.md']) {
      try {
        const f = await broker.read(name)
        if (f.content.trim()) return f.content.slice(0, 4000)
      } catch { /* 없으면 다음 것 */ }
    }
    return ''
  }

  /** 승인 없이 도는 명령이 감당할 수 있는 «지켜볼 파일» 수. */
  private static readonly GUARD_CAP = 200

  /**
   * 막힌 경로의 지금 내용을 떠 둔다 — 명령이 건드렸는지 재기 위해.
   *
   * 지켜볼 파일이 너무 많으면 **떠 두지 않고 빈 것을 돌려준다.** 부르는 쪽이
   * 그때는 자동 실행을 포기하고 사람에게 넘긴다 — 지킬 수 없는 약속을 하느니
   * 「이건 사람이 봐야 한다」고 말하는 게 낫다.
   */
  private async snapshotDenied(broker: BrokerSession, rules: RuleSet): Promise<{ files: Map<string, string>; ok: boolean }> {
    const pats = deniedPathPatterns(rules)
    if (pats.length === 0) return { files: new Map(), ok: true }
    try {
      const tree = await broker.tree()
      const targets = tree.tree
        .filter((t) => t.kind !== 'dir' && isDeniedPath(t.path, pats))
        .map((t) => t.path)
      if (targets.length > AgentService.GUARD_CAP) return { files: new Map(), ok: false }

      // 묶어서 읽는다 — 이건 **도구 하나 부를 때마다** 도는 자리다. 여기서
      // 파일 수만큼 왕복하면 지켜 주는 값보다 늦어지는 값이 크다.
      const sizes = new Map<string, number>()
      for (const t of tree.tree) if (typeof t.bytes === 'number') sizes.set(t.path, t.bytes)
      const files = await broker.readAll(targets, sizes)
      return { files, ok: true }
    } catch {
      return { files: new Map(), ok: false }
    }
  }

  /** 떠 둔 것과 다르면 되돌리고, 어느 파일이었는지 돌려준다. */
  private async restoreDenied(broker: BrokerSession, snap: { files: Map<string, string>; ok: boolean }): Promise<string[]> {
    const violated: string[] = []
    if (snap.files.size === 0) return violated

    // 읽기는 한 번에, 되돌리기는 하나씩. 되돌릴 것은 대개 0~1개라 묶을 값이 없고,
    // **못 읽는 것과 사라진 것을 구분할 필요도 없다** — 둘 다 「달라졌다」다.
    let now = new Map<string, string>()
    try {
      now = await broker.readAll([...snap.files.keys()])
    } catch {
      // 브로커가 끊겼다. 아래에서 전부 위반으로 떨어진다 — 지켰다고 말할 수 없으므로.
    }

    for (const [path, before] of snap.files) {
      if (now.get(path) === before) continue
      try { await broker.write(path, before) } catch { /* 못 되돌려도 위반은 위반이다 */ }
      violated.push(path)
    }
    return violated
  }

  /**
   * `.waggle/hooks.json` — 팀이 도구 앞뒤에 끼워 넣는 코드.
   *
   * 권한 규칙으로 못 적는 판단을 위한 자리다 — 「스테이징에 배포할 때만」,
   * 「티켓 번호가 붙어야」 같은 것.
   */
  private async projectHooks(broker: BrokerSession): Promise<{ hooks: HookSpec[]; error: string | null; unreadable: boolean }> {
    try {
      const f = await broker.read('.waggle/hooks.json')
      if (!f.content.trim()) return { hooks: [], error: null, unreadable: false }
      const r = parseHooks(f.content)
      return { hooks: r.hooks, error: r.error ? `훅: ${r.error}` : null, unreadable: false }
    } catch (e) {
      // 없는 게 정상이다. **있는데 못 읽은 것**은 다르다 — 팀이 막아 둔 훅이 안 돈다
      if (isMissing(e)) return { hooks: [], error: null, unreadable: false }
      return { hooks: [], error: `훅 파일을 읽지 못했습니다 — ${errorText(e)}`, unreadable: true }
    }
  }

  /**
   * 걸리는 훅을 차례로 돌린다.
   *
   * **실패한 훅은 통과다.** 오타 하나로 팀 전체가 아무것도 못 하면 아무도 훅을
   * 안 쓴다. 다만 실패했다는 사실은 남긴다 — 조용히 넘기면 훅이 안 도는 줄도
   * 모른 채 「막히고 있다」고 믿는다.
   *
   * **먼저 막은 훅이 이긴다.** 뒤의 훅이 그걸 뒤집지 못한다 — 막는 판단을
   * 뒤집을 수 있으면 훅 순서를 외워야 한다.
   */
  private async runHooks(
    broker: BrokerSession,
    specs: HookSpec[],
    event: 'PreToolUse' | 'PostToolUse',
    input: HookInput,
  ): Promise<HookOutcome> {
    const mine = specs.filter((h) => h.event === event && matches(h, input.tool))
    if (mine.length === 0) return NO_HOOKS

    const out: HookOutcome = { blocked: false, reason: null, updatedArgs: null, message: null, failed: [] }
    const messages: string[] = []

    for (const spec of mine) {
      try {
        const { command, args } = normalizeCommand(spec.command, [])
        // 도구 정보는 인자로 넘긴다 — 브로커 exec 에 stdin 이 없다.
        // JSON 한 덩이라 셸이 쪼갤 일도 없다.
        const r = await broker.exec(command, [...args, JSON.stringify(input)])
        const v = readHookOutput(r.exitCode, String(r.stdout ?? ''), event)
        if (v.message) messages.push(v.message)
        if (v.blocked && !out.blocked) {
          out.blocked = true
          out.reason = v.reason
        }
        if (v.updatedArgs && !out.blocked) out.updatedArgs = { ...(out.updatedArgs ?? {}), ...v.updatedArgs }
      } catch (e) {
        out.failed.push({ command: spec.command, error: e instanceof Error ? e.message : String(e) })
      }
    }
    out.message = messages.length > 0 ? messages.join('\n') : null
    return out
  }

  /**
   * `.waggle/permissions.json` — 팀이 커밋해 두는 권한 규칙.
   *
   * 저장소에 두는 이유는 하나다 — **규칙이 사람마다 다르면 규칙이 아니다.**
   * 각자 설정에 넣어 두면 「나는 되는데 너는 안 되네」가 되고, 그러면 아무도
   * 규칙을 신뢰하지 않는다. 코드와 같이 리뷰되고 같이 바뀌어야 한다.
   */
  private async permissionRules(broker: BrokerSession): Promise<{ rules: RuleSet; error: string | null; unreadable: boolean }> {
    try {
      const f = await broker.read('.waggle/permissions.json')
      if (!f.content.trim()) return { rules: EMPTY_RULES, error: null, unreadable: false }
      return { ...parseRules(f.content), unreadable: false }
    } catch (e) {
      /**
       * 파일이 없는 건 정상이다. **있는데 못 읽은 것**(브로커가 늦었다·권한·너무 크다)을 «없음» 으로
       * 치면 팀이 막아 둔 경로·명령이 그 한 번에 풀린다 — 모르는 규칙은 막는 규칙일 수 있다.
       */
      if (isMissing(e)) return { rules: EMPTY_RULES, error: null, unreadable: false }
      return { rules: EMPTY_RULES, error: `권한 규칙 파일을 읽지 못했습니다 — ${errorText(e)}`, unreadable: true }
    }
  }

  private async projectRules(broker: BrokerSession): Promise<string> {
    for (const name of ['AGENTS.md', 'CLAUDE.md', '.hermes.md']) {
      try {
        const f = await broker.read(name)
        if (f.content.trim()) return `## ${name}\n${f.content.slice(0, 8000)}`
      } catch { /* 없으면 다음 것 */ }
    }
    return ''
  }

  /**
   * 모델의 컨텍스트 창을 **모델에게 물어본다.**
   *
   * 상수로 박아 두면 모델을 바꿨을 때 조용히 틀린다. `/v1/models` 가 `max_model_len`
   * 을 주므로 그걸 쓰고, 못 얻으면 보수적인 기본값으로 내려간다 — 모르면 작게 잡는다.
   *
   * 여기는 **공용 키**(`LLM_API_KEY`)로 묻는다 — 목록 조회는 토큰을 쓰지 않아 제공
   * 측 집계에 잡히지 않고, 창 크기는 사람마다 다르지 않으므로 한 번 물어 캐시한다.
   */
  /**
   * 세션마다 **이번 턴의 문서 목록**(`D1`…). `read_doc` 이 목록 이름을 문서로 되돌릴 때 쓴다.
   * 턴을 시작할 때 갈아 끼운다 — 목록은 요청마다 달라지므로 지난 턴의 `D3` 은 지금의 `D3` 이 아니다.
   */
  private docCatalogs = new Map<string, Array<Pick<DocCandidate, 'docId' | 'title' | 'snapshotId'>>>()

  /**
   * 이름만 들고 있는다 — 본문(절)까지 들면 세션 수만큼 문서 본문이 프로세스에 쌓인다.
   * 세션이 끝났다는 신호가 따로 없으므로 **최근 것 200개만** 남긴다(Map 은 넣은 순서를 지킨다).
   */
  private rememberCatalog(sessionId: string, docs: DocCandidate[]): void {
    this.docCatalogs.delete(sessionId)
    this.docCatalogs.set(sessionId, docs.map((d) => ({ docId: d.docId, title: d.title, snapshotId: d.snapshotId })))
    while (this.docCatalogs.size > 200) {
      const oldest = this.docCatalogs.keys().next().value
      if (oldest === undefined) break
      this.docCatalogs.delete(oldest)
    }
  }

  /**
   * 검색에 걸린 문서를 **승인본 기준으로** 다시 본다(A-8).
   *
   * 통합 검색은 사람이 화면에서 보는 글(`Doc.body`)에서도 찾는다 — 사람에게는 맞는 일이다.
   * 그런데 그 글은 승인 전 초안일 수 있고, 남의 문서면 그 사람이 아직 내놓지 않은 글이다.
   * 그 조각이 모델에 실리면 승인 경로 밖의 글이 맥락으로 들어간다. 본문에서 맞은 것은
   * **승인본 본문**에서 다시 찾아 그 앞뒤를 주고, 승인본에 없으면 결과에서 뺀다.
   */
  private async approvedHits(hits: DocHit[], q: string): Promise<Array<{ id: string; title: string; where: string | null; text: string | null }>> {
    const fromBody = hits.filter((h) => !h.match || h.match.field === 'body')
    const snapIds = fromBody.map((h) => h.currentSnapshotId).filter((x): x is string => !!x)
    const bodies = snapIds.length > 0
      ? new Map((await this.prisma.docSnapshot.findMany({
          where: { id: { in: snapIds } }, select: { id: true, body: true },
        })).map((x) => [x.id, x.body]))
      : new Map<string, string>()
    const out: Array<{ id: string; title: string; where: string | null; text: string | null }> = []
    for (const h of hits) {
      if (h.match && h.match.field !== 'body') {
        out.push({ id: h.id, title: h.title, where: h.match.field, text: h.match.text })
        continue
      }
      const body = h.currentSnapshotId ? bodies.get(h.currentSnapshotId) : undefined
      const text = body ? snippet(body, q) : null
      if (text) out.push({ id: h.id, title: h.title, where: 'body', text })
    }
    return out
  }

  /** 이 세션이 닿는 팀 문서 id — 이 에픽 + 전체 공통의 승인본(A-9). */
  private async docScope(sessionId: string): Promise<Set<string>> {
    const s = await this.prisma.workSession.findUnique({ where: { id: sessionId }, select: { epicId: true } })
    return new Set((await docsInScope(this.prisma, s?.epicId ?? null)).map((d) => d.id))
  }

  /**
   * `read_doc` 의 `doc` → 문서. 목록 이름(`D3`) → id → 제목(같음 → 포함) 순으로 찾는다.
   * 제목이 여럿과 맞으면 고르지 않고 후보를 돌려준다 — 엉뚱한 문서를 읽고 확신하는 것보다 낫다.
   */
  /** 이 세션의 맥락에 든 개인 문서 가운데 제목이 맞는 것 — 정확히 같은 것이 먼저, 없으면 제목에 그 말이 든 것 하나. */
  private async personalNote(sessionId: string, ref: string): Promise<{ title: string; body: string } | null> {
    const want = normalize(ref)
    if (!want) return null
    const rows = await this.prisma.contextItem.findMany({
      where: { sessionId, kind: 'personal_doc', excluded: false }, select: { refId: true },
    })
    if (rows.length === 0) return null
    const notes = await this.prisma.doc.findMany({
      where: { id: { in: rows.map((r) => r.refId) } }, select: { title: true, body: true },
    })
    const exact = notes.find((n) => normalize(n.title) === want)
    if (exact) return exact
    const loose = notes.filter((n) => normalize(n.title).includes(want))
    return loose.length === 1 ? loose[0]! : null
  }

  private async resolveDoc(sessionId: string, ref: string): Promise<{ docId: string; title: string; snapshotId: string } | { error: string; candidates?: string[] }> {
    const label = ref.match(/^[Dd]\s*(\d+)$/)
    if (label) {
      const d = this.docCatalogs.get(sessionId)?.[Number(label[1]) - 1]
      if (d) return { docId: d.docId, title: d.title, snapshotId: d.snapshotId }
      return { error: `${ref} 는 이번 턴의 문서 목록에 없습니다. 제목이나 id 로 주세요.` }
    }
    const s = await this.prisma.workSession.findUnique({ where: { id: sessionId }, select: { epicId: true } })
    const scope = await docsInScope(this.prisma, s?.epicId ?? null)
    const pick = scope.find((d) => d.id === ref)
      ?? scope.find((d) => normalize(d.title) === normalize(ref))
    const loose = pick ? [pick] : scope.filter((d) => normalize(d.title).includes(normalize(ref)))
    if (loose.length > 1) {
      return { error: `«${ref}» 와 맞는 문서가 여럿입니다. 하나를 골라 제목이나 id 로 다시 주세요.`, candidates: loose.slice(0, 10).map((d) => `${d.title} (${d.id})`) }
    }
    const hit = loose[0]
    if (!hit) return { error: `«${ref}» 를 찾을 수 없습니다. 이 세션이 닿는 팀 문서(이 에픽 + 전체 공통) 밖이거나 없는 문서입니다. search_docs 로 찾아 보세요.` }
    const doc = await this.prisma.doc.findUnique({ where: { id: hit.id }, select: { currentSnapshotId: true } })
    if (!doc?.currentSnapshotId) return { error: `«${hit.title}» 에는 승인본이 없습니다.` }
    return { docId: hit.id, title: hit.title, snapshotId: doc.currentSnapshotId }
  }

  private contextTokens: number | null = null
  private async contextLimit(): Promise<number> {
    if (this.contextTokens !== null) return this.contextTokens
    const config = loadConfig()
    if (config.LLM_CONTEXT_TOKENS > 0) {
      this.contextTokens = config.LLM_CONTEXT_TOKENS
      return this.contextTokens
    }
    try {
      const res = await fetch(`${config.LLM_BASE_URL}/models`, {
        headers: config.LLM_API_KEY ? { authorization: `Bearer ${config.LLM_API_KEY}` } : {},
        signal: AbortSignal.timeout(10_000),
      })
      const data = (await res.json()) as { data?: Array<{ id: string; max_model_len?: number }> }
      const mine = data.data?.find((m) => m.id === config.LLM_MODEL_CODE) ?? data.data?.[0]
      const found = mine?.max_model_len
    this.contextTokens = typeof found === 'number' && found > 0 ? found : FALLBACK_CONTEXT_TOKENS
    } catch {
      this.contextTokens = FALLBACK_CONTEXT_TOKENS
    }
    return this.contextTokens
  }

  /**
   * 아직 전하지 않은 «끼어든 말»을 꺼내고 전달 표시를 남긴다.
   *
   * **한 번만 전한다.** 표시를 안 남기면 매 홉마다 같은 말이 다시 실려서, 모델은
   * 사람이 계속 같은 말을 반복하는 줄 안다.
   */
  private async drainSteer(turnId: string): Promise<Array<{ text: string; raw?: string }>> {
    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId }, select: { steer: true } })
    const queue = (Array.isArray(turn?.steer) ? turn.steer : []) as Array<{ text?: string; raw?: string; deliveredAt?: string }>
    const pending = queue.filter((m) => !m.deliveredAt && typeof m.text === 'string' && m.text.trim())
    if (pending.length === 0) return []

    const now = new Date().toISOString()
    await this.prisma.sessionTurn.update({
      where: { id: turnId },
      data: { steer: queue.map((m) => (m.deliveredAt ? m : { ...m, deliveredAt: now })) as any },
    })
    return pending.map((m) => ({ text: String(m.text), ...(typeof m.raw === 'string' && m.raw ? { raw: m.raw } : {}) }))
  }

  /**
   * 앞 턴에서 **펼친 스킬** — 앞 대화에 실리는 창 안에서 가장 최근 것 하나를, 분량 안에서.
   *
   * 전개본은 그 턴의 실행 입력(`Run.input.prompt`)에만 남는다(기록에는 친 그대로).
   */
  private async carriedSkill(sessionId: string, exceptTurnId: string): Promise<string> {
    const turns = await this.prisma.sessionTurn.findMany({
      where: { sessionId, id: { not: exceptTurnId }, cleared: false, runId: { not: null } },
      orderBy: { seq: 'desc' },
      take: SKILL_CARRY_TURNS,
      select: { runId: true },
    })
    if (turns.length === 0) return ''
    const runs = await this.prisma.run.findMany({
      where: { id: { in: turns.map((t) => t.runId as string) } },
      select: { id: true, input: true },
    })
    const inputOf = new Map(runs.map((r) => [r.id, (r.input ?? {}) as { prompt?: unknown; skillId?: unknown }]))
    for (const t of turns) {
      const input = inputOf.get(t.runId as string)
      if (!input?.skillId || typeof input.prompt !== 'string') continue
      return input.prompt.length > SKILL_CARRY_CHARS
        ? `${input.prompt.slice(0, SKILL_CARRY_CHARS)}\n…(분량 때문에 스킬의 뒷부분은 싣지 않았습니다 — 그 대목이 필요하면 지어내지 말고 그렇다고 말한다.)`
        : input.prompt
    }
    return ''
  }

  /** 턴의 지금 상태와 사람이 접은 것 — 한 번에 읽는다(홉마다 도는 자리라 왕복을 아낀다). */
  private async turnFlags(turnId: string): Promise<{ state: string | null; stopped: Record<string, string> }> {
    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId }, select: { state: true, stopped: true } })
    const raw = turn?.stopped
    return {
      state: turn?.state ?? null,
      stopped: raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, string>) : {},
    }
  }

  /** 이 세션의 최근 턴들이 돈 실행 — 사람이 그 뒤에 처리한 제안을 찾을 범위다. */
  /**
   * 원장의 재료 — **지난 턴들에서 사람이 한 말**(요청과 덧붙인 말, 오래된 것부터)과 **넘어온 할 일**.
   * 대화 기록은 창이 차면 접히지만 이것은 DB 에서 바로 읽는다: 사람이 다섯 턴 전에 「그 파일이 아니다」 라고 한 말이
   * 접혀 사라지지 않는다. 할 일은 바로 앞 턴이 남긴 목록에 끝나지 않은 것이 있을 때만 넘긴다.
   */
  private async ledgerBase(sessionId: string, exceptTurnId: string): Promise<{ said: string[]; carriedTodos: LedgerTodo[] }> {
    const turns = await this.prisma.sessionTurn.findMany({
      where: { sessionId, id: { not: exceptTurnId }, cleared: false },
      orderBy: { seq: 'desc' },
      take: 60,
      select: { input: true, steer: true, runId: true },
    })
    turns.reverse()
    const said: string[] = []
    for (const t of turns) {
      if (typeof t.input === 'string' && t.input.trim()) said.push(t.input)
      for (const m of (Array.isArray(t.steer) ? t.steer : []) as Array<{ text?: unknown; raw?: unknown }>) {
        const text = typeof m?.raw === 'string' && m.raw ? m.raw : typeof m?.text === 'string' ? m.text : ''
        if (text.trim()) said.push(text)
      }
    }
    const lastRun = [...turns].reverse().find((t) => t.runId)?.runId
    let carriedTodos: LedgerTodo[] = []
    if (lastRun) {
      const a = await this.prisma.artifact.findFirst({ where: { runId: lastRun, kind: 'todos' }, orderBy: { createdAt: 'desc' }, select: { payload: true } })
      const items = ((a?.payload ?? {}) as { todos?: unknown }).todos
      const list = (Array.isArray(items) ? items : [])
        .map((t: any) => ({ text: String(t?.text ?? '').trim(), state: String(t?.state ?? 'todo') }))
        .filter((t) => t.text)
      if (list.some((t) => t.state !== 'done')) carriedTodos = list
    }
    return { said, carriedTodos }
  }

  private async recentRunIds(sessionId: string, exceptTurnId: string): Promise<string[]> {
    const turns = await this.prisma.sessionTurn.findMany({
      where: { sessionId, id: { not: exceptTurnId }, runId: { not: null } },
      orderBy: { seq: 'desc' },
      take: 20,
      select: { runId: true },
    })
    return turns.map((t) => t.runId).filter((x): x is string => !!x)
  }

  /**
   * **지난 턴 뒤에 바뀐 팀 문서를 알린다** — 이 세션이 닿는 문서(이 에픽 + 전체 공통) 가운데, 앞 턴이 시작된 뒤에
   * **남이** 올리거나 고친 것. 내 세션이 올린 것은 알리지 않는다(이미 안다).
   *
   * 전에는 백엔드 개발자가 API 를 바꾸면 문서를 써서 프론트 개발자에게 건네고, 프론트 개발자가 그것을 자기 AI 에게
   * 먹였다. 이제 문서가 올라가면 상대의 다음 턴이 스스로 안다. 본문은 싣지 않는다 — 제목 · 요약 · id 만 주고,
   * 이 일과 관련 있으면 모델이 `read_doc` 으로 읽는다(관련 없는 문서로 맥락을 채우지 않는다).
   * 실행 단계로도 남긴다 — 무엇이 실렸는지 사람이 본다(조용히 싣지 않는다).
   */
  private async changedDocsNote(sessionId: string, turnId: string, epicId: string | null, ownerId: string): Promise<string | null> {
    const prev = await this.prisma.sessionTurn.findFirst({
      where: { sessionId, id: { not: turnId } }, orderBy: { seq: 'desc' }, select: { createdAt: true },
    })
    // 첫 턴에는 «바뀐» 것이 없다 — 지금 있는 문서는 맥락 선별(`selectDocContext`)이 이미 고른다
    if (!prev) return null
    const docs = await this.prisma.doc.findMany({
      where: docScopeWhere(epicId) as any,
      select: { id: true, title: true, currentSnapshotId: true },
    })
    const snapIds = docs.map((d) => d.currentSnapshotId).filter((x): x is string => !!x)
    if (snapIds.length === 0) return null
    const fresh = await this.prisma.docSnapshot.findMany({
      where: { id: { in: snapIds }, approvedAt: { gt: prev.createdAt }, approvedBy: { not: ownerId } },
      orderBy: { approvedAt: 'desc' }, take: 5,
      select: { id: true, docId: true, summary: true },
    })
    if (fresh.length === 0) return null
    const titleOf = new Map(docs.map((d) => [d.id, d.title]))
    const lines = fresh.map((f) => `- «${titleOf.get(f.docId) ?? ''}» (id: ${f.docId})${f.summary ? ` — ${f.summary.replace(/\s+/g, ' ').slice(0, 160)}` : ''}`)
    return `[지난 턴 뒤에 팀 문서가 올라오거나 바뀌었습니다 — 지금 하는 일과 관련 있으면 read_doc 으로 읽고 반영하세요]\n${lines.join('\n')}`
  }

  /**
   * 사람이 처리했는데 **아직 모델에게 알리지 않은** 제안 — 꺼내고 알렸다고 표시한다.
   *
   * 승인은 대기가 아니라 후속 호출이다. 모델은 「사람이 누르면 나갑니다」를 듣고 턴을 끝냈고,
   * 사람이 나중에 누른 결과(명령 출력·MCP 결과·건너뜀)는 산출물에만 남았다. 다음 턴의 모델은
   * 그걸 몰라 같은 제안을 다시 내거나, 결과를 지어냈다.
   *
   * 사람 손을 거친 것만 센다 — 승인 경로가 끝에 `humanAt` 을 남긴다. 저절로 반영된 것은
   * 모델이 이미 결과를 받았다. **한 번만 알린다**(`reportedIn`) — 매 턴 다시 실리면 모델은
   * 사람이 같은 것을 계속 누르는 줄 안다.
   */
  private async drainOutcomes(runIds: string[], turnId: string, when: string): Promise<string | null> {
    if (runIds.length === 0) return null
    const rows = await this.prisma.artifact.findMany({
      where: { runId: { in: runIds }, kind: { in: HUMAN_KINDS } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, kind: true, payload: true },
    })
    const fresh = rows.filter((a) => {
      const p = (a.payload ?? {}) as Record<string, unknown>
      return !p.reportedIn && (!!p.humanAt || p.declined === true)
    })
    if (fresh.length === 0) return null

    const lines: string[] = []
    let used = 0
    for (const a of fresh) {
      const line = outcomeLine(a.kind, (a.payload ?? {}) as Record<string, any>)
      if (used + line.length > OUTCOME_TOTAL_CHARS) {
        lines.push(`- 외 ${fresh.length - lines.length}건 — 산출물 카드에서 볼 수 있습니다`)
        break
      }
      lines.push(line)
      used += line.length
    }
    for (const a of fresh) {
      await this.prisma.artifact.update({
        where: { id: a.id },
        data: { payload: { ...((a.payload ?? {}) as object), reportedIn: turnId } as any },
      })
    }
    return `[${when} 사람이 처리한 제안입니다 — 이 결과를 알고 이어가세요]\n${lines.join('\n')}`
  }

  /** 이 턴에서 사람이 접은 것 — `{ probe: "<iso>", "probe:told": "<iso>" }`. */
  private async stoppedOf(turnId: string): Promise<Record<string, string>> {
    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId }, select: { stopped: true } })
    const raw = turn?.stopped
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, string>) : {}
  }

  /**
   * 아직 전하지 않은 «접음»을 꺼내고 전달 표시를 남긴다 — `drainSteer` 와 같은 규칙이다.
   *
   * **한 번만 전한다.** 표시를 안 남기면 홉마다 「사람이 검증을 접었습니다」가 다시
   * 실려서, 모델은 사람이 계속 소리치는 줄 안다.
   */
  private async drainStopped(turnId: string): Promise<Array<{ tool: string; what: string }>> {
    const stopped = await this.stoppedOf(turnId)
    const fresh = untoldStops(stopped)
    if (fresh.length === 0) return []

    const now = new Date().toISOString()
    await this.prisma.sessionTurn.update({
      where: { id: turnId },
      data: { stopped: { ...stopped, ...Object.fromEntries(fresh.map((k) => [toldKey(k), now])) } as any },
    })
    return fresh.map((k) => ({ tool: k, what: STOPPABLE[k].what }))
  }

  /** 창이 얼마나 찼는지 보고 정리 단계를 정한다 — 규칙은 `context.ts` 에 있다. */
  private async trimLevel(promptTokens: number, current: 0 | 1 | 2): Promise<0 | 1 | 2> {
    return nextTrimLevel(promptTokens, current, await this.contextLimit())
  }

  /** 세션에 적재된 컨텍스트를 한 덩이 문자열로 — 승인본만 흐른다. */
  /**
   * 세션에 실린 맥락을 **글로 편다.**
   *
   * 예전에는 `doc_snapshot` 만 폈다. 이슈·코멘트·개인 문서·컨벤션은 `context_item`
   * 행으로만 있고 본문이 한 글자도 안 갔다. 그런데 화면 우측 레일은 그 행을 세어
   * 「이슈 12」라고 말했다 — **실려 있다고 말해 놓고 모델은 못 보는 상태**였고,
   * 그래서 「지금 이슈 처리해 줘」가 통하지 않았다.
   *
   * 다만 전부 펼치지는 않는다. 에픽에 이슈가 서른 개면 그 순간 맥락이 터진다.
   * **지금 하는 이슈만 전문으로, 나머지는 키와 제목만** 준다. 본문이 필요하면
   * 모델이 `read_issue` 로 가져간다.
   */
  private async buildContext(sessionId: string, input: string, windowTokens: number): Promise<{
    text: string
    /** 팀 문서 부분만 — 스킬 문서가 실렸는지 볼 때 이 부분은 빼고 본다(문서 요약에 «스킬»이 흔하다). */
    docText: string
    docs: DocContext
  }> {
    const session = await this.prisma.workSession.findUnique({
      where: { id: sessionId }, select: { currentIssueId: true, epicId: true },
    })
    /*
      **고정 문서는 따로 읽는다.** 전에는 맥락 행 전부에서 순서 없이 80개를 잘랐다 — 에픽 이슈가
      여든을 넘으면 사람이 고정한 문서가 그 밖으로 밀려, 「꼭 볼 것」으로 고른 문서가 조용히 빠졌다.
      나머지 행(이슈 제목 줄·개인 문서·컨벤션)은 상한을 두되 **늘 같은 것이 잘리게** 차례를 정한다.
    */
    const [pinned, items] = await Promise.all([
      pinnedDocIds(this.prisma, sessionId),
      this.prisma.contextItem.findMany({
        where: { sessionId, excluded: false, kind: { not: 'doc' } },
        orderBy: [{ includedAt: 'desc' }, { id: 'asc' }],
        take: 80,
      }),
    ])

    const byKind = (k: string) => items.filter((i) => i.kind === k).map((i) => i.refId)
    const out: string[] = []

    /*
      ── 팀 문서 ── **고른다.** 이 에픽 + 전체 공통의 승인본 가운데

        · 사람이 고정한 것(`doc`) — 절 전부
        · 이번 요청·지금 이슈와 맞는 것 — 맞는 절만
        · 나머지 — 한 줄 목록. 본문은 모델이 `read_doc` 으로, 목록에 없는 말은 `search_docs` 로.

      예전에는 세션을 열 때 박아 둔 에픽 문서를 **전부** 앞 2,000자씩 실었다. 잘렸다는 표시도
      없었고, 전체 공통 문서는 아예 안 실렸고, 세션을 연 뒤 승인된 문서는 들어오지 않았다.
    */
    const cur = session?.currentIssueId
      ? await this.prisma.issue.findUnique({ where: { id: session.currentIssueId }, select: { title: true, descript: true } })
      : null
    const docs = await selectDocContext(this.prisma, {
      epicId: session?.epicId ?? null,
      query: [input, cur?.title ?? '', cur?.descript ?? ''].join('\n'),
      pinned,
      budgetTokens: codeDocBudget(windowTokens, pinned.length),
    })
    const docText = renderDocBlock(docs)
    if (docText) out.push(docText)

    // ── 이슈 ──
    // 「지금 이 이슈」는 **80개 상한과 상관없이** 싣는다. 위 조회는 순서 없이 80개를 자르므로
    // 에픽이 크면 지금 하는 일이 잘려 나갈 수 있었다 — 그러면 완료 조건도 코멘트도 없이 일한다.
    // 사람이 맥락에서 직접 뺀 것이면 그 뜻을 따른다.
    const current = session?.currentIssueId ?? null
    const issueIds = byKind('issue')
    if (current && !issueIds.includes(current)) {
      const pulled = await this.prisma.contextItem.findFirst({
        where: { sessionId, kind: 'issue', refId: current, excluded: true },
        select: { id: true },
      })
      if (!pulled) issueIds.push(current)
    }
    if (issueIds.length > 0) {
      const issues = await this.prisma.issue.findMany({
        where: { id: { in: issueIds } },
        select: { id: true, key: true, title: true, descript: true, dod: true, level: true },
        orderBy: { key: 'asc' },
      })
      const cur = issues.find((i) => i.id === session?.currentIssueId)
      if (cur) {
        // **지금 하는 일은 전문으로.** 완료 조건까지 — 그게 「다 됐다」의 기준이다.
        const dod = (Array.isArray(cur.dod) ? cur.dod : []) as Array<{ text?: string; checked?: boolean }>
        const lines = [
          `## 지금 이 이슈 — ${cur.key} ${cur.title}`,
          cur.descript?.trim() ? cur.descript.slice(0, 3000) : '(설명 없음)',
        ]
        if (dod.length > 0) {
          lines.push('', '완료 조건:', ...dod.map((d) => `- [${d.checked ? 'x' : ' '}] ${String(d.text ?? '')}`))
        }
        // 코멘트는 **사람이 나눈 논의**다. 이걸 모르면 이미 정한 것을 다시 정한다(§3).
        const comments = await this.prisma.comment.findMany({
          where: { issueId: cur.id },
          orderBy: { createdAt: 'asc' },
          take: 20,
          select: { body: true, authorId: true },
        })
        if (comments.length > 0) {
          lines.push('', '코멘트:', ...comments.map((c) => `- ${c.body.slice(0, 500)}`))
        }
        out.push(lines.join('\n'))
      }

      const rest = issues.filter((i) => i.id !== cur?.id)
      if (rest.length > 0) {
        out.push(
          `## 같은 범위의 다른 이슈 (제목만 — 본문이 필요하면 read_issue 로 가져오세요)\n` +
          rest.map((i) => `- ${i.key} ${i.title}`).join('\n'),
        )
      }
    }

    /*
      ── 개인 문서 ── **이번 요청과 맞는 것만 본문으로, 나머지는 제목만.**
      전에는 최근 열 장을 1,200자씩 무조건 실었다 — 작은 창에서는 그것만 8천 토큰이고 대부분 이번 일과 상관없었다
      (`pickNotes`). 제목만 실린 글은 모델이 `read_doc` 에 제목을 주면 읽는다.
    */
    const noteIds = byKind('personal_doc')
    if (noteIds.length > 0) {
      const notes = await this.prisma.doc.findMany({
        where: { id: { in: noteIds } },
        select: { title: true, body: true },
        // 최근에 고친 것부터 — 순서 없이 자르면 어제 쓴 메모가 빠진다
        orderBy: { updatedAt: 'desc' },
        take: 30,
      })
      const picked = new Set(pickNotes(notes, [input, cur?.title ?? '', cur?.descript ?? ''].join('\n')))
      notes.forEach((n, i) => { if (picked.has(i)) out.push(`## 개인 문서 — ${n.title}\n${n.body.slice(0, 1200)}`) })
      const titles = notes.filter((_n, i) => !picked.has(i)).map((n) => `- ${n.title}`)
      if (titles.length > 0) {
        out.push(`## 개인 문서 (제목만 — 본문이 필요하면 read_doc 에 제목을 주세요)\n${titles.join('\n')}`)
      }
    }

    /*
      ── 팀 컨벤션 ── **프로젝트에서 바로 읽는다**(R-144). 전에는 세션의 맥락 행(`convention`)을 읽었는데 그 행을
      세우는 곳이 없어 늘 비어 있었다. 세션을 연 뒤에 팀장이 받아들인 컨벤션도 다음 턴부터 실린다.
    */
    const rules = await this.conventions.rulesFor(await currentProjectId(this.prisma))
    if (rules.length > 0) {
      out.push(`## 이 팀의 컨벤션\n팀이 정한 규칙입니다. 코드를 쓰고 고칠 때 따르세요.\n${rules.map((r) => `- ${r}`).join('\n')}`)
    }

    return { text: out.join('\n\n'), docText, docs }
  }

  private async callLlm(
    userId: string,
    messages: Array<Record<string, unknown>>,
    /** 이 턴의 형편 — 부를 수 없는 도구는 실리지 않는다. */
    ctx: ToolContext,
    mcpTools: McpTool[] = [],
    /** 사람이 이 턴에서 접은 도구 — 계획 모드와 같은 자리에서 뺀다. */
    banned: Set<string> = new Set(),
    /** 자라는 동안 화면에 흘려보낼 자리 — 생각과 답 본문. */
    onProgress?: (p: StreamProgress) => void | Promise<void>,
  ): Promise<LlmReply> {
    /**
     * **부를 수 없는 도구는 싣지 않는다.**
     *
     * 계획 모드가 하던 일(유효 집합 좁히기)을 나머지 형편으로 넓힌 것이다 —
     * 브라우저가 안 떴는데 브라우저 도구 넷을 싣는 것은 왕복마다 3,228바이트를
     * 값 없이 치르는 일이고, 그 돈은 사람이 기다리는 시간으로 나온다.
     */
    const base = TOOLS.filter((t) => toolAllowed(t.function.name, ctx))
    // 계획 모드에서는 부작용을 밝힌 MCP 도구를 뺀다 — 계획은 바꾸지 않는다
    const extra = (ctx.planMode ? mcpTools.filter((t) => !t.gated) : mcpTools).map((t) => ({
      type: 'function' as const,
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }))
    const all = [...base, ...extra] as typeof TOOLS
    return this.callLlmWith(
      userId,
      messages,
      banned.size ? all.filter((t) => !banned.has(t.function.name)) : all,
      false,
      onProgress,
      describeContext(ctx),
    )
  }

  /**
   * 이 세션이 닿는 프로젝트. 에픽에서 유도하고, 에픽이 없으면 가리키는 이슈에서 유도한다.
   * 둘 다 없으면 `null` — 그때는 범위를 좁히지 못하므로 키 하나로만 찾는다.
   */
  /**
   * 도구가 가리킨 이슈를 찾는다. **키를 안 주면 «지금 이 이슈»다** —
   * 대화 중에는 그게 거의 항상 맞고, 매번 키를 되묻는 것은 사람을 지치게 한다.
   *
   * 키를 줬으면 **이 세션이 닿는 프로젝트 안에서만** 찾는다. 안 묶으면 세션이
   * 닿을 이유가 없는 다른 프로젝트의 이슈까지 열린다(`read_issue` 와 같은 규칙).
   */
  private async resolveIssue(
    sessionId: string,
    rawKey: unknown,
  ): Promise<{ id: string; key: string; title: string; statusId: string | null } | { error: string }> {
    const key = String(rawKey ?? '').trim().toUpperCase()
    const select = { id: true, key: true, title: true, statusId: true } as const

    if (!key) {
      const session = await this.prisma.workSession.findUnique({
        where: { id: sessionId }, select: { currentIssueId: true },
      })
      if (!session?.currentIssueId) {
        return { error: '이 세션은 지금 가리키는 이슈가 없습니다. key 를 주거나, 사람이 «지금 이 이슈»를 골라야 합니다.' }
      }
      const cur = await this.prisma.issue.findFirst({
        where: { id: session.currentIssueId, archived: false }, select,
      })
      return cur ?? { error: '가리키던 이슈가 사라졌습니다.' }
    }

    const scope = await this.sessionProjectId(sessionId)
    const issue = await this.prisma.issue.findFirst({
      where: { key, archived: false, ...(scope ? { projectId: scope } : {}) }, select,
    })
    return issue ?? { error: `${key} 를 찾을 수 없습니다. 이 세션이 닿는 범위 밖일 수 있습니다.` }
  }

  /**
   * 지금 상태와 **갈 수 있는 곳**을 이름으로 편다.
   *
   * 판정은 `transition.service` 하나뿐이다 — 여기서 조건을 다시 세지 않는다.
   * 두 군데서 세면 언젠가 화면과 세션이 서로 다른 답을 하고, 그때 어느 쪽이
   * 맞는지 가릴 방법이 없다.
   */
  private async statusChoices(
    issueId: string,
    statusId: string | null,
    userId: string,
  ): Promise<{ current: string | null; next: Array<{ statusId: string; name: string }> }> {
    const cur = statusId
      ? await this.prisma.status.findUnique({ where: { id: statusId }, select: { name: true } })
      : null
    // **세션 주인의 실제 역할로** 묻는다. 역할을 빼면 늘 «팀원» 기준으로 계산돼, 팀장만
    // 갈 수 있는 곳을 팀장의 세션이 «갈 수 없다» 고 말했다(제안조차 못 세웠다).
    const owner = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } })
    const available = await this.transitions.listTransitions(issueId, userId, owner?.role).catch(() => [])
    if (available.length === 0) return { current: cur?.name ?? null, next: [] }

    // 전이 이름이 아니라 **도착 상태 이름**이다. 「완료로 보내기」가 아니라 「완료」 —
    // 사람이 보드에서 읽는 열 이름과 같아야 카드가 말이 된다.
    const names = await this.prisma.status.findMany({
      where: { id: { in: available.map((t) => t.to) } },
      select: { id: true, name: true },
    })
    const byId = new Map(names.map((n) => [n.id, n.name]))
    const next = available
      .map((t) => ({ statusId: t.to, name: byId.get(t.to) ?? '' }))
      .filter((t) => t.name)
    return { current: cur?.name ?? null, next }
  }

  private async sessionProjectId(sessionId: string): Promise<string | null> {
    const session = await this.prisma.workSession.findUnique({
      where: { id: sessionId }, select: { epicId: true, currentIssueId: true },
    })
    const anchorId = session?.epicId ?? session?.currentIssueId
    if (!anchorId) return null
    const issue = await this.prisma.issue.findUnique({
      where: { id: anchorId }, select: { projectId: true },
    })
    return issue?.projectId ?? null
  }

  /**
   * 완료 조건 대조 (2단계).
   *
   * **돌 이유가 없으면 안 돈다** — 가리키는 이슈가 없거나, 완료 조건이 없거나,
   * 이번 턴에 통과한 검증이 하나도 없으면 그냥 돌아간다. 매 턴 모델을 한 번 더
   * 부르는 일이라, 「혹시 몰라서」 도는 것은 사내 AI 서버를 그냥 갉아먹는 것이다.
   *
   * 실패해도 **턴을 죽이지 않는다.** 대조는 곁다리다 — 이것 때문에 방금 한 코딩이
   * 통째로 실패로 기록되면 그게 훨씬 나쁘다.
   */
  private async checkDod(
    runId: string,
    sessionId: string,
    userId: string,
    step: (kind: string, label: string, detail?: unknown) => Promise<string>,
    finish: (id: string, state: string, detail?: unknown) => Promise<void>,
  ): Promise<void> {
    const session = await this.prisma.workSession.findUnique({
      where: { id: sessionId }, select: { currentIssueId: true },
    })
    if (!session?.currentIssueId) return

    const issue = await this.prisma.issue.findUnique({
      where: { id: session.currentIssueId },
      select: { id: true, key: true, title: true, dod: true },
    })
    if (!issue) return

    // 이미 켜진 것은 다시 묻지 않는다 — 사람이 켠 것을 AI 가 재심하지 않는다
    const all = Array.isArray(issue.dod) ? (issue.dod as unknown as DodItem[]) : []
    const open = all.filter((d) => d && typeof d.text === 'string' && d.text.trim() && !d.checked)
    if (open.length === 0) return

    const arts = await this.prisma.artifact.findMany({
      where: { runId }, select: { kind: true, payload: true },
    })
    const checks = arts
      .filter((a) => a.kind === 'verify')
      .flatMap((a) => (((a.payload as any)?.checks ?? []) as any[]))
      .map((c) => ({ command: String(c?.command ?? ''), ok: c?.ok === true }))
    // **통과한 검증이 하나도 없으면 돌지 않는다.** 「테스트 통과하면 알아서」가 계약이다.
    if (!checks.some((c) => c.ok)) return

    const edits = arts
      .filter((a) => a.kind === 'edit')
      .map((a) => {
        const p = a.payload as any
        const lines = (Array.isArray(p?.lines) ? p.lines : []) as Array<{ kind: string; text: string }>
        return {
          path: String(p?.path ?? ''),
          added: lines.filter((l) => l.kind === 'add').map((l) => String(l.text)),
          removed: lines.filter((l) => l.kind === 'del').map((l) => String(l.text)),
        }
      })

    const id = await step('check', `완료 조건 대조: ${issue.key}`)
    try {
      const text = await this.judge(
        userId,
        '당신은 완료 조건 판정기입니다. 주어진 재료만 보고 판정하고, 재료에 없는 것은 지어내지 않습니다. ' +
        '근거를 댈 수 없으면 unknown 입니다. JSON 만 출력합니다.',
        buildDodPrompt(issue, open, { checks, edits }),
      )
      const items = parseDodReply(text, open)
      await this.prisma.artifact.create({
        data: {
          id: ulid(), runId, kind: 'dod_check',
          payload: { issueId: issue.id, issueKey: issue.key, issueTitle: issue.title, items } as any,
        },
      })
      await finish(id, 'done', {
        met: items.filter((i) => i.verdict === 'met').length,
        total: items.length,
      })
    } catch (e) {
      // 대조가 실패한 것이지 턴이 실패한 것이 아니다 — 그 사실만 남긴다
      await finish(id, 'failed', { error: String(e) })
    }
  }

  /**
   * 도구 없이 한 번 묻기.
   *
   * `callLlmWith` 를 쓰지 않는 이유는 그쪽이 도구 목록을 늘 실어 보내기 때문이다 —
   * 판정만 시키는 자리에서 도구를 쥐여 주면 모델이 파일을 읽으러 나선다.
   */
  private async judge(userId: string, system: string, user: string): Promise<string> {
    const config = loadConfig()
    const apiKey = await this.keys.keyFor(userId)
    const res = await fetch(`${config.LLM_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: config.LLM_MODEL_CODE,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        temperature: 0.1, // 판정은 매번 같아야 한다
        max_tokens: config.LLM_MAX_TOKENS,
        ...reasoningParam('code'),
      }),
      signal: AbortSignal.timeout(config.LLM_TIMEOUT_MS),
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new Error(`LLM 호출 실패 ${res.status} (model=${config.LLM_MODEL_CODE}) ${body.slice(0, 200)}`)
    }
    const data = (await res.json()) as any
    return String(data.choices?.[0]?.message?.content ?? '')
  }

  /**
   * 모델 한 번 부르기 — 도구 집합만 다르고 나머지는 같다.
   *
   * `userId` 는 **누구 이름으로 재느냐**다. 제공 측이 API 키로 사용량을 집계하므로,
   * 여기서 공용 키로 물러서면 그 사람의 사용량이 팀 전체와 섞여 되돌릴 수 없다.
   */
  private async callLlmWith(
    userId: string,
    messages: Array<Record<string, unknown>>,
    tools: typeof TOOLS,
    /** 이미 «짧게 하라»고 이른 뒤인가 — 두 번은 안 이른다. */
    retry = false,
    /**
     * **생각이 자라는 동안 흘려보낼 자리.**
     *
     * 없으면 조용히 모으기만 한다 — 갈래 조사는 자기 맥락에서 도는 것이라
     * 그 생각까지 본문에 흘리면 사람이 무엇을 보고 있는지 알 수 없게 된다.
     */
    onProgress?: (p: StreamProgress) => void | Promise<void>,
    /** 어떤 형편에서 부른 것인가 — 「왜 그 도구가 없었나」를 로그에서 되짚는 자리. */
    ctxNote = '',
    /**
     * **생각을 끄고 부른다.** 직전 응답이 생각만 하다 잘렸거나 같은 생각을 되풀이했을 때의 다시 부름이다 —
     * 「짧게 하라」 는 말은 작은 모델에게 통하지 않았다(같은 고리에 다시 빠져 5분을 더 썼다).
     * `'plain'` 은 서버가 그 칸을 거절해서 칸 없이 다시 부르는 것이다.
     */
    thinking: 'default' | 'off' | 'plain' = 'default',
  ): Promise<LlmReply> {
    /**
     * **Cursor 실행기** — 모델과 «다음에 무엇을 할지» 는 Cursor 가, 도구의 실행은 이 루프가 한다.
     * 받는 것(메시지 · 도구 목록)과 돌려주는 것(글 또는 도구 호출)이 아래와 같아 루프는 다른 것을 모른다.
     */
    if (this.cursor.on()) return this.cursor.reply(messages, tools, onProgress)
    const config = loadConfig()
    const apiKey = await this.keys.keyFor(userId)
    const startedAt = Date.now()
    /** 생각이 같은 말을 되풀이하면 우리가 끊는다(`isLooping`). */
    const stop = new AbortController()
    let looped = false
    const watch = async (p: StreamProgress) => {
      if (looped) return
      if (isLooping(p.reasoning)) {
        looped = true
        stop.abort()
        return
      }
      await onProgress?.(p)
    }

    /**
     * **스트리밍으로 받는다.**
     *
     * 예전에는 한 번에 받았다. 추론 모델은 답하기 전에 생각에 토큰을 쓰는데, 그동안
     * 서버는 아무것도 모르고 화면에는 「실행 중」 넉 자만 떠 있었다 — 첫 도구 호출이
     * 나오기까지 수십 초, 사람은 **멈춘 것과 생각하는 것을 구별할 수 없었다.**
     *
     * 조각으로 받으면 그 시간이 보인다. 화면에 흘려보낼 수 있는 것은 덤이 아니라
     * 이 변경의 목적이다.
     */
    const res = await fetch(`${config.LLM_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: config.LLM_MODEL_CODE,
        messages,
        // 도구가 없는 부름(멈춘 턴의 마무리 답)에는 빈 목록을 싣지 않는다 — 빈 `tools` 를 거절하는 서버가 있다
        ...(tools.length ? { tools } : {}),
        temperature: 0.2,
        max_tokens: config.LLM_MAX_TOKENS,
        ...(thinking === 'off' ? { reasoning_effort: 'none' } : thinking === 'plain' ? {} : reasoningParam('code')),
        stream: true,
        // 사용량은 스트리밍에서 **달라고 해야** 온다. 안 받으면 창이 얼마나 찼는지를
        // 글자 수로 어림하게 되고, 한국어·코드·JSON 이 섞이면 몇 배씩 틀린다.
        stream_options: { include_usage: true },
      }),
      signal: AbortSignal.any([AbortSignal.timeout(config.LLM_TIMEOUT_MS), stop.signal]),
    })

    if (!res.ok) {
      const body = await res.text().catch(() => '')
      // 생각을 끄는 칸을 모르는 서버 — 칸 없이 한 번 더 부른다
      if (thinking === 'off' && res.status === 400) {
        return this.callLlmWith(userId, messages, tools, retry, onProgress, ctxNote, 'plain')
      }
      throw new Error(`LLM 호출 실패 ${res.status} (model=${config.LLM_MODEL_CODE}) ${body.slice(0, 200)}`)
    }
    let data: Awaited<ReturnType<typeof readStream>>
    try {
      data = await readStream(res, watch)
    } catch (e) {
      if (!looped) throw e
      /*
        **같은 생각을 되풀이해서 우리가 끊었다.** 상한까지 두면 몇 분을 더 쓰고 답 없이 잘린다.
        생각을 끄고 한 번 다시 부른다 — 생각이 꺼지면 고리에 빠질 자리가 없고, 모델은 도구를 부르거나 답을 쓴다.
      */
      this.log.warn({ ms: Date.now() - startedAt, ctx: ctxNote || null }, '생각이 같은 말을 되풀이해 끊었습니다')
      if (retry) throw new Error('AI 가 같은 생각을 되풀이하다가 답을 끝맺지 못했습니다. 무엇을 할지 더 짧게 짚어서 다시 보내 보세요.')
      return this.callLlmWith(
        userId,
        [...messages, {
          role: 'user',
          content:
            '[직전 응답은 같은 생각을 되풀이해서 끊었습니다] 생각을 늘어놓지 말고, ' +
            '지금 당장 필요한 **도구 호출 하나만** 하거나 결론만 한 문단으로 말하세요.',
        }],
        tools,
        true,
        onProgress,
        ctxNote,
        'off',
      )
    }

    /**
     * **한 왕복이 얼마였는지 남긴다.**
     *
     * 세션이 느리다는 말을 듣고도 어디서 시간이 가는지 볼 방법이 없었다 —
     * `run_step` 에는 시각이 없고 토큰 사용량은 아무 데도 안 남는다. 그래서
     * 「모델이 느린가 · 브로커가 느린가 · 생각을 오래 하는가」를 가릴 수 없었다.
     * 한 줄이면 그게 갈린다.
     */
    const usage = data?.usage ?? {}
    const elapsedMs = Date.now() - startedAt
    this.log.log(
      {
        ms: elapsedMs,
        promptTokens: usage.prompt_tokens ?? null,
        outputTokens: usage.completion_tokens ?? null,
        tps: usage.completion_tokens ? Math.round(usage.completion_tokens / (elapsedMs / 1000)) : null,
        tools: tools.length,
        // 도구 정의는 왕복마다 통째로 다시 나간다 — 몇 바이트였는지가 곧 비용이다
        toolBytes: JSON.stringify(tools).length,
        ctx: ctxNote || null,
        finish: data?.choices?.[0]?.finish_reason ?? null,
      },
      'llm 왕복',
    )
    const choice = data.choices?.[0]

    // **잘렸다고 턴을 통째로 버리지 않는다.**
    //
    // 추론 모델은 답을 내기 전에 생각에 토큰을 쓴다. 어려운 물음에서는 그 생각만으로
    // 출력 상한에 닿아, 내용도 도구 호출도 없이 끝난다. 전에는 여기서 던져 **단계
    // 세 개만 남기고 턴이 죽었다** — 사람이 보기엔 그냥 멈춘 것이다.
    //
    // 한 번은 짧게 하라고 이르고 다시 물어본다. 그래도 잘리면 그때 말한다.
    if (!choice?.message?.content && !choice?.message?.tool_calls?.length && choice?.finish_reason === 'length') {
      // 사람에게 가는 말이다 — 설정 이름이나 «요청을 나눠라» 는 사람이 할 수 있는 일이 아니다(요청은 한 줄이었다).
      if (retry) throw new Error('AI 가 생각만 길게 하다가 답을 끝맺지 못했습니다. 같은 말을 다시 보내거나, 무엇을 확인할지 더 짧게 짚어서 보내 보세요.')
      return this.callLlmWith(
        userId,
        [...messages, {
          role: 'user',
          content:
            '[직전 응답이 길이 상한에서 잘렸습니다] 생각을 짧게 하고, ' +
            '지금 당장 필요한 **도구 호출 하나만** 하거나 결론만 한 문단으로 말하세요.',
        }],
        tools,
        true,
        onProgress,
        ctxNote,
        // 「짧게 하라」 는 말만으로는 같은 길이로 다시 생각했다 — 생각을 끄고 부른다
        'off',
      )
    }
    // **창이 얼마나 찼는지는 모델만 정확히 안다.** 글자 수로 추정하면 한국어·코드·JSON
    // 이 섞일 때 몇 배씩 틀린다. 서버가 세지 않았을 때만 대략치로 물러선다.
    const counted = Number(data.usage?.prompt_tokens)
    const promptTokens = Number.isFinite(counted) && counted > 0 ? counted : roughTokens(messages)
    return { ...(choice?.message ?? {}), promptTokens }
  }
}

