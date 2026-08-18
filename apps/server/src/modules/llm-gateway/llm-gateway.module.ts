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

/**
 * 모델 파라미터 — 프로젝트별로 temperature·top_p·top_k·max_tokens·repetition_penalty 를
 * 지정할 수 있다. 값이 없으면 vLLM 기본값을 따른다.
 */
export interface ModelParams {
  temperature?: number
  top_p?: number
  top_k?: number
  max_tokens?: number
  repetition_penalty?: number
  reasoning_effort?: 'low' | 'medium' | 'high'
}

export interface ChatResult {
  content: string | null
  toolCalls: Array<{ id: string; name: string; arguments: unknown }>
  usage: { promptTokens: number; completionTokens: number }
  /** `finish_reason` — 'length' 이면 출력이 max_tokens 로 잘린 것이며, 이어쓰기가 수행됐다. */
  finishReason: string | null
}

/** 클래스별 동시 실행 예산. 팬아웃 하나가 팀 전체의 의식 런을 막지 못하게 한다. */
const CLASS_BUDGET: Record<PriorityClass, number> = {
  interactive: 8,
  ceremony: 4,
  batch: 2,
}

/** 재시도 가능한 HTTP 상태 — claude-code-im 하네스 기준. */
const RETRIABLE_STATUS = new Set([408, 409, 429, 500, 502, 503, 504, 529])

/** 프롬프트 한도 초과로 간주하는 상태 — 응답 본문에서 실제 한도를 파싱 후 강제 압축·재시도. */
const CONTEXT_LIMIT_STATUS = new Set([400, 402])

/** API 재시도 최대 횟수 — claude-code-im 기준 5회. */
const MAX_RETRY_ATTEMPTS = 5

/** 출력 잘림(finish_reason: 'length') 시 이어쓰기 최대 횟수. */
const MAX_CONTINUATIONS = 3

/** 반복 degeneration 임계치 — 이전 응답과 90% 이상 동일하면 에러. */
const DEGENERATION_THRESHOLD = 0.9

class BudgetExhausted extends Error {
  constructor(readonly priorityClass: PriorityClass) {
    super(`LLM 동시성 예산 소진: ${priorityClass}`)
  }
}

/**
 * 반복 degeneration — 같은 응답이 반복될 때 호출부에 전달된다.
 * 호출부는 isDegenerationError() 로 식별해 별도 안내를 표시할 수 있다.
 */
class DegenerationError extends Error {
  constructor() {
    super('같은 응답이 반복되었습니다')
    this.name = 'DegenerationError'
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
 *
 * 고도화 기능:
 * - 모델 파라미터 전달 (temperature, top_p, top_k, max_tokens, repetition_penalty)
 * - 출력 잘림 복구 (finish_reason: 'length' → 이어쓰기 최대 3회, prefill 방식 안 함)
 * - 프롬프트 한도 자동 복구 (400/402 → 한도 파싱 → 강제 압축 → 재시도)
 * - 반복 degeneration 가드 (이전 응답과 90% 이상 동일 → 에러)
 * - API 재시도 5회, 지수 백오프 500ms~16s + 25% 지터, Retry-After 헤더 존중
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

  /** 반복 degeneration 에러인지 확인 — 호출부가 별도 안내를 표시할 수 있게 한다. */
  static isDegenerationError(e: unknown): boolean {
    return e instanceof DegenerationError
  }

  budgetSnapshot() {
    return Object.fromEntries(
      (Object.keys(CLASS_BUDGET) as PriorityClass[]).map((k) => [
        k,
        { inFlight: this.inFlight[k], limit: CLASS_BUDGET[k] },
      ]),
    )
  }

  /**
   * LLM 채팅 호출 — 모든 복구 정책의 진입점.
   *
   * @param input.messages    대화 메시지 배열
   * @param input.tools       도구 스키마 (선택)
   * @param input.priorityClass 동시성 예산 등급
   * @param input.projectId   사용량 계측용 프로젝트 ID
   * @param input.params      모델 파라미터 (temperature, top_p, top_k, max_tokens, repetition_penalty)
   */
  async chat(input: {
    messages: ChatMessage[]
    tools?: ToolSchema[]
    priorityClass: PriorityClass
    projectId?: string | null
    params?: ModelParams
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
   * 핵심 호출 로직 — 출력 잘림 복구 + 반복 degeneration 가드.
   *
   * 출력 잘림 (finish_reason: 'length') 시 '이어서 작성해 주세요' 메타 user 메시지를
   * 넣고 최대 3회 재시도한다. prefill 방식(assistant content 를 미리 채우는 방식)은
   * 사용하지 않는다 — assistant 메시지를 그대로 넣고 user 메시지로 이어쓰기를 요청한다.
   */
  private async call(input: {
    messages: ChatMessage[]
    tools?: ToolSchema[]
    priorityClass: PriorityClass
    params?: ModelParams
  }): Promise<ChatResult> {
    // 이어쓰기를 위해 메시지 배열을 복사한다 (원본 불변).
    let messages = [...input.messages]
    let accumulatedContent = ''
    let accumulatedToolCalls: ChatResult['toolCalls'] = []
    let accumulatedPrompt = 0
    let accumulatedCompletion = 0
    let lastFinishReason: string | null = null
    let lastContent = ''

    for (let continuation = 0; continuation <= MAX_CONTINUATIONS; continuation++) {
      const result = await this.fetchWithRetry({ ...input, messages })

      // 반복 degeneration 가드 — 이전 응답과 90% 이상 동일하면 중단.
      if (continuation > 0 && result.content && lastContent) {
        if (this.similarity(result.content, lastContent) >= DEGENERATION_THRESHOLD) {
          throw new DegenerationError()
        }
      }
      lastContent = result.content ?? ''

      accumulatedContent += result.content ?? ''
      accumulatedToolCalls = [...accumulatedToolCalls, ...result.toolCalls]
      accumulatedPrompt += result.usage.promptTokens
      accumulatedCompletion += result.usage.completionTokens
      lastFinishReason = result.finishReason

      // 도구 호출이 있거나 잘리지 않았으면 종료.
      if (result.toolCalls.length > 0 || result.finishReason !== 'length') {
        return {
          content: accumulatedContent || null,
          toolCalls: accumulatedToolCalls,
          usage: { promptTokens: accumulatedPrompt, completionTokens: accumulatedCompletion },
          finishReason: lastFinishReason,
        }
      }

      // 출력 잘림 — '이어서 작성해 주세요' 메타 user 메시지를 넣고 루프 계속 (prefill 방식 안 함).
      messages = [
        ...messages,
        { role: 'assistant' as const, content: result.content },
        { role: 'user' as const, content: '이어서 작성해 주세요.' },
      ]
    }

    // 최대 이어쓰기 횟수 도달 — 지금까지의 누적 결과를 반환한다.
    return {
      content: accumulatedContent || null,
      toolCalls: accumulatedToolCalls,
      usage: { promptTokens: accumulatedPrompt, completionTokens: accumulatedCompletion },
      finishReason: lastFinishReason,
    }
  }

  /**
   * fetch + API 재시도 + 프롬프트 한도 자동 복구.
   *
   * claude-code-im 기준: 최대 5회, 지수 백오프 500ms~16s + 25% 지터, Retry-After 헤더 존중.
   * RETRIABLE_STATUS = {408, 409, 429, 500, 502, 503, 504, 529}.
   * 400/402 는 프롬프트 한도 초과로 간주 — 응답 본문에서 실제 한도를 파싱하고
   * 강제 압축(오래된 tool 결과를 플레이스홀더로 교체) 후 재시도한다.
   */
  private async fetchWithRetry(input: {
    messages: ChatMessage[]
    tools?: ToolSchema[]
    priorityClass: PriorityClass
    params?: ModelParams
  }): Promise<ChatResult> {
    let messages = input.messages
    let compressed = false

    for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt++) {
      let res: Response
      try {
        res = await fetch(`${this.config.LLM_BASE_URL}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(this.config.LLM_API_KEY
              ? { authorization: `Bearer ${this.config.LLM_API_KEY}` }
              : {}),
          },
          body: JSON.stringify({
            model: this.config.LLM_MODEL,
            messages,
            ...(input.tools?.length ? { tools: input.tools, tool_choice: 'auto' } : {}),
            // 모델 파라미터 — 값이 있을 때만 전달한다.
            ...(input.params?.temperature != null ? { temperature: input.params.temperature } : {}),
            ...(input.params?.top_p != null ? { top_p: input.params.top_p } : {}),
            ...(input.params?.top_k != null ? { top_k: input.params.top_k } : {}),
            ...(input.params?.max_tokens != null ? { max_tokens: input.params.max_tokens } : {}),
            ...(input.params?.repetition_penalty != null
              ? { repetition_penalty: input.params.repetition_penalty }
              : {}),
            ...(input.params?.reasoning_effort != null
              ? { reasoning_effort: input.params.reasoning_effort }
              : {}),
            stream: false,
          }),
          signal: AbortSignal.timeout(this.config.LLM_TIMEOUT_MS),
        })
      } catch (e) {
        // 네트워크 단절·타임아웃도 재시도 정책을 따른다.
        if (attempt === MAX_RETRY_ATTEMPTS) {
          throw new ServiceUnavailableException('사내 LLM 응답 시간이 초과되었습니다')
        }
        await this.backoff(attempt, null)
        continue
      }

      if (res.ok) {
        const json = (await res.json()) as {
          choices: Array<{
            message: {
              content: string | null
              tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>
            }
            finish_reason?: string | null
          }>
          usage?: { prompt_tokens?: number; completion_tokens?: number }
        }
        const choice = json.choices?.[0]
        const message = choice?.message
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
          finishReason: choice?.finish_reason ?? null,
        }
      }

      // 프롬프트 한도 초과 — 응답 본문에서 실제 한도를 파싱하고 강제 압축 후 재시도 (1회만).
      if (CONTEXT_LIMIT_STATUS.has(res.status) && !compressed) {
        const detail = await res.text().catch(() => '')
        const parsed = parseContextLimit(detail)
        if (parsed) {
          this.logger.warn(
            `프롬프트 한도 초과 — 강제 압축 후 재시도 (현재 ${parsed.current} > 한도 ${parsed.max})`,
          )
          messages = compressMessages(messages)
          compressed = true
          // 압축은 재시도 카운트를 소비하지 않는다 — 별도 복구 경로.
          attempt--
          continue
        }
      }

      // 재시도 가능 상태 — 백오프 후 재시도.
      if (RETRIABLE_STATUS.has(res.status) && attempt < MAX_RETRY_ATTEMPTS) {
        await this.backoff(attempt, res)
        continue
      }

      // 최종 실패.
      const detail = await res.text().catch(() => '')
      this.logger.warn(`LLM 호출 실패 ${res.status} ${detail.slice(0, 200)}`)
      const overloaded = RETRIABLE_STATUS.has(res.status)
      throw new ServiceUnavailableException(
        overloaded
          ? '사내 LLM 이 과부하 상태입니다'
          : `사내 LLM 이 요청을 거부했습니다 (${res.status})`,
      )
    }

    throw new ServiceUnavailableException('사내 LLM 호출에 실패했습니다')
  }

  /**
   * 지수 백오프: 500ms 부터 2배씩 증가, 최대 16s. 25% 지터를 섞어 동시 재시도가 몰리지 않게 한다.
   * Retry-After 응답 헤더가 있으면 그 값을 우선한다 (초 단위).
   */
  private backoff(attempt: number, res: Response | null): Promise<void> {
    // Retry-After 헤더 존중 (초 단위 → ms 변환, 최대 16s).
    if (res) {
      const retryAfter = res.headers.get('retry-after')
      if (retryAfter) {
        const seconds = Number(retryAfter)
        if (Number.isFinite(seconds) && seconds > 0) {
          const ms = Math.min(seconds * 1000, 16_000)
          return new Promise((r) => setTimeout(r, ms))
        }
      }
    }
    // 500ms 부터 2배씩: 500, 1000, 2000, 4000, 8000 ... 최대 16s.
    const base = Math.min(500 * 2 ** (attempt - 1), 16_000)
    // 25% 지터 — base 의 ±25% 범위 무작위 분포.
    const jitter = base * 0.25 * (Math.random() * 2 - 1)
    const delay = Math.max(0, Math.round(base + jitter))
    return new Promise((r) => setTimeout(r, delay))
  }

  /**
   * 반복 degeneration 가드 — 두 응답의 유사도(0~1)를 반환한다.
   * 토큰(공백 분할) 기반 Jaccard 지수로 빠르게 근사한다.
   */
  private similarity(a: string, b: string): number {
    if (a === b) return 1
    const na = a.replace(/\s+/g, ' ').trim()
    const nb = b.replace(/\s+/g, ' ').trim()
    if (na === nb) return 1
    if (!na || !nb) return 0
    const ta = new Set(na.split(' '))
    const tb = new Set(nb.split(' '))
    let common = 0
    for (const t of ta) if (tb.has(t)) common++
    return common / Math.max(ta.size, tb.size)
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

/**
 * 프롬프트 한도 초과 에러 본문에서 실제 한도를 파싱한다.
 * 지원 패턴:
 * - 'maximum context length is N'
 * - 'A > B' (현재 토큰 수 > 최대 한도)
 * 반환값이 null 이면 한도 정보를 찾지 못한 것 — 압축하지 않고 에러를 던진다.
 */
function parseContextLimit(detail: string): { current: number; max: number } | null {
  // 'maximum context length is N' 패턴 — 최대 한도 추출.
  const m1 = detail.match(/maximum context length is (\d+)/i)
  if (m1) {
    const max = Number(m1[1])
    // 'A > B' 패턴에서 현재 토큰 수도 함께 파싱.
    const m2 = detail.match(/(\d+)\s*>\s*(\d+)/)
    if (m2) {
      return { current: Number(m2[1]), max: Number(m2[2]) }
    }
    return { current: 0, max }
  }
  // 'A > B' 패턴만 있는 경우.
  const m3 = detail.match(/(\d+)\s*>\s*(\d+)/)
  if (m3) {
    return { current: Number(m3[1]), max: Number(m3[2]) }
  }
  return null
}

/**
 * 강제 압축 — 메시지 배열에서 오래된 tool 결과를 플레이스홀더로 교체한다.
 * system·user·assistant 메시지는 보존하고, tool role 의 content 만 요약형 플레이스홀더로 바꾼다.
 * tool 결과가 없으면 오래된 user 메시지를 압축한다.
 */
function compressMessages(messages: ChatMessage[]): ChatMessage[] {
  let compressed = false
  const result = messages.map((m) => {
    // tool 결과를 플레이스홀더로 교체 — 가장 효과적인 압축 지점.
    if (m.role === 'tool' && m.content && !m.content.startsWith('[압축')) {
      compressed = true
      return {
        ...m,
        content: '[압축된 도구 결과 — 컨텍스트 한도 초과로 생략되었습니다]',
      }
    }
    return m
  })

  // 압축할 tool 결과가 없으면 — 오래된 user 메시지를 압축 (최근 user 메시지는 보존).
  if (!compressed) {
    const userIndices = messages
      .map((m, i) => (m.role === 'user' ? i : -1))
      .filter((i) => i >= 0)
    // user 메시지가 2개 이상이면 가장 오래된 것부터 압축.
    if (userIndices.length >= 2) {
      const oldestUserIdx = userIndices[0]
      return messages.map((m, i) => {
        if (i === oldestUserIdx && m.content && !m.content.startsWith('[압축')) {
          return { ...m, content: '[압축된 이전 대화 — 컨텍스트 한도 초과로 생략되었습니다]' }
        }
        return m
      })
    }
  }

  return result
}

@Global()
@Module({ providers: [LlmGateway], exports: [LlmGateway] })
export class LlmGatewayModule {}
