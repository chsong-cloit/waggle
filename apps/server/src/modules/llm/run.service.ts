import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { monotonicFactory, ulid } from 'ulid'
import { createHash } from 'node:crypto'
import { PrismaService } from '../../prisma.service.js'
import { loadConfig } from '../../config.js'
import { LlmKeyService } from './llm-key.service.js'
import { AttachmentStoreService } from '../storage/attachment-store.service.js'
import { FileStoreService } from '../storage/file-store.service.js'
import { SandboxClient } from '../sandbox/sandbox.client.js'
import { AuditService } from '../safety/audit.service.js'
import { isRenderableImage, toContentParts, visionAvailable, type VisionImage } from './vision.js'
import { canActOnRun, canSeeRun, isPersonalRun } from './run-access.js'
import { readStream } from './stream.js'
import { reasoningParam } from './reasoning.js'

/**
 * 아직 끝나지 않은 실행 상태. 끝내는 쓰기(`completeRun`·`failRun`)는 **이 상태에서만** 먹는다.
 *
 * 예전에는 `where: { id }` 만 보고 덮어썼다. 그래서 사람이 «멈춤»을 눌러 `failed(cancelled)` 가
 * 된 실행을, 뒤늦게 끝난 모델 호출이 `done` 으로 되돌려 놓았다 — 기록이 «취소했다»를 잃는다.
 */
const OPEN_RUN_STATES = ['queued', 'running', 'awaiting']

/** 아직 답을 기다리는 단계 상태 — 되묻기(`ask`)는 `running` 으로 선다(화면 `AskStep` 이 그것을 본다). */
const OPEN_STEP_STATES = ['queued', 'running']

/** 실행 행을 쓰는 자리 — 바깥 트랜잭션 안에서 만들 때도 같은 함수를 쓴다. */
type RunWriter = Pick<PrismaService, 'run'>

/** 같은 실행에 단계를 동시에 적으면 `(runId, seq)` 가 겹친다 — 몇 번까지 다시 셀지. */
const STEP_SEQ_RETRIES = 3

/**
 * 산출물·근거 id — **같은 밀리초 안에서도 만든 순서대로 커진다.**
 *
 * 실행 상세는 산출물을 «만든 시각, 같으면 id» 로, 근거를 id 로 줄 세운다(`getRun`). 근거는 한
 * 산출물의 것이 한 번에(같은 밀리초에) 만들어지고, 보통 `ulid()` 는 같은 밀리초 안의 순서를
 * 지키지 않는다 — 그러면 id 순서는 만든 순서가 아니게 된다. 단조 생성기는 그 순서를 지킨다.
 */
const orderedId = monotonicFactory()

/**
 * AI 실행 렀 — Run → RunStep → Artifact + Provenance(근거 필수).
 *
 * A-14: 근거 없는 AI 산출물은 저장 자체가 안 된다.
 * no_grounds 반환 — text:null, reason:"no_grounds"
 * AI 미연결 → 503 ai_unavailable
 */
@Injectable()
export class RunService {

  /**
   * `keys` 에 기본값이 있는 이유: 이 서비스는 DI 없이 `new RunService(prisma)` 로도
   * 쓰인다(work·skill 쪽 몇 군데). 기본값이 없으면 그 자리들이 조용히 undefined 를
   * 들고 다니다 호출 순간에 터진다.
   */
  constructor(
    private readonly prisma: PrismaService,
    private readonly keys: LlmKeyService = new LlmKeyService(prisma),
    private readonly attachments: AttachmentStoreService = new AttachmentStoreService(prisma, new FileStoreService()),
    private readonly sandboxes: SandboxClient = new SandboxClient(),
    /** 사람이 누른 격리 실행은 돌리기 **전에** 기록한다(A-7) — 적지 못하면 돌리지 않는다. */
    private readonly audit: AuditService = new AuditService(prisma),
  ) {}

  /**
   * AI 연결 확인.
   *
   * 여기만 **서버 공용 키**(`LLM_API_KEY`)를 쓴다 — `/models` 는 토큰을 소비하지
   * 않으므로 제공 측 집계에 잡히지 않고, 사람이 정해지기 전(로그인 화면)에도
   * 물어야 하기 때문이다. 토큰을 쓰는 호출은 전부 `keys.keyFor(userId)` 를 탄다.
   */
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

  /**
   * Run 생성.
   *
   * `skillVersionId` — `/스킬` 로 풀린 실행이면 **그때 펼친 판**. 실행 이력의 «그때의 스킬»이
   * 이걸 읽는다. 아무도 안 적어서 그 칸은 늘 「스킬을 거치지 않은 실행입니다」였다.
   *
   * `db` — 턴과 실행을 한 트랜잭션으로 만들 때 그 트랜잭션을 넘긴다. 둘 사이에서 실패하면
   * 실행 없는 턴이 «도는 중»으로 영영 남는다.
   */
  async createRun(params: {
    kind: string
    originKind: string
    originId: string
    actorId: string
    input?: Record<string, unknown>
    skillVersionId?: string | null
  }, db: RunWriter = this.prisma): Promise<string> {
    const run = await db.run.create({
      data: {
        id: ulid(),
        kind: params.kind,
        originKind: params.originKind,
        originId: params.originId,
        actorId: params.actorId,
        skillVersionId: params.skillVersionId ?? null,
        state: 'running',
        input: (params.input ?? null) as any,
        startedAt: new Date(),
      },
    })
    return run.id
  }

  /**
   * Run 완료 — **아직 끝나지 않은 실행만.** 바꿨으면 `true`.
   *
   * 이미 끝난 실행(취소·실패)을 `done` 으로 덮지 않는다. 취소는 진행 중인 모델 호출을
   * 멈추지 못한다 — 그 호출이 나중에 돌아와 여기를 부른다.
   */
  async completeRun(runId: string): Promise<boolean> {
    const r = await this.prisma.run.updateMany({
      where: { id: runId, state: { in: OPEN_RUN_STATES } },
      data: { state: 'done', endedAt: new Date() },
    })
    return r.count > 0
  }

  /** Run 실패 — 완료와 같은 규칙. 먼저 적힌 끝(예: `cancelled`)이 이긴다. */
  async failRun(runId: string, reason: string): Promise<boolean> {
    const r = await this.prisma.run.updateMany({
      where: { id: runId, state: { in: OPEN_RUN_STATES } },
      data: { state: 'failed', terminalReason: reason, endedAt: new Date() },
    })
    return r.count > 0
  }

  /**
   * 이 사람에게 이 실행이 열리는가 — 열리면 주인 정보를, 아니면 `null`.
   *
   * - `see` — 실행 상세·근거·그때 것 보기. 팀장·관리자는 팀 일의 실행을 본다.
   * - `act` — 되묻기 답·격리 실행·«반영됨». 만든 사람과 그 세션의 주인뿐이다.
   *
   * 판정은 `run-access.ts` 한 벌이다. 여기는 판정에 필요한 것(세션 주인·역할)을 DB 에서
   * 모아 넘길 뿐이다. 역할은 **매 요청 DB 에서** 읽는다 — 내려간 팀장이 계속 보지 않게.
   */
  async runFor(runId: string, userId: string, need: 'see' | 'act') {
    const run = await this.prisma.run.findUnique({
      where: { id: runId },
      select: { id: true, actorId: true, originKind: true, originId: true },
    })
    if (!run) return null
    const sessionOwnerId = await this.sessionOwnerOf(run)
    if (canActOnRun(run, userId, sessionOwnerId)) return run
    if (need === 'act' || isPersonalRun(run)) return null
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } })
    return canSeeRun(run, { id: userId, role: user?.role }, sessionOwnerId) ? run : null
  }

  /** 세션 턴에서 난 실행이면 그 세션의 주인. 아니면 `null`. */
  private async sessionOwnerOf(run: { originKind: string; originId: string }): Promise<string | null> {
    if (run.originKind !== 'session_turn') return null
    const turn = await this.prisma.sessionTurn.findUnique({
      where: { id: run.originId },
      select: { session: { select: { ownerId: true } } },
    })
    return turn?.session.ownerId ?? null
  }

  /**
   * 실행에 **이미 끝난 한 줄**을 남긴다.
   *
   * 「돈 일」이 아니라 「정한 일」을 적는 자리다 — 이번 호출에 팀 문서를 무엇을 싣고
   * 무엇을 목록으로만 두고 무엇을 뺐는지. 그게 기록에 없으면 「왜 그 문서를 안 봤나」를
   * 아무도 답하지 못한다(A-9 — 조용히 자르지 않는다). 화면은 실행 단계 목록으로 보여 준다.
   */
  async recordStep(runId: string, label: string, detail?: unknown): Promise<void> {
    // 번호는 «지금까지 센 수 + 1» 이다. 같은 실행에 두 군데서 동시에 적으면 같은 번호를 집어
    // `(runId, seq)` 유일 제약에 걸린다 — 그때는 다시 센다. 기록을 잃는 것보다 한 번 더 세는 편이 싸다.
    for (let attempt = 1; ; attempt++) {
      const last = await this.prisma.runStep.findFirst({ where: { runId }, orderBy: { seq: 'desc' }, select: { seq: true } })
      const now = new Date()
      try {
        await this.prisma.runStep.create({
          data: {
            id: ulid(), runId, seq: (last?.seq ?? 0) + 1, kind: 'note', label, state: 'done',
            detail: (detail ?? null) as any, startedAt: now, endedAt: now,
          },
        })
        return
      } catch (e) {
        if ((e as { code?: string })?.code !== 'P2002' || attempt >= STEP_SEQ_RETRIES) throw e
      }
    }
  }

  /**
   * 글 모델의 **입력 자리** — 창 크기에서 답 몫(`LLM_MAX_TOKENS`)을 뺀 것.
   *
   * 제공 측은 «입력 + 답 몫» 이 창을 넘으면 요청을 통째로 거부한다(400). 그러니 맥락을
   * 채울 때 기준은 창 전체가 아니라 이 자리다. 창은 설정(`LLM_CONTEXT_TOKENS`)이 있으면
   * 그걸, 없으면 제공 측 `/models` 의 `max_model_len` 을, 그것도 없으면 보수적인 32k 를 쓴다.
   */
  async inputRoom(): Promise<number> {
    const config = loadConfig()
    return Math.max(0, (await textWindow()) - config.LLM_MAX_TOKENS)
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
      throw new Error(`근거 없는 산출물은 저장하지 않는다(A-12): kind=${kind}`)
    }

    const artifactId = orderedId()
    const rows = grounds.map((g) => ({
      id: orderedId(),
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
        /*
          **만든 순서로.** 순서를 정하지 않으면 DB 가 읽은 차례대로 오고, 그 차례는 빈자리에 따라
          바뀐다 — 문서 세션에서 나중에 누른 격리 실행 결과가 답 **위에** 서곤 했다. 시각이 같으면
          id 로 가른다(`createArtifact` 의 id 는 만든 순서대로 커진다). 근거도 같은 이유로 id 순.
        */
        artifacts: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: { grounds: { orderBy: { id: 'asc' } } },
        },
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
      steps: run.steps.map((s) => ({
        id: s.id, seq: s.seq, kind: s.kind, label: s.label, state: s.state, detail: s.detail,
        // 화면이 단계마다 걸린 시간을 적는다 — 「몇 분이나 물고 있나」에 답하는 자리다
        startedAt: s.startedAt.toISOString(),
        endedAt: s.endedAt?.toISOString() ?? null,
      })),
      artifacts: run.artifacts.map((a) => ({
        id: a.id,
        kind: a.kind,
        payload: a.payload,
        accepted: a.accepted,
        // 화면이 단계와 카드를 **일어난 순서대로** 섞어 그린다 — 카드만 따로 아래에 모으면 무엇 다음에 무엇을 했는지가 안 보인다
        createdAt: a.createdAt.toISOString(),
        grounds: a.grounds.map((g) => ({ id: g.id, kind: g.kind, refId: g.refId, quote: g.quote })),
      })),
      skillVersion,
    }
  }

  /**
   * 산출물을 «반영됨»으로 표시한다.
   *
   * 되짚기 화면은 산출물마다 «반영됨 / 반영 안 됨»을 적는다. 이 표시를 켜는 곳이
   * 코딩 세션에만 있어서, **후보로 이슈를 7건 만들어도 그 실행은 «반영 안 됨»** 이었다.
   * 사후에 「이 AI 초안을 진짜 썼나」를 물으면 기록이 아니라고 답하는 셈이다 —
   * 안 쓴 것과 쓴 것을 구분하지 못하면 되짚기는 있으나 마나다.
   *
   * 이미 켜진 것을 다시 켜도 문제없다(멱등).
   *
   * **주인만, 그 실행의 산출물만.** 예전에는 화면이 보낸 `runId`·`artifactId` 를 그대로 믿고
   * 204 를 돌려줬다 — 남의 실행에도 «반영됨»이 켜졌고, 짝이 안 맞아 아무것도 안 바뀌어도
   * 성공으로 보였다. 열리지 않거나 짝이 안 맞으면 `false`(라우트는 404).
   */
  async acceptArtifact(runId: string, artifactId: string, userId: string): Promise<boolean> {
    if (!(await this.runFor(runId, userId, 'act'))) return false
    const r = await this.prisma.artifact.updateMany({ where: { id: artifactId, runId }, data: { accepted: true } })
    return r.count > 0
  }

  /**
   * 같은 실행에서 그 종류의 산출물을 전부 «반영됨»으로. 후보 한 벌이 한 행인 경우에 쓴다.
   *
   * `actorId` 를 주면 **그 사람이 만든 실행일 때만** 켠다 — `runId` 가 화면에서 올 때 쓴다.
   */
  async acceptArtifactsOfKind(runId: string, kind: string, actorId?: string): Promise<void> {
    await this.prisma.artifact.updateMany({
      where: { runId, kind, ...(actorId ? { run: { actorId } } : {}) },
      data: { accepted: true },
    })
  }

  /**
   * LLM 호출 — 텍스트 생성.
   *
   * `userId` 가 **맨 앞의 필수 인자**인 이유: 제공 측이 키로 사용량을 재므로 «누구
   * 이름으로 부르는가»가 프롬프트만큼 중요하다. 뒤에 선택 인자로 달아 두면 빠뜨린
   * 자리가 조용히 공용 키로 나간다.
   *
   * 그림에 무슨 일이 있었는지까지 알아야 하면 `callLlmWithNote` 를 쓴다.
   */
  async callLlm(
    userId: string,
    prompt: string,
    systemPrompt?: string,
    /** 함께 볼 그림. **모델이 못 읽으면 조용히 빠진다** — 뺀 사실은 `callLlmWithNote` 가 돌려준다. */
    images?: VisionImage[],
  ): Promise<string> {
    return (await this.callLlmWithNote(userId, prompt, systemPrompt, images)).text
  }

  /**
   * LLM 호출 — 답과 함께 **그림에 무슨 일이 있었는지**(`visionNote`)를 돌려준다.
   *
   * 사람에게 말할 거리다. 그림을 붙였는데 모델이 못 봤으면 그 사실을 알아야 답을 어디까지
   * 믿을지 정할 수 있다 — 조용히 빼면 사람은 봤다고 믿는다.
   *
   * 예전에는 이것을 서비스의 필드(`lastVisionNote`)에 남겼다. 서비스는 하나뿐이라 두 사람의
   * 턴이 겹치면 **남의 턴 주석**이 내 답 아래 붙었다. 호출마다 돌려주면 섞일 자리가 없다.
   */
  async callLlmWithNote(
    userId: string,
    prompt: string,
    systemPrompt?: string,
    images?: VisionImage[],
  ): Promise<{ text: string; visionNote: string | null }> {
    const { res, note } = await this.textRequest(userId, prompt, systemPrompt, images ?? [], { stream: false })
    const data = await res.json() as any
    const choice = data.choices?.[0]
    return { text: textOrTruncated(choice?.message?.content ?? '', choice?.finish_reason), visionNote: note }
  }

  /**
   * LLM 호출 — `callLlmWithNote` 와 같은 답을 **조각으로 받으며**, 쓰이는 대로 `onText` 에 건넨다.
   *
   * 왜 따로 있나: 문서 세션 턴은 worker 에서 돈다. 한 번에 받으면 긴 답일수록 몇십 초 동안
   * 화면이 빈 칸이고, 사람은 멈춘 것과 쓰는 것을 구별할 수 없다. 조각을 받는 동안 부르는 쪽이
   * 지금까지의 글을 DB 에 적으면(`session_turn.draft`) api 가 그것을 내준다.
   *
   * - `onText` 는 **지금까지 쓰인 본문 전체**를 받는다(생각은 넘기지 않는다 — 답이 아니다).
   *   간격은 해석기(`readStream`)가 이미 줄인다. 더 줄이는 것은 부르는 쪽의 일이다.
   * - `signal` 을 주면 그것으로도 끊는다 — 사람이 «멈춤» 을 눌렀을 때 모델을 계속 돌리지 않게.
   *
   * 모델은 글 모델(`LLM_MODEL_TEXT`)이다 — 용도별 매핑은 설정값이다(A-3).
   */
  async streamLlmWithNote(
    userId: string,
    prompt: string,
    opts: {
      systemPrompt?: string
      images?: VisionImage[]
      onText?: (text: string) => void | Promise<void>
      signal?: AbortSignal
    } = {},
  ): Promise<{ text: string; visionNote: string | null }> {
    const { res, note } = await this.textRequest(userId, prompt, opts.systemPrompt, opts.images ?? [], {
      stream: true, signal: opts.signal,
    })
    const onText = opts.onText
    const data = await readStream(res, onText ? (p) => onText(p.content) : undefined)
    const choice = data.choices?.[0]
    return { text: textOrTruncated(choice?.message?.content ?? '', choice?.finish_reason), visionNote: note }
  }

  /**
   * 글 모델에 한 번 묻는다 — 동기·스트리밍 두 길이 **같은 요청**을 쓴다.
   *
   * 두 벌로 짜면 한쪽만 그림 처리·키·상한이 바뀌고, 그 차이는 «스트리밍으로 받은 답만 이상하다» 로
   * 나타난다. 실패(HTTP 오류)는 여기서 던진다 — 무엇이 틀렸는지 남긴다: 404 는 대개 «모델 이름이
   * 그 서버에 없다» 는 뜻이고, 그 사실을 삼키면 화면에는 「근거 없음」으로만 보인다.
   */
  private async textRequest(
    userId: string,
    prompt: string,
    systemPrompt: string | undefined,
    images: VisionImage[],
    how: { stream: boolean; signal?: AbortSignal },
  ): Promise<{ res: Response; note: string | null }> {
    const config = loadConfig()
    const apiKey = await this.keys.keyFor(userId)
    const { content, note } = await this.buildUserContent(prompt, images, apiKey)
    const timeout = AbortSignal.timeout(config.LLM_TIMEOUT_MS)
    const res = await fetch(`${config.LLM_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: config.LLM_MODEL_TEXT,
        messages: [
          ...(systemPrompt ? [{ role: 'system' as const, content: systemPrompt }] : []),
          { role: 'user' as const, content },
        ],
        temperature: 0.3,
        max_tokens: config.LLM_MAX_TOKENS,
        ...reasoningParam('text'),
        ...(how.stream ? { stream: true } : {}),
      }),
      signal: how.signal ? AbortSignal.any([timeout, how.signal]) : timeout,
    })

    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new Error(`LLM 호출 실패 ${res.status} (model=${config.LLM_MODEL_TEXT}) ${body.slice(0, 200)}`)
    }
    return { res, note }
  }

  /**
   * 사용자 메시지 본문을 만든다 — 글만이거나, 글 + 그림이거나. 그림에 무슨 일이 있었는지(`note`)도.
   *
   * 세 가지를 여기서 막는다.
   *  ① 모델이 못 읽는 형식(SVG·PDF)은 애초에 안 싣는다 — 「보냈는데 못 봤다」가 제일 나쁘다
   *  ② 모델이 이미지를 아예 못 받으면 글자만 보낸다 — 기능을 끄지 않고 낮춘다
   *  ③ 장수 상한을 넘으면 **조용히 자르지 않고** 자른 사실을 남긴다
   */
  private async buildUserContent(prompt: string, images: VisionImage[], apiKey: string): Promise<{ content: unknown; note: string | null }> {
    if (images.length === 0) return { content: prompt, note: null }

    const config = loadConfig()
    const usable = images.filter((i) => isRenderableImage(i.mimeType))
    const dropped = images.length - usable.length

    if (usable.length === 0) {
      return { content: prompt, note: `그림 ${images.length}장은 모델이 읽는 형식이 아니라 싣지 않았습니다.` }
    }

    if (!(await visionAvailable(apiKey))) {
      return { content: prompt, note: `이 모델은 그림을 읽지 못해 글자만 보냈습니다 (그림 ${usable.length}장).` }
    }

    const capped = usable.slice(0, config.LLM_VISION_MAX_IMAGES)
    const notes: string[] = []
    if (dropped > 0) notes.push(`${dropped}장은 형식이 맞지 않아 제외`)
    if (usable.length > capped.length) {
      notes.push(`상한 ${config.LLM_VISION_MAX_IMAGES}장을 넘어 ${usable.length - capped.length}장 제외`)
    }
    return {
      content: toContentParts(prompt, capped),
      note: notes.length > 0 ? `그림 ${capped.length}장을 실었습니다. ${notes.join(', ')}.` : null,
    }
  }

  // ===== P6: 런 추가 =====

  /**
   * `POST /api/runs/:id/answer` — 되묻기 응답.
   *
   * **되묻기 단계는 `running` 으로 선다** — 단계를 세우는 쪽(코딩 세션 `step()`)이 그렇게
   * 만들고, 화면(`AskStep`)도 `kind: 'ask'` + `running` 인 단계에만 답 칸을 그린다.
   * 예전에는 여기가 `queued` 만 받아서, 화면에 뜬 답 칸을 누르면 늘 「이미 응답한 스텝입니다」
   * (게다가 500)였다 — 답할 수 있는 되묻기가 하나도 없었다.
   *
   * ⚠ 지금 되묻기 단계를 **세운 채 기다리는** 실행은 없다(코딩 세션의 계획 승인 단계는 곧바로
   * 끝난다). 답을 받은 실행을 이어 돌리는 길도 없다 — 그래서 실행을 끝내는 것은 **답을 기다리던
   * 실행(`awaiting`)** 일 때뿐이다. 도는 중인 실행을 답 하나로 `done` 으로 만들면, 그 뒤에
   * 일어나는 실패가 기록에 남을 자리가 없다.
   */
  async answer(id: string, userId: string, stepId: string, value: unknown) {
    if (!(await this.runFor(id, userId, 'act'))) {
      throw new NotFoundException({ code: 'target_gone', message: '실행을 찾을 수 없습니다.' })
    }

    const step = await this.prisma.runStep.findFirst({ where: { id: stepId, runId: id } })
    if (!step || step.kind !== 'ask') throw new NotFoundException({ code: 'target_gone', message: '스텝을 찾을 수 없습니다.' })

    // 물은 것(질문·선택지)은 남기고 답을 더한다 — 실행 이력이 「무엇을 물어 무엇을 들었나」를 보여 준다.
    const asked = step.detail && typeof step.detail === 'object' && !Array.isArray(step.detail) ? step.detail : {}
    // 답은 한 번만 — 두 번 눌리면 뒤의 것이 앞의 답을 덮는다. 상태를 조건으로 건다.
    const moved = await this.prisma.runStep.updateMany({
      where: { id: stepId, state: { in: OPEN_STEP_STATES } },
      data: { state: 'done', endedAt: new Date(), detail: { ...asked, answer: value } as any },
    })
    if (moved.count === 0) throw new ConflictException({ code: 'conflict', message: '이미 응답한 스텝입니다.' })

    const remaining = await this.prisma.runStep.count({ where: { runId: id, state: { in: OPEN_STEP_STATES } } })
    const runCompleted = remaining === 0
      && (await this.prisma.run.updateMany({
        where: { id, state: 'awaiting' },
        data: { state: 'done', endedAt: new Date() },
      })).count > 0

    return { runId: id, stepId, answered: true, runCompleted }
  }

  /** `POST /api/runs/:id/sandbox` — 격리 실행 (네트워크 차단) */
  /**
   * `POST /api/runs/:id/sandbox` — 격리된 곳에서 코드를 돌린다.
   *
   * ⚠ **예전 구현은 API 컨테이너 안에서 `execSync('node -e "…"')` 를 했다.**
   * 주석에는 「네트워크 차단」이라 적혀 있었지만 사실이 아니었다 — API 컨테이너의
   * 자식 프로세스는 망도, 파일 시스템도, 환경변수(`DATABASE_URL`·`SESSION_SECRET`)도
   * 전부 볼 수 있었다. 게다가 인용 부호 처리(`code.replace(/"/g, '\"')`)는 아무것도
   * 바꾸지 않는 코드라(JS 에서 `'\"'` 는 그냥 `"`), 로그인한 사람이면 누구나
   * 셸 명령을 서버에서 돌릴 수 있었다.
   *
   * 격리는 **이 코드가 아니라 배포 형상**이 한다. 그래서 실제 격리 컨테이너로 보낸다:
   * `sandbox` 는 `internal: true` 망에만 붙어 나갈 경로가 구조적으로 없고,
   * 읽기 전용 루트·CPU·메모리·벽시계 상한·실행별 임시 디렉터리를 강제한다(A-15).
   */
  /**
   * 격리 실행에 실어 보낼 파일.
   *
   * 실행은 턴에 매달려 있고 턴은 세션에 매달려 있다 — 두 단계를 거슬러 올라가
   * 그 세션에 올라온 데이터를 찾는다. 세션이 아닌 실행(에픽 채우기 등)에는 없다.
   */
  private async sandboxFiles(originKind: string, originId: string): Promise<Array<{ name: string; contentBase64: string }>> {
    if (originKind !== 'session_turn') return []
    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: originId }, select: { sessionId: true } })
    if (!turn) return []
    const rows = await this.prisma.attachment.findMany({
      where: { sessionId: turn.sessionId },
      select: { filename: true, sha256: true, data: true },
      orderBy: { createdAt: 'asc' },
      take: 10,
    })

    /**
     * 내용은 **보관소**에서 읽는다 — DB 의 `data` 만 보면 안 된다.
     *
     * 첨부가 파일로 나간 뒤(T6)에도 여기는 `data` 만 읽고 있었다. 문서 세션이 파일을
     * 보관소에 넣기 시작하는 순간, 이 자리는 **조용히 빈 목록**을 보낸다 — 모델에게는
     * 「올린 파일은 현재 폴더에 있습니다」라고 말해 놓고 실제로는 안 넣는 것이고,
     * 사람 눈에는 «AI 가 코드를 잘못 썼다» 로 보인다. 예전에 같은 모양으로 한 번 겪었다.
     */
    const out: Array<{ name: string; contentBase64: string }> = []
    for (const row of rows) {
      const data = await this.attachments.read(row)
      if (!data) continue
      out.push({ name: row.filename, contentBase64: data.toString('base64') })
    }
    return out
  }

  /**
   * **그 실행의 주인만 돌린다.** 예전에는 실행 id 만 알면 누구나 눌렀다 — 남의 세션 실행에
   * 누르면 그 세션에 올라온 데이터 파일이 내 코드와 함께 실려 가고, 결과는 그 사람 실행에 붙었다.
   */
  async sandbox(id: string, userId: string, code: string) {
    const run = await this.runFor(id, userId, 'act')
    if (!run) throw new NotFoundException({ code: 'target_gone', message: '실행을 찾을 수 없습니다.' })

    /**
     * **이 실행이 속한 세션에 올라온 데이터 파일을 같이 보낸다.**
     *
     * 없었다. 모델에게는 「올린 파일은 현재 폴더에 같은 이름으로 있습니다」라고 말해
     * 놓고 실제로는 넣어 주지 않아서, 나온 코드가 `read_csv` 첫 줄에서 죽었다.
     * 사람 눈에는 «AI 가 코드를 잘못 썼다» 로 보인다 — 틀린 것은 우리 쪽이었다.
     */
    const files = await this.sandboxFiles(run.originKind, run.originId)

    /*
      **돌리기 전에 적는다**(A-7). 바깥 컨테이너에서 도는 일이라 트랜잭션으로 되돌릴 수 없다 —
      그래서 «누가 무엇을 돌리라고 했나» 를 먼저 남기고, 남기지 못했으면 돌리지 않는다.
      아래 `try` 밖에 둔다: 기록 실패가 «격리 실행기에 연결할 수 없음» 으로 바뀌어 보이면 안 된다.

      **코드 원문과 파일 이름은 싣지 않는다.** 실행은 대개 개인 세션의 것이고(A-10 — 남이 볼 길이
      없다), 감사 기록은 팀장 이상이 읽는다. 해시·길이·파일 수만 — 원문은 주인의 실행 산출물에 있고,
      같은 코드였는지는 해시로 가린다.
    */
    await this.audit.record({
      action: 'sandbox.requested', actorKind: 'human', actorId: userId,
      targetKind: 'run', targetId: id, runId: id,
      detail: {
        codeSha256: createHash('sha256').update(code).digest('hex'),
        codeChars: code.length,
        fileCount: files.length,
      },
    })

    // 실행기에 말을 거는 길은 **한 곳**이다(`SandboxClient`) — 첨부에서 글을 뽑는 쪽도
    // 같은 길을 쓴다. 주소·상한·실패 해석을 두 벌로 두면 한쪽만 고쳐진다.
    let result: { stdout: string; stderr: string; exitCode: number; artifacts?: unknown[] }
    try {
      result = await this.sandboxes.execute(code, files)
    } catch (e) {
      // **여기서 대신 돌리지 않는다.** 격리가 안 되면 실행도 안 된다 —
      // 「격리된 곳에서만 돈다」는 화면의 약속이고, 약속을 못 지키면 실행을 접는다.
      throw new ServiceUnavailableException({
        code: 'sandbox_unavailable',
        message: '격리 실행기에 연결할 수 없어 코드를 실행하지 않았습니다.',
        detail: String(e instanceof Error ? e.message : e),
      })
    }

    await this.createArtifact(
      id,
      'sandbox_result',
      { stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode, artifacts: result.artifacts } as any,
      [{ kind: 'code', refId: 'user_input', quote: code.slice(0, 200) }],
    )

    return { runId: id, result: { ...result, code }, networkBlocked: true }
  }

  /**
   * 실행이 만든 **그림 산출물**을 모델이 볼 수 있는 모양으로 꺼낸다.
   *
   * 왜 필요한가: 격리 실행은 표와 그래프를 png 로 돌려주고 화면은 그것을 그린다.
   * 그런데 **정작 그것을 만든 AI 는 자기 그래프를 못 봤다** — 축 라벨이 잘려도,
   * 범례가 겹쳐도 알 수 없었다. 다음 턴에 이 그림을 실어 주면 스스로 고칠 수 있다.
   */
  async runImages(runId: string, limit: number): Promise<VisionImage[]> {
    const artifacts = await this.prisma.artifact.findMany({
      where: { runId, kind: 'sandbox_result' },
      // 최근 것부터 — 실행 상세와 같은 기준(만든 시각, 같으면 id)을 거꾸로.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    })
    const out: VisionImage[] = []
    for (const artifact of artifacts) {
      const payload = artifact.payload as { artifacts?: Array<Record<string, unknown>> } | null
      for (const item of payload?.artifacts ?? []) {
        if (out.length >= limit) return out
        const preview = typeof item.preview === 'string' ? item.preview : ''
        const match = preview.match(/^data:(image\/[a-z+]+);base64,(.+)$/)
        if (!match) continue
        if (!isRenderableImage(match[1])) continue
        out.push({
          mimeType: match[1],
          data: Buffer.from(match[2], 'base64'),
          label: String(item.name ?? '그래프'),
          sourceKind: 'artifact',
          sourceId: artifact.id,
        })
      }
    }
    return out
  }
}

/**
 * 답 본문 — 비었는데 출력 상한에서 끝났으면 **잘렸다고 던진다.**
 *
 * 추론형 모델은 생각에 예산을 다 쓰면 본문 없이 끝난다. 빈 문자열로 뭉개면
 * «근거가 없다»와 구별되지 않으므로, 잘렸다는 사실을 그대로 올린다.
 */
function textOrTruncated(text: string, finishReason: string | null | undefined): string {
  if (!text && finishReason === 'length') {
    throw new Error(`LLM 응답이 출력 상한(${loadConfig().LLM_MAX_TOKENS})에서 잘렸습니다. LLM_MAX_TOKENS 를 올리세요.`)
  }
  return text
}

/** 창을 모를 때 쓰는 보수적 기본값 — 코딩 세션(`code-session/context.ts`)과 같은 값이다. */
const FALLBACK_TEXT_WINDOW = 32_000

/**
 * 글 모델의 창 크기 — 한 번 물어 프로세스 안에 둔다.
 *
 * 인스턴스가 아니라 모듈에 두는 이유: `RunService` 는 DI 없이 `new` 로도 만들어진다.
 * 인스턴스마다 두면 그 자리마다 `/models` 를 다시 묻는다. 창은 사람마다 다르지 않다.
 */
let cachedWindow: { model: string; tokens: number } | null = null
async function textWindow(): Promise<number> {
  const config = loadConfig()
  if (config.LLM_CONTEXT_TOKENS > 0) return config.LLM_CONTEXT_TOKENS
  if (cachedWindow?.model === config.LLM_MODEL_TEXT) return cachedWindow.tokens
  let tokens = FALLBACK_TEXT_WINDOW
  try {
    const res = await fetch(`${config.LLM_BASE_URL}/models`, {
      headers: config.LLM_API_KEY ? { authorization: `Bearer ${config.LLM_API_KEY}` } : {},
      signal: AbortSignal.timeout(5_000),
    })
    const data = (await res.json()) as { data?: Array<{ id: string; max_model_len?: number }> }
    const mine = data.data?.find((m) => m.id === config.LLM_MODEL_TEXT) ?? data.data?.[0]
    if (typeof mine?.max_model_len === 'number' && mine.max_model_len > 0) tokens = mine.max_model_len
  } catch {
    // 못 물었으면 보수적인 값으로 간다 — 크게 잡았다가 틀리면 요청이 통째로 거부된다
  }
  cachedWindow = { model: config.LLM_MODEL_TEXT, tokens }
  return tokens
}
