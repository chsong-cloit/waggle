import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { RunService } from '../llm/run.service.js'
import {
  CITE_RULE,
  dedupeSections,
  docSectionRef,
  extractJson,
  renderSections,
  resolveCites,
  toGrounds,
  userInstructionSection,
  type Section,
} from '../llm/grounding.js'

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
    const sections = await this.loadSections(epicId)
    if (sections.length === 0) {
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
   */
  async draft(epicId: string, actorId: string, fields: string[], instruction?: string): Promise<{
    runId: string
    drafts: Array<{ field: string; text: string | null; reason?: string; grounds: Array<{ id: string; kind: string; refId: string; quote: string }> }>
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

    // AI 가 읽는 것은 승인 스냅샷의 «절»이다 — 문서 통째가 아니라 절 단위여야
    // 근거 칩이 문단으로 착지한다(R-16). 사용자가 적어 준 요청은 **맨 앞**에 둔다.
    const sections = await this.buildSections(epicId, instruction)

    if (sections.length === 0) {
      return {
        runId: '',
        drafts: fields.map((f) => ({ field: f, text: null, reason: 'no_grounds', grounds: [] })),
      }
    }

    const context = renderSections(sections)

    // Run 생성
    const runId = await this.runs.createRun({
      kind: 'epic_draft',
      originKind: 'epic',
      originId: epicId,
      actorId,
      input: { fields, epicTitle: epic.title, instruction: instruction ?? null } as any,
    })

    const drafts: Array<{ field: string; text: string | null; reason?: string; grounds: any[] }> = []

    for (const field of fields) {
      const prompt = this.buildPrompt(field, epic.title, context, instruction)
      try {
        const raw = await this.runs.callLlm(prompt)
        const parsed = extractJson(raw) as { text?: unknown; cites?: unknown } | null
        const text = typeof parsed?.text === 'string' ? parsed.text.trim() : ''
        const cites = resolveCites(parsed?.cites, sections)

        // 근거를 못 댔으면 만들지 않는다(R-87). 다만 **왜 못 댔는지는 구분한다** —
        // 「문서에 쓸 근거가 없다」와 「AI가 형식을 어겼다」는 고치는 방법이 다르다.
        // 둘 다 «근거 없음»으로 뭉개면 사용자는 문서를 아무리 올려도 안 되는 이유를 모른다.
        if (!parsed) {
          drafts.push({ field, text: null, reason: 'llm_format', grounds: [] })
          continue
        }
        if (!text) {
          drafts.push({ field, text: null, reason: 'llm_empty', grounds: [] })
          continue
        }
        if (cites.length === 0) {
          drafts.push({ field, text: null, reason: 'no_grounds', grounds: [] })
          continue
        }

        const saved = await this.runs.createArtifact(
          runId,
          'draft_field',
          { field, text } as any,
          toGrounds(cites),
        )

        drafts.push({ field, text, grounds: saved.grounds })
      } catch {
        // 호출 자체가 실패한 것 — 근거가 없는 것과 다르다
        drafts.push({ field, text: null, reason: 'llm_error', grounds: [] })
      }
    }

    await this.runs.completeRun(runId)

    return { runId, drafts }
  }

  /** `POST /api/epics/:id/split` — 이슈로 쪼개기 (생성 안 함). `instruction` 은 draft 와 같다. */
  async split(epicId: string, actorId: string, instruction?: string): Promise<{
    runId: string
    candidates: Array<{
      title: string
      dod: Array<{ id: string; text: string; checked: boolean }>
      size: number | null
      type: string
      grounds: Array<{ id: string; kind: string; refId: string; quote: string }>
      duplicateOf?: string
    }>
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

    // 근거 목록 — 사용자가 적어 준 요청 + 팀 문서 절
    const sections = await this.buildSections(epicId, instruction)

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
      return { runId, candidates: [] }
    }

    const context = renderSections(sections)
    const said = instruction?.trim()

    const prompt = `다음 에픽을 이슈로 쪼개세요. 각 이슈의 제목, 완료 조건(DoD), 크기(1/2/3/5/8/13/21 중 하나), 타입(story/task/bug), 근거 절 번호(cites)를 반환하세요.

${CITE_RULE}
${said ? `\n사용자가 이 에픽에 대해 이렇게 적었습니다. **이 뜻을 그대로 살려 쪼개세요.**\n"""${said}"""\n` : ''}
에픽 제목: ${epic.title}
에픽 목표: ${epic.goal}
에픽 범위: ${epic.scope}

근거 목록:
${context}

기존 하위 이슈:
${existingChildren.map((c) => `- ${c.key}: ${c.title}`).join('\n') || '(없음)'}

JSON 만 출력하세요.
형식: {"issues":[{"title":"...","dod":["...","..."],"size":3,"type":"story","cites":[1,2]}]}`

    const runId = await this.runs.createRun({
      kind: 'split',
      originKind: 'epic',
      originId: epicId,
      actorId,
      input: { epicTitle: epic.title, instruction: instruction ?? null } as any,
    })

    let candidates: any[] = []
    try {
      const raw = await this.runs.callLlm(prompt)
      const parsed = extractJson(raw)
      const list = Array.isArray(parsed) ? parsed : (parsed as { issues?: unknown } | null)?.issues
      if (Array.isArray(list)) candidates = list as any[]
    } catch {
      // 파싱 실패 → 빈 후보
    }

    // 근거 해석 + 중복 판정. 근거를 못 댄 후보는 버린다 — 후보 목록에 남으면
    // 사용자가 «근거 없음»인 줄 모르고 그대로 만들 수 있다.
    const cited = candidates
      .map((c: any) => ({ c, cites: resolveCites(c?.cites, sections) }))
      .filter(({ c, cites }) => typeof c?.title === 'string' && c.title.trim() !== '' && cites.length > 0)

    if (cited.length === 0) {
      await this.runs.completeRun(runId)
      return { runId, candidates: [] }
    }

    // 모델 응답을 그대로 저장하지 않고 정규화한다 — 산출물에 남는 후보와 화면에 뜬
    // 후보가 같아야 «그때 것 보기»가 성립한다.
    const normalized = cited.map(({ c, cites }) => {
      const dup = existingChildren.find((e) => e.title === c.title)
      return {
        candidate: {
          title: c.title as string,
          dod: (Array.isArray(c.dod) ? c.dod : []).map((text: string) => ({ id: ulid(), text, checked: false })),
          size: typeof c.size === 'number' ? c.size : null,
          type: typeof c.type === 'string' ? c.type : 'story',
          ...(dup ? { duplicateOf: dup.id } : {}),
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
    const byRef = new Map(saved.grounds.map((g) => [g.refId, g]))

    const result = normalized.map(({ candidate, cites }) => ({
      ...candidate,
      grounds: cites
        .map((sec) => byRef.get(docSectionRef(sec.snapshotId, sec.anchor)))
        .filter((g): g is NonNullable<typeof g> => g !== undefined),
    }))

    await this.runs.completeRun(runId)

    return { runId, candidates: result }
  }

  /** `POST /api/epics/:id/split/dedupe` — 후보 중복 재판정 */
  async dedupe(epicId: string, candidates: Array<{ title: string; id?: string }>): Promise<{
    candidates: Array<{ title: string; duplicateOf?: string }>
  }> {
    const existingChildren = await this.prisma.issue.findMany({
      where: { epicId, archived: false, level: { not: 'epic' } },
      select: { id: true, title: true },
    })

    return {
      candidates: candidates.map((c) => {
        const dup = existingChildren.find((e) => e.title === c.title)
        return {
          title: c.title,
          ...(dup ? { duplicateOf: dup.id } : {}),
        }
      }),
    }
  }

  /** `POST /api/issues/bulk` — 선택한 N건 만들기 (원자적) */
  async bulkCreate(epicId: string, items: Array<{
    title: string
    dod: Array<{ id: string; text: string; checked: boolean }>
    size: number | null
    type: string
  }>, _runId: string, actorId: string): Promise<{
    items: Array<{ id: string; key: string; title: string }>
    undoToken: string
  }> {
    const epic = await this.prisma.issue.findUnique({ where: { id: epicId } })
    if (!epic) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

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
        await tx.issue.create({
          data: {
            id,
            projectId: project.id,
            key,
            // 모델이 엉뚱한 타입(subtask·epic 등)을 내도 standard 셋 밖은 받지 않는다
            typeKey: ['story', 'task', 'bug'].includes(item.type) ? item.type : 'story',
            level: 'standard',
            title: item.title,
            reporterId: actorId,
            epicId,
            statusId: firstStatus?.id ?? null,
            dod: (Array.isArray(item.dod) ? item.dod : []) as any,
            size: item.size,
          },
        })
        results.push({ id, key, title: item.title })
      }
      return results
    })

    // 되돌리기 토큰 — 10초 내 되돌리기 가능
    const undoToken = ulid()
    // 메모리에 저장 (10초 TTL) — 실제 구현에서는 Redis 등 사용
    this.undoStore.set(undoToken, { epicId, items: created.map((c) => c.id), createdAt: Date.now() })

    return { items: created, undoToken }
  }

  /** 되돌리기 */
  async undo(undoToken: string): Promise<void> {
    const entry = this.undoStore.get(undoToken)
    if (!entry) {
      throw new NotFoundException({ code: 'target_gone', message: '되돌리기 기한이 지났습니다.' })
    }
    if (Date.now() - entry.createdAt > 10_000) {
      this.undoStore.delete(undoToken)
      throw new NotFoundException({ code: 'target_gone', message: '되돌리기 기한이 지났습니다.' })
    }

    await this.prisma.issue.updateMany({
      where: { id: { in: entry.items } },
      data: { archived: true },
    })
    this.undoStore.delete(undoToken)
  }

  private undoStore = new Map<string, { epicId: string; items: string[]; createdAt: number }>()

  /**
   * AI 가 읽을 절 — 팀 문서 승인본 + 이 에픽 소속 문서의 **최신 스냅샷**.
   *
   * `Doc.body`(편집 중)는 절대 싣지 않는다. 승인 전 본문을 근거로 쓰면 문서를 고치는
   * 순간 과거 산출물의 근거가 조용히 바뀌고, «그때 무엇을 보고 만들었나»를 잃는다.
   */
  private async loadSections(epicId: string): Promise<Section[]> {
    const docs = await this.prisma.doc.findMany({
      where: { OR: [{ state: 'team' }, { epicId }] },
      include: {
        snapshots: {
          orderBy: { approvedAt: 'desc' },
          take: 1,
          include: { sections: { orderBy: { order: 'asc' } } },
        },
      },
    })

    const out: Section[] = []
    for (const doc of docs) {
      const snap = doc.snapshots[0]
      if (!snap) continue // 아직 승인 전 — AI 가 읽을 판이 없다
      for (const sec of snap.sections) {
        if (!sec.body.trim()) continue // 빈 절은 인용 번호만 낭비한다
        out.push({
          docId: doc.id,
          docTitle: doc.title,
          snapshotId: snap.id,
          anchor: sec.anchor,
          heading: sec.heading,
          body: sec.body,
        })
      }
    }
    return out
  }

  /**
   * 근거 목록 = «사용자가 적어 준 요청» + «승인된 팀 문서 절».
   *
   * 사용자 입력이 앞이다. 뒤에 두면 문서가 많은 에픽에서 번호가 밀려
   * 모델이 정작 사용자가 시킨 말을 인용하지 않는다.
   */
  private async buildSections(epicId: string, instruction?: string): Promise<Section[]> {
    const docs = await this.loadSections(epicId)
    const said = instruction?.trim()
    return said ? [userInstructionSection(epicId, said), ...docs] : docs
  }

  private buildPrompt(field: string, epicTitle: string, context: string, instruction?: string): string {
    const fieldLabel = field === 'goal' ? '목표' : field === 'scope' ? '범위' : field === 'dod' ? '완료 조건' : field
    const said = instruction?.trim()
    return `다음 에픽의 «${fieldLabel}»을(를) 작성하세요.

${CITE_RULE}
${said ? `\n사용자가 이 에픽에 대해 이렇게 적었습니다. **이 뜻을 그대로 살려 쓰세요.**\n"""${said}"""\n` : ''}
에픽 제목: ${epicTitle}

근거 목록:
${context}

«${fieldLabel}»만 간결하고 명확하게 쓰고, JSON 만 출력하세요.
제목이나 필드 이름을 되풀이하는 문장(예: 「이 에픽의 목표를 정의한다」)은 쓰지 마세요 — 내용을 쓰세요.
형식: {"text":"...","cites":[1,2]}`
  }
}
