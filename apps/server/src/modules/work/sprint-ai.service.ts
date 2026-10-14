import { Injectable, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { RunService } from '../llm/run.service.js'
import { RuleRunnerService } from '../automation/rule-runner.service.js'
import {
  CITE_RULE,
  extractJson,
  renderSections,
  resolveCites,
  toGrounds,
  withLabels,
  userInstructionSection,
  type Section,
} from '../llm/grounding.js'

/** 담은 것을 되돌릴 수 있는 시간 — 화면의 «되돌리기» 토스트와 같은 10초. */
const UNDO_TTL_MS = 10_000

/**
 * 스프린트 AI — «이번 스프린트에 무엇을 할지» 를 자연어로 받아 **스토리 후보**로 쪼갠다.
 *
 * 에픽의 «이슈로 쪼개기»와 같은 뼈대이지만 다루는 것이 다르다:
 * - 근거는 **사람이 적어 준 계획**이다. 스프린트 계획은 문서에 먼저 적히지 않는다 —
 *   회의에서 말로 정해지고, 그걸 옮겨 적는 사람이 이 화면 앞에 앉아 있다.
 * - **누가 할지까지 받는다.** 「보라가 결제 붙이고 준이 정산 화면」처럼 사람 이름이
 *   섞여 들어오므로, 팀원 명단과 맞춰 담당자를 미리 꽂아 준다.
 *
 * **아무것도 만들지 않는다.** 후보만 돌려주고, 사람이 승인한 것만 `commit` 이 만든다
 * — AI 가 이슈를 자기 판단으로 늘리지 않는다는 규칙(R-87)은 여기서도 같다.
 */
@Injectable()
export class SprintAiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: RunService,
    private readonly rules: RuleRunnerService,
  ) {}

  /** `POST /api/sprints/:id/plan` — 스토리 후보 (생성 안 함) */
  async plan(sprintId: string, actorId: string, instruction: string): Promise<{
    runId: string
    candidates: Array<{
      title: string
      description: string
      dod: Array<{ id: string; text: string; checked: boolean }>
      size: number | null
      type: string
      assigneeId: string | null
      assigneeName: string | null
      epicId: string | null
      grounds: Array<{ id: string; kind: string; refId: string; quote: string }>
      duplicateOf?: string
    }>
    /** 후보가 비었을 때 **왜** 비었는가 — 쪼개기와 같은 갈래(`llm_failed`·`unparsable`·`empty`). */
    reason?: string
  }> {
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } })
    if (!sprint) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    const said = instruction?.trim()
    if (!said) {
      // 시킬 말이 없으면 근거가 없다. 여기서 모델을 부르면 나오는 것은 팀의 계획이
      // 아니라 모델의 상상이고, 화면에서는 둘이 구별되지 않는다(A-14).
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '무엇을 할 스프린트인지 적어 주세요.',
        detail: '무엇을 할 스프린트인지 적어 주세요.',
      })
    }

    const aiOk = await this.runs.checkAiAvailable()
    if (!aiOk) {
      throw new ServiceUnavailableException({
        code: 'ai_unavailable',
        message: 'AI가 연결되지 않았습니다. 관리자에게 문의하세요.',
      })
    }

    const [members, existing, epics] = await Promise.all([
      this.prisma.user.findMany({ where: { active: true }, select: { id: true, name: true } }),
      this.prisma.issue.findMany({
        where: { sprintId, archived: false },
        select: { id: true, key: true, title: true },
      }),
      this.prisma.issue.findMany({
        where: { projectId: sprint.projectId, level: 'epic', archived: false },
        select: { id: true, title: true },
      }),
    ])

    // 근거는 사용자가 적어 준 계획 하나다 — 이것이 [1]번이 된다
    const sections: Section[] = [userInstructionSection(sprintId, said)]
    const context = renderSections(sections)

    const prompt = `다음 스프린트에 담을 **스토리**를 쪼개세요.

${CITE_RULE}

스프린트: ${sprint.name}${sprint.goal ? ` (목표: ${sprint.goal})` : ''}
기간: ${sprint.startsOn.toISOString().slice(0, 10)} ~ ${sprint.endsOn.toISOString().slice(0, 10)}

담당 후보(이 명단에 있는 이름만 쓰세요. 정할 수 없으면 null):
${members.map((m) => `- ${m.name}`).join('\n') || '(없음)'}

에픽(해당하면 제목을 그대로 쓰고, 없으면 null):
${epics.map((e) => `- ${e.title}`).join('\n') || '(없음)'}

이미 이 스프린트에 담긴 이슈(같은 것을 또 만들지 마세요):
${existing.map((e) => `- ${e.key}: ${e.title}`).join('\n') || '(없음)'}

사용자가 이번 스프린트에 대해 이렇게 적었습니다. **이 뜻대로 쪼개세요.**
"""${said}"""

근거 목록:
${context}

규칙:
- 한 스토리는 **한 사람이 며칠 안에 끝낼 수 있는 크기**로 쪼갠다.
- 제목은 «무엇을 한다»로 쓴다. 「~ 개선」처럼 두루뭉술한 말은 쓰지 않는다.
- description 에는 이 스토리가 무엇인지 한두 문장으로 적는다.
- assignee 는 위 명단의 이름 그대로 쓰거나 null.
- size 는 1/2/3/5/8/13 중 하나.
- type 은 story/task/bug 중 하나.

JSON 만 출력하세요.
형식: {"stories":[{"title":"...","description":"...","dod":["...","..."],"size":3,"type":"story","assignee":"이름 또는 null","epic":"에픽 제목 또는 null","cites":[1]}]}`

    const runId = await this.runs.createRun({
      kind: 'sprint_plan',
      originKind: 'sprint',
      originId: sprintId,
      actorId,
      input: { sprintName: sprint.name, instruction: said } as any,
    })
    return this.closing(runId, async () => {
      /*
        **호출·형식 실패는 빈 후보가 아니다.** 예전에는 둘 다 «후보 0건»으로 삼키고 실행을
        «완료»로 닫았다 — 화면은 「쪼갤 것을 찾지 못했습니다」를 띄웠고, 사람은 계획을 더
        구체적으로 고쳐 쓰며 다시 기다렸다. 깨진 호출은 실행을 «실패»로 닫고 사유를 돌려준다.
      */
      let raw: unknown[] = []
      let failure: 'llm_failed' | 'unparsable' | null = null
      try {
        const text = await this.runs.callLlm(actorId, prompt)
        const parsed = extractJson(text)
        const list = Array.isArray(parsed) ? parsed : (parsed as { stories?: unknown } | null)?.stories
        if (Array.isArray(list)) raw = list
        else failure = 'unparsable'
      } catch {
        failure = 'llm_failed'
      }

      // 이름 → id. 모델이 명단 밖 이름을 지어내면 담당 없음으로 떨어뜨린다.
      const byName = new Map(members.map((m) => [m.name.trim(), m.id]))
      const epicByTitle = new Map(epics.map((e) => [e.title.trim(), e.id]))

      const cited = raw
        .map((c: any) => ({ c, cites: resolveCites(c?.cites, sections) }))
        .filter(({ c }) => typeof c?.title === 'string' && c.title.trim() !== '')

      if (cited.length === 0) {
        if (failure) await this.runs.failRun(runId, failure)
        else await this.runs.completeRun(runId)
        return { runId, candidates: [], reason: failure ?? 'empty' }
      }

      // 후보 전체가 같은 근거(사용자 계획)를 가리킨다 — 근거 행은 한 벌만 저장한다
      const saved = await this.runs.createArtifact(
        runId,
        'sprint_plan',
        { count: cited.length } as any,
        toGrounds(sections),
      )
      await this.runs.completeRun(runId)

      // 칩에 ULID 가 아니라 문서 이름이 찍히게 이름을 실어 보낸다.
      const shown = withLabels(saved.grounds, sections)

      const candidates = cited.map(({ c }) => {
        const title = String(c.title).trim()
        const dup = existing.find((e) => e.title.trim() === title)
        const name = typeof c.assignee === 'string' ? c.assignee.trim() : ''
        const epicTitle = typeof c.epic === 'string' ? c.epic.trim() : ''
        return {
          title,
          description: typeof c.description === 'string' ? c.description.trim() : '',
          dod: (Array.isArray(c.dod) ? c.dod : [])
            .filter((t: unknown) => typeof t === 'string' && t.trim())
            .map((text: string) => ({ id: ulid(), text: text.trim(), checked: false })),
          size: typeof c.size === 'number' ? c.size : null,
          type: ['story', 'task', 'bug'].includes(c.type) ? c.type : 'story',
          assigneeId: byName.get(name) ?? null,
          assigneeName: byName.has(name) ? name : null,
          epicId: epicByTitle.get(epicTitle) ?? null,
          grounds: shown,
          ...(dup ? { duplicateOf: dup.key } : {}),
        }
      })

      return { runId, candidates }
    })
  }

  /**
   * `POST /api/sprints/:id/plan/commit` — 승인한 것만 만든다.
   *
   * 화면이 보낸 것을 그대로 만든다 — 사람이 제목·담당·크기를 고쳤을 수 있으므로
   * 여기서 AI 응답을 다시 읽지 않는다. **승인한 내용이 정본이다.**
   */
  async commit(
    sprintId: string,
    actorId: string,
    items: Array<{
      title: string
      description?: string
      dod?: Array<{ id: string; text: string; checked: boolean }>
      size?: number | null
      type?: string
      assigneeId?: string | null
      epicId?: string | null
    }>,
    runId?: string,
  ): Promise<{ items: Array<{ id: string; key: string; title: string }>; undoToken: string }> {
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } })
    if (!sprint) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    // 닫힌 스프린트에 담으면 그 이슈는 어느 판에도 안 뜨고 이월 대상에서도 빠진다.
    if (sprint.state === 'closed') {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '닫힌 스프린트에는 이슈를 담을 수 없습니다.' })
    }

    const project = await this.prisma.project.findUnique({ where: { id: sprint.projectId } })
    if (!project) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    /*
      후보의 에픽은 화면이 보낸 id 다 — 사람이 고쳤을 수 있다. **이 프로젝트의 살아 있는 에픽**
      인지 본다. 아니면 이슈는 없는 에픽·남의 프로젝트 에픽을 맥락 경계(A-9)로 들고 태어난다.
    */
    const epicIds = [...new Set(items.map((i) => i.epicId).filter((e): e is string => !!e))]
    if (epicIds.length > 0) {
      const epics = await this.prisma.issue.findMany({
        where: { id: { in: epicIds } },
        select: { id: true, level: true, projectId: true, archived: true },
      })
      const live = new Set(
        epics.filter((e) => e.level === 'epic' && e.projectId === project.id && !e.archived).map((e) => e.id),
      )
      if (epicIds.some((id) => !live.has(id))) {
        throw new UnprocessableEntityException({ code: 'validation_failed', message: '에픽을 찾을 수 없습니다.' })
      }
    }

    // 새 이슈의 첫 상태 — 직접 생성과 같은 자리에서 출발해야 판에 올라간다
    const firstStatus = await this.prisma.status.findFirst({
      where: { projectId: project.id },
      orderBy: { order: 'asc' },
    })

    const created = await this.prisma.$transaction(async (tx) => {
      const out: Array<{ id: string; key: string; title: string }> = []
      for (const item of items) {
        const title = item.title?.trim()
        if (!title) continue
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
            typeKey: ['story', 'task', 'bug'].includes(item.type ?? '') ? item.type! : 'story',
            level: 'standard',
            title,
            descript: item.description ?? '',
            reporterId: actorId,
            assigneeId: item.assigneeId || null,
            epicId: item.epicId || null,
            sprintId,
            statusId: firstStatus?.id ?? null,
            dod: (Array.isArray(item.dod) ? item.dod : []) as any,
            size: item.size ?? null,
          },
        })
        await tx.activity.create({
          data: {
            id: ulid(),
            issueId: id,
            actorKind: 'human',
            actorId,
            field: 'created',
            after: { key, title, sprintId } as any,
          },
        })
        out.push({ id, key, title })
      }
      return out
    })

    // 다 들어간 **뒤에** 규칙을 물린다 — 직접 생성과 같이 «이슈가 생기면» 규칙이 돈다.
    // 트랜잭션 안에서 부르면 아직 없는 이슈를 규칙이 찾는다.
    for (const c of created) this.rules.fire({ kind: 'issue.created', issueId: c.id, projectId: project.id })

    // 후보를 실제로 썼다는 사실을 실행에 남긴다 — 안 남기면 되짚기가 «반영 안 됨»이라 적는다.
    if (runId) await this.runs.acceptArtifactsOfKind(runId, 'sprint_plan', actorId)

    // **만든 사람만** 되돌린다 — 토큰만 있으면 남이 방금 담은 이슈를 보관할 수 있었다.
    this.sweepUndo()
    const undoToken = ulid()
    this.undoStore.set(undoToken, { ownerId: actorId, ids: created.map((c) => c.id), createdAt: Date.now() })
    return { items: created, undoToken }
  }

  /** 되돌리기 — 에픽 쪽과 같은 10초 창·같은 주인 규칙. */
  async undo(undoToken: string, actorId: string): Promise<void> {
    this.sweepUndo()
    const entry = this.undoStore.get(undoToken)
    if (!entry || entry.ownerId !== actorId) {
      throw new NotFoundException({ code: 'target_gone', message: '되돌리기 기한이 지났습니다.' })
    }
    await this.prisma.issue.updateMany({ where: { id: { in: entry.ids } }, data: { archived: true } })
    this.undoStore.delete(undoToken)
  }

  private readonly undoStore = new Map<string, { ownerId: string; ids: string[]; createdAt: number }>()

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
}
