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

/** 한 턴에서 허용하는 도구 왕복 — 무한 루프를 막는 최후 방어선. */
const MAX_HOPS = 12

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

      const context = await this.buildContext(sessionId)
      const messages: Array<Record<string, unknown>> = [
        { role: 'system', content: this.systemPrompt(session.planMode, work.path, context) },
        { role: 'user', content: input },
      ]

      for (let hop = 0; hop < MAX_HOPS; hop++) {
        const reply = await this.callLlm(messages, session.planMode)
        const calls: ToolCall[] = reply.tool_calls ?? []

        if (calls.length === 0) {
          // 도구를 더 부르지 않는다 = 말할 준비가 됐다는 뜻
          const text = String(reply.content ?? '').trim()
          if (text) {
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

          const result = await this.runTool(runId, sessionId, name, args, step, finish)
          messages.push({ role: 'tool', tool_call_id: call.id, name, content: JSON.stringify(result).slice(0, 8000) })
        }
      }

      await this.prisma.run.update({ where: { id: runId }, data: { state: 'done', endedAt: new Date() } })
      await this.prisma.sessionTurn.update({ where: { id: turnId }, data: { state: 'done' } })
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
          payload: { path, why, before, after: content, lines: diffLines(before ?? '', content) } as any,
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
          payload: { command: [command, ...rawArgs].join(' '), args: rawArgs, why, irreversible } as any,
        },
      })
      await finish(id, 'done', { irreversible })
      return {
        proposed: true,
        irreversible,
        note: irreversible
          ? '되돌릴 수 없는 명령으로 분류했습니다. 자동 승인이 켜져 있어도 사람이 눌러야 합니다.'
          : '사람이 «실행»을 눌러야 나갑니다.',
      }
    }

    return { error: `알 수 없는 도구: ${name}` }
  }

  private systemPrompt(planMode: boolean, workdir: string, context: string): string {
    return `당신은 팀의 코딩 세션에서 일하는 조수입니다. 작업 폴더는 ${workdir} 입니다.

규칙:
- 고치겠다고 말하기 전에 **반드시 관련 파일을 읽으세요.** 읽지 않고 짐작하지 않습니다.
- 어디를 봐야 할지 모르면 search_code 로 먼저 찾으세요.
- 파일을 직접 쓰거나 명령을 직접 돌릴 수 없습니다. propose_edit · propose_command 로 **제안**만 하고, 사람이 승인합니다.
${planMode ? '- **계획 모드입니다.** 지금은 무엇을 어떻게 할지 설명만 하고 변경을 제안하지 마세요.\n' : ''}- 한국어로 답합니다. 근거 없이 단정하지 않습니다.

세션에 실린 팀 맥락:
${context || '(없음)'}`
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
    // 계획 모드에서는 **쓰기 도구를 유효 집합에서 뺀다** — 승인 거부가 아니라
    // 호출 자체가 불가능해야 한다(시안 Code4).
    const tools = planMode
      ? TOOLS.filter((t) => !t.function.name.startsWith('propose_'))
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
