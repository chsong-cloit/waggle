import { Injectable, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { TYPE_LABEL } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { RunService } from '../llm/run.service.js'
import { loadConfig } from '../../config.js'
import { type VisionImage } from '../llm/vision.js'
import { AttachmentService } from './attachment.service.js'
import { AttachmentDigestService } from '../attachment/attachment-digest.service.js'
import { DIGEST_LIST_LIMIT } from '../attachment/digest.js'
import { IssueService } from './issue.service.js'
import {
  CITE_RULE,
  dedupeSections,
  extractJson,
  issueSection,
  renderSections,
  resolveCites,
  toGrounds,
  groundLabel,
  userInstructionSection,
  type Section,
} from '../llm/grounding.js'
import { normalizeSplitItem, splitItemRule, type SplitItem } from './split-prompt.js'
import { docBudget, selectDocContext } from '../llm/doc-selector.js'
import { reportLabel, type DocContextReport } from '../llm/doc-context.js'

/** 쪼개기로 만든 것을 되돌릴 수 있는 시간 — 화면의 «되돌리기» 토스트와 같은 10초. */
const UNDO_TTL_MS = 10_000

/**
 * 이슈 AI 서비스 — «AI로 하위 이슈 쪼개기».
 *
 * 에픽의 «이슈로 쪼개기»와 **같은 뼈대**다: 자연어 요청을 근거로 받아 후보만 만들고,
 * 아무것도 생성하지 않는다. 사람이 고른 것만 만들어지고 10초 안에 되돌릴 수 있다(R-87).
 *
 * 에픽과 다른 것은 근거의 출처뿐이다 — 에픽은 팀 문서를 읽고, 이슈는 **자기 본문**을
 * 먼저 읽는다. 하위 이슈로 나눌 재료는 그 이슈의 설명·완료 조건에 이미 적혀 있다.
 */
@Injectable()
export class IssueAiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: RunService,
    private readonly issues: IssueService,
    private readonly attachments: AttachmentService,
    private readonly digests: AttachmentDigestService,
  ) {}

  /** `GET /api/issues/:id/split/eligibility` — 근거 0건 판정 */
  async eligibility(issueId: string): Promise<{ ok: boolean; reason?: string; needsInstruction?: boolean }> {
    const issue = await this.mustBeSplittable(issueId)
    const { sections } = await this.buildSections(issue)
    // 근거가 하나도 없어도 막지 않는다 — 사용자가 무엇을 하려는지 적어 주면 그것이 근거다.
    // 다만 **무엇이 필요한지**는 미리 말한다: 화면은 이 칸이 빌 때 실행시키지 않는다.
    if (sections.length === 0) return { ok: true, reason: 'no_grounds', needsInstruction: true }
    return { ok: true }
  }

  /**
   * `POST /api/issues/:id/split` — 하위 이슈로 쪼개기. **아무것도 만들지 않는다.**
   *
   * `instruction` 은 사용자가 그 자리에서 적어 준 자연어다. 이것도 근거로 센다 —
   * 설명이 비어 있는 이슈에서 본문만 뒤지면 나오는 답은 제목의 되풀이뿐이다.
   */
  async split(issueId: string, actorId: string, instruction?: string): Promise<{
    runId: string
    candidates: Array<SplitItem & {
      grounds: Array<{ id: string; kind: string; refId: string; quote: string }>
      duplicateOf?: string
    }>
    /** 후보가 비었을 때 **왜** 비었는가 — 에픽 쪼개기와 같은 갈래(`no_sections`·`llm_failed`·`unparsable`·`no_cites`·`empty`). */
    reason?: string
    /** 후보는 나왔는데 근거를 못 대 버린 건수. `reason === 'no_cites'` 일 때만 뜻이 있다. */
    dropped?: number
  }> {
    const issue = await this.mustBeSplittable(issueId)

    if (!(await this.runs.checkAiAvailable())) {
      throw new ServiceUnavailableException({
        code: 'ai_unavailable',
        message: 'AI가 연결되지 않았습니다. 관리자에게 문의하세요.',
      })
    }

    const existing = await this.prisma.issue.findMany({
      where: { parentId: issueId, archived: false },
      select: { id: true, key: true, title: true },
    })

    const { sections, report } = await this.buildSections(issue, instruction)

    const runId = await this.runs.createRun({
      kind: 'subtask_split',
      originKind: 'issue',
      originId: issueId,
      actorId,
      input: { issueTitle: issue.title, instruction: instruction ?? null } as any,
    })
    return this.closing(runId, async () => {
      // 팀 문서를 무엇을 싣고 무엇을 목록으로만 뒀는지 — 「왜 그 문서를 안 봤나」의 답이다.
      await this.runs.recordStep(runId, reportLabel(report), report)

      // 근거가 없으면 후보도 만들지 않는다(R-87). 여기서 LLM 을 부르면 그 결과는
      // 이 이슈가 아니라 모델의 사전학습 지식이고, 화면에서는 구분되지 않는다.
      if (sections.length === 0) {
        await this.runs.completeRun(runId)
        return { runId, candidates: [], reason: 'no_sections' }
      }

      const said = instruction?.trim()
      const dod = Array.isArray(issue.dod) ? (issue.dod as Array<{ text?: string }>) : []
      const prompt = `다음 이슈를 하위 이슈로 쪼개세요. 하위 이슈는 **한 사람이 하루이틀 안에 끝낼 수 있는 실행 단위**입니다. 3~6건이면 충분합니다.

${CITE_RULE}
${said ? `\n사용자가 이 이슈에 대해 이렇게 적었습니다. **이 뜻을 그대로 살려 쪼개세요.**\n"""${said}"""\n` : ''}
이슈 제목: ${issue.title}
이슈 타입: ${TYPE_LABEL[issue.typeKey] ?? issue.typeKey}
이슈 설명: ${issue.descript.trim() || '(비어 있음)'}
이슈 완료 조건:
${dod.map((d) => `- ${d.text ?? ''}`).join('\n') || '(없음)'}

${splitItemRule('하위 이슈', '- 순서가 있는 일이면 먼저 할 것부터 차례로 내세요.')}

근거 목록:
${renderSections(sections)}

이미 있는 하위 이슈:
${existing.map((c) => `- ${c.key}: ${c.title}`).join('\n') || '(없음)'}

JSON 만 출력하세요.
형식: {"subtasks":[{"title":"...","description":"...","dod":["...","..."],"size":2,"cites":[1,2]}]}`

      /*
        **호출·형식 실패는 빈 후보가 아니다.** 예전에는 둘 다 «후보 0건»으로 삼키고 실행을
        «완료»로 닫았다 — 사람은 「낼 게 없었나」로 읽고 같은 요청을 고쳐 쓰며 다시 기다렸다.
        에픽 쪼개기와 같은 갈래로 나눠 돌려주고, 깨진 호출은 실행을 «실패»로 닫는다.
      */
      let raw: unknown[] = []
      let failure: 'llm_failed' | 'unparsable' | null = null
      try {
        // 붙어 있는 스크린샷을 **모델도 본다.** 「이 화면 이상해요」가 가장 흔한 버그 신고
        // 방식인데, 지금까지 그 그림은 사람만 봤다.
        const answer = await this.runs.callLlm(actorId, prompt, undefined, await this.images(issueId))
        const parsed = extractJson(answer)
        const list = Array.isArray(parsed)
          ? parsed
          : (parsed as { subtasks?: unknown; issues?: unknown } | null)?.subtasks
            ?? (parsed as { issues?: unknown } | null)?.issues
        if (Array.isArray(list)) raw = list
        else failure = 'unparsable'
      } catch {
        failure = 'llm_failed'
      }

      // 근거를 못 댄 후보는 버린다 — 목록에 남으면 사용자가 «근거 없음»인 줄 모르고 그대로 만든다.
      const cited = raw
        .map((c: any) => ({ item: normalizeSplitItem(c), cites: resolveCites(c?.cites, sections) }))
        .filter(({ item, cites }) => item.title !== '' && cites.length > 0)

      if (cited.length === 0) {
        const dropped = raw.length
        const reason = failure ?? (dropped > 0 ? 'no_cites' : 'empty')
        if (failure) await this.runs.failRun(runId, failure)
        else await this.runs.completeRun(runId)
        return { runId, candidates: [], reason, dropped }
      }

      const saved = await this.runs.createArtifact(
        runId,
        'candidate',
        { candidates: cited.map((c) => c.item) } as any,
        toGrounds(dedupeSections(cited.flatMap((c) => c.cites))),
      )
      /*
        후보별 칩은 방금 저장한 근거 행을 가리켜야 한다 — 별도 id 를 지어내면 칩을 눌러도
        원문이 열리지 않는다. 되찾는 키는 **저장할 때 쓴 그 변환**(`toGrounds`)으로 만든다:
        refId 만으로 키를 잡으면 사용자 입력 절과 이 이슈 절이 같은 이슈 id 를 써서 서로를 덮는다.
      */
      const keyOf = (g: { kind: string; refId: string }) => `${g.kind}:${g.refId}`
      const byRef = new Map(saved.grounds.map((g) => [keyOf(g), g]))

      const candidates = cited.map(({ item, cites }) => {
        const dup = existing.find((e) => e.title === item.title)
        return {
          ...item,
          grounds: cites
            .map((sec) => {
              const g = byRef.get(keyOf(toGrounds([sec])[0]!))
              return g ? { ...g, label: groundLabel(sec) } : undefined
            })
            .filter((g): g is NonNullable<typeof g> => g !== undefined),
          ...(dup ? { duplicateOf: dup.key } : {}),
        }
      })

      await this.runs.completeRun(runId)
      return { runId, candidates }
    })
  }

  /** `POST /api/issues/:id/split/create` — 고른 N건을 하위 이슈로 만든다(원자적). */
  async createPicked(issueId: string, items: SplitItem[], actorId: string, runId?: string): Promise<{
    items: Array<{ id: string; key: string; title: string }>
    undoToken: string
  }> {
    await this.mustBeSplittable(issueId)
    const created = await this.issues.createSubtasksBulk(issueId, items, actorId)

    // 후보를 실제로 썼다는 사실을 실행에 남긴다 — 되짚기가 「반영 안 됨」이라고
    // 적으면, 나중에 「이 초안을 진짜 썼나」에 기록이 아니라고 답한다.
    if (runId) await this.runs.acceptArtifactsOfKind(runId, 'candidate', actorId)

    // **만든 사람만** 되돌린다 — 토큰만 있으면 남이 방금 만든 하위 이슈를 보관할 수 있었다.
    this.sweepUndo()
    const undoToken = ulid()
    this.undoStore.set(undoToken, { ownerId: actorId, items: created.map((c) => c.id), createdAt: Date.now() })
    return { items: created, undoToken }
  }

  /** `POST /api/issues/split/undo` — 10초 되돌리기. 에픽 쪼개기와 같은 기한·같은 주인 규칙이다. */
  async undo(undoToken: string, actorId: string): Promise<void> {
    this.sweepUndo()
    const entry = this.undoStore.get(undoToken)
    if (!entry || entry.ownerId !== actorId) {
      throw new NotFoundException({ code: 'target_gone', message: '되돌리기 기한이 지났습니다.' })
    }
    await this.prisma.issue.updateMany({ where: { id: { in: entry.items } }, data: { archived: true } })
    this.undoStore.delete(undoToken)
  }

  private readonly undoStore = new Map<string, { ownerId: string; items: string[]; createdAt: number }>()

  /** 기한이 지난 토큰을 치운다 — 아무도 안 누른 토큰이 프로세스가 살아 있는 내내 쌓이지 않게. */
  private sweepUndo(): void {
    const now = Date.now()
    for (const [token, entry] of this.undoStore) {
      if (now - entry.createdAt > UNDO_TTL_MS) this.undoStore.delete(token)
    }
  }

  /**
   * 실행을 연 뒤의 일 — 도중에 던지면 실행을 **실패로 닫고** 그대로 던진다.
   * 안 닫으면 산출물을 적다 죽은 실행이 실행 이력에 «진행 중»으로 영영 남는다.
   */
  private async closing<T>(runId: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work()
    } catch (e) {
      await this.runs.failRun(runId, e instanceof Error ? e.message : String(e)).catch(() => undefined)
      throw e
    }
  }

  /** 쪼갤 수 있는 이슈인가 — 에픽은 에픽 화면이, 하위 이슈는 아무도 쪼개지 않는다(R-38). */
  private async mustBeSplittable(issueId: string) {
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId } })
    if (!issue || issue.archived) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (issue.level === 'epic') {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '에픽은 에픽 화면의 «이슈로 쪼개기»를 쓰세요.',
      })
    }
    if (issue.level === 'subtask') {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '하위 이슈는 더 아래를 갖지 않습니다.',
      })
    }
    return issue
  }

  /**
   * 근거 목록 = «사용자가 적어 준 요청» + «이 이슈 본문» + «에픽» + «승인된 팀 문서 절».
   *
   * 사용자 입력이 맨 앞이다 — 뒤에 두면 문서가 많은 프로젝트에서 번호가 밀려
   * 모델이 정작 사용자가 시킨 말을 인용하지 않는다. 제목뿐인 이슈는 절로 세지 않는다.
   */
  private async buildSections(
    issue: { id: string; title: string; descript: string; dod: unknown; epicId: string | null },
    instruction?: string,
  ): Promise<{ sections: Section[]; report: DocContextReport }> {
    const out: Section[] = []

    const said = instruction?.trim()
    if (said) out.push(userInstructionSection(issue.id, said))

    const dod = Array.isArray(issue.dod) ? (issue.dod as Array<{ text?: string }>) : []
    const body = [
      issue.descript.trim(),
      dod.length > 0 ? `완료 조건:\n${dod.map((d) => `- ${d.text ?? ''}`).join('\n')}` : '',
    ].filter(Boolean).join('\n\n')
    if (body) out.push(issueSection(issue.id, issue.title, body))

    if (issue.epicId) {
      const epic = await this.prisma.issue.findUnique({
        where: { id: issue.epicId },
        select: { id: true, title: true, goal: true, scope: true },
      })
      const epicBody = epic ? [epic.goal.trim(), epic.scope.trim()].filter(Boolean).join('\n\n') : ''
      if (epic && epicBody) out.push(issueSection(epic.id, `에픽 · ${epic.title}`, epicBody))
    }

    /*
      **팀 문서는 고른다**(`doc-context.ts`). 기준 글은 사람이 적은 요청 + 이 이슈의 제목·본문이다 —
      쪼갤 재료가 거기 있으므로, 그 말이 들어 있는 문서가 관련 문서다. 에픽 없는 이슈는
      전체 공통 문서만 본다(A-9). 목록 줄은 맨 뒤 — 본문을 실은 절이 앞 번호를 받는다.
    */
    const docs = await selectDocContext(this.prisma, {
      epicId: issue.epicId,
      query: [said ?? '', issue.title, body].join('\n'),
      budgetTokens: docBudget(await this.runs.inputRoom()),
    })
    out.push(...docs.sections)
    out.push(...(await this.imageSections(issue.id)))
    out.push(...(await this.digestSections(issue.id, issue.epicId)))
    out.push(...docs.catalog)
    return { sections: out, report: docs.report }
  }

  /**
   * 그림이 **아닌** 첨부와, 이 에픽이 읽는 **팀 문서의 첨부** — 요약만 싣는다.
   *
   * 지금까지 이 둘은 AI 에게 없는 것이었다. 붙여 둔 로그 파일도, 문서에 붙은 기획서도
   * 사람만 봤다. 원문을 실으면 맥락이 터지므로 **붙일 때 적어 둔 요약**을 싣는다 —
   * 모델은 그것으로 「이 파일이 이 판단에 필요한가」까지는 알 수 있다.
   *
   * 이 이슈의 그림은 여기서 빼고 원본 그대로 싣는다(`imageSections`). 이슈 화면은
   * 사람이 「지금 이걸 보라」고 스크린샷을 붙이는 자리라, 요약으로 바꾸면 방금 붙인
   * 화면이 한 줄 글로 줄어든다.
   */
  private async digestSections(issueId: string, epicId: string | null): Promise<Section[]> {
    const [mine, docs] = await Promise.all([
      this.digests.sectionsFor({ issueId }, DIGEST_LIST_LIMIT, { skipImages: true }),
      this.digests.sectionsFor({ epicId }, DIGEST_LIST_LIMIT),
    ])
    return [...mine, ...docs]
  }

  /** 첨부 그림을 근거 절로 — 만드는 규칙은  한 곳에 있다. */
  private imageSections(issueId: string): Promise<Section[]> {
    return this.attachments.imageSectionsFor(issueId, loadConfig().LLM_VISION_MAX_IMAGES)
  }

  /** 모델에 실을 그림. 같은 규칙을 에픽 AI 도 쓴다. */
  private images(issueId: string): Promise<VisionImage[]> {
    return this.attachments.imagesFor(issueId, loadConfig().LLM_VISION_MAX_IMAGES)
  }
}
