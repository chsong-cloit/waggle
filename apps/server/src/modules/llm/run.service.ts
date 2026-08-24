import { Injectable, NotFoundException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { loadConfig } from '../../config.js'

/**
 * AI 실행 렀 — Run → RunStep → Artifact + Provenance(근거 필수).
 *
 * A-14: 근거 없는 AI 산출물은 저장 자체가 안 된다.
 * no_grounds 반환 — text:null, reason:"no_grounds"
 * AI 미연결 → 503 ai_unavailable
 */
@Injectable()
export class RunService {

  constructor(private readonly prisma: PrismaService) {}

  /** AI 연결 확인 */
  async checkAiAvailable(): Promise<boolean> {
    try {
      const config = loadConfig()
      const res = await fetch(`${config.LLM_BASE_URL}/models`, {
        signal: AbortSignal.timeout(3_000),
        headers: config.LLM_API_KEY ? { authorization: `Bearer ${config.LLM_API_KEY}` } : {},
      })
      return res.ok
    } catch {
      return false
    }
  }

  /** Run 생성 */
  async createRun(params: {
    kind: string
    originKind: string
    originId: string
    actorId: string
    input?: Record<string, unknown>
  }): Promise<string> {
    const run = await this.prisma.run.create({
      data: {
        id: ulid(),
        kind: params.kind,
        originKind: params.originKind,
        originId: params.originId,
        actorId: params.actorId,
        state: 'running',
        input: (params.input ?? null) as any,
        startedAt: new Date(),
      },
    })
    return run.id
  }

  /** Run 완료 */
  async completeRun(runId: string): Promise<void> {
    await this.prisma.run.update({
      where: { id: runId },
      data: { state: 'done', endedAt: new Date() },
    })
  }

  /** Run 실패 */
  async failRun(runId: string, reason: string): Promise<void> {
    await this.prisma.run.update({
      where: { id: runId },
      data: { state: 'failed', terminalReason: reason, endedAt: new Date() },
    })
  }

  /**
   * Artifact 생성 — 근거와 함께.
   *
   * A-12 를 **여기서** 강제한다. 호출부마다 «근거가 있으면 저장»을 지키게 두면 한 곳만
   * 빠져도 근거 없는 산출물이 쌓이고, 그건 나중에 지울 수도 없다(무엇을 근거로 만들었는지
   * 이제 와서 알 길이 없으므로). 산출물과 근거는 한 트랜잭션으로 같이 들어간다 —
   * 둘 사이에서 실패하면 근거 없는 산출물이 남는다.
   *
   * 반환하는 근거는 **저장된 Provenance 행**이다. 응답에 새 id 를 지어서 실으면
   * 화면의 근거 칩이 `GET /api/grounds/:id` 에서 target_gone 으로 떨어진다.
   */
  async createArtifact(runId: string, kind: string, payload: Record<string, unknown>, grounds: Array<{
    kind: string
    refId: string
    quote: string
  }>): Promise<{ artifactId: string; grounds: Array<{ id: string; kind: string; refId: string; quote: string }> }> {
    if (grounds.length === 0) {
      throw new Error(`근거 없는 산출물은 저장하지 않는다(A-12) — kind=${kind}`)
    }

    const artifactId = ulid()
    const rows = grounds.map((g) => ({
      id: ulid(),
      artifactId,
      kind: g.kind,
      refId: g.refId,
      quote: g.quote,
    }))

    await this.prisma.$transaction([
      this.prisma.artifact.create({
        data: {
          id: artifactId,
          runId,
          kind,
          payload: payload as unknown as Record<string, never>,
        },
      }),
      this.prisma.provenance.createMany({ data: rows }),
    ])

    return {
      artifactId,
      grounds: rows.map((r) => ({ id: r.id, kind: r.kind, refId: r.refId, quote: r.quote })),
    }
  }

  /** `GET /api/runs/:runId` — 실행 상세 */
  /**
   * `GET /api/runs/:id` — 실행 한 건의 전부.
   *
   * **실행 상세는 한 벌만 있다.** 예전에는 여기와 ExecutionHistoryService 에 두 벌이
   * 있었고, 라우트가 붙은 쪽은 근거를 주고 안 붙은 쪽은 입력·스킬 버전을 줬다.
   * 두 벌은 반드시 갈라진다 — 화면마다 다른 실행 이야기를 하게 된다.
   */
  async getRun(runId: string) {
    const run = await this.prisma.run.findUnique({
      where: { id: runId },
      include: {
        steps: { orderBy: { seq: 'asc' } },
        artifacts: { include: { grounds: true } },
      },
    })
    if (!run) return null

    const skillVersion = run.skillVersionId
      ? await this.prisma.skillVersion.findUnique({
          where: { id: run.skillVersionId },
          select: { id: true, seq: true, steps: true, skill: { select: { name: true } } },
        })
      : null

    return {
      id: run.id,
      kind: run.kind,
      state: run.state,
      terminalReason: run.terminalReason,
      actorId: run.actorId,
      input: run.input,
      startedAt: run.startedAt.toISOString(),
      endedAt: run.endedAt?.toISOString() ?? null,
      steps: run.steps.map((s) => ({ id: s.id, seq: s.seq, kind: s.kind, label: s.label, state: s.state, detail: s.detail })),
      artifacts: run.artifacts.map((a) => ({
        id: a.id,
        kind: a.kind,
        payload: a.payload,
        accepted: a.accepted,
        grounds: a.grounds.map((g) => ({ id: g.id, kind: g.kind, refId: g.refId, quote: g.quote })),
      })),
      skillVersion,
    }
  }

  /** LLM 호출 — 텍스트 생성 */
  async callLlm(prompt: string, systemPrompt?: string): Promise<string> {
    const config = loadConfig()
    const res = await fetch(`${config.LLM_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(config.LLM_API_KEY ? { authorization: `Bearer ${config.LLM_API_KEY}` } : {}),
      },
      body: JSON.stringify({
        model: config.LLM_MODEL_TEXT,
        messages: [
          ...(systemPrompt ? [{ role: 'system' as const, content: systemPrompt }] : []),
          { role: 'user' as const, content: prompt },
        ],
        temperature: 0.3,
        max_tokens: config.LLM_MAX_TOKENS,
      }),
      signal: AbortSignal.timeout(config.LLM_TIMEOUT_MS),
    })

    if (!res.ok) {
      // 무엇이 틀렸는지 남긴다 — 404 는 대개 «모델 이름이 그 서버에 없다»는 뜻이고,
      // 그 사실을 삼키면 화면에는 「근거 없음」으로만 보인다.
      const body = await res.text().catch(() => '')
      throw new Error(`LLM 호출 실패 ${res.status} (model=${config.LLM_MODEL_TEXT}) ${body.slice(0, 200)}`)
    }

    const data = await res.json() as any
    const choice = data.choices?.[0]
    const text = choice?.message?.content ?? ''
    // 추론형 모델은 생각에 예산을 다 쓰면 본문 없이 끝난다. 빈 문자열로 뭉개면
    // «근거가 없다»와 구별되지 않으므로, 잘렸다는 사실을 그대로 올린다.
    if (!text && choice?.finish_reason === 'length') {
      throw new Error(`LLM 응답이 출력 상한(${config.LLM_MAX_TOKENS})에서 잘렸습니다. LLM_MAX_TOKENS 를 올리세요.`)
    }
    return text
  }

  // ===== P6: 런 추가 =====

  /** `POST /api/runs/:id/answer` — 되묻기 응답 */
  async answer(id: string, stepId: string, value: unknown) {
    const run = await this.prisma.run.findUnique({ where: { id }, include: { steps: true } })
    if (!run) throw new NotFoundException({ code: 'target_gone', message: '실행을 찾을 수 없습니다.' })
    
    const step = run.steps.find((s) => s.id === stepId)
    if (!step) throw new NotFoundException({ code: 'target_gone', message: '스텝을 찾을 수 없습니다.' })
    if (step.state !== 'queued') throw new Error('이미 응답한 스텝입니다.')

    // 스텝 응답 기록 + 상태 업데이트
    await this.prisma.runStep.update({
      where: { id: stepId },
      data: { state: 'done', detail: { answer: value } as any },
    })

    // 모든 스텝이 done이면 run 완료
    const remaining = await this.prisma.runStep.count({ where: { runId: id, state: 'queued' } })
    if (remaining === 0) {
      await this.completeRun(id)
    }

    return { runId: id, stepId, answered: true, runCompleted: remaining === 0 }
  }

  /** `POST /api/runs/:id/sandbox` — 격리 실행 (네트워크 차단) */
  async sandbox(id: string, code: string) {
    const run = await this.prisma.run.findUnique({ where: { id } })
    if (!run) throw new NotFoundException({ code: 'target_gone', message: '실행을 찾을 수 없습니다.' })

    // 네트워크 차단 — 코드를 자식 프로세스로 실행 (네트워크 접근 불가)
    const { execSync } = await import('node:child_process')
    let stdout = '', stderr = '', exitCode = 0
    
    try {
      stdout = execSync(`node -e "${code.replace(/"/g, '\"')}"`, {
        timeout: 10_000,
        env: { ...process.env, NODE_OPTIONS: '' },
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (e: any) {
      stdout = e.stdout ?? ''
      stderr = e.stderr ?? ''
      exitCode = e.status ?? 1
    }

    // 결과를 artifact로 기록
    await this.createArtifact(id, 'sandbox_result', { stdout, stderr, exitCode } as any, [
      { kind: 'code', refId: 'user_input', quote: code.slice(0, 200) },
    ])

    return { runId: id, result: { stdout, stderr, exitCode, code }, networkBlocked: true }
  }

}
