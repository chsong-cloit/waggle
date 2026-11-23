import { Injectable, Logger } from '@nestjs/common'
import { AsyncLocalStorage } from 'node:async_hooks'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadConfig } from '../../config.js'
import {
  CursorConversation,
  CursorRouter,
  openingPrompt,
  type ChatMessage,
  type Progress,
  type ToolSpec,
  type TurnReply,
  type TurnScope,
} from './cursor-turn.js'
import { explain, openAgent, parseParams, type CursorSettings } from './cursor-sdk.js'
import { openLoopback } from './cursor-loopback.js'

/** 우리가 지은 사유인가 — SDK 의 오류만 옮기고, 이미 사람이 읽을 문장인 것은 그대로 올린다. */
const ours = (e: unknown): e is Error => e instanceof Error && e.message.startsWith('Cursor ')

/**
 * 코딩 세션의 모델 호출을 Cursor 로 돌리는 자리(`CODE_ENGINE=cursor`).
 *
 * `AgentService.callLlmWith` 가 여기 하나를 부른다. 루프 · 도구 실행 · 승인 · 기록은 그쪽에 그대로 있고,
 * 여기는 「메시지를 받아 → 답(글 또는 도구 호출)을 돌려준다」 만 한다. 어떻게 푸는지와 어느 대화로 보내는지는
 * `cursor-turn.ts`(순수 · 단위 시험), 진짜 SDK 는 `cursor-sdk.ts`. 여기는 설정 · 턴의 범위 · 기록만 잇는다.
 */
@Injectable()
export class CursorEngine {
  private readonly log = new Logger(CursorEngine.name)
  private readonly turns = new AsyncLocalStorage<TurnScope>()
  private readonly router = new CursorRouter((agentId, messages) => this.open(agentId, messages))
  private seq = 0

  /** 켜져 있는가. */
  on(): boolean {
    return loadConfig().CODE_ENGINE !== 'builtin'
  }

  /** 지금 턴의 범위 안인가. */
  inTurn(): boolean {
    return this.turns.getStore() !== undefined
  }

  /**
   * 턴 하나를 감싼다 — 그 안의 모델 호출이 이 세션의 Cursor 에이전트로 가고, 턴이 끝나면(성공 · 실패 · 중단)
   * 도는 실행을 끊는다. 꺼져 있으면 그냥 돌린다.
   */
  async scope<T>(sessionId: string, turnId: string, fn: () => Promise<T>): Promise<T> {
    if (!this.on()) return fn()
    const scope: TurnScope = { sessionId, turnId, main: null, sides: [] }
    try {
      return await this.turns.run(scope, fn)
    } finally {
      await this.router.end(scope)
    }
  }

  private settings(systemPrompt?: string): CursorSettings {
    const config = loadConfig()
    if (!config.CURSOR_API_KEY) {
      throw new Error('Cursor 실행기가 켜져 있지만 API 키가 없습니다. 서버 설정에 CURSOR_API_KEY 를 넣어 주세요.')
    }
    if (!config.CURSOR_MODEL) {
      throw new Error('Cursor 실행기가 켜져 있지만 모델이 정해지지 않았습니다. 서버 설정에 CURSOR_MODEL 을 넣어 주세요.')
    }
    return {
      apiKey: config.CURSOR_API_KEY,
      model: config.CURSOR_MODEL,
      params: parseParams(config.CURSOR_MODEL_PARAMS),
      stateDir: config.CURSOR_STATE_DIR || join(tmpdir(), 'waggle-cursor'),
      ...(systemPrompt ? { systemPrompt } : {}),
    }
  }

  private async open(agentId: string | null, messages: ChatMessage[]): Promise<{ conv: CursorConversation; prompt: string }> {
    const config = loadConfig()
    const replace = config.CURSOR_SYSTEM_PROMPT === 'replace'
    const system = messages.filter((m) => m.role === 'system').map((m) => String(m.content ?? '')).join('\n\n').trim()
    if (config.CODE_ENGINE === 'cursor-loopback') {
      // 시험용 대역 — Cursor 대신 `LLM_*` 의 모델로 같은 길을 돈다(`cursor-loopback.ts`). 대화가 남지 않아 늘 새로 연다.
      const agent = openLoopback({
        baseUrl: config.LLM_BASE_URL,
        apiKey: config.LLM_API_KEY,
        model: config.LLM_MODEL_CODE,
        maxTokens: config.LLM_MAX_TOKENS,
        timeoutMs: config.LLM_TIMEOUT_MS,
        ...(system ? { systemPrompt: system } : {}),
      })
      const conv = new CursorConversation(agent, {
        idPrefix: `lb_${Date.now().toString(36)}_${(++this.seq).toString(36)}_`,
        idleMs: config.CURSOR_IDLE_MS,
      })
      return { conv, prompt: openingPrompt(messages, { resumed: false, withSystem: false }) }
    }
    let opened: Awaited<ReturnType<typeof openAgent>>
    try {
      opened = await openAgent(this.settings(replace && system ? system : undefined), agentId)
    } catch (e) {
      if (ours(e)) throw e
      throw new Error(explain(e))
    }
    const conv = new CursorConversation(opened.agent, {
      idPrefix: `cur_${Date.now().toString(36)}_${(++this.seq).toString(36)}_`,
      idleMs: config.CURSOR_IDLE_MS,
    })
    return { conv, prompt: openingPrompt(messages, { resumed: opened.resumed, withSystem: !(replace && system) }) }
  }

  /** 모델 한 번 부르기 — `callLlmWith` 와 같은 것을 받고 같은 모양을 돌려준다. */
  async reply(messages: ChatMessage[], tools: ToolSpec[], onProgress?: Progress): Promise<TurnReply & { promptTokens: number }> {
    const startedAt = Date.now()
    const scope = this.turns.getStore() ?? null
    const { conv, prompt, tail } = await this.router.route(scope, messages)
    try {
      const out = await conv.step({ tools, tail, prompt }, onProgress)
      this.log.log(
        {
          ms: Date.now() - startedAt,
          agent: conv.agentId,
          tools: tools.length,
          calls: out.tool_calls?.length ?? 0,
          chars: out.content?.length ?? 0,
        },
        'cursor 왕복',
      )
      // 턴 밖에서 연 대화는 답으로 끝나면 여기서 놓는다(치워 줄 턴이 없다)
      if (!scope && !out.tool_calls?.length) await this.router.drop(conv, null)
      /**
       * `promptTokens` 는 Waggle 이 «창이 얼마나 찼나» 를 재서 앞쪽 메시지를 접는 데 쓴다. Cursor 는 자기 대화를
       * 스스로 들고 줄이므로 그 판단이 필요 없다 — 0 을 돌려 접지 않게 한다(접어도 Cursor 가 보는 것은 달라지지 않는다).
       */
      return { ...out, promptTokens: 0 }
    } catch (e) {
      await this.router.drop(conv, scope)
      if (ours(e)) throw e
      throw new Error(explain(e))
    }
  }
}
