import { Global, Injectable, Logger, Module, ServiceUnavailableException } from '@nestjs/common'
import { ulid } from 'ulid'
import type { PriorityClass } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { loadConfig } from '../../config.js'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>
  tool_call_id?: string
  name?: string
}

export interface ToolSchema {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

export interface ChatResult {
  content: string | null
  toolCalls: Array<{ id: string; name: string; arguments: unknown }>
  usage: { promptTokens: number; completionTokens: number }
}

/** 클래스별 동시 실행 예산. 팬아웃 하나가 팀 전체의 의식 런을 막지 못하게 한다. */
const CLASS_BUDGET: Record<PriorityClass, number> = {
  interactive: 8,
  ceremony: 4,
  batch: 2,
}

class BudgetExhausted extends Error {
  constructor(readonly priorityClass: PriorityClass) {
    super(`LLM 동시성 예산 소진: ${priorityClass}`)
  }
}

/**
 * LLM 단일 포트 (AD-3).
 *
 * **vLLM 호출은 이 모듈만 한다.** 다른 모듈의 LLM 방향 HTTP 호출은 금지이며,
 * baseURL 은 사내 vLLM **단일 허용 목록**이다 — 플랫폼에 외부 LLM API 경로를 두지 않는다(NFR-1).
 *
 * 재시도·양보 정책도 여기 소관이다: **대화형은 재시도로 보호하고, 백그라운드 클래스는
 * 과부하 시 즉시 포기해 스텝 재시도(AD-18)에 위임한다** — 포그라운드 우선·백그라운드 양보.
 */
@Injectable()
export class LlmGateway {
  private readonly logger = new Logger(LlmGateway.name)
  private readonly config = loadConfig()
  private readonly inFlight: Record<PriorityClass, number> = {
    interactive: 0,
    ceremony: 0,
    batch: 0,
  }

  constructor(private readonly prisma: PrismaService) {}

  /**
   * 예산 취득은 **스텝 본문의 첫 동작**이어야 한다 — 아직 LLM·도구를 호출하지 않아
   * 재실행 비용이 0인 지점이다. 취득 실패는 예외로 던져 호출부가 잡을 **재적재**하게 한다
   * (잡 안에서 블로킹 대기하면 워커가 묶인다).
   */
  acquire(priorityClass: PriorityClass): () => void {
    if (this.inFlight[priorityClass] >= CLASS_BUDGET[priorityClass]) {
      throw new BudgetExhausted(priorityClass)
    }
    this.inFlight[priorityClass] += 1
    let released = false
    return () => {
      if (released) return
      released = true
      this.inFlight[priorityClass] -= 1
    }
  }

  static isBudgetExhausted(e: unknown): boolean {
    return e instanceof BudgetExhausted
  }

  budgetSnapshot() {
    return Object.fromEntries(
      (Object.keys(CLASS_BUDGET) as PriorityClass[]).map((k) => [
        k,
        { inFlight: this.inFlight[k], limit: CLASS_BUDGET[k] },
      ]),
    )
  }

  async chat(input: {
    messages: ChatMessage[]
    tools?: ToolSchema[]
    priorityClass: PriorityClass
    projectId?: string | null
  }): Promise<ChatResult> {
    const release = this.acquire(input.priorityClass)
    const started = Date.now()
    try {
      const result = await this.call(input)
      await this.meter(input, started, 'ok', result.usage)
      return result
    } catch (error) {
      await this.meter(input, started, 'error', { promptTokens: 0, completionTokens: 0 })
      throw error
    } finally {
      release()
    }
  }

  /**
   * 재시도·양보.
   *
   * 대화형은 과부하(429/5xx)를 재시도로 넘긴다 — 사용자가 화면 앞에서 기다리고 있다.
   * 백그라운드(의식·배치)는 **즉시 포기**한다 — 워커를 붙잡고 재시도하면 다른 런의
   * 슬롯을 잠식하고, 스텝 재시도가 이미 상위 계층에 있다(AD-18).
   */
  private async call(input: {
    messages: ChatMessage[]
    tools?: ToolSchema[]
    priorityClass: PriorityClass
  }): Promise<ChatResult> {
    const maxAttempts = input.priorityClass === 'interactive' ? 3 : 1

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let res: Response
      try {
        res = await fetch(`${this.config.LLM_BASE_URL}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            model: this.config.LLM_MODEL,
            messages: input.messages,
            ...(input.tools?.length ? { tools: input.tools, tool_choice: 'auto' } : {}),
            stream: false,
          }),
          signal: AbortSignal.timeout(this.config.LLM_TIMEOUT_MS),
        })
      } catch (e) {
        // 네트워크 단절·타임아웃도 과부하와 같은 정책을 따른다.
        if (attempt === maxAttempts) {
          throw new ServiceUnavailableException('사내 LLM 응답 시간이 초과되었습니다')
        }
        await this.backoff(attempt)
        continue
      }

      if (res.ok) {
        const json = (await res.json()) as {
          choices: Array<{
            message: { content: string | null; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }> }
          }>
          usage?: { prompt_tokens?: number; completion_tokens?: number }
        }
        const message = json.choices?.[0]?.message
        return {
          content: message?.content ?? null,
          toolCalls: (message?.tool_calls ?? []).map((t) => ({
            id: t.id,
            name: t.function.name,
            arguments: safeJson(t.function.arguments),
          })),
          usage: {
            promptTokens: json.usage?.prompt_tokens ?? 0,
            completionTokens: json.usage?.completion_tokens ?? 0,
          },
        }
      }

      const overloaded = res.status === 429 || res.status >= 500
      if (!overloaded || attempt === maxAttempts) {
        const detail = await res.text().catch(() => '')
        this.logger.warn(`LLM 호출 실패 ${res.status} ${detail.slice(0, 200)}`)
        throw new ServiceUnavailableException(
          overloaded ? '사내 LLM 이 과부하 상태입니다' : `사내 LLM 이 요청을 거부했습니다 (${res.status})`,
        )
      }
      await this.backoff(attempt)
    }

    throw new ServiceUnavailableException('사내 LLM 호출에 실패했습니다')
  }

  private backoff(attempt: number): Promise<void> {
    // 지터를 섞어 동시 재시도가 몰리지 않게 한다.
    const base = 200 * 2 ** (attempt - 1)
    return new Promise((r) => setTimeout(r, base + Math.floor(Math.random() * 100)))
  }

  /** 사용량 계측은 용량 관리 목적이며 **개인별로 집계하지 않는다**(§8 프라이버시). */
  private async meter(
    input: { priorityClass: PriorityClass; projectId?: string | null },
    started: number,
    outcome: 'ok' | 'error',
    usage: { promptTokens: number; completionTokens: number },
  ): Promise<void> {
    try {
      await this.prisma.llmUsage.create({
        data: {
          id: ulid(),
          projectId: input.projectId ?? null,
          priorityClass: input.priorityClass,
          model: this.config.LLM_MODEL,
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
          latencyMs: Date.now() - started,
          outcome,
        },
      })
    } catch (e) {
      this.logger.warn({ err: e }, '사용량 계측 실패')
    }
  }
}

const safeJson = (s: string): unknown => {
  try {
    return JSON.parse(s)
  } catch {
    return {}
  }
}

@Global()
@Module({ providers: [LlmGateway], exports: [LlmGateway] })
export class LlmGatewayModule {}
