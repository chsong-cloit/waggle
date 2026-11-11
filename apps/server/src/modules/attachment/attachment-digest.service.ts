import { Injectable, Logger, NotFoundException, type OnModuleInit } from '@nestjs/common'
import { PrismaService } from '../../prisma.service.js'
import { loadConfig } from '../../config.js'
import { AttachmentStoreService } from '../storage/attachment-store.service.js'
import { RunService } from '../llm/run.service.js'
import { SandboxClient } from '../sandbox/sandbox.client.js'
import { LlmKeyService } from '../llm/llm-key.service.js'
import { JobsService, type SweepContext } from '../jobs/jobs.service.js'
import { isRenderableImage, visionAvailable, type VisionImage } from '../llm/vision.js'
import { attachmentSection, canSeeDoc, docScopeWhere, type Section } from '../llm/grounding.js'
import { EXIT_NO_TEXT, EXTRACT_INPUT, extractScript, readExtractOutput } from './extract.js'
import {
  IMAGE_DIGEST_PROMPT,
  decodeText,
  digestKind,
  extractKindOf,
  expandLabel,
  expandRule,
  fileShape,
  parseExpandRequest,
  renderExpanded,
  textDigestPrompt,
} from './digest.js'

/**
 * 첨부 요약 — **올릴 때 한 번 읽고, 쓸 때 펼친다.**
 *
 * 무엇을 고치는 것인가
 * ────────────────────
 * 지금까지 첨부는 두 극단 중 하나였다.
 *  · 팀 문서 첨부 — AI 가 **아예 안 읽는다.** 화면에도 「AI 는 읽지 않습니다」라고 적혀 있었다.
 *    사람이 기획서 pdf 나 회의록 xlsx 를 붙여 놓고 「이거 보고 정리해 줘」라고 하면 아무 일도 없었다.
 *  · 문서 세션 데이터 파일 — **매 턴 앞 2000자를 통째로** 싣는다. png 를 올리면 깨진 글자
 *    2000자가 프롬프트에 들어갔다. csv 가 커도 앞 2000자뿐이라 모델은 늘 「모양」만 봤다.
 *
 * 둘 다 같은 잘못을 반대 방향으로 한 것이다: **첨부를 언제 읽을지 정하지 않았다.**
 *
 * 그래서 시점을 둘로 나눈다.
 *  ① **붙일 때** — 한 번 읽는다(그림은 보고, 글은 앞부분을 읽고) 요약을 파일 옆에 적어 둔다.
 *  ② **쓸 때** — 맥락에는 그 요약만 실린다. 모델이 「요약만으로는 모르겠다」고 말하면
 *     그때 원문을 실어 한 번 더 부른다(`parseExpandRequest`).
 *
 * 이 순서가 지키는 것: 첨부가 열 개여도 맥락은 열 줄이고, 원문을 본 턴은 **본 사실이 기록**된다.
 *
 * ## ① 은 worker 에서 돈다
 *
 * 붙일 때 읽기는 잡 큐(`attachment.digest`)에 넣고 worker 가 하나씩 읽는다(A-2). api 가 다시 떠도
 * 줄은 DB 에 남고, 「읽는 중」으로 남은 것은 복구가 다시 넣는다(`recover`). 사람이 누르는
 * «다시 읽기» 는 결과를 기다리는 요청이라 api 에서 바로 읽는다.
 */
/** 파일이 문서 본문이 될 때 꺼내는 글의 양 — 격리 실행기의 출력 상한(64KB)이 정한 천장이다(`extract`). */
const DOC_EXTRACT_CHARS = 15_000

@Injectable()
export class AttachmentDigestService implements OnModuleInit {
  private readonly logger = new Logger(AttachmentDigestService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly store: AttachmentStoreService,
    private readonly runs: RunService,
    private readonly keys: LlmKeyService,
    private readonly sandbox: SandboxClient,
    private readonly jobs: JobsService,
  ) {}

  onModuleInit(): void {
    this.jobs.handle('attachment.digest', async ({ attachmentId, userId }) => {
      try {
        await this.digest(attachmentId, userId, { reuse: true })
      } catch (err) {
        // 읽기 전에 지워진 첨부는 할 일이 없다 — 다시 돌려 봐야 같은 답이다.
        if (err instanceof NotFoundException) return
        throw err
      }
    })
    this.jobs.sweep('attachment.digest', (ctx) => this.recover(ctx))
  }

  /**
   * 글 뽑기는 **한 번에 하나씩** 줄을 세운다.
   *
   * 격리 실행기는 **같이 쓰는 자리**다 — 사람이 «격리 실행»을 누르는 길과 같은 컨테이너를
   * 쓴다. 첨부 열 개를 한꺼번에 올리면 열 개가 동시에 파이썬을 띄우고, 그 순간 그 컨테이너는
   * 남의 실행도 받지 못한다. 실제로 넷만 겹쳐도 서로의 스레드를 빼앗아 전부 빈손으로
   * 끝났다(`CHILD_ENV` 로 고쳤지만, 몰아치지 않는 쪽이 옳다).
   *
   * 요약은 뒤에서 도는 일이라 조금 늦어도 된다. **급한 것은 올리기 응답이지 요약이 아니다.**
   *
   * 이 줄은 **프로세스 안의 것**이다. 붙일 때 읽기는 큐가 이미 하나씩 넘겨주고(`concurrency: 1`),
   * 여기서는 같은 프로세스 안의 다른 길(worker 의 문서 세션 펼치기, api 의 «다시 읽기»)과 겹치지 않게 한다.
   */
  private extracting: Promise<unknown> = Promise.resolve()

  private queueExtract<T>(job: () => Promise<T>): Promise<T> {
    const next = this.extracting.then(job, job)
    // 앞 사람의 실패가 뒷사람을 막지 않게 — 줄 자체는 항상 이어진다.
    this.extracting = next.catch(() => undefined)
    return next
  }

  /** 목록 응답·요약 절이 함께 쓰는 선택 목록. `data` 는 절대 넣지 않는다 — 목록이 수 MB 가 된다. */
  private static readonly ROW = {
    id: true, filename: true, mimeType: true, bytes: true, sha256: true,
    summary: true, summaryState: true, summaryBy: true, summarizedAt: true, createdAt: true,
  } as const

  /* ── ① 붙일 때 ─────────────────────────────────────────── */

  /**
   * 요약을 **기다리지 않고** 띄운다 — 잡 큐에 넣고 돌아간다(읽는 것은 worker).
   *
   * 올리기 응답을 모델 호출만큼 붙잡아 두면 10MB 짜리를 붙인 사람은 화면이 멈춘 줄 안다.
   * 상태를 `pending` 으로 두고 먼저 돌려주면, 화면은 「읽는 중」을 보여 주고 사람은 계속
   * 일한다. 실패해도 첨부는 남는다 — **요약이 첨부의 전제가 아니다**(NFR-4).
   *
   * 키가 첨부 id 라 같은 첨부가 두 번 줄에 서지 않는다. 넣지 못했으면 행은 `pending` 으로 남고,
   * 복구가 1분 안에 다시 넣는다.
   */
  schedule(attachmentId: string, userId: string): void {
    this.jobs.post('attachment.digest', { attachmentId, userId }, { key: attachmentId })
  }

  /**
   * 복구 — 「읽는 중」인데 **아무도 읽고 있지 않은** 첨부를 다시 줄에 세운다.
   *
   * 예전에는 api 가 읽는 도중에 다시 뜨면 그 첨부는 영영 「읽는 중」이었다 — 화면은 그것을
   * 「읽고 있다」로 보여 주는데, 실제로는 아무도 안 읽었다. 몇 번을 넣어도 끝내지 못한 것은
   * 사유를 적고 사람에게 넘긴다(«다시 읽기»). 모델 키는 올린 사람 것이다 — 처음 붙일 때와 같다.
   */
  private async recover(ctx: SweepContext): Promise<void> {
    const rows = await this.prisma.attachment.findMany({
      where: { summaryState: 'pending' },
      orderBy: { createdAt: 'asc' },
      take: 200,
      select: { id: true, uploaderId: true },
    })
    if (rows.length === 0) return
    await ctx.pending(
      'attachment.digest',
      rows.map((r) => ({ key: r.id, data: { attachmentId: r.id, userId: r.uploaderId } })),
      async (id, reason) => {
        await this.prisma.attachment.updateMany({
          where: { id, summaryState: 'pending' },
          data: { summaryState: 'failed', summary: reason, summaryBy: null, summarizedAt: new Date() },
        })
      },
    )
  }

  /**
   * `POST /api/attachments/:id/digest` — **볼 수 있는 사람만** 다시 읽힌다.
   *
   * 예전에는 id 만 알면 누구든 눌렀다. 다시 읽기는 누른 사람의 모델 키로 남의 파일을 읽고,
   * 돌려주는 요약에 내용이 실린다 — 남의 문서 세션 데이터(A-10)와 남의 개인 문서 첨부가
   * 그 한 줄로 새어 나갔다. 붙은 자리마다 «보는 사람» 이 다르다:
   *  · 문서 세션 데이터 — 세션 주인만(세션은 개인 소유다)
   *  · 팀 문서 첨부 — 그 문서를 볼 수 있는 사람(`canSeeDoc`, 목록·상세와 같은 선)
   *  · 이슈 첨부 — 로그인한 사람(이슈는 팀이 함께 본다)
   *
   * 못 보는 것은 없는 것처럼 답한다(404) — 개인 문서 상세(`DocService.mine`)와 같은 이유다.
   */
  async redigest(attachmentId: string, userId: string) {
    const row = await this.prisma.attachment.findUnique({
      where: { id: attachmentId },
      select: { id: true, sessionId: true, docId: true },
    })
    if (!row || !(await this.canRead(row, userId))) {
      throw new NotFoundException({ code: 'target_gone', message: '첨부를 찾을 수 없습니다.' })
    }
    return this.digest(attachmentId, userId)
  }

  private async canRead(row: { sessionId: string | null; docId: string | null }, userId: string): Promise<boolean> {
    if (row.sessionId) {
      const session = await this.prisma.workSession.findUnique({ where: { id: row.sessionId }, select: { ownerId: true } })
      return session?.ownerId === userId
    }
    if (row.docId) {
      const doc = await this.prisma.doc.findUnique({ where: { id: row.docId }, select: { state: true, authorId: true } })
      return !!doc && canSeeDoc(doc, userId)
    }
    return true
  }

  /**
   * 첨부 한 건을 읽어 요약을 적는다. `POST /api/attachments/:id/digest` 도 이 길로 온다.
   *
   * `summary` 는 **요약일 수도 사유일 수도 있다** — 어느 쪽인지는 `summaryState` 가 말한다.
   * 사유를 빈 칸으로 두면 화면과 프롬프트가 「내용 없는 파일」로 읽는다.
   */
  async digest(attachmentId: string, userId: string, opts: { reuse?: boolean } = {}) {
    const row = await this.prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!row) throw new NotFoundException({ code: 'target_gone', message: '첨부를 찾을 수 없습니다.' })

    if (loadConfig().ATTACHMENT_DIGEST === 'off') {
      return this.mark(attachmentId, 'unsupported', '요약 기능이 꺼져 있습니다 (ATTACHMENT_DIGEST=off).', null)
    }

    /**
     * **같은 내용은 두 번 읽지 않는다.**
     *
     * 같은 스크린샷을 여러 이슈에 붙이는 일이 흔하다 — 파일은 해시가 같아 한 벌만
     * 저장되는데(`FileStoreService`), 요약만 첨부 수만큼 모델을 부르면 그 절약이 무색해진다.
     *
     * 「다시 읽기」로 들어온 것에는 물려주지 않는다(`reuse` 없음). 그때 사람이 원하는 것은
     * 「지금 모델로 다시 읽어 봐라」이고, 남의 옛 요약을 복사하는 것은 그 반대다.
     */
    if (opts.reuse && row.sha256) {
      /*
        물려받는 것은 **모델이 읽은 요약**뿐이다. 기계가 센 것만 적힌 요약(`plain` — 모델이 그때
        실패했다)을 물려주면, 지금은 모델이 멀쩡한데도 새 첨부가 「모델이 읽지 못해…」로 시작한다.
      */
      const twin = await this.prisma.attachment.findFirst({
        where: {
          sha256: row.sha256, summaryState: 'ready', id: { not: attachmentId },
          NOT: [{ summary: null }, { summaryBy: null }, { summaryBy: 'plain' }],
        },
        orderBy: { summarizedAt: 'desc' },
        select: { summary: true, summaryBy: true },
      })
      if (twin?.summary) return this.mark(attachmentId, 'ready', twin.summary, twin.summaryBy)
    }

    await this.mark(attachmentId, 'pending', null, null)

    try {
      const data = await this.store.read(row)
      if (!data) return await this.mark(attachmentId, 'failed', '내용이 보관되어 있지 않습니다.', null)

      const kind = digestKind(row.mimeType, row.filename)
      if (kind === 'image') return await this.digestImage(row, data, userId)
      if (kind === 'text') return await this.digestText(row, data, userId)
      if (kind === 'extract') return await this.digestExtract(row, data, userId)
      return await this.mark(attachmentId, 'unsupported', `${row.mimeType} — 글도 그림도 아니라 읽지 못합니다.`, null)
    } catch (err) {
      /**
       * **첨부를 실패시키지 않는다.** 요약이 없을 뿐이고, 사람은 «다시 읽기» 를 누를 수 있다.
       *
       * 여기서 잡지 않으면 상태가 `pending` 으로 굳는다 — 화면은 영영 「읽는 중」을 보여 주고,
       * 그건 「읽고 있다」는 거짓말이다.
       */
      const reason = String(err instanceof Error ? err.message : err).slice(0, 300)
      return this.mark(attachmentId, 'failed', reason, null).catch(async (markErr) => {
        /*
          **실패를 적는 것마저 실패하면** 상태가 `pending` 으로 굳는다 — 화면은 영영 「읽는 중」이다.
          행이 사라졌을 수도(읽는 사이 지웠다), 사유 글이 DB 에 안 들어갔을 수도 있다. 사유를 빼고
          상태만 한 번 더 적는다 — `updateMany` 는 행이 없어도 던지지 않는다.
        */
        this.logger.warn(`첨부 요약 실패를 적지 못했습니다(${attachmentId}): ${String(markErr)}`)
        await this.prisma.attachment
          .updateMany({ where: { id: attachmentId, summaryState: 'pending' }, data: { summaryState: 'failed', summarizedAt: new Date() } })
          .catch(() => undefined)
        throw err
      })
    }
  }

  /**
   * 그림을 **본다.**
   *
   * 못 보는 모델이면 «못 봤다»로 남긴다 — 글자만 보내서 그럴듯한 요약을 받아 두면
   * 그 요약은 지어낸 것이고, 나중에 그것을 근거로 답이 나간다.
   */
  private async digestImage(
    row: { id: string; filename: string; mimeType: string; sha256: string | null },
    data: Buffer,
    userId: string,
  ) {
    if (!isRenderableImage(row.mimeType)) {
      return this.mark(row.id, 'unsupported', `${row.mimeType} — 그림 형식이지만 모델이 그리지 못합니다(png · jpeg · webp · gif 만 읽습니다).`, null)
    }
    const apiKey = await this.keys.keyFor(userId)
    if (!(await visionAvailable(apiKey))) {
      return this.mark(row.id, 'unsupported', '이 모델은 그림을 읽지 못합니다.', null)
    }

    const image: VisionImage = {
      mimeType: row.mimeType, data, label: row.filename,
      sourceKind: 'attachment', sourceId: row.id, sourceSha: row.sha256,
    }
    const said = (await this.runs.callLlm(userId, IMAGE_DIGEST_PROMPT, undefined, [image])).trim()
    if (!said) return this.mark(row.id, 'failed', '모델이 빈 답을 돌려줬습니다.', null)
    return this.mark(row.id, 'ready', said.slice(0, 2_000), loadConfig().LLM_MODEL_TEXT)
  }

  /**
   * 글을 읽는다 — **기계가 센 것 + 모델이 읽은 것.**
   *
   * 모델이 실패해도 요약을 «없음» 으로 두지 않는다. 줄 수와 칸 이름은 모델 없이도 사실이고,
   * 그것만으로도 다음 턴이 「이 파일을 펼쳐야 하나」를 판단할 수 있다(끄는 대신 낮춘다).
   */
  private async digestText(
    row: { id: string; filename: string; bytes: number },
    data: Buffer,
    userId: string,
  ) {
    const text = decodeText(data)
    if (text === null) {
      return this.mark(row.id, 'unsupported', '글자로 읽히지 않습니다 (형식과 내용이 다릅니다).', null)
    }
    return this.summarize(row, fileShape(row.filename, text, row.bytes), text, userId)
  }

  /**
   * **파이썬이 열어야 글이 나오는 것** — pdf · xlsx · docx · pptx.
   *
   * 여는 일은 **격리 실행기**가 한다(`extract.ts` 의 설명). 첨부는 남이 준 파일이고,
   * 문서 파서는 취약점이 가장 많이 나온 자리다 — DB 연결과 세션 비밀을 들고 있는
   * API 프로세스 안에서 열 이유가 없다. 망이 끊긴 컨테이너가 이미 있다(A-15).
   *
   * 뽑아 온 글은 **다른 글 첨부와 똑같이** 요약한다 — 여기서 갈라 두면 「pdf 요약은 이런
   * 결, csv 요약은 저런 결」이 되고, 그 차이는 아무도 설명하지 못한다.
   */
  private async digestExtract(
    row: { id: string; filename: string; mimeType: string; bytes: number },
    data: Buffer,
    userId: string,
  ) {
    const got = await this.extract(row, data, loadConfig().ATTACHMENT_DIGEST_HEAD_CHARS)
    if (!got.ok) return this.mark(row.id, got.state, got.reason, null)
    return this.summarize(row, `${got.shape} · ${row.bytes.toLocaleString('en-US')}바이트 (파이썬이 뽑은 글)`, got.text, userId)
  }

  /**
   * 파일에서 **문서 본문이 될 글**을 꺼낸다 — «파일이 곧 문서» 인 자리(`DocService`)가 쓴다.
   *
   * 글 파일은 통째로, 파이썬이 열어야 하는 것(pdf · docx · pptx · xlsx)은 격리 실행기가 꺼낸 만큼.
   * 격리 실행기의 출력 상한 때문에 긴 파일은 앞부분만 온다 — 그때는 `partial` 로 말한다(조용히 자르지 않는다).
   * 그림 · 못 읽는 형식 · 글자가 없는 스캔본 · 실행기에 못 닿은 때는 `null` — 본문 없이 파일만 문서가 된다.
   */
  async readText(file: { filename: string; mimeType: string }, data: Buffer): Promise<{ text: string; partial: boolean } | null> {
    const kind = digestKind(file.mimeType, file.filename)
    if (kind === 'text') {
      const text = decodeText(data)
      return text === null ? null : { text, partial: false }
    }
    if (kind !== 'extract') return null
    const got = await this.extract(file, data, DOC_EXTRACT_CHARS)
    if (!got.ok) return null
    return { text: got.text, partial: got.text.length >= DOC_EXTRACT_CHARS * 0.95 }
  }

  /**
   * 「기계가 센 것 + 모델이 읽은 것」으로 요약을 만든다 — 글 첨부와 뽑은 글이 **같은 길**을 탄다.
   *
   * 모델이 실패해도 요약을 «없음» 으로 두지 않는다. 줄 수·칸 이름·쪽수는 모델 없이도
   * 사실이고, 그것만으로도 다음 턴이 「이 파일을 펼쳐야 하나」를 판단할 수 있다
   * (끄는 대신 낮춘다).
   */
  private async summarize(
    row: { id: string; filename: string },
    shape: string,
    text: string,
    userId: string,
  ) {
    const head = loadConfig().ATTACHMENT_DIGEST_HEAD_CHARS
    const truncated = text.length > head

    let said = ''
    try {
      said = (await this.runs.callLlm(userId, textDigestPrompt(row.filename, shape, text.slice(0, head), truncated))).trim()
    } catch (err) {
      this.logger.warn(`글 첨부 요약에서 모델 호출 실패(${row.id}): ${String(err)}`)
    }

    if (!said) {
      return this.mark(row.id, 'ready', `${shape}\n(모델이 읽지 못해 기계가 센 것만 적었습니다.)`, 'plain')
    }
    return this.mark(row.id, 'ready', `${shape}\n${said}`.slice(0, 2_000), loadConfig().LLM_MODEL_TEXT)
  }

  /**
   * 격리 실행기에서 글을 뽑아 온다.
   *
   * 실패를 **두 갈래로 가른다.** 「열었는데 글자가 없다」(스캔한 그림으로 만든 pdf)는
   * 다시 눌러도 같은 결과라 `unsupported` 이고, 실행기에 못 닿거나 시간이 모자란 것은
   * 나중에 되면 되는 일이라 `failed` 다 — 사람이 «다시 읽기» 를 누를지 말지가 갈린다.
   */
  private async extract(
    row: { filename: string; mimeType: string },
    data: Buffer,
    limit: number,
  ): Promise<{ ok: true; shape: string; text: string } | { ok: false; state: string; reason: string }> {
    const kind = extractKindOf(row.filename, row.mimeType)
    if (!kind) return { ok: false, state: 'unsupported', reason: `${row.mimeType} — 글을 뽑을 수 있는 형식이 아닙니다.` }

    /**
     * 뽑는 양을 **실행기의 출력 상한**(64KB)에 맞춰 조인다.
     *
     * 스크립트는 글자로 세고 실행기는 바이트로 끊는다. 한글은 한 자가 3바이트라
     * 2만 자면 상한을 넘고, 넘으면 실행기가 끝에 「… 잘림」을 붙인다 — 그 문장이
     * 파일 내용인 줄 알고 요약에 들어간다.
     */
    const safe = Math.min(limit, 15_000)

    let result
    try {
      result = await this.queueExtract(() => this.sandbox.execute(extractScript(kind, safe), [
        // 이름은 우리가 정한다 — 남이 지은 이름이 스크립트 안에 들어가면 따옴표 하나로 코드가 된다.
        { name: EXTRACT_INPUT, contentBase64: data.toString('base64') },
      ]))
    } catch (err) {
      return { ok: false, state: 'failed', reason: `격리 실행기에 연결할 수 없어 글을 뽑지 못했습니다. ${String(err instanceof Error ? err.message : err)}`.slice(0, 300) }
    }

    if (result.timedOut) {
      return { ok: false, state: 'failed', reason: '시간 상한 안에 다 읽지 못했습니다 — 파일이 너무 큽니다.' }
    }
    if (result.exitCode === EXIT_NO_TEXT) {
      return { ok: false, state: 'unsupported', reason: '열기는 했지만 글자가 없습니다 — 스캔한 그림일 수 있습니다.' }
    }
    if (result.exitCode !== 0) {
      return { ok: false, state: 'failed', reason: `글을 뽑다 실패했습니다: ${result.stderr.trim().split('\n').pop() ?? ''}`.slice(0, 300) }
    }

    /**
     * **나감값 0 에 빈 출력은 «성공» 이 아니다.**
     *
     * 실제로 겪었다: 첨부 넷을 한꺼번에 올리자 파이썬이 뜨다가 스레드를 못 만들고
     * (`pthread_create failed`) **나감값 0 에 빈 출력**으로 끝났다. 그걸 그대로 읽어
     * 넷 다 「글자가 없습니다」로 적혔다 — 파일에는 글이 멀쩡히 있었는데.
     *
     * 사람에게 하는 말이 틀린 것이 더 나쁘다. 「글자가 없다」는 **스캔본**을 뜻하고,
     * 사람은 그 말을 믿고 파일을 다시 만든다. 무슨 일이 있었는지 모르면 모른다고 적는다.
     */
    if (!result.stdout.trim()) {
      const why = result.stderr.trim().split('\n').filter(Boolean).pop()
      return why
        ? { ok: false, state: 'failed', reason: `글을 뽑다 실패했습니다: ${why}`.slice(0, 300) }
        : { ok: false, state: 'unsupported', reason: '열기는 했지만 글자가 없습니다.' }
    }

    const { shape, text } = readExtractOutput(result.stdout)
    if (!text) return { ok: false, state: 'unsupported', reason: '열기는 했지만 글자가 없습니다.' }
    return { ok: true, shape, text }
  }

  private async mark(id: string, state: string, summary: string | null, by: string | null) {
    return this.prisma.attachment.update({
      where: { id },
      data: {
        summaryState: state,
        // NUL 은 Postgres 글 칸에 못 들어간다 — 뽑아 온 글·모델 답에 섞여 오면 적기가 통째로 실패한다.
        summary: summary === null ? null : summary.replace(/\u0000/g, ''),
        summaryBy: by,
        summarizedAt: state === 'pending' ? null : new Date(),
      },
      select: AttachmentDigestService.ROW,
    })
  }

  /* ── ② 쓸 때 ───────────────────────────────────────────── */

  /**
   * 어느 첨부를 볼 것인가.
   *
   * 여러 갈래를 **한 번에** 받는 이유: 문서 세션 한 턴은 「이 세션에 올린 데이터 + 이
   * 에픽이 읽는 문서들의 첨부」를 같이 본다. 부르는 쪽이 두 번 부르면 번호(`A1`)가
   * 두 벌 생기고, 모델이 어느 쪽 A1 을 말하는지 알 수 없게 된다.
   */
  private async whereOf(scope: DigestScope) {
    const or: Array<Record<string, unknown>> = []
    if (scope.issueId) or.push({ issueId: scope.issueId })
    if (scope.sessionId) or.push({ sessionId: scope.sessionId })
    if (scope.docId) or.push({ docId: scope.docId })
    if (scope.epicId !== undefined) {
      // 문서의 범위는 맥락 선별(`selectDocContext`)과 **같은 조건**을 쓴다 — 문서는 실리는데 그
      // 문서의 첨부는 안 실리는 일이 없게.
      const docs = await this.prisma.doc.findMany({ where: docScopeWhere(scope.epicId) as never, select: { id: true } })
      if (docs.length > 0) or.push({ docId: { in: docs.map((d) => d.id) } })
    }
    return or.length > 0 ? { OR: or } : null
  }

  /**
   * 맥락에 실을 첨부 목록.
   *
   * 최신 것부터 센다 — 오래된 것부터 담으면 사람이 방금 붙인 파일이 상한에 밀려 빠진다.
   * 담은 뒤에는 **붙인 순서로 되돌린다**: `A1` 이 제일 처음 붙인 것이어야 사람이 화면의
   * 목록과 대조할 수 있다.
   */
  async listFor(scope: DigestScope, limit: number): Promise<DigestRow[]> {
    const where = await this.whereOf(scope)
    if (!where) return []
    const rows = await this.prisma.attachment.findMany({
      where: where as never,
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: AttachmentDigestService.ROW,
    })
    return rows.reverse().map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), summarizedAt: r.summarizedAt?.toISOString() ?? null }))
  }

  /**
   * **펼칠 수 있는** 첨부 목록 — 근거 절 + 지목 이름 + 규칙.
   *
   * 목록을 근거 목록과 따로 두지 않는다. 따로 두면 같은 요약이 프롬프트에 두 번 실리고
   * (한 번은 «근거», 한 번은 «첨부 목록»), 모델은 그 둘을 다른 자료로 읽는다.
   * 절 안에 `A1` 이라는 이름을 박아 두면 목록이 곧 근거다.
   *
   * 돌려주는 `rows` 의 자리 번호가 곧 `A1·A2…` 다 — 펼치기 요청을 해석할 때 이 배열을
   * 그대로 쓴다. 번호를 두 곳에서 따로 매기면 모델이 가리킨 파일과 우리가 펼치는 파일이
   * 어긋나고, 그 어긋남은 아무 데도 티가 나지 않는다.
   */
  async catalogFor(scope: DigestScope, limit: number): Promise<Catalog> {
    const rows = await this.listFor(scope, limit)
    if (rows.length === 0) return { rows, sections: [], rule: '' }
    const max = loadConfig().ATTACHMENT_EXPAND_MAX
    return {
      rows,
      sections: rows.map((r, i) => attachmentSection({ ...r, label: expandLabel(i) })),
      // 상한이 0 이면 펼치기를 받지 않는다 — 규칙을 실으면 모델은 답 대신 「펼치기: A1」을 쓴다.
      rule: max > 0 ? expandRule(max) : '',
    }
  }

  /**
   * 같은 첨부들을 **근거 절**로.
   *
   * 요약을 읽고 답했으면 그 요약이 근거 목록에 있어야 한다 — 없으면 나중에 「무엇을 읽고
   * 이렇게 판단했나」를 되짚을 때 첨부가 통째로 사라진다(A-12).
   */
  async sectionsFor(scope: DigestScope, limit: number, opts: { skipImages?: boolean } = {}): Promise<Section[]> {
    const rows = await this.listFor(scope, limit)
    return rows
      .filter((r) => !(opts.skipImages && digestKind(r.mimeType, r.filename) === 'image'))
      .map((r) => attachmentSection(r))
  }

  /** 모델이 «펼쳐 달라» 고 했는가. 첫 줄만 본다 — 규칙은 `digest.ts` 한 곳에 있다. */
  picksFrom(reply: string, rows: DigestRow[]): number[] {
    return parseExpandRequest(reply, rows.length, loadConfig().ATTACHMENT_EXPAND_MAX)
  }

  /**
   * 지목된 첨부의 **원문**을 싣는다.
   *
   * 그림은 그림으로, 글은 글로 간다. 못 읽는 것은 «못 읽었다»로 남긴다 — 펼쳐 달라고 해
   * 놓고 아무것도 안 실으면 모델은 원문을 봤다고 믿고 답한다.
   */
  async expand(rows: DigestRow[], picks: number[]): Promise<Expanded> {
    const images: VisionImage[] = []
    const texts: Array<{ label: string; filename: string; text: string }> = []
    // 펼친 글이 나눠 가질 자리. 뽑아 오는 양도 여기에 맞춘다 — 뽑아 놓고 버리지 않게.
    const budget = Math.ceil(loadConfig().ATTACHMENT_EXPAND_CHARS / Math.max(1, picks.length))
    const used: DigestRow[] = []
    const missed: string[] = []

    for (const i of picks) {
      const row = rows[i]
      if (!row) continue
      const content = await this.store.readById(row.id)
      if (!content) { missed.push(`${row.filename}(내용 없음)`); continue }

      const kind = digestKind(row.mimeType, row.filename)
      if (kind === 'image') {
        if (!isRenderableImage(row.mimeType)) { missed.push(`${row.filename}(형식)`); continue }
        images.push({
          mimeType: content.mimeType, data: content.data, label: row.filename,
          sourceKind: 'attachment', sourceId: row.id, sourceSha: row.sha256,
        })
        used.push(row)
        continue
      }

      /**
       * pdf·xlsx·docx·pptx 는 **펼칠 때 다시 뽑는다.**
       *
       * 요약을 만들 때 뽑은 글을 들고 있지 않기 때문이다 — 첨부마다 원문 사본을 하나 더
       * 쌓으면 「첨부를 DB 밖으로」(T6)로 줄인 용량이 도로 는다. 다시 뽑는 값은 격리
       * 실행 한 번이고, 펼치기는 모델이 정말 필요하다고 말한 턴에만 일어난다.
       */
      if (kind === 'extract') {
        const got = await this.extract(row, content.data, budget)
        if (!got.ok) { missed.push(`${row.filename}(글을 뽑지 못함)`); continue }
        texts.push({ label: expandLabel(i), filename: row.filename, text: `${got.shape}\n${got.text}` })
        used.push(row)
        continue
      }

      const text = kind === 'text' ? decodeText(content.data) : null
      if (text === null) { missed.push(`${row.filename}(글자로 읽히지 않음)`); continue }
      texts.push({ label: expandLabel(i), filename: row.filename, text })
      used.push(row)
    }

    const note = [
      used.length > 0 ? `첨부 ${used.length}건을 펼쳐 읽었습니다 — ${used.map((u) => u.filename).join(' · ')}.` : '',
      missed.length > 0 ? `펼치지 못한 것: ${missed.join(' · ')}.` : '',
    ].filter(Boolean).join(' ')

    return {
      images,
      text: renderExpanded(texts, loadConfig().ATTACHMENT_EXPAND_CHARS),
      used,
      note,
      /** 펼친 첨부의 근거 절 — 본문이 「원문도 실렸다」로 바뀐다. 자리 이름은 그대로 둔다. */
      sections: used.map((r) => attachmentSection({ ...r, expanded: true, label: expandLabel(rows.indexOf(r)) })),
    }
  }
}

/**
 * 어느 첨부를 볼 것인가. 필요한 갈래만 채워 넣는다 — 여러 개를 함께 주면 합쳐서 본다.
 *
 * `epicId` 는 «그 에픽이 읽는 문서들의 첨부» 다. `null` 을 주면 공통 팀 문서만 본다
 * (`docScopeWhere` 와 같은 뜻). 아예 안 주면 문서 첨부를 보지 않는다.
 */
export interface DigestScope {
  issueId?: string
  sessionId?: string
  docId?: string
  epicId?: string | null
}

/** 목록·요약 절이 함께 쓰는 한 행. 내용(`data`)은 들어 있지 않다. */
export interface DigestRow {
  id: string
  filename: string
  mimeType: string
  bytes: number
  sha256: string | null
  summary: string | null
  summaryState: string | null
  summaryBy: string | null
  summarizedAt: string | null
  createdAt: string
}

/** 맥락에 실을 첨부 목록 — 절(곧 근거) · 지목할 이름이 박힌 채 · 펼치기 규칙. */
export interface Catalog {
  rows: DigestRow[]
  sections: Section[]
  /** 첨부가 없으면 빈 문자열이다 — 없는 목록에 「펼치려면…」을 붙이지 않는다. */
  rule: string
}

/** 펼친 결과 — 모델에 실을 것과 사람에게 말할 것. */
export interface Expanded {
  images: VisionImage[]
  text: string
  used: DigestRow[]
  note: string
  sections: Section[]
}
