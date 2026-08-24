import { Injectable } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { loadConfig } from '../../config.js'
import { BrokerClient, BrokerUnavailable } from './broker.client.js'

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

/* ═══ 맥락 관리 3단계 ══════════════════════════════════════
 * 이것이 없으면 **긴 세션 자체가 불가능하다.** 도구 결과는 금방 수만 자가 되고,
 * 전량을 계속 실으면 몇 턴 만에 모델 창이 넘친다.
 *   ① Budget Reduction  — 도구 출력을 잘라 싣는다
 *   ② Tool Result Clearing — 오래된 도구 결과를 플레이스홀더로 치환
 *   ③ Full Compaction   — 그보다 더 길어지면 앞부분을 접는다
 */
/** 도구 출력 1건의 상한. */
const TOOL_OUTPUT_BUDGET = 30_000
/** 이 턴 수를 넘으면 오래된 도구 결과를 플레이스홀더로 바꾼다. */
const CLEAR_TOOL_THRESHOLD = 40
/** 이 턴 수를 넘으면 앞부분을 접는다. */
const COMPACT_THRESHOLD = 50
/** 접고 나서 남기는 최근 턴 수. */
const COMPACT_KEEP_RECENT = 5
/** 모델에 싣는 직전 턴 수 — 도구 결과가 길어 대화 창을 넓게 잡지 않는다. */
const HISTORY_WINDOW = 24

/* ═══ 루프 가드 ════════════════════════════════════════════ */
/** 한 번의 사용자 발언에 허용하는 도구 호출 수. */
const MAX_TOOL_STEPS = 150
/** 같은 도구를 같은 인자로 연속 호출 허용 횟수 — 넘으면 멈춘다. */
const REPEAT_LIMIT = 3
/** 모델 왕복 상한 — 도구 호출 상한과 별개의 최후 방어선. */
const MAX_HOPS = 60

/* ═══ SafetyCheck — 자동 승인으로 뚫리지 않는 것 ════════════
 * 승인 게이트는 **우회 가능한 편의 장치가 아니다.** 자동 승인이 켜져 있어도
 * 아래는 항상 사람이 누른다 — 되돌릴 수 없거나, 되돌릴 근거 자체를 지우는 일이다.
 */
/** 이 경로로의 쓰기는 항상 사람이 승인한다. */
const PROTECTED_PATHS = [/^\.git\b/, /^\.claude\b/, /^\.hermes\b/, /^\.env\b/, /(^|\/)\.env($|\.)/]
/** 이 명령은 항상 사람이 승인한다. */
const DANGEROUS_COMMANDS: RegExp[] = [
  /\brm\s+-rf\b/i,
  /\bsudo\b/i,
  /:\(\)\s*\{\s*:\|:\s*&\s*\}\s*;:/,          // fork bomb
  /\bcurl\b[^|]*\|\s*(sh|bash|zsh)\b/i,
  /\bwget\b[^|]*\|\s*(sh|bash|zsh)\b/i,
  /\bdd\s+if=/i,
  /\bmkfs\b/i,
  /\bgit\s+push\b.*(--force|-f)\b/i,
  /\bshutdown\b/i,
  /\breboot\b/i,
]

/**
 * 자동 승인을 **우회하지 못하는** 검사.
 * @returns 위험하면 사유, 안전하면 null
 */
export function safetyCheck(tool: string, args: Record<string, unknown>): string | null {
  if (tool === 'propose_edit') {
    const path = String(args.path ?? '')
    if (PROTECTED_PATHS.some((re) => re.test(path))) {
      return `«${path}» 는 보호 경로입니다. 자동 승인과 무관하게 사람이 확인해야 합니다.`
    }
  }
  if (tool === 'propose_command') {
    const full = [String(args.command ?? ''), ...(Array.isArray(args.args) ? args.args.map(String) : [])].join(' ')
    const hit = DANGEROUS_COMMANDS.find((re) => re.test(full))
    if (hit) return `되돌릴 수 없거나 위험한 명령입니다. 자동 승인과 무관하게 사람이 확인해야 합니다.`
  }
  return null
}

const TOOLS = [
  {
    type: 'function' as const,
    function: {
      name: 'list_files',
      description: '승인된 작업 폴더의 파일 목록을 얻는다. 어디에 무엇이 있는지 먼저 볼 때 쓴다.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'read_file',
      description: '파일 하나를 읽는다. 판단의 근거가 되므로 고친다고 말하기 전에 반드시 읽는다.',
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
      name: 'search_code',
      description: '작업 폴더 전체에서 문자열을 찾는다. 어느 파일을 읽어야 할지 모를 때 먼저 쓴다.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: '찾을 문자열' } },
        required: ['query'],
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
      name: 'propose_edit',
      description:
        '파일을 이렇게 고치자고 **제안**한다. 실제로 쓰지 않는다 — 사람이 화면에서 «반영»을 눌러야 적용된다.',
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
      name: 'propose_command',
      description:
        '명령을 실행하자고 **제안**한다. 실제로 돌리지 않는다 — 사람이 «실행»을 눌러야 나간다.',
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
const REVERSIBLE = [
  /^(pnpm|npm|yarn|bun)\s+(run\s+)?(test|lint|typecheck|build|check)/,
  /^(tsc|eslint|prettier|vitest|jest)\b/,
  /^git\s+(status|diff|log|show|branch)\b/,
  /^(ls|cat|grep|rg|find|head|tail|wc)\b/,
]

/** 계획 모드에서 부를 수 있는 것 — 읽는 도구와 «계획 끝» 신호뿐. */
const PLAN_ALLOWED = new Set([
  'list_files', 'read_file', 'search_code',
  'git_status', 'git_diff', 'git_log',
  'exit_plan_mode',
])

function isIrreversible(command: string, args: string[]): boolean {
  const full = [command, ...args].join(' ').trim()
  return !REVERSIBLE.some((re) => re.test(full))
}

@Injectable()
export class AgentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly broker: BrokerClient,
  ) {}

  /**
   * 턴 하나를 끝까지 굴린다. 실패해도 **왜 멈췄는지 남기고** 끝낸다 —
   * 「도는 중」인 채로 버려두지 않는다.
   */
  async runTurn(turnId: string, runId: string, sessionId: string, input: string): Promise<void> {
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
        data: { state, ...(detail !== undefined ? { detail: detail as any } : {}) },
      })
    }
    const fail = async (reason: string) => {
      await this.prisma.run.update({
        where: { id: runId },
        data: { state: 'failed', terminalReason: reason, endedAt: new Date() },
      })
      await this.prisma.sessionTurn.update({ where: { id: turnId }, data: { state: 'failed' } })
    }

    try {
      const session = await this.prisma.workSession.findUnique({ where: { id: sessionId } })
      if (!session) return await fail('세션이 사라졌습니다.')

      const grants = await this.prisma.localGrant.findMany({ where: { sessionId, revokedAt: null } })
      const work = grants.find((g) => g.tier === 'work')
      if (!work) {
        return await fail('승인된 작업 폴더가 없습니다. «로컬 접근»에서 폴더를 먼저 승인하세요.')
      }
      if (!(await this.broker.available())) {
        return await fail('로컬 브로커에 연결할 수 없습니다. 데스크탑 앱에서 폴더를 승인하면 켜집니다.')
      }

      const project = await this.projectRules()
      const context = await this.buildContext(sessionId)
      const system = this.systemPrompt(session.planMode, work.path, context, project)

      // **지난 턴을 이어 붙인다.** 없으면 매 턴이 기억을 잃고 처음부터 시작한다.
      const history = await this.history(sessionId, turnId)
      const messages: Array<Record<string, unknown>> = [
        { role: 'system', content: system },
        ...history,
        { role: 'user', content: input },
      ]

      let toolSteps = 0
      let lastSignature = ''
      let repeats = 0

      for (let hop = 0; hop < MAX_HOPS; hop++) {
        const reply = await this.callLlm(messages, session.planMode)
        const calls: ToolCall[] = reply.tool_calls ?? []

        if (calls.length === 0) {
          // 도구를 더 부르지 않는다 = 말할 준비가 됐다는 뜻
          const text = String(reply.content ?? '').trim()
          if (text) {
            messages.push({ role: 'assistant', content: text })
            await this.prisma.artifact.create({
              data: { id: ulid(), runId, kind: 'answer', payload: { text } as any },
            })
          }
          break
        }

        messages.push({ role: 'assistant', content: reply.content ?? null, tool_calls: calls })

        for (const call of calls) {
          const name = call.function?.name
          let args: Record<string, unknown> = {}
          try { args = JSON.parse(call.function?.arguments || '{}') } catch { /* 인자가 깨졌으면 빈 것으로 */ }

          // 같은 도구를 같은 인자로 되풀이하면 멈춘다 — 답을 못 찾고 도는 중이다
          const signature = `${name}:${JSON.stringify(args)}`
          repeats = signature === lastSignature ? repeats + 1 : 0
          lastSignature = signature
          if (repeats >= REPEAT_LIMIT) {
            const id = await step('check', `같은 호출이 ${REPEAT_LIMIT + 1}번 반복되어 멈췄습니다 — ${name}`)
            await finish(id, 'failed')
            messages.push({
              role: 'tool', tool_call_id: call.id, name,
              content: JSON.stringify({ error: '같은 호출을 반복하고 있습니다. 다른 방법을 쓰거나 사람에게 물으세요.' }),
            })
            hop = MAX_HOPS
            break
          }

          if (++toolSteps > MAX_TOOL_STEPS) {
            const id = await step('check', `도구 호출 상한(${MAX_TOOL_STEPS})에 닿아 멈췄습니다`)
            await finish(id, 'failed')
            hop = MAX_HOPS
            break
          }

          const result = await this.runTool(runId, sessionId, name, args, step, finish)
          messages.push({
            role: 'tool', tool_call_id: call.id, name,
            // ① Budget Reduction — 도구 출력 1건의 상한
            content: JSON.stringify(result).slice(0, TOOL_OUTPUT_BUDGET),
          })
        }
      }

      await this.prisma.sessionTurn.update({
        where: { id: turnId },
        // 지난 턴이 아니라 **이 턴에서 새로 오간 것만** 남긴다 — 히스토리를 겹쳐 저장하지 않는다
        data: { state: 'done', messages: messages.slice(1 + history.length) as any },
      })
      await this.prisma.run.update({ where: { id: runId }, data: { state: 'done', endedAt: new Date() } })
      await this.compact(sessionId)
    } catch (e) {
      await fail(e instanceof BrokerUnavailable ? e.message : e instanceof Error ? e.message : '알 수 없는 오류')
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
    name: string,
    args: Record<string, unknown>,
    step: (kind: string, label: string, detail?: unknown) => Promise<string>,
    finish: (id: string, state: string, detail?: unknown) => Promise<void>,
  ): Promise<unknown> {
    // **자동 승인으로 뚫리지 않는 검사.** 제안 단계에서 표식을 달아,
    // 승인 화면이 「이건 자동으로 넘어가지 않는다」를 말할 수 있게 한다.
    const danger = safetyCheck(name, args)
    if (name === 'list_files') {
      const id = await step('step', '파일 목록 보기')
      try {
        const r = await this.broker.tree()
        await finish(id, 'done', { count: r.tree.length })
        return { files: r.tree.map((t) => t.path).slice(0, 400) }
      } catch (e) {
        await finish(id, 'failed', { error: String(e) })
        return { error: String(e) }
      }
    }

    if (name === 'search_code') {
      const query = String(args.query ?? '')
      const id = await step('step', `검색 — ${query}`)
      try {
        const r = await this.broker.search(query)
        await finish(id, 'done', { matches: r.matches.length })
        return { matches: r.matches }
      } catch (e) {
        await finish(id, 'failed', { error: String(e) })
        return { error: String(e) }
      }
    }

    if (name === 'read_file') {
      const path = String(args.path ?? '')
      const id = await step('step', `읽기 — ${path}`)
      try {
        const r = await this.broker.read(path)
        await finish(id, 'done', { path, bytes: r.bytes })
        return { path, content: r.content }
      } catch (e) {
        const msg = String(e instanceof Error ? e.message : e)
        // 막힌 접근은 **조용히 실패하지 않는다** — 무엇을 읽으려 했는지 남는다(시안 Code8)
        if (/작업공간 밖|경로/.test(msg)) {
          await this.prisma.deniedAccess.create({
            data: { id: ulid(), sessionId, path, reason: 'out_of_scope' },
          })
        }
        await finish(id, 'failed', { path, error: msg })
        return { error: msg }
      }
    }

    if (name === 'git_status' || name === 'git_diff' || name === 'git_log') {
      const argv = name === 'git_status' ? ['status', '--short', '--branch']
        : name === 'git_diff' ? ['diff', ...(args.path ? ['--', String(args.path)] : [])]
        : ['log', '--oneline', `-${Math.min(50, Number(args.limit ?? 10))}`]
      const id = await step('step', `git ${argv[0]}`)
      try {
        const r = await this.broker.exec('git', argv)
        await finish(id, r.exitCode === 0 ? 'done' : 'failed', { exitCode: r.exitCode })
        return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr }
      } catch (e) {
        await finish(id, 'failed', { error: String(e) })
        return { error: String(e) }
      }
    }

    if (name === 'exit_plan_mode') {
      const plan = Array.isArray(args.plan) ? args.plan : []
      const verify = Array.isArray(args.verify) ? args.verify.map(String) : []
      const id = await step('ask', `계획 승인 요청 — ${plan.length}단계`)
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

    if (name === 'propose_edit') {
      const path = String(args.path ?? '')
      const content = String(args.content ?? '')
      const why = String(args.why ?? '')
      const id = await step('check', `변경 제안 — ${path}`, { why })

      // 전/후를 함께 세워 둔다 — 「무엇이 바뀌나」를 사람이 보고 판단해야 한다
      let before: string | null = null
      try { before = (await this.broker.read(path)).content } catch { before = null }

      await this.prisma.artifact.create({
        data: {
          id: ulid(), runId, kind: 'edit',
          payload: {
            path, why, before, after: content,
            lines: diffLines(before ?? '', content),
            // 보호 경로면 자동 승인이 켜져 있어도 사람이 눌러야 한다
            ...(danger ? { safetyBlock: danger } : {}),
          } as any,
        },
      })
      await finish(id, 'done', { path })
      return { proposed: true, note: '사람이 «반영»을 눌러야 적용됩니다. 파일은 아직 바뀌지 않았습니다.' }
    }

    if (name === 'propose_command') {
      const command = String(args.command ?? '')
      const rawArgs = Array.isArray(args.args) ? args.args.map(String) : []
      const why = String(args.why ?? '')
      const irreversible = isIrreversible(command, rawArgs)
      const id = await step('check', `명령 제안 — ${[command, ...rawArgs].join(' ')}`, { why, irreversible })

      await this.prisma.artifact.create({
        data: {
          id: ulid(), runId, kind: 'command',
          payload: {
            command: [command, ...rawArgs].join(' '), args: rawArgs, why,
            // 분류표로 본 비가역성 · SafetyCheck 로 본 위험 — 둘 중 하나만 걸려도 사람이 누른다
            irreversible: irreversible || !!danger,
            ...(danger ? { safetyBlock: danger } : {}),
          } as any,
        },
      })
      await finish(id, 'done', { irreversible })
      return {
        proposed: true,
        irreversible,
        note: danger ?? (irreversible
          ? '되돌릴 수 없는 명령으로 분류했습니다. 자동 승인이 켜져 있어도 사람이 눌러야 합니다.'
          : '사람이 «실행»을 눌러야 나갑니다.'),
      }
    }

    return { error: `알 수 없는 도구: ${name}` }
  }

  private systemPrompt(planMode: boolean, workdir: string, context: string, rules = ''): string {
    return `당신은 팀의 코딩 세션에서 일하는 조수입니다. 작업 폴더는 ${workdir} 입니다.

규칙:
- 고치겠다고 말하기 전에 **반드시 관련 파일을 읽으세요.** 읽지 않고 짐작하지 않습니다.
- 어디를 봐야 할지 모르면 search_code 로 먼저 찾으세요.
- 파일을 직접 쓰거나 명령을 직접 돌릴 수 없습니다. propose_edit · propose_command 로 **제안**만 하고, 사람이 승인합니다.
${planMode ? '- **계획 모드입니다.** 지금은 무엇을 어떻게 할지 설명만 하고 변경을 제안하지 마세요.\n' : ''}- 한국어로 답합니다. 근거 없이 단정하지 않습니다.

${rules ? `프로젝트가 스스로 밝힌 규칙 — **이것이 내 취향보다 앞선다**:\n${rules}\n\n` : ''}세션에 실린 팀 맥락:
${context || '(없음)'}`
  }

  /**
   * 지난 턴들을 모델에 실을 메시지로 되살린다.
   *
   * **③ Full Compaction 이후의 것만** 싣고, 그중에서도 최근 `HISTORY_WINDOW` 턴만 쓴다.
   * 도구 결과는 길어서, 대화 창을 넓게 잡으면 창이 아니라 벽이 된다.
   */
  private async history(sessionId: string, exceptTurnId: string): Promise<Array<Record<string, unknown>>> {
    const turns = await this.prisma.sessionTurn.findMany({
      where: { sessionId, id: { not: exceptTurnId }, state: 'done' },
      orderBy: { seq: 'desc' },
      take: HISTORY_WINDOW,
      select: { seq: true, input: true, messages: true, cleared: true },
    })
    const out: Array<Record<string, unknown>> = []
    for (const t of turns.reverse()) {
      out.push({ role: 'user', content: t.input })
      const msgs = Array.isArray(t.messages) ? (t.messages as Array<Record<string, unknown>>) : []
      for (const m of msgs) {
        // ② Tool Result Clearing — 오래된 턴의 도구 결과는 자리만 남긴다.
        // 「무엇을 했는지」는 남고 「무엇이 나왔는지」는 접힌다 — 모델이 되짚을 수는 있다.
        if (t.cleared && m.role === 'tool') {
          out.push({ ...m, content: JSON.stringify({ cleared: true, note: '오래된 도구 결과입니다. 필요하면 다시 부르세요.' }) })
          continue
        }
        out.push(m)
      }
    }
    return out
  }

  /**
   * 맥락 정리 — 턴이 쌓이면 뒤쪽부터 접는다.
   *
   * 모델을 부르지 않는다. 요약을 모델에게 시키면 그 요약이 또 틀릴 수 있고,
   * 무엇보다 **접는 일에 돈과 시간을 쓰게 된다.** 규칙만으로 접는다.
   */
  private async compact(sessionId: string): Promise<void> {
    const total = await this.prisma.sessionTurn.count({ where: { sessionId } })
    if (total <= CLEAR_TOOL_THRESHOLD) return

    // ② 오래된 턴의 도구 결과를 접는다
    const keepFull = total > COMPACT_THRESHOLD ? COMPACT_KEEP_RECENT : CLEAR_TOOL_THRESHOLD
    const old = await this.prisma.sessionTurn.findMany({
      where: { sessionId, cleared: false },
      orderBy: { seq: 'desc' },
      skip: keepFull,
      select: { id: true },
    })
    if (old.length > 0) {
      await this.prisma.sessionTurn.updateMany({
        where: { id: { in: old.map((t) => t.id) } },
        data: { cleared: true },
      })
    }
  }

  /**
   * 프로젝트가 스스로 밝힌 규칙 — `AGENTS.md` · `CLAUDE.md`.
   *
   * 이게 없으면 코딩 컨벤션·빌드 방법·하지 말아야 할 것을 **매 세션 사람이 말해야 한다.**
   * 저장소가 이미 적어 둔 것을 읽지 않을 이유가 없다.
   */
  private async projectRules(): Promise<string> {
    for (const name of ['AGENTS.md', 'CLAUDE.md', '.hermes.md']) {
      try {
        const f = await this.broker.read(name)
        if (f.content.trim()) return `## ${name}\n${f.content.slice(0, 8000)}`
      } catch { /* 없으면 다음 것 */ }
    }
    return ''
  }

  /** 세션에 적재된 컨텍스트를 한 덩이 문자열로 — 승인본만 흐른다. */
  private async buildContext(sessionId: string): Promise<string> {
    const items = await this.prisma.contextItem.findMany({
      where: { sessionId, excluded: false },
      take: 40,
    })
    if (items.length === 0) return ''
    const docIds = items.filter((i) => i.kind === 'doc_snapshot').map((i) => i.refId)
    const snaps = docIds.length
      ? await this.prisma.docSnapshot.findMany({
          where: { id: { in: docIds } },
          select: { body: true, doc: { select: { title: true } } },
        })
      : []
    return snaps.map((s) => `## ${s.doc.title}\n${s.body.slice(0, 2000)}`).join('\n\n')
  }

  private async callLlm(
    messages: Array<Record<string, unknown>>,
    planMode: boolean,
  ): Promise<{ content?: string | null; tool_calls?: ToolCall[] }> {
    const config = loadConfig()
    // 계획 모드에서는 **읽기 도구와 exit_plan_mode 만** 유효 집합에 남는다 —
    // 승인 거부가 아니라 호출 자체가 불가능해야 한다(시안 Code4).
    // 블랙리스트가 아니라 화이트리스트인 이유: 도구를 새로 넣을 때 빠뜨리면
    // 계획 모드에서 쓰기가 열린다. 빠뜨려서 안전한 쪽으로 기울여 둔다.
    const tools = planMode
      ? TOOLS.filter((t) => PLAN_ALLOWED.has(t.function.name))
      : TOOLS

    const res = await fetch(`${config.LLM_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(config.LLM_API_KEY ? { authorization: `Bearer ${config.LLM_API_KEY}` } : {}),
      },
      body: JSON.stringify({
        model: config.LLM_MODEL_CODE,
        messages,
        tools,
        temperature: 0.2,
        max_tokens: config.LLM_MAX_TOKENS,
      }),
      signal: AbortSignal.timeout(config.LLM_TIMEOUT_MS),
    })

    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new Error(`LLM 호출 실패 ${res.status} (model=${config.LLM_MODEL_CODE}) ${body.slice(0, 200)}`)
    }
    const data = (await res.json()) as any
    const choice = data.choices?.[0]
    if (!choice?.message?.content && !choice?.message?.tool_calls?.length && choice?.finish_reason === 'length') {
      throw new Error(`LLM 응답이 출력 상한(${config.LLM_MAX_TOKENS})에서 잘렸습니다.`)
    }
    return choice?.message ?? {}
  }
}

/** 줄 단위 전/후 — 화면이 그대로 그린다. 색과 부호를 함께 쓰기 위해 kind 를 붙인다. */
function diffLines(before: string, after: string): Array<{ kind: 'add' | 'del' | 'same'; text: string; no?: number }> {
  const a = before.split('\n')
  const b = after.split('\n')
  const out: Array<{ kind: 'add' | 'del' | 'same'; text: string; no?: number }> = []
  const max = Math.max(a.length, b.length)
  for (let i = 0; i < max; i++) {
    if (a[i] === b[i]) {
      if (a[i] !== undefined) out.push({ kind: 'same', text: a[i], no: i + 1 })
      continue
    }
    if (a[i] !== undefined) out.push({ kind: 'del', text: a[i], no: i + 1 })
    if (b[i] !== undefined) out.push({ kind: 'add', text: b[i], no: i + 1 })
  }
  return out.slice(0, 400)
}
