import { Injectable, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { RunService } from '../llm/run.service.js'
import { RuleRunnerService } from '../automation/rule-runner.service.js'
import { loadConfig } from '../../config.js'
import { AttachmentService } from './attachment.service.js'
import { AttachmentDigestService } from '../attachment/attachment-digest.service.js'
import { DIGEST_LIST_LIMIT } from '../attachment/digest.js'
import { type VisionImage } from '../llm/vision.js'
import {
  CITE_RULE,
  dedupeSections,
  extractJson,
  renderSections,
  resolveCites,
  toGrounds,
  userInstructionSection,
  withLabels,
  groundLabel,
  type Section,
} from '../llm/grounding.js'
import { normalizeDod, normalizeSplitItem, splitItemRule } from './split-prompt.js'
import { docBudget, loadDocCandidates, selectDocContext } from '../llm/doc-selector.js'
import { reportLabel, type DocContextReport } from '../llm/doc-context.js'
import {
  DRAFT_FIELDS,
  draftPrompt,
  readFieldCites,
  readFieldItems,
  readFieldText,
  type DraftField,
} from './draft-prompt.js'
import { echoesInstruction, tooSimilar } from './echo-guard.js'
import { findDuplicate, sameTitle } from './epic-rules.js'

/** 쪼개기로 만든 것을 되돌릴 수 있는 시간 — 화면의 «되돌리기» 토스트와 같은 10초. */
const UNDO_TTL_MS = 10_000

/**
 * 에픽 AI 서비스 — «AI로 채우기» · «이슈로 쪼개기» · 근거 조회.
 *
 * A-14: 근거 없는 AI 산출물은 text:null, reason:"no_grounds"
 * AI 미연결 → 503 ai_unavailable
 * 팀 문서 0건 → eligibility false → 버튼 비활성
 * «이슈로 쪼개기»는 아무것도 생성하지 않는다 — 후보만 만든다.
 */
@Injectable()
export class EpicAiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: RunService,
    private readonly attachments: AttachmentService,
    private readonly digests: AttachmentDigestService,
    private readonly rules: RuleRunnerService,
  ) {}

  /** `GET /api/epics/:id/draft/eligibility` — 팀 문서 0건 판정 */
  async eligibility(epicId: string): Promise<{ ok: boolean; reason?: string; needsInstruction?: boolean }> {
    const epic = await this.prisma.issue.findUnique({ where: { id: epicId } })
    if (!epic || epic.level !== 'epic') {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }

    /*
      문서가 «있느냐»가 아니라 AI 가 «읽을 수 있느냐»로 판정한다. 승인 전 문서만 있으면
      결과는 항상 근거 없음이 되는데, 사용자는 그 차이를 화면에서 못 본다.

      다만 문서 0건이 더 이상 «못 한다»는 아니다 — 사용자가 원하는 내용을 적어 주면
      그것이 근거가 된다. 그래서 막는 대신 **무엇이 필요한지** 알린다:
      `needsInstruction` 이면 화면은 입력칸을 비운 채로 실행시키지 않는다.
    */
    const docs = await loadDocCandidates(this.prisma, epicId)
    if (docs.length === 0) {
      return { ok: true, reason: 'no_team_docs', needsInstruction: true }
    }

    return { ok: true }
  }

  /**
   * `POST /api/epics/:id/draft` — AI로 채우기.
   *
   * `instruction` 은 사용자가 그 자리에서 적어 준 자연어다. **이것도 근거로 센다** —
   * 팀 문서가 한 줄도 없는 새 에픽에서 문서만 뒤지면 나오는 답은 「에픽의 목표를
   * 정의한다」 같은 동어반복뿐이다. 무엇을 하려는지는 그 에픽을 세운 사람이 안다.
   *
   * **칸마다 따로 부르지 않는다.** 예전에는 goal·scope·dod 를 각각 호출했고 세
   * 프롬프트의 차이는 칸 이름 한 단어뿐이었다 — 모델에게는 같은 질문을 세 번 한
   * 것이어서 세 칸에 같은 문장이 어미만 바뀐 채 앉았다. 한 번에 함께 내게 하면
   * 모델이 **다른 칸을 보면서** 쓴다(`draft-prompt.ts`).
   *
   * 그래도 되뱉는 것은 받은 뒤에 떨어뜨린다(`echo-guard.ts`) — 근거가 사용자 문장
   * 하나뿐일 때 인용 규칙을 가장 충실히 지키는 답이 곧 그 문장의 되풀이이기 때문이다.
   */
  async draft(epicId: string, actorId: string, fields: string[], instruction?: string): Promise<{
    runId: string
    drafts: Array<{
      field: string
      text: string | null
      /** 완료 조건만 항목 배열로 온다 — 화면의 체크박스 목록에 그대로 앉는다. */
      items?: Array<{ id: string; text: string; checked: boolean }>
      reason?: string
      artifactId?: string
      grounds: Array<{ id: string; kind: string; refId: string; quote: string; label?: string }>
    }>
  }> {
    const epic = await this.prisma.issue.findUnique({ where: { id: epicId } })
    if (!epic || epic.level !== 'epic') {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }

    // AI 미연결 → 503
    const aiOk = await this.runs.checkAiAvailable()
    if (!aiOk) {
      throw new ServiceUnavailableException({
        code: 'ai_unavailable',
        message: 'AI가 연결되지 않았습니다. 관리자에게 문의하세요.',
      })
    }

    // 모르는 칸도 자리를 남긴다 — 화면은 요청한 칸 수만큼 그리므로, 조용히 빼면
    // 사용자에게는 «그 칸만 아무 일도 안 일어난 것»이 된다.
    const known = fields.map((f) => DRAFT_FIELDS[f]).filter((f): f is DraftField => !!f)
    const unknown = fields.filter((f) => !DRAFT_FIELDS[f])

    // AI 가 읽는 것은 승인 스냅샷의 «절»이다 — 문서 통째가 아니라 절 단위여야
    // 근거 칩이 문단으로 착지한다(R-16). 사용자가 적어 준 요청은 **맨 앞**에 둔다.
    const { sections, report } = await this.buildSections(epic, instruction)

    if (known.length === 0 || sections.length === 0) {
      return {
        runId: '',
        drafts: fields.map((f) => ({
          field: f,
          text: null,
          reason: DRAFT_FIELDS[f] ? 'no_grounds' : 'unknown_field',
          grounds: [],
        })),
      }
    }

    const context = renderSections(sections)
    const said = instruction?.trim() ?? ''

    // Run 생성
    const runId = await this.runs.createRun({
      kind: 'epic_draft',
      originKind: 'epic',
      originId: epicId,
      actorId,
      input: { fields, epicTitle: epic.title, instruction: instruction ?? null } as any,
    })
    return this.closing(runId, async () => {
      // 팀 문서를 무엇을 싣고 무엇을 목록으로만 뒀는지 — 「왜 그 문서를 안 봤나」의 답이다.
      await this.runs.recordStep(runId, reportLabel(report), report)

      // 호출은 한 번이다. 그래서 «형식을 어겼다»·«호출이 죽었다»도 한 번 판정하고
      // 모든 칸이 같은 사유를 받는다 — 칸마다 다른 이유를 지어내지 않는다.
      let parsed: Record<string, unknown> | null = null
      let failure: 'llm_format' | 'llm_error' | null = null
      try {
        const raw = await this.runs.callLlm(
          actorId,
          draftPrompt({ fields: known, epicTitle: epic.title, context, citeRule: CITE_RULE, instruction }),
          undefined,
          // 에픽에 붙인 사진 — 화이트보드를 찍어 올린 것이 여기로 들어온다.
          await this.images(epicId),
        )
        const json = extractJson(raw)
        if (json && typeof json === 'object' && !Array.isArray(json)) parsed = json as Record<string, unknown>
        else failure = 'llm_format'
      } catch {
        failure = 'llm_error'
      }

      const drafts: Array<{
        field: string
        text: string | null
        items?: Array<{ id: string; text: string; checked: boolean }>
        reason?: string
        /** 화면이 «넣기» 를 누르면 이 id 로 «반영됨»을 남긴다. */
        artifactId?: string
        grounds: any[]
      }> = []

      /** 이미 통과한 칸의 문장 — **뒤 칸이 앞 칸을 베끼는 것도 되뱉기다.** */
      const taken: string[] = []

      for (const field of known) {
        if (failure) {
          drafts.push({ field: field.key, text: null, reason: failure, grounds: [] })
          continue
        }

        const node = parsed?.[field.key]
        // 칸이 배열로 오면 그 안에 cites 를 담을 자리가 없다 — 최상위 것으로 받친다.
        const cites = resolveCites(readFieldCites(node) ?? parsed?.cites, sections)
        const items = field.list ? normalizeDod(readFieldItems(node)) : []
        // 되뱉기 판정은 문장으로 한다 — 완료 조건은 항목을 이어 붙인 것이 그 칸의 말이다.
        const text = field.list ? items.map((d) => d.text).join('\n') : readFieldText(node)

        // 근거를 못 댔으면 만들지 않는다(R-87). 다만 **왜 못 댔는지는 구분한다** —
        // 「문서에 근거가 없다」·「AI가 답을 안 냈다」·「내 문장을 되뱉었다」는
        // 고치는 방법이 서로 다르다. 하나로 뭉개면 사용자는 무엇을 해야 할지 모른다.
        if (!text) {
          drafts.push({ field: field.key, text: null, reason: 'llm_empty', grounds: [] })
          continue
        }
        if (cites.length === 0) {
          drafts.push({ field: field.key, text: null, reason: 'no_grounds', grounds: [] })
          continue
        }
        if (echoesInstruction(text, said) || taken.some((t) => tooSimilar(text, t))) {
          drafts.push({ field: field.key, text: null, reason: 'echo', grounds: [] })
          continue
        }

        const saved = await this.runs.createArtifact(
          runId,
          'draft_field',
          (field.list ? { field: field.key, items } : { field: field.key, text }) as any,
          toGrounds(cites),
        )

        taken.push(text)
        // 칩에 ULID 가 아니라 문서 이름이 찍히게 이름을 실어 보낸다.
        const shown = withLabels(saved.grounds, cites)
        drafts.push(
          field.list
            ? { field: field.key, text: null, items, artifactId: saved.artifactId, grounds: shown }
            : { field: field.key, text, artifactId: saved.artifactId, grounds: shown },
        )
      }

      for (const f of unknown) {
        drafts.push({ field: f, text: null, reason: 'unknown_field', grounds: [] })
      }

      // 호출이 죽었거나 형식을 어긴 것은 **실패로 닫는다** — 칸마다 사유는 위에서 받았지만,
      // 실행 이력에서 «완료»로 보이면 나중에 되짚을 때 아무 일도 없었던 것이 된다.
      if (failure) await this.runs.failRun(runId, failure)
      else await this.runs.completeRun(runId)

      return { runId, drafts }
    })
  }

  /** `POST /api/epics/:id/split` — 이슈로 쪼개기 (생성 안 함). `instruction` 은 draft 와 같다. */
  async split(epicId: string, actorId: string, instruction?: string): Promise<{
    runId: string
    candidates: Array<{
      title: string
      description: string
      dod: Array<{ id: string; text: string; checked: boolean }>
      size: number | null
      type: string
      grounds: Array<{ id: string; kind: string; refId: string; quote: string }>
      duplicateOf?: string
    }>
    /** 후보가 비었을 때 **왜** 비었는가. 있으면 화면이 그 사유를 띄운다. */
    reason?: string
    /** 후보는 나왔는데 근거를 못 대 버린 건수. `reason === 'no_cites'` 일 때만 뜻이 있다. */
    dropped?: number
  }> {
    const epic = await this.prisma.issue.findUnique({ where: { id: epicId } })
    if (!epic || epic.level !== 'epic') {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }

    const aiOk = await this.runs.checkAiAvailable()
    if (!aiOk) {
      throw new ServiceUnavailableException({
        code: 'ai_unavailable',
        message: 'AI가 연결되지 않았습니다. 관리자에게 문의하세요.',
      })
    }

    // 기존 하위 이슈 — 중복 판정용
    const existingChildren = await this.prisma.issue.findMany({
      where: { epicId, archived: false, level: { not: 'epic' } },
      select: { id: true, key: true, title: true },
    })

    // 근거 목록 — 사용자가 적어 준 요청 + 고른 팀 문서 절 + 문서 목록 줄
    const { sections, report } = await this.buildSections(epic, instruction)

    if (sections.length === 0) {
      // 근거가 없으면 후보도 만들지 않는다(R-87). 여기서 LLM 을 부르면 그 결과는
      // 팀 문서가 아니라 모델의 사전학습 지식이고, 화면에서는 구분되지 않는다.
      const runId = await this.runs.createRun({
        kind: 'split',
        originKind: 'epic',
        originId: epicId,
        actorId,
        input: { epicTitle: epic.title } as any,
      })
      await this.runs.completeRun(runId)
      return { runId, candidates: [], reason: 'no_sections' }
    }

    const context = renderSections(sections)
    const said = instruction?.trim()

    const prompt = `다음 에픽을 이슈로 쪼개세요. **한 사람이 며칠 안에 끝낼 수 있는 크기**로, 3~7건이면 충분합니다.

${CITE_RULE}
${said ? `\n사용자가 이 에픽에 대해 이렇게 적었습니다. **이 뜻을 그대로 살려 쪼개세요.**\n"""${said}"""\n` : ''}
에픽 제목: ${epic.title}
에픽 목표: ${epic.goal}
에픽 범위: ${epic.scope}

${splitItemRule('이슈', '- type: story(사용자에게 보이는 가치) / task(그 밖의 작업) / bug(고장) 중 하나.')}

근거 목록:
${context}

기존 하위 이슈:
${existingChildren.map((c) => `- ${c.key}: ${c.title}`).join('\n') || '(없음)'}

JSON 만 출력하세요.
형식: {"issues":[{"title":"...","description":"...","dod":["...","..."],"size":3,"type":"story","cites":[1,2]}]}`

    const runId = await this.runs.createRun({
      kind: 'split',
      originKind: 'epic',
      originId: epicId,
      actorId,
      input: { epicTitle: epic.title, instruction: instruction ?? null } as any,
    })
    return this.closing(runId, async () => {
      await this.runs.recordStep(runId, reportLabel(report), report)

      let candidates: any[] = []
      /**
       * **왜 비었는지를 들고 나온다.**
       *
       * 예전에는 세 갈래가 전부 «빈 후보»로 무너졌다 — 모델이 JSON 을 안 냈을 때,
       * 후보는 냈는데 근거를 못 댔을 때, 진짜로 낼 게 없을 때. 화면에는 셋 다
       * 「후보 0건 — 아직 만들어지지 않았습니다」로 떴다. **«아직»이 아니라 끝난 것이고**,
       * 사람은 2분을 기다린 뒤 그 문장을 보고 또 기다린다.
       *
       * 산출물도 단계도 안 남아 실행 이력으로도 못 따라갔다. 조용한 실패다.
       */
      let failure: 'llm_failed' | 'unparsable' | null = null
      try {
        const raw = await this.runs.callLlm(actorId, prompt, undefined, await this.images(epicId))
        const parsed = extractJson(raw)
        const list = Array.isArray(parsed) ? parsed : (parsed as { issues?: unknown } | null)?.issues
        if (Array.isArray(list)) candidates = list as any[]
        else failure = 'unparsable'
      } catch {
        failure = 'llm_failed'
      }

      // 근거 해석 + 중복 판정. 근거를 못 댄 후보는 버린다 — 후보 목록에 남으면
      // 사용자가 «근거 없음»인 줄 모르고 그대로 만들 수 있다.
      const cited = candidates
        .map((c: any) => ({ c, cites: resolveCites(c?.cites, sections) }))
        .filter(({ c, cites }) => typeof c?.title === 'string' && c.title.trim() !== '' && cites.length > 0)

      if (cited.length === 0) {
        // 무엇 때문에 비었는지 **셋을 구분해서** 남긴다. 화면이 그대로 읽어 준다.
        const dropped = candidates.length
        const reason = failure ?? (dropped > 0 ? 'no_cites' : 'empty')
        // 호출 자체가 깨진 것은 **실패로 남긴다** — 실행 이력에서 «완료»로 보이면
        // 나중에 되짚을 때 아무 일도 없었던 것이 된다. 산출물로는 못 남긴다(A-12:
        // 근거 없는 산출물은 저장하지 않는다). `terminalReason` 이 그 자리다.
        if (reason === 'llm_failed' || reason === 'unparsable') await this.runs.failRun(runId, reason)
        else await this.runs.completeRun(runId)
        return { runId, candidates: [], reason, dropped }
      }

      // 모델 응답을 그대로 저장하지 않고 정규화한다 — 산출물에 남는 후보와 화면에 뜬
      // 후보가 같아야 «그때 것 보기»가 성립한다.
      const normalized = cited.map(({ c, cites }) => {
        const item = normalizeSplitItem(c)
        const dup = findDuplicate(item.title, existingChildren)
        return {
          candidate: {
            ...item,
            type: typeof c.type === 'string' ? c.type : 'story',
            // **키를 싣는다** — 사람이 읽고 `#/issue?key=` 로 여는 것은 키다. ULID 는 읽을 수도 열 수도 없다.
            ...(dup ? { duplicateOf: dup.key } : {}),
          },
          cites,
        }
      })

      // 후보 전체가 인용한 절의 합집합을 산출물의 근거로 단다. 후보별 칩은 이 행들을
      // 가리킨다 — 별도 id 를 지어내면 칩을 눌러도 원문이 열리지 않는다.
      const saved = await this.runs.createArtifact(
        runId,
        'candidate',
        { candidates: normalized.map((n) => n.candidate) } as any,
        toGrounds(dedupeSections(normalized.flatMap((n) => n.cites))),
      )
      /*
        되찾는 키는 **저장할 때 쓴 그 변환**(`toGrounds`)으로 만든다. 문서 절 표기로만
        찾던 때에는 «내가 적은 내용»을 인용한 후보가 근거 칩을 통째로 잃었다 —
        사용자 입력 절의 refId 는 `스냅샷#앵커` 가 아니라 에픽 id 이기 때문이다.
      */
      const keyOf = (g: { kind: string; refId: string }) => `${g.kind}:${g.refId}`
      const byRef = new Map(saved.grounds.map((g) => [keyOf(g), g]))

      const result = normalized.map(({ candidate, cites }) => ({
        ...candidate,
        grounds: cites
          .map((sec) => {
            const g = byRef.get(keyOf(toGrounds([sec])[0]!))
            return g ? { ...g, label: groundLabel(sec) } : undefined
          })
          .filter((g): g is NonNullable<typeof g> => g !== undefined),
      }))

      await this.runs.completeRun(runId)

      return { runId, candidates: result }
    })
  }

  /** `POST /api/epics/:id/split/dedupe` — 후보 중복 재판정 */
  async dedupe(epicId: string, candidates: Array<{ title: string; id?: string }>): Promise<{
    candidates: Array<{ title: string; duplicateOf?: string }>
  }> {
    const existingChildren = await this.prisma.issue.findMany({
      where: { epicId, archived: false, level: { not: 'epic' } },
      select: { id: true, key: true, title: true },
    })

    return {
      candidates: candidates.map((c) => {
        const dup = findDuplicate(c.title ?? '', existingChildren)
        return {
          title: c.title,
          ...(dup ? { duplicateOf: dup.key } : {}),
        }
      }),
    }
  }

  /**
   * `POST /api/issues/bulk` — 선택한 N건 만들기 (원자적).
   *
   * 직접 생성(`POST /api/issues`)과 **같은 것을 남긴다** — 생성 활동 한 줄과 `issue.created`
   * 발화. 예전에는 둘 다 없어서, 쪼개기로 만든 이슈는 활동 이력이 빈 채로 시작했고
   * «이슈가 생기면» 규칙이 이 길로 생긴 이슈에서만 돌지 않았다.
   *
   * 새 이슈는 **에픽의 프로젝트**에 선다 — 프로젝트를 따로 받지 않으므로 갈라질 수 없다.
   */
  async bulkCreate(epicId: string, items: Array<{
    title: string
    description?: string
    dod: Array<{ id: string; text: string; checked: boolean }>
    size: number | null
    type: string
  }>, runId: string, actorId: string): Promise<{
    items: Array<{ id: string; key: string; title: string }>
    undoToken: string
  }> {
    const epic = await this.prisma.issue.findUnique({ where: { id: epicId } })
    if (!epic || epic.archived) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    // 에픽이 아닌 이슈 밑에 «에픽 하위»로 세우면 맥락 경계(A-9)가 엉뚱한 이슈에 걸린다.
    if (epic.level !== 'epic') {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '에픽을 찾을 수 없습니다.' })
    }

    // 고른 N건이 정확히 N건 만들어져야 한다 — 제목 빈 후보를 조용히 빼면 몇 건이 빠졌는지 아무도 모른다.
    if (!Array.isArray(items) || items.length === 0) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '만들 이슈가 없습니다.' })
    }
    if (items.some((i) => typeof i?.title !== 'string' || i.title.trim() === '')) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '제목이 빈 후보가 있습니다.' })
    }

    /*
      **이미 있는 것과 같은 제목은 만들지 않는다**(기획서 §9-12). 화면은 겹치는 후보의 체크를 풀지만,
      재판정 답이 늦거나 API 를 직접 부르면 그대로 지나가 같은 이슈가 둘 선다 — 마지막 문은 서버다.
      고른 것끼리 같은 제목도 막는다. 일부만 만들지 않는다: N건을 골랐으면 N건이거나 0건이다.
    */
    const existingChildren = await this.prisma.issue.findMany({
      where: { epicId, archived: false, level: { not: 'epic' } },
      select: { key: true, title: true },
    })
    const clash = items
      .map((i, n) => ({ title: i.title, dup: findDuplicate(i.title, existingChildren), twin: items.slice(0, n).some((o) => sameTitle(o.title, i.title)) }))
      .filter((x) => x.dup || x.twin)
    if (clash.length > 0) {
      const what = clash.map((x) => (x.dup ? `«${x.title.trim()}»(${x.dup.key})` : `«${x.title.trim()}»`)).join(', ')
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '이미 있는 이슈와 제목이 같은 후보가 있습니다.',
        detail: `이미 있는 이슈와 제목이 같은 후보가 있습니다 — ${what}`,
      })
    }

    const project = await this.prisma.project.findUnique({ where: { id: epic.projectId } })
    if (!project) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    // 새 이슈의 상태 — 직접 생성(POST /api/issues)과 같은 첫 상태를 받는다.
    // 예전에는 안 넣어서, 쪼개기로 만든 이슈는 상태가 없어 보드에 못 올라갔다.
    const firstStatus = await this.prisma.status.findFirst({
      where: { projectId: project.id },
      orderBy: { order: 'asc' },
    })

    // 원자적 생성
    const created = await this.prisma.$transaction(async (tx) => {
      const results: Array<{ id: string; key: string; title: string }> = []
      for (const item of items) {
        const counter = await tx.issueCounter.upsert({
          where: { projectId: project.id },
          create: { projectId: project.id, next: 2 },
          update: { next: { increment: 1 } },
        })
        const key = `${project.key}-${counter.next - 1}`
        const id = ulid()
        const title = item.title.trim()
        await tx.issue.create({
          data: {
            id,
            projectId: project.id,
            key,
            // 모델이 엉뚱한 타입(subtask·epic 등)을 내도 standard 셋 밖은 받지 않는다
            typeKey: ['story', 'task', 'bug'].includes(item.type) ? item.type : 'story',
            level: 'standard',
            title,
            // 설명까지 함께 넣는다 — 안 넣으면 만들어진 이슈는 제목만 남고,
            // 후보 화면에서 읽고 고른 그 문장이 어디에도 안 남는다.
            descript: item.description?.trim() ? item.description.trim() : '',
            reporterId: actorId,
            epicId,
            statusId: firstStatus?.id ?? null,
            dod: (Array.isArray(item.dod) ? item.dod : []) as any,
            size: Number.isInteger(item.size) && (item.size as number) >= 0 ? item.size : null,
          },
        })
        await tx.activity.create({
          data: { id: ulid(), issueId: id, actorKind: 'human', actorId, field: 'created', after: { key, title } },
        })
        results.push({ id, key, title })
      }
      return results
    })

    // 다 들어간 **뒤에** 규칙을 물린다 — 트랜잭션 안에서 부르면 아직 없는 이슈를 규칙이 찾는다.
    for (const c of created) this.rules.fire({ kind: 'issue.created', issueId: c.id, projectId: project.id })

    // 이 후보를 **실제로 썼다**는 사실을 실행에 남긴다 — 되짚기가 「반영 안 됨」으로
    // 읽으면 나중에 「이 AI 초안을 진짜 썼나」에 기록이 아니라고 답한다.
    if (runId) await this.runs.acceptArtifactsOfKind(runId, 'candidate', actorId)

    // 되돌리기 토큰 — 10초 내 되돌리기 가능. 메모리에 둔다(단일 api 프로세스).
    // **만든 사람만** 되돌린다 — 토큰만 있으면 남이 방금 만든 이슈를 보관할 수 있었다.
    this.sweepUndo()
    const undoToken = ulid()
    this.undoStore.set(undoToken, { epicId, ownerId: actorId, items: created.map((c) => c.id), createdAt: Date.now() })

    return { items: created, undoToken }
  }

  /** 되돌리기 — 만든 사람이 10초 안에. 남의 토큰은 «없는 것»으로 답한다(있다는 사실도 안 알린다). */
  async undo(undoToken: string, actorId: string): Promise<void> {
    this.sweepUndo()
    const entry = this.undoStore.get(undoToken)
    if (!entry || entry.ownerId !== actorId) {
      throw new NotFoundException({ code: 'target_gone', message: '되돌리기 기한이 지났습니다.' })
    }

    await this.prisma.issue.updateMany({
      where: { id: { in: entry.items } },
      data: { archived: true },
    })
    this.undoStore.delete(undoToken)
  }

  private readonly undoStore = new Map<string, { epicId: string; ownerId: string; items: string[]; createdAt: number }>()

  /** 기한이 지난 토큰을 치운다 — 안 치우면 아무도 안 누른 토큰이 프로세스가 살아 있는 내내 쌓인다. */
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


  /**
   * 근거 목록 = «사용자가 적어 준 요청» + «승인된 팀 문서 절».
   *
   * 사용자 입력이 앞이다. 뒤에 두면 문서가 많은 에픽에서 번호가 밀려
   * 모델이 정작 사용자가 시킨 말을 인용하지 않는다.
   */
  private async buildSections(
    epic: { id: string; title: string; goal: string; scope: string },
    instruction?: string,
  ): Promise<{ sections: Section[]; report: DocContextReport }> {
    const epicId = epic.id
    const said = instruction?.trim()
    /*
      **팀 문서는 고른다** — 이 에픽 + 전체 공통의 승인본을 전부 싣지 않는다(`doc-context.ts`).
      기준 글은 사람이 적은 요청과 에픽의 제목·목표·범위다. 맞는 문서는 맞는 절만, 나머지는
      한 줄 목록으로. 이 자리는 한 번에 JSON 을 받으므로 «펼치기» 는 없다 — 목록 줄을 인용하면
      «문서 요약» 근거가 된다.
    */
    const docs = await selectDocContext(this.prisma, {
      epicId,
      query: [said ?? '', epic.title, epic.goal, epic.scope].join('\n'),
      budgetTokens: docBudget(await this.runs.inputRoom()),
    })
    const base = said ? [userInstructionSection(epicId, said), ...docs.sections] : docs.sections
    // 에픽에 붙인 사진도 근거다 — 회의실 화이트보드를 찍어 올리는 것이 가장 자연스러운
    // 입력 방식인데, 지금까지 그 사진은 사람만 봤다.
    // 그림이 아닌 첨부와 팀 문서의 첨부는 **요약만** 싣는다 — 원문은 맥락을 통째로 먹는다.
    const [images, digests] = await Promise.all([
      this.imageSections(epicId),
      this.digestSections(epicId),
    ])
    // 목록 줄은 맨 뒤다 — 본문을 실은 절이 앞 번호를 받는다.
    return { sections: [...base, ...images, ...digests, ...docs.catalog], report: docs.report }
  }

  /** 그림이 아닌 첨부 + 이 에픽이 읽는 문서의 첨부. 규칙은 `AttachmentDigestService` 한 곳에 있다. */
  private async digestSections(epicId: string): Promise<Section[]> {
    const [mine, docs] = await Promise.all([
      this.digests.sectionsFor({ issueId: epicId }, DIGEST_LIST_LIMIT, { skipImages: true }),
      this.digests.sectionsFor({ epicId }, DIGEST_LIST_LIMIT),
    ])
    return [...mine, ...docs]
  }

  /** 첨부 그림을 근거 절로. 규칙은 `AttachmentService` 한 곳에 있다(이슈 AI 와 공유). */
  private imageSections(epicId: string): Promise<Section[]> {
    return this.attachments.imageSectionsFor(epicId, loadConfig().LLM_VISION_MAX_IMAGES)
  }

  /** 모델에 실을 그림. */
  private images(epicId: string): Promise<VisionImage[]> {
    return this.attachments.imagesFor(epicId, loadConfig().LLM_VISION_MAX_IMAGES)
  }
}
