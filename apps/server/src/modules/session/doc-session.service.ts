import { Injectable, NotFoundException, ForbiddenException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { RunService } from '../llm/run.service.js'
import { expandSkillCommand } from '../skill/skill-command.js'
import { loadConfig } from '../../config.js'
import { SseService } from '../inbox/sse.service.js'
import { AttachmentStoreService } from '../storage/attachment-store.service.js'
import { AttachmentDigestService } from '../attachment/attachment-digest.service.js'
import { DIGEST_LIST_LIMIT } from '../attachment/digest.js'
import type { VisionImage } from '../llm/vision.js'
import {
  CITE_RULE,
  DOC_SUMMARY_KIND,
  dedupeSections,
  renderSections,
  toGrounds,
  userInstructionSection,
  type Section,
} from '../llm/grounding.js'
import {
  docBudget,
  docPicks,
  docsInScope,
  expandDocs,
  pinnedDocIds,
  selectDocContext,
  setPinnedDocs,
} from '../llm/doc-selector.js'
import { reportLabel } from '../llm/doc-context.js'

/** 앞 턴을 몇 개까지 기억하나. 전부 실으면 세션이 길어질수록 창이 먼저 찬다. */
const HISTORY_TURNS = 6
/** 앞 턴 답 하나를 몇 글자까지 싣나. */
const HISTORY_BUDGET = 800

/**
 * 문서 세션 서비스 — T-71~T-72(R-59).
 * 폴더 안 물음 · 격리 실행(코드 함께 표시) · 6순위와 같은 엔진.
 */
@Injectable()
export class DocSessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: RunService,
    private readonly sse: SseService,
    private readonly store: AttachmentStoreService,
    private readonly digests: AttachmentDigestService,
  ) {}

  async create(ownerId: string, body: { epicId: string; title?: string }) {
    const session = await this.prisma.workSession.create({
      data: { id: ulid(), kind: 'doc', ownerId, epicId: body.epicId, title: body.title || '문서 세션' },
    })
    return { id: session.id, title: session.title, kind: session.kind }
  }

  /**
   * `GET /api/doc-sessions` — 목록.
   *
   * **문서 세션만 돌려준다.** 기본값이 «전부»였던 탓에 이 목록에 코딩 세션이
   * 섞여 나왔다 — 로컬 폴더를 묻지 않는 화면에 폴더를 쓰는 세션이 뜬다.
   */
  async list(ownerId: string, kind?: string) {
    const where: any = { ownerId, kind: kind ?? 'doc' }
    const sessions = await this.prisma.workSession.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: { id: true, title: true, kind: true, closedAt: true, createdAt: true, _count: { select: { turns: true } } },
    })

    // 지금 도는 세션이 어느 것인지 목록이 말한다 — 하나씩 열어 보게 하지 않는다.
    // 세션마다 세지 않고 한 번에 모아 온다.
    if (sessions.length === 0) return []
    const running = await this.prisma.sessionTurn.findMany({
      where: { sessionId: { in: sessions.map((s) => s.id) }, state: 'running' },
      select: { sessionId: true },
      distinct: ['sessionId'],
    })
    const hot = new Set(running.map((r) => r.sessionId))
    return sessions.map((s) => ({ ...s, running: hot.has(s.id) }))
  }

  async get(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({
      where: { id },
      include: { turns: { orderBy: { seq: 'desc' }, take: 20 } },
    })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 접근할 수 있습니다.' })
    return session
  }

  /**
   * `POST /api/doc-sessions/:id/turns/:turnId/cancel` — **도는 턴을 멈춘다.**
   *
   * 없던 기능이다. 그래서 턴 하나가 죽으면 그 세션은 영원히 「도는 중」으로 남았고
   * (실제로 6일짜리가 있었다), 화면에서 빠져나올 길은 **세션을 통째로 닫는 것**뿐이었다.
   * 그때까지의 대화가 같이 사라진다.
   *
   * 코딩 세션은 이걸 이미 갖고 있다(`code-session.service.cancelTurn`). 같은 자리에
   * 같은 이름으로 둔다 — 두 세션의 «멈춤»이 다른 모양이면 사람이 둘을 따로 외워야 한다.
   */
  async cancelTurn(id: string, turnId: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '세션 소유자만 중단할 수 있습니다.' })

    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId } })
    if (!turn || turn.sessionId !== id) throw new NotFoundException({ code: 'target_gone', message: '턴을 찾을 수 없습니다.' })
    if (turn.state !== 'running') {
      throw new UnprocessableEntityException({ code: 'turn_not_running', message: '실행 중인 턴만 중단할 수 있습니다.' })
    }

    if (turn.runId) await this.runs.failRun(turn.runId, 'cancelled')

    return this.prisma.sessionTurn.update({
      where: { id: turnId }, data: { state: 'cancelled' }, select: { id: true, state: true },
    })
  }

  /** 한 파일의 상한 — 맥락에 싣는 것은 요약뿐이지만, 격리 실행은 전문을 읽는다. */
  private static readonly DATA_MAX_BYTES = 5 * 1024 * 1024

  /**
   * `POST /api/doc-sessions/:id/data` — **데이터 파일을 올린다** (F-08 ⑤).
   *
   * 격리 실행기도 실행 라우트도 이미 있었는데 **파일을 올릴 자리가 없어서** 「데이터
   * 올리고 정리해 줘」가 통째로 안 됐다. 비개발 직군이 이 제품을 쓰는 이유가 그건데.
   */
  async addData(id: string, userId: string, file: { filename: string; mimeType?: string; contentBase64: string }) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 올릴 수 있습니다.' })

    const data = Buffer.from(file.contentBase64 ?? '', 'base64')
    if (data.length === 0) throw new UnprocessableEntityException({ code: 'validation_failed', message: '빈 파일입니다.' })
    if (data.length > DocSessionService.DATA_MAX_BYTES) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '5MB 를 넘는 파일은 올릴 수 없습니다.' })
    }

    const row = await this.prisma.attachment.create({
      data: {
        id: ulid(), sessionId: id, uploaderId: userId,
        filename: file.filename, mimeType: file.mimeType ?? 'text/plain',
        // 내용은 파일 보관소로. 예전에는 여기만 DB 안에 바이트를 넣고 있었다 —
        // 「첨부를 DB 밖으로」(T6)가 이슈 첨부에만 적용돼 있었다.
        bytes: data.length, sha256: await this.store.put(data),
        summaryState: 'pending',
      },
      select: { id: true, filename: true, bytes: true, summary: true, summaryState: true, createdAt: true },
    })

    /**
     * **붙는 순간 한 번 읽는다** — 기다리지는 않는다.
     *
     * 예전에는 올린 파일을 **매 턴** `toString('utf8')` 해서 앞 2000자를 프롬프트에
     * 실었다. png 를 올리면 깨진 글자 2000자가 맥락에 들어갔고, csv 가 커도 모델은 늘
     * 앞 2000자만 봤다. 한 번 읽어 요약을 적어 두면 맥락에는 그 요약이 실리고,
     * 원문은 모델이 「필요하다」고 말한 턴에서만 실린다.
     */
    this.digests.schedule(row.id, userId)
    return row
  }

  /** `GET /api/doc-sessions/:id/data` — 올린 데이터 파일 목록. 요약을 함께 준다. */
  async listData(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session || session.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '소유자만 볼 수 있습니다.' })
    }
    return this.prisma.attachment.findMany({
      where: { sessionId: id },
      select: {
        id: true, filename: true, mimeType: true, bytes: true, createdAt: true,
        // 화면이 「AI 가 이 파일을 무엇으로 알고 있나」를 그대로 보여 준다 —
        // 요약이 틀렸으면 사람이 그 자리에서 다시 읽힐 수 있어야 한다.
        summary: true, summaryState: true, summaryBy: true,
      },
      orderBy: { createdAt: 'asc' },
    })
  }

  /**
   * `DELETE /api/doc-sessions/:id/data/:fileId` — 올린 것을 뺀다.
   *
   * 행만 지우면 **파일이 남는다.** 내용이 DB 안에 있던 시절에는 행을 지우는 것이 곧
   * 내용을 지우는 것이었는데, 보관소로 나간 뒤로는 아니다 — 지우는 판정은 한 곳에 있다.
   */
  async removeData(id: string, userId: string, fileId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session || session.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '소유자만 지울 수 있습니다.' })
    }
    const row = await this.prisma.attachment.findFirst({ where: { id: fileId, sessionId: id }, select: { sha256: true } })
    await this.prisma.attachment.deleteMany({ where: { id: fileId, sessionId: id } })
    if (row) await this.store.releaseIfUnused(row.sha256)
    return { id: fileId }
  }

  async createTurn(id: string, userId: string, input: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 입력할 수 있습니다.' })
    if (session.closedAt) throw new UnprocessableEntityException({ code: 'session_closed', message: '닫힌 세션입니다.' })

    // `/스킬이름 …` 이면 모델이 받을 말만 부풀린다. 화면에 남는 `input` 은 친 그대로다.
    const { prompt, skillId } = await expandSkillCommand(this.prisma, userId, input)

    const seq = (await this.prisma.sessionTurn.count({ where: { sessionId: id } })) + 1
    const turn = await this.prisma.sessionTurn.create({
      data: { id: ulid(), sessionId: id, seq, input },
    })

    const runId = await this.runs.createRun({
      kind: 'session_turn',
      originKind: 'session_turn',
      originId: turn.id,
      actorId: userId,
      input: { prompt, skillId, kind: 'doc' },
    })
    await this.prisma.sessionTurn.update({ where: { id: turn.id }, data: { runId } })

    /**
     * **턴을 실제로 돌린다.**
     *
     * 예전에는 여기까지가 전부였다 — 턴과 실행 행만 만들고 아무도 돌리지 않아서,
     * 문서 세션에 무엇을 입력하든 「도는 중」에서 영영 멈췄다. 화면은 4초마다 다시
     * 물었고 답은 오지 않았다.
     *
     * 코딩 세션과 같이 **기다리지 않고 띄운다** — 사람이 입력하자마자 화면이 돌아가고,
     * 결과는 스트림으로 따라온다.
     */
    void this.runTurn(turn.id, runId, id, userId, prompt).catch(() => undefined)

    return { turnId: turn.id, seq, runId }
  }

  /**
   * 한 턴을 끝까지 돈다 — 맥락을 싣고, 부르고, 산출물로 남긴다.
   *
   * 코딩 세션과 다른 점은 **도구가 없다는 것** 하나다. 여기서는 파일을 고치지 않고
   * 글을 만든다. 그래서 루프도 승인도 없고, 한 번 부르고 끝난다.
   */
  private async runTurn(turnId: string, runId: string, sessionId: string, userId: string, prompt: string): Promise<void> {
    try {
      const session = await this.prisma.workSession.findUnique({ where: { id: sessionId } })
      if (!session) throw new Error('세션이 사라졌습니다.')

      const history = await this.recentTurns(sessionId, turnId)

      /**
       * **팀 문서는 고른다** — 범위 안의 승인본을 전부 싣지 않는다(`doc-context.ts`).
       *
       * 고르는 기준 글은 이번 요청 + 바로 앞 요청 둘이다. 「그거 더 자세히」 같은 이어 묻기는
       * 그 말만으로는 무엇에 대한 것인지 알 수 없다.
       */
      const docs = await selectDocContext(this.prisma, {
        epicId: session.epicId,
        query: [prompt, ...(await this.recentInputs(sessionId, turnId))].join('\n'),
        pinned: await pinnedDocIds(this.prisma, sessionId),
        budgetTokens: docBudget(await this.runs.inputRoom()),
        expandable: true,
        expandMax: loadConfig().DOC_EXPAND_MAX,
      })
      await this.runs.recordStep(runId, reportLabel(docs.report), docs.report)
      const base = await this.buildSections(session.epicId, prompt, sessionId, docs.sections)

      /**
       * **자기가 만든 그래프를 본다.**
       *
       * 격리 실행은 표와 그래프를 png 로 돌려주고 화면은 그것을 그렸다. 그런데 정작
       * 그것을 만든 AI 는 자기 그래프를 못 봤다 — 축이 잘려도, 범례가 겹쳐도 몰랐다.
       * 앞 턴의 그림을 실어 주면 다음 턴에서 스스로 고칠 수 있다.
       */
      const images = await this.previousImages(sessionId, turnId)

      /**
       * 첨부 — **요약만 싣는다.**
       *
       * 이 세션에 올린 데이터 파일과, 이 줄기가 읽는 팀 문서에 붙은 첨부를 함께 본다.
       * 둘을 한 목록으로 세는 이유: 번호(`A1`)가 두 벌 생기면 모델이 가리킨 파일과
       * 우리가 펼치는 파일이 어긋난다.
       *
       * 원문은 여기 없다. 모델이 「요약만으로는 모르겠다」고 말하면 그때 싣는다(아래).
       */
      const catalog = await this.digests.catalogFor({ sessionId, epicId: session.epicId }, DIGEST_LIST_LIMIT)
      /** 격리 실행기에 실려 가는 것은 **이 세션에 올린 파일**뿐이다 — 문서 첨부는 가지 않는다. */
      const dataCount = await this.prisma.attachment.count({ where: { sessionId } })

      // 문서 목록 줄(`D1`…)은 **맨 뒤**다 — 본문이 실린 절과 첨부가 앞 번호를 받는다.
      let sections = [...base, ...catalog.sections, ...docs.catalog]
      const rule = [docs.rule, catalog.rule].filter(Boolean).join('\n\n')
      let answer = await this.runs.callLlm(
        userId,
        this.composePrompt({ history, sections, prompt, rule, expanded: '', dataCount, images: images.length }),
        undefined,
        images,
      )

      /**
       * **펼치기** — 요약만으로 모자랄 때만 원문을 싣고 한 번 더 부른다.
       *
       * 왜 두 번 부르나: 첨부를 늘 싣는 쪽은 맥락을 태우고, 안 싣는 쪽은 「파일은 있는데
       * AI 만 못 보는」 상태다. 둘 다 피하려면 **필요 여부를 모델이 말하게** 하는 수밖에
       * 없다. 그 말이 오는 턴에만 두 번째 호출이 붙는다 — 대부분의 턴은 한 번으로 끝난다.
       *
       * 두 번째 호출에는 펼치기 규칙을 주지 않는다. 다시 펼쳐 달라고 하면 끝나지 않는다.
       */
      let expandNote = ''
      let failReason = 'no_output'
      const picks = this.digests.picksFrom(answer, catalog.rows)
      const docWant = docPicks(answer, docs, loadConfig().DOC_EXPAND_MAX)
      if (picks.length > 0 || docWant.length > 0) {
        const opened = picks.length > 0
          ? await this.digests.expand(catalog.rows, picks)
          : { images: [], text: '', note: '', sections: [] as Section[] }
        // 펼친 첨부의 근거 절을 «원문도 봤다» 로 갈아 끼운다 — 절이 거짓말을 하지 않게.
        sections = sections.map((sec) => opened.sections.find((o) => o.snapshotId === sec.snapshotId) ?? sec)
        // 펼친 문서는 **본문 절**을 더한다. 목록 줄은 그대로 둔다 — 번호가 밀리면 모델이 헷갈린다.
        const docOpened = expandDocs(docs, docWant, loadConfig().DOC_EXPAND_CHARS)
        sections = [...sections, ...docOpened.sections]
        if (docOpened.sections.length > 0) {
          await this.runs.recordStep(runId, `팀 문서 펼침 — ${docOpened.note}`, { loaded: docs.report.loaded.filter((l) => l.reason === 'expand') })
        }
        const withOpened = [...images, ...opened.images]
        const nothing = !opened.text && docOpened.sections.length === 0
        answer = await this.runs.callLlm(
          userId,
          this.composePrompt({
            history, sections, prompt, rule: '',
            expanded: opened.text || (nothing ? '(요청한 원문을 싣지 못했습니다 — 요약만으로 답하세요.)' : ''),
            dataCount, images: withOpened.length,
          }),
          undefined,
          withOpened,
        )
        expandNote = [opened.note, docOpened.note].filter(Boolean).join(' ')

        /**
         * 두 번째 답도 «펼쳐 달라» 면 **그것은 답이 아니다.**
         *
         * 그대로 내보이면 사람은 화면에서 `펼치기: A2` 라는 글을 답으로 읽는다. 무슨 말인지
         * 알 수 없고, 무엇을 잘못했는지도 알 수 없다. 여기서 답 없음으로 떨어뜨리고
         * 이유를 남기면 적어도 「모델이 답을 안 줬다」는 것은 보인다.
         */
        if (this.digests.picksFrom(answer, catalog.rows).length > 0 || docPicks(answer, docs, loadConfig().DOC_EXPAND_MAX).length > 0) {
          answer = ''
          failReason = 'expand_again'
        }
      }

      const text = answer.trim()
      if (!text) {
        await this.prisma.sessionTurn.update({ where: { id: turnId }, data: { state: 'failed' } })
        await this.runs.failRun(runId, failReason)
      } else {
        // 그림을 못 실었으면, 첨부를 펼쳤으면 — **그 사실을 결과에 남긴다.** 사람이 답을
        // 어디까지 믿을지 정하려면 모델이 무엇을 봤는지 알아야 한다.
        const note = [this.runs.lastVisionNote, expandNote].filter(Boolean).join(' ')
        /*
          근거는 **본문을 실은 것**이다 — 문서 목록 줄(요약 한 줄)은 근거 행으로 남기지 않는다.
          목록이 백 줄이면 근거 칩이 백 개가 되고, 그건 아무것도 가리키지 않는 것과 같다.
          목록에 무엇이 있었는지는 실행 단계(「팀 문서 N건 중 …」)에 개수와 함께 남아 있다.
        */
        await this.runs.createArtifact(
          runId,
          'note',
          { title: '답', text: note ? `${text}\n\n---\n\n_${note}_` : text } as any,
          toGrounds(dedupeSections(sections.filter((x) => x.kind !== DOC_SUMMARY_KIND))),
        )
        await this.prisma.sessionTurn.update({ where: { id: turnId }, data: { state: 'done' } })
        await this.runs.completeRun(runId)
      }
    } catch (err) {
      // **세션을 닫지 않는다.** 만들어내는 턴만 실패로 두고 나머지는 그대로 산다(NFR-4).
      await this.prisma.sessionTurn.update({ where: { id: turnId }, data: { state: 'failed' } }).catch(() => undefined)
      await this.runs.failRun(runId, String(err instanceof Error ? err.message : err)).catch(() => undefined)
    } finally {
      // 화면이 4초 폴링을 기다리지 않고 바로 따라오게.
      await this.sse.emit(userId, 'session', { sessionId, turnId }).catch(() => undefined)
    }
  }

  /**
   * 한 번의 호출에 실을 말을 짜 맞춘다.
   *
   * **두 호출이 같은 함수를 쓴다.** 펼치기 전후로 프롬프트를 따로 짜면 두 번째 호출에서만
   * 규칙 한 줄이 빠지는 식으로 갈라지고, 그 차이는 답이 이상해진 뒤에야 보인다.
   */
  private composePrompt(p: {
    history: string
    sections: Section[]
    prompt: string
    /** 펼치기 규칙. 두 번째 호출에는 주지 않는다 — 다시 펼쳐 달라고 하면 끝나지 않는다. */
    rule: string
    /** 펼친 원문. 첫 호출에는 없다. */
    expanded: string
    dataCount: number
    images: number
  }): string {
    return [
      p.history ? `지금까지 오간 것:\n${p.history}\n` : '',
      `${CITE_RULE}\n`,
      `요청:\n"""${p.prompt}"""\n`,
      `근거 목록:\n${renderSections(p.sections)}`,
      p.expanded ? `\n펼친 첨부 원문:\n${p.expanded}` : '',
      '',
      '요청에 답하는 글을 마크다운으로 쓰세요. 근거에 없는 사실은 지어내지 마세요.',
      /**
       * 올린 데이터 파일이 있으면 «코드를 쓰게» 한다(F-08 ⑤).
       *
       * 실행은 **사람이 누른다** — 코드가 나왔다고 저절로 돌면 그건 격리의 뜻이 아니다.
       * 요약만 보고 합계를 말하지 못하게 막는 문장이 마지막 줄이다.
       */
      p.dataCount > 0
        ? [
            '데이터를 다뤄야 하면 **파이썬 코드 블록**(```python)을 하나 쓰세요.',
            '사람이 «격리 실행»을 누르면 바깥과 끊긴 곳에서 그 코드가 돕니다 — 여기서 직접 돌지 않습니다.',
            '올라온 파일은 현재 폴더에 같은 이름으로 있습니다. 그림은 `plt.savefig` 로 저장하세요.',
            '**숫자를 지어내지 마세요** — 요약만 보고 결론을 내리지 말고, 계산은 코드가 하게 하세요.',
          ].join(' ')
        : '',
      p.images > 0
        ? '함께 실린 그림이 있으면 **그림에서 실제로 보이는 것만** 말하고, 고칠 곳이 있으면 짚어 주세요.'
        : '',
      // 펼치기 규칙은 **맨 뒤**다 — 위의 「답을 쓰세요」를 덮어쓰는 예외라, 앞에 두면 묻힌다.
      p.rule ? `\n${p.rule}` : '',
    ].filter(Boolean).join('\n')
  }

  /** 근거 목록 — 사용자가 적은 것 + 고른 팀 문서 절(`selectDocContext`) + 에픽 하위 이슈. */
  private async buildSections(epicId: string | null, prompt: string, sessionId: string, docSections: Section[]): Promise<Section[]> {
    const out: Section[] = [userInstructionSection(epicId ?? 'session', prompt)]
    out.push(...docSections)
    out.push(...(await this.issueSections(epicId, sessionId)))
    return out
  }

  /** 바로 앞 요청 둘 — 이어 묻기(「그거 더 자세히」)가 무엇에 대한 것인지 문서를 고를 때 쓴다. */
  private async recentInputs(sessionId: string, exceptTurnId: string): Promise<string[]> {
    const rows = await this.prisma.sessionTurn.findMany({
      where: { sessionId, id: { not: exceptTurnId } },
      orderBy: { seq: 'desc' },
      take: 2,
      select: { input: true },
    })
    return rows.map((r) => r.input)
  }

  /** `GET /api/doc-sessions/:id/docs` — 고를 수 있는 팀 문서(이 에픽 + 전체 공통)와 지금 고정한 것 */
  async refDocs(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session || session.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '소유자만 볼 수 있습니다.' })
    }
    const [candidates, picked] = await Promise.all([
      docsInScope(this.prisma, session.epicId),
      pinnedDocIds(this.prisma, id),
    ])
    return { candidates, picked }
  }

  /**
   * `PUT /api/doc-sessions/:id/docs` — 꼭 볼 팀 문서를 **고정**한다.
   *
   * 고정한 문서는 요청과 맞든 안 맞든 본문을 싣는다. 빈 목록은 «고정 없음» — 요청에 맞춰
   * 고르는 기본으로 돌아간다. 범위 밖 문서는 받지 않는다(A-9).
   */
  async setRefDocs(id: string, userId: string, docIds: string[]) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session || session.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '소유자만 바꿀 수 있습니다.' })
    }
    return { picked: await setPinnedDocs(this.prisma, id, session.epicId, docIds) }
  }

  /**
   * 줄기의 **하위 작업**을 근거로 싣는다 (F-08 ①).
   *
   * 안 싣고 있었다. 흐름은 「줄기의 팀 지식 **+ 줄기 하위 작업 전부**」를 적재한다고
   * 했는데 문서만 실었다 — 그래서 「WGL-4 를 추정해 줘」에 「WGL-4 가 무엇인지 알 수
   * 없다」가 돌아왔다. 이슈 번호를 아는 사람에게 그 답은 제품이 고장 난 것으로 읽힌다.
   *
   * **고른 것이 있으면 그것만** 싣는다(F-08 ②). 줄기에 이슈가 서른 개면 전부 싣는
   * 것이 오히려 맥락을 흐린다 — 좁히는 것은 사람이 정한다.
   */
  private async issueSections(epicId: string | null, sessionId: string): Promise<Section[]> {
    if (!epicId) return []
    const picked = await this.prisma.contextItem.findMany({
      where: { sessionId, kind: 'issue', excluded: false },
      select: { refId: true },
    })
    const issues = await this.prisma.issue.findMany({
      where: picked.length > 0
        ? { id: { in: picked.map((p) => p.refId) }, archived: false }
        : { epicId, archived: false, level: { not: 'epic' } },
      select: { id: true, key: true, title: true, descript: true, dod: true },
      orderBy: { key: 'asc' },
      take: 30,
    })
    return issues.map((i) => {
      const dod = (Array.isArray(i.dod) ? i.dod : []) as Array<{ text?: string; checked?: boolean }>
      const lines = [i.descript?.trim() || '(설명 없음)']
      if (dod.length > 0) {
        lines.push('', '완료 조건:', ...dod.map((d) => `- [${d.checked ? 'x' : ' '}] ${String(d.text ?? '')}`))
      }
      return {
        kind: 'issue',
        docId: i.id, docTitle: `${i.key} ${i.title}`,
        snapshotId: i.id, anchor: i.key,
        heading: `${i.key} ${i.title}`,
        body: lines.join('\n').slice(0, 2_000),
      }
    })
  }

  /** `GET /api/doc-sessions/:id/issues` — 좁힐 수 있는 이슈 후보와 지금 고른 것 */
  async refIssues(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session || session.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '소유자만 볼 수 있습니다.' })
    }
    if (!session.epicId) return { candidates: [], picked: [] }
    const [candidates, picked] = await Promise.all([
      this.prisma.issue.findMany({
        where: { epicId: session.epicId, archived: false, level: { not: 'epic' } },
        select: { id: true, key: true, title: true }, orderBy: { key: 'asc' },
      }),
      this.prisma.contextItem.findMany({ where: { sessionId: id, kind: 'issue', excluded: false }, select: { refId: true } }),
    ])
    return { candidates, picked: picked.map((p) => p.refId) }
  }

  /**
   * `PUT /api/doc-sessions/:id/issues` — 참조할 이슈를 좁힌다 (F-08 ②).
   *
   * 빈 목록은 «좁히지 않음» 이다 — 줄기의 이슈 전부가 실린다. 「하나도 안 봄」이
   * 아니다. 아무것도 안 보고 싶으면 줄기 없는 세션을 열면 된다.
   */
  async setRefIssues(id: string, userId: string, issueIds: string[]) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session || session.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '소유자만 바꿀 수 있습니다.' })
    }
    await this.prisma.contextItem.deleteMany({ where: { sessionId: id, kind: 'issue' } })
    if (issueIds.length > 0) {
      await this.prisma.contextItem.createMany({
        data: issueIds.map((refId) => ({ id: ulid(), sessionId: id, kind: 'issue', refId })),
      })
    }
    return { picked: issueIds }
  }

  /**
   * 앞 턴 몇 개를 글로 요약해 싣는다.
   *
   * 전부 실으면 세션이 길어질수록 창이 먼저 찬다. 최근 것만 싣고, **자른 사실은
   * 자르지 않는다** — 어디까지 기억하는지 모델이 알아야 「아까 말한 것」을 안 지어낸다.
   */
  private async recentTurns(sessionId: string, exceptTurnId: string): Promise<string> {
    const turns = await this.prisma.sessionTurn.findMany({
      where: { sessionId, id: { not: exceptTurnId }, state: 'done' },
      orderBy: { seq: 'desc' },
      take: HISTORY_TURNS,
      select: { seq: true, input: true, runId: true },
    })
    if (turns.length === 0) return ''

    const runIds = turns.map((t) => t.runId).filter((r): r is string => !!r)
    const artifacts = await this.prisma.artifact.findMany({
      where: { runId: { in: runIds }, kind: 'note' },
      select: { runId: true, payload: true },
    })
    const answerOf = new Map(artifacts.map((a) => [a.runId, String((a.payload as { text?: string })?.text ?? '')]))

    return turns
      .reverse()
      .map((t) => {
        const said = answerOf.get(t.runId ?? '') ?? ''
        return `사람: ${t.input}\n답: ${said.slice(0, HISTORY_BUDGET)}`
      })
      .join('\n\n')
  }

  /** 앞 턴이 만든 그래프. 최근 것 하나만 본다 — 여러 장이면 창이 먼저 찬다. */
  private async previousImages(sessionId: string, exceptTurnId: string): Promise<VisionImage[]> {
    const prev = await this.prisma.sessionTurn.findFirst({
      where: { sessionId, id: { not: exceptTurnId }, state: 'done', NOT: { runId: null } },
      orderBy: { seq: 'desc' },
      select: { runId: true },
    })
    if (!prev?.runId) return []
    return this.runs.runImages(prev.runId, loadConfig().LLM_VISION_MAX_IMAGES)
  }

  async close(id: string, userId: string) {
    const session = await this.prisma.workSession.findUnique({ where: { id } })
    if (!session) throw new NotFoundException({ code: 'target_gone', message: '세션을 찾을 수 없습니다.' })
    if (session.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 닫을 수 있습니다.' })
    return this.prisma.workSession.update({ where: { id }, data: { closedAt: new Date() }, select: { id: true, closedAt: true } })
  }
}
