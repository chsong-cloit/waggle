import { BadRequestException, Injectable } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { RunService } from '../llm/run.service.js'
import { extractJson } from '../llm/grounding.js'
import { currentProjectId } from '../../current-project.js'
import { IssueService } from '../work/issue.service.js'
import { EpicService } from '../work/epic.service.js'
import { SprintService } from '../work/sprint.service.js'
import { TransitionService } from '../work/transition.service.js'
import { samePath } from './paths.js'
import { epicByFolderName, placementPrompt, resolvePlacement, type EpicCandidate, type IssueCandidate } from './placement.js'

/** 어디서 시작한 일인가 — 새 이슈의 본문 끝에 적는다(「보고자」 칸에는 사람이 들어가지만 사람이 앉아서 쓴 이슈가 아니다). */
export type WorkOrigin = 'coding_session' | 'mcp'

const ORIGIN_NOTE: Record<WorkOrigin, string> = {
  coding_session: '— 코딩 세션의 첫 요청에서 자동으로 만든 이슈입니다.',
  mcp: '— 바깥 도구(MCP)의 작업 시작 요청에서 자동으로 만든 이슈입니다.',
}

/** 정해진 자리 — 무엇을 새로 세웠고 무엇에 붙였나. 화면과 바깥 도구가 그대로 말한다(조용히 묶지 않는다). */
export interface Placed {
  by: 'model' | 'fallback'
  issue: { id: string; key: string; title: string; created: boolean }
  epic: { id: string; key: string; title: string; created: boolean }
}

/**
 * **코딩만 해도 보드가 움직이게 하는 두 걸음** — 자리 정하기(`place`)와 시작하기(`begin`).
 *
 * 부르는 곳이 둘이다: Waggle 의 코딩 세션(`CodeSessionService`)과, 바깥 도구가 붙는 MCP(`mcp-host` 의
 * `start_work`). 같은 일을 두 벌 짜면 언젠가 한쪽만 고쳐진다 — 그래서 세션 서비스에서 떼어 여기 둔다.
 * 이슈·에픽·스프린트의 쓰기는 전부 `work` 모듈의 서비스가 한다(키 발급 · 전이 검증 · 활동 기록 · 자동화 규칙).
 */
@Injectable()
export class WorkAutoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: RunService,
    private readonly issues: IssueService,
    private readonly epics: EpicService,
    /** 코딩을 하면 그 일이 담길 스프린트가 있어야 한다 — 없으면 열고, 기간이 지났으면 넘긴다(`ensureActive`). */
    private readonly sprints: SprintService,
    private readonly transitions: TransitionService,
  ) {}

  /**
   * **첫 말이 어느 이슈·어느 에픽의 일인지 정하고, 없으면 세운다.**
   *
   * 고를 거리는 셋이다 — 이 프로젝트의 에픽, 이 사람의 끝나지 않은 이슈, 그리고 «이 폴더에서 앞서 쓰던 에픽»
   * (같은 저장소의 일은 같은 에픽일 가능성이 높다). 모델이 그 안에서 고르고(`placementPrompt`), 고른 것은
   * 후보와 대조한 뒤에만 쓴다(`resolvePlacement`) — 없는 이슈를 지어내도 붙지 않는다.
   *
   * **모델이 답하지 못해도 일은 시작된다.** 그때는 폴더의 에픽(없으면 폴더 이름의 새 에픽)에 첫 말을 제목으로 한
   * 이슈를 세운다. 자리가 틀렸으면 사람이 고친다 — 틀린 자리보다 시작 못 하는 것이 더 나쁘다.
   *
   * 쓰기는 `IssueService`·`EpicService` 가 한다. 새 이슈는 이 사람에게 맡기고, 진행 중인 스프린트가 있으면
   * 거기 넣는다 — 지금 하는 일이 스프린트 밖에 서지 않게.
   */
  async place(ownerId: string, input: string, folder: string | null, origin: WorkOrigin = 'coding_session'): Promise<Placed> {
    const projectId = await currentProjectId(this.prisma)
    if (!projectId) throw new BadRequestException({ code: 'validation_failed', message: '프로젝트가 없습니다.' })

    const [epicRows, doneStatuses, hereGrants, sprint] = await Promise.all([
      this.prisma.issue.findMany({
        where: { projectId, level: 'epic', archived: false },
        orderBy: { updatedAt: 'desc' }, take: 40,
        select: { id: true, key: true, title: true },
      }),
      this.prisma.status.findMany({ where: { projectId, category: 'done' }, select: { id: true } }),
      folder
        ? this.prisma.localGrant.findMany({
            where: { tier: 'work', session: { ownerId, epicId: { not: null } } },
            orderBy: { grantedAt: 'desc' }, take: 200,
            select: { path: true, session: { select: { epicId: true } } },
          })
        : Promise.resolve([]),
      // 진행 중인 스프린트 — 없으면 열고, 끝날 날이 지났으면 넘긴다. 못 정해도 일은 시작된다.
      this.sprints.ensureActive(projectId, ownerId).catch(() => null),
    ])
    /*
      «이 폴더의 에픽» — 앞 세션이 이 폴더를 승인해 둔 에픽. 바깥 도구(MCP)는 폴더 승인을 남기지 않으므로
      그 기록이 없다: 그때는 **폴더 이름과 같은 이름의 에픽**을 본다. 이 대조가 없으면 모델이 답하지 못할 때마다
      같은 이름의 에픽이 하나씩 더 선다.
    */
    const hereEpicId = (folder ? hereGrants.find((g) => samePath(g.path, folder))?.session.epicId : null)
      ?? epicByFolderName(epicRows, folder)?.id
      ?? null
    const epics: EpicCandidate[] = epicRows.map((e) => ({ ...e, usedHere: e.id === hereEpicId }))

    const issues: IssueCandidate[] = await this.prisma.issue.findMany({
      where: {
        projectId, archived: false, level: { not: 'epic' },
        OR: [{ assigneeId: ownerId }, { reporterId: ownerId }],
        ...(doneStatuses.length > 0 ? { NOT: { statusId: { in: doneStatuses.map((x) => x.id) } } } : {}),
      },
      orderBy: { updatedAt: 'desc' }, take: 30,
      select: { id: true, key: true, title: true, epicId: true },
    })

    // 모델이 못 답해도(키 없음 · 연결 끊김 · 형식 밖) 일은 시작된다 — `resolvePlacement` 가 폴더로 정한다.
    let answer: unknown = null
    try {
      answer = extractJson(await this.runs.callLlm(ownerId, placementPrompt(input, epics, issues)))
    } catch {
      answer = null
    }
    const plan = resolvePlacement(answer, input, epics, issues, folder)

    let epic: Placed['epic']
    if ('existing' in plan.epic) {
      epic = { id: plan.epic.existing.id, key: plan.epic.existing.key, title: plan.epic.existing.title, created: false }
    } else {
      const made = await this.epics.create(projectId, ownerId, plan.epic.create.title)
      epic = { id: made.id, key: made.key, title: made.title, created: true }
    }

    let issue: Placed['issue']
    if ('existing' in plan.issue) {
      const found = plan.issue.existing
      issue = { id: found.id, key: found.key, title: found.title, created: false }
      // 에픽 없이 떠 있던 이슈를 이으면 이번에 정한 에픽에 묶는다 — 맥락 경계가 에픽이다(A-9).
      if (!found.epicId) {
        const now = await this.prisma.issue.findUnique({ where: { id: found.id }, select: { version: true } })
        if (now) await this.issues.patch(found.id, { epicId: epic.id, version: now.version }, ownerId).catch(() => undefined)
      }
    } else {
      const want = plan.issue.create
      const made = await this.issues.create(projectId, ownerId, {
        type: want.type,
        title: want.title,
        // 사람이 친 그대로를 본문에 둔다 — 제목은 줄인 것이고, 무엇을 하려던 것인지는 원문이 말한다.
        description: `${input.trim()}\n\n${ORIGIN_NOTE[origin]}`,
        assigneeId: ownerId,
        epicId: epic.id,
        sprintId: sprint?.id ?? null,
      })
      issue = { id: made.id, key: made.key, title: made.title, created: true }
      if (want.dod.length > 0) {
        const now = await this.prisma.issue.findUnique({ where: { id: made.id }, select: { version: true } })
        if (now) {
          await this.issues.patch(made.id, {
            dod: want.dod.map((text) => ({ id: ulid(), text, checked: false })), version: now.version,
          }, ownerId).catch(() => undefined)
        }
      }
    }

    return { by: plan.by, issue, epic }
  }

  /**
   * **코딩을 시작하면 이슈가 «진행 중» 이 된다.** 사람이 카드를 끌어 옮기지 않는다 — 보드는 사람이 움직이는
   * 판이 아니라 일이 실제로 어디 있는지를 비추는 판이다.
   *
   * - 아직 «할 일» 범주(`todo`)에 있으면 «진행 중» 범주(`doing`)의 상태 가운데 **전이 규칙이 허락하는 첫 것**으로 옮긴다.
   *   상태 이름은 프로젝트가 정한다(A-13) — 범주로만 고른다. 허락하는 길이 없으면 그대로 둔다(규칙을 넘지 않는다).
   * - 담당이 비어 있으면 이 사람이 맡고, 진행 중인 스프린트가 있는데 밖에 서 있으면 넣는다 —
   *   «지금 하고 있는 일» 이 스프린트 밖에 있으면 번다운이 거짓말을 한다.
   *
   * 돌려주는 것은 «무엇이 움직였나» 다 — 바깥 도구는 그것을 그대로 말한다. 부르는 쪽이 실패를 삼킬지 정한다
   * (코딩 세션은 삼킨다 — 보드를 맞추는 일이 코딩을 막지 않는다).
   */
  async begin(issueId: string, ownerId: string): Promise<{ sprint: { id: string; name: string } | null; movedTo: string | null }> {
    const issue = await this.prisma.issue.findFirst({
      where: { id: issueId, archived: false, level: { not: 'epic' } },
      select: { id: true, projectId: true, statusId: true, assigneeId: true, sprintId: true, version: true },
    })
    if (!issue) return { sprint: null, movedTo: null }

    // 스프린트가 없거나 끝날 날이 지났으면 여기서 열린다 — 코딩을 시작하는 순간이 스프린트가 필요한 순간이다.
    const active = await this.sprints.ensureActive(issue.projectId, ownerId).catch(() => null)
    const join = active && issue.sprintId !== active.id ? await this.sprintToJoin(issue.sprintId, active.id) : null
    if (!issue.assigneeId || join) {
      await this.issues.patch(issue.id, {
        ...(issue.assigneeId ? {} : { assigneeId: ownerId }),
        ...(join ? { sprintId: join.id } : {}),
        version: issue.version,
      }, ownerId)
    }
    const sprint = active && (join || issue.sprintId === active.id) ? { id: active.id, name: active.name } : null

    const statuses = await this.prisma.status.findMany({
      where: { projectId: issue.projectId }, orderBy: { order: 'asc' }, select: { id: true, name: true, category: true },
    })
    const now = statuses.find((x) => x.id === issue.statusId)
    if (!now || now.category !== 'todo') return { sprint, movedTo: null }
    for (const next of statuses.filter((x) => x.category === 'doing')) {
      const check = await this.transitions.checkTransition(issue.id, next.id)
      if (!check.ok) continue
      const fresh = await this.prisma.issue.findUnique({ where: { id: issue.id }, select: { version: true } })
      if (!fresh) return { sprint, movedTo: null }
      await this.transitions.transition(issue.id, { to: next.id, version: fresh.version }, ownerId)
      return { sprint, movedTo: next.name }
    }
    return { sprint, movedTo: null }
  }

  /**
   * 이 이슈를 진행 중인 스프린트에 넣을 것인가 — 스프린트 밖이거나 **닫힌** 스프린트에 남아 있을 때만.
   * 사람이 일부러 다음(계획 중) 스프린트에 넣어 둔 이슈는 옮기지 않는다 — 그건 계획이다.
   */
  private async sprintToJoin(currentId: string | null, activeId: string): Promise<{ id: string } | null> {
    if (!currentId) return { id: activeId }
    const current = await this.prisma.sprint.findUnique({ where: { id: currentId }, select: { state: true } })
    return !current || current.state === 'closed' ? { id: activeId } : null
  }
}
