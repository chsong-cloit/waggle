/**
 * 진짜 Cursor SDK 를 `cursor-turn.ts` 의 `AgentHandle` 모양으로 감싼다 — SDK 를 아는 파일은 이것 하나다.
 *
 * SDK 는 **쓸 때만** 읽어 들인다(`import()`). 실행기를 켜지 않은 배포는 SDK 를 메모리에 올리지 않고,
 * SDK 가 이 플랫폼에서 뜨지 않아도 서버는 뜬다(그 사유는 턴의 실패로 나온다).
 *
 * 여기서 정하는 것 셋.
 *  · **Cursor 의 자체 도구를 끈다**(`tools: ['mcp']`). 에이전트 루프는 worker 안에서 돌지만 파일은 사람의 컴퓨터에 있다.
 *    읽기 · 쓰기 · 명령은 전부 Waggle 의 도구(`customTools`)로만 나간다 — 승인 카드와 권한 규칙이 거기 걸려 있다.
 *  · **빈 폴더를 작업 폴더로 준다.** SDK 는 작업 폴더에서 규칙 · 스킬 · `AGENTS.md` 를 읽어 들인다. 서버의 것을 읽히지 않는다.
 *    사람 컴퓨터의 `.cursor/` 설정도 읽지 않는다(`settingSources` 를 주지 않는다).
 *  · **대화는 파일에 둔다**(`JsonlLocalAgentStore`). 기본 저장소는 `node:sqlite` 를 쓰는데, 이쪽은 어느 Node 에서나 된다.
 *    세션마다 정해진 id 로 만들고 다음 턴에 그 id 로 잇는다 — Waggle 의 DB 에 칸을 더하지 않는다.
 */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { AgentHandle, RunHandle, SendHooks } from './cursor-turn.js'

export interface CursorSettings {
  apiKey: string
  /** 쓸 모델의 id — 서버 설정(`CURSOR_MODEL`)에서만 온다. 여기에 기본값을 두지 않는다(A-3). */
  model: string
  /** 모델 매개변수 — `id=value` 를 쉼표로 이은 것(`CURSOR_MODEL_PARAMS`). 무엇이 되는지는 계정의 모델 목록이 말한다. */
  params: Array<{ id: string; value: string }>
  /** 대화 기록과 빈 작업 폴더를 둘 자리. */
  stateDir: string
  /** Cursor 의 시스템 프롬프트를 Waggle 의 것으로 갈아 끼울 때만 준다(계정에 그 권한이 있어야 한다). */
  systemPrompt?: string
}

export function parseParams(raw: string): Array<{ id: string; value: string }> {
  return raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const at = p.indexOf('=')
      return at > 0 ? { id: p.slice(0, at).trim(), value: p.slice(at + 1).trim() } : null
    })
    .filter((p): p is { id: string; value: string } => !!p && !!p.id)
}

type Sdk = typeof import('@cursor/sdk')
let loaded: Promise<Sdk> | null = null
const sdk = (): Promise<Sdk> => (loaded ??= import('@cursor/sdk'))

/** 저장소는 자리마다 하나 — 같은 파일을 두 개가 따로 쓰지 않게. */
const stores = new Map<string, unknown>()

/** SDK 의 오류를 사람이 무엇을 고칠지 아는 문장으로 옮긴다. 키와 요청 본문은 싣지 않는다. */
export function explain(e: unknown): string {
  // 클래스 이름은 SDK 묶음에서 줄여져 있다(`f` · `h`) — `name` 속성으로 가린다
  const name = e instanceof Error ? e.name : ''
  const message = e instanceof Error ? e.message : String(e)
  if (name === 'AuthenticationError') return 'Cursor 가 API 키를 받지 않았습니다. 서버 설정의 CURSOR_API_KEY 를 확인해 주세요.'
  if (name === 'RateLimitError') return 'Cursor 의 사용 한도에 닿았습니다. 잠시 뒤에 다시 하거나 요금제의 한도를 확인해 주세요.'
  if (name === 'NetworkError') return `Cursor 서버에 닿지 못했습니다. 서버에서 바깥으로 나가는 길을 확인해 주세요. (${message.slice(0, 160)})`
  if (name === 'ConfigurationError') return `Cursor 설정이 맞지 않습니다. 모델 이름(CURSOR_MODEL)과 매개변수를 확인해 주세요. (${message.slice(0, 200)})`
  return `Cursor 호출이 실패했습니다. (${message.slice(0, 240)})`
}

/**
 * 세션의 에이전트를 연다 — 있으면 잇고(`resumed`), 없으면 그 id 로 만든다.
 *
 * `agentId` 가 `null` 이면 곁가지 대화다(갈래 조사). 쓰고 버린다 — id 를 SDK 가 짓는다.
 */
export async function openAgent(
  s: CursorSettings,
  agentId: string | null,
): Promise<{ agent: AgentHandle; resumed: boolean }> {
  const { Agent, JsonlLocalAgentStore } = await sdk()
  const cwd = join(s.stateDir, 'empty')
  await mkdir(cwd, { recursive: true })
  const storeDir = join(s.stateDir, 'agents')
  await mkdir(storeDir, { recursive: true })
  let store = stores.get(storeDir) as InstanceType<typeof JsonlLocalAgentStore> | undefined
  if (!store) {
    store = new JsonlLocalAgentStore(storeDir)
    stores.set(storeDir, store)
  }

  const common = {
    apiKey: s.apiKey,
    model: { id: s.model, ...(s.params.length ? { params: s.params } : {}) },
    // Cursor 의 자체 도구(파일 · 셸 · 웹 · 하위 에이전트)는 내주지 않는다. `mcp` 묶음에 우리 도구가 든다.
    tools: ['mcp' as const],
    ...(s.systemPrompt ? { systemPrompt: s.systemPrompt } : {}),
    local: { cwd, store },
  }

  let handle: Awaited<ReturnType<typeof Agent.create>> | null = null
  let resumed = false
  if (agentId) {
    // 있는지부터 본다(저장소만 읽는다 · 바깥에 나가지 않는다). 없는 id 로 이으면 첫 보내기에서야 실패할 수 있다.
    const known = await Agent.get(agentId, { cwd, store }).then(() => true, () => false)
    if (known) {
      try {
        handle = await Agent.resume(agentId, common)
        resumed = true
      } catch (e) {
        // 그사이 사라진 것만 새로 만든다. 다른 실패(키 · 망 · 설정)는 만들기도 같은 사유로 실패한다 — 그대로 올린다.
        if (!(e instanceof Error) || e.name !== 'AgentNotFoundError') throw e
      }
    }
  }
  if (!handle) handle = await Agent.create({ ...common, ...(agentId ? { agentId } : {}) })
  const live = handle

  const agent: AgentHandle = {
    id: live.agentId,
    async send(text: string, hooks: SendHooks): Promise<RunHandle> {
      const customTools: Record<string, { description: string; inputSchema: Record<string, never>; execute: (args: Record<string, unknown>) => Promise<string> }> = {}
      for (const [name, t] of Object.entries(hooks.tools)) {
        customTools[name] = {
          description: t.description,
          inputSchema: t.inputSchema as Record<string, never>,
          execute: (args) => t.execute(args ?? {}),
        }
      }
      const run = await live.send(text, {
        local: { customTools },
        onDelta: ({ update }) => {
          if (update.type === 'text-delta') hooks.onText(update.text)
          else if (update.type === 'thinking-delta') hooks.onThinking(update.text)
        },
      })
      return {
        done: run.wait().then((r) => ({
          status: r.status,
          ...(r.result ? { result: r.result } : {}),
          ...(r.error ? { error: r.error.message } : {}),
        })),
        cancel: () => run.cancel(),
      }
    },
    close: () => live.close(),
  }
  return { agent, resumed }
}
