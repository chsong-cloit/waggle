import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { ulid } from 'ulid'
import {
  CADENCE_DAYS,
  canBeChildOf,
  levelOf,
  WorkItemKind,
  type BoardQuery,
  type CreateSprint,
  type CreateWorkItem,
  type Principal,
  type Provenance,
  type UpdateWorkItem,
  type WorkItemStatus,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { EventBus } from '../../events/event-bus.js'
import { AuditService } from '../safety/audit.service.js'
import { ProjectService } from './project.service.js'
import { WorkflowService } from './workflow.service.js'
import { IssueExtensionService } from './issue-extension.service.js'

/**
 * 워크 아이템·스프린트 (FR-6) — Jira 핵심 동등.
 *
 * 표시 ID `WGL-<n>` 은 **팀 전역 단조 시퀀스**로 최초 INSERT 시 채번한다. 결번은 허용하되
 * 재사용하지 않는다 — 재사용하면 감사 로그·번들의 과거 참조가 다른 항목을 가리키게 된다.
 */
@Injectable()
export class WorkItemService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
    private readonly audit: AuditService,
    private readonly workflow: WorkflowService,
    private readonly issueExt: IssueExtensionService,
    private readonly bus: EventBus,
  ) {}

  /**
   * 프로젝트별 카운터를 원자적으로 증가시켜 채번한다.
   * 저장된 `next` 는 **다음에 쓸 값**이므로 이번 항목이 쓰는 번호는 그 직전 값이다.
   */
  private async nextNumber(tx: PrismaService, projectId: string): Promise<number> {
    const counter = await tx.workItemCounter.upsert({
      where: { projectId },
      create: { projectId, next: 2 }, // 이 항목이 1번을 쓴다
      update: { next: { increment: 1 } },
    })
    return counter.next - 1
  }

  /**
   * 부모-자식 계층을 검증하고 소속 에픽을 유도한다.
   *
   * 레벨은 3단 고정이다(에픽 → 표준 → 하위 태스크). 타입이 늘어도 `canBeChildOf` 하나만
   * 보므로 여기에 타입별 분기가 생기지 않는다.
   *
   * @returns 이 항목에 기록할 `epicId`. 에픽 자신은 null 이다.
   */
  private async resolveHierarchy(
    tx: PrismaService,
    projectId: string,
    kind: WorkItemKind,
    parentId: string | null,
  ): Promise<string | null> {
    if (!parentId) {
      if (levelOf(kind) === 'subtask') {
        throw new BadRequestException('하위 태스크는 부모 이슈 없이 만들 수 없습니다')
      }
      return null
    }

    const parent = await tx.workItem.findUnique({
      where: { id: parentId },
      select: { id: true, kind: true, projectId: true, epicId: true, title: true },
    })
    if (!parent) throw new NotFoundException('부모 이슈를 찾을 수 없습니다')
    if (parent.projectId !== projectId) {
      throw new BadRequestException('다른 프로젝트의 이슈를 부모로 지정할 수 없습니다')
    }

    const parentKind = parent.kind as WorkItemKind
    if (!canBeChildOf(kind, parentKind)) {
      throw new BadRequestException(
        `${kind} 는 ${parentKind} 의 하위로 들어갈 수 없습니다 — 계층은 에픽 → 스토리·태스크·버그 → 하위 태스크 순입니다`,
      )
    }

    // 표준 이슈의 부모는 에픽 자신이고, 하위 태스크는 부모가 속한 에픽을 물려받는다.
    return levelOf(kind) === 'standard' ? parent.id : parent.epicId
  }

  async board(query: BoardQuery, viewer: Principal) {
    await this.projects.assertMember(query.projectId, viewer.id)
    const items = await this.prisma.workItem.findMany({
      where: {
        projectId: query.projectId,
        // 승인 전 초안은 보드의 정본 컬렉션에 섞이지 않는다(FR-7).
        draft: false,
        ...(query.sprintId ? { sprintId: query.sprintId } : {}),
        ...(query.assigneeId ? { assigneeId: query.assigneeId } : {}),
        ...(query.label ? { labels: { has: query.label } } : {}),
        ...(query.priority ? { priority: query.priority } : {}),
        ...(query.kind ? { kind: query.kind } : {}),
        // 레벨 필터 — 보드·백로그는 표준 레벨만 담는다(에픽은 묶음, 하위 태스크는 상세 안).
        ...(query.level
          ? { kind: { in: WorkItemKind.options.filter((k) => levelOf(k) === query.level) } }
          : {}),
        // 에픽 스코프 — 이 에픽에 속한 항목만. 에픽 단위 컨텍스트의 입력이다.
        ...(query.epicId ? { epicId: query.epicId } : {}),
        // 백로그 화면 — 어느 스프린트에도 들어가지 않은 항목.
        ...(query.unassignedSprint ? { sprintId: null } : {}),
        ...(query.q
          ? {
              OR: [
                { title: { contains: query.q, mode: 'insensitive' as const } },
                { body: { contains: query.q, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      },
      // 우선순위 → 번호 순. `priority` 는 문자열이라 사전순이 의미 순서와 다르므로
      // 열 안 정렬은 클라이언트가 등급 표로 다시 맞춘다.
      orderBy: [{ status: 'asc' }, { number: 'desc' }],
      include: { blockedBy: true, blocks: true },
    })
    const project = await this.projects.get(query.projectId)
    return items.map((i) => ({
      ...i,
      displayId: `${project.key}-${i.number}`,
      blockedByIds: i.blockedBy.map((l) => l.blockerId),
      blocksIds: i.blocks.map((l) => l.blockedId),
    }))
  }

  /**
   * 에픽 하위 이슈 전체 — 에픽 단위 컨텍스트의 이슈 축(FR-26).
   *
   * 다른 모듈(코딩 세션·작업실)이 "이 에픽에 무엇이 남았나"를 물을 때 쓰는 query port 다.
   * 초안은 제외한다 — 승인 전 AI 초안이 코딩 근거가 되면 백로그를 우회해 들어온다(FR-7).
   */
  async listByEpic(projectId: string, epicId: string) {
    return this.prisma.workItem.findMany({
      where: { projectId, epicId, draft: false },
      select: {
        id: true,
        number: true,
        kind: true,
        title: true,
        body: true,
        status: true,
        points: true,
        assignee: true,
        parentId: true,
      },
      orderBy: [{ kind: 'asc' }, { number: 'asc' }],
      take: 200,
    })
  }

  /**
   * 내게 배정된 표준 이슈 (FR-38) — MCP `list_my_stories` 도구가 읽는다.
   *
   * 표준 레벨(스토리·태스크·버그)만 — 에픽은 묶음이고 하위 태스크는 상세 안이다. 초안 제외.
   */
  async listAssignedTo(projectId: string, actor: Principal) {
    await this.projects.assertMember(projectId, actor.id)
    const items = await this.prisma.workItem.findMany({
      where: {
        projectId,
        assigneeId: actor.id,
        draft: false,
        kind: { in: WorkItemKind.options.filter((k) => levelOf(k) === 'standard') },
      },
      orderBy: { number: 'asc' },
      select: { id: true, number: true, kind: true, title: true, status: true, points: true },
      take: 100,
    })
    const project = await this.projects.get(projectId)
    return items.map((i) => ({ ...i, displayId: `${project.key}-${i.number}` }))
  }

  /** 항목 하나. 초안도 여기서는 보인다 — 검토 화면이 초안 상세를 열 수 있어야 한다. */
  async get(id: string, viewer: Principal) {
    const item = await this.prisma.workItem.findUnique({
      where: { id },
      include: { blockedBy: true, blocks: true },
    })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, viewer.id)
    const project = await this.projects.get(item.projectId)

    // 하위 항목 — 표준 이슈면 하위 태스크, 에픽이면 소속 이슈다. 상세 화면이 계층을
    // 보여주려면 여기서 함께 내려야 한다(별도 호출이면 화면이 항상 한 박자 늦는다).
    const children = await this.prisma.workItem.findMany({
      where: { parentId: id, draft: false },
      orderBy: { number: 'asc' },
      select: { id: true, number: true, kind: true, title: true, status: true, assignee: true },
    })

    return {
      ...item,
      displayId: `${project.key}-${item.number}`,
      blockedByIds: item.blockedBy.map((l) => l.blockerId),
      blocksIds: item.blocks.map((l) => l.blockedId),
      children: children.map((c) => ({ ...c, displayId: `${project.key}-${c.number}` })),
    }
  }

  async create(
    input: CreateWorkItem,
    actor: Principal,
    opts?: { draft?: boolean; provenance?: Provenance[]; originRunId?: string },
  ) {
    await this.projects.assertPermission(input.projectId, actor.id, 'item_create')

    // 초기 상태는 프로젝트 워크플로의 첫 `todo` 열이다 — 'backlog' 라는 이름에 기대지 않는다.
    const initialStatus = await this.workflow.initialStatus(input.projectId)

    const created = await this.prisma.$transaction(async (tx) => {
      const epicId = await this.resolveHierarchy(
        tx as unknown as PrismaService,
        input.projectId,
        input.kind,
        input.parentId ?? null,
      )
      const number = await this.nextNumber(tx as unknown as PrismaService, input.projectId)
      const id = ulid()
      const created = await tx.workItem.create({
        data: {
          id,
          projectId: input.projectId,
          number,
          kind: input.kind,
          title: input.title,
          body: input.body,
          status: initialStatus,
          epicId,
          priority: input.priority,
          // 보고자 — 만든 사람. 생성 시 한 번 박히고 바뀌지 않는다. 알림 스킴의 `reporter` 수신자가 읽는다(FR-36).
          reporterId: actor.id,
          reporter: actor.name,
          draft: opts?.draft ?? false,
          provenance: opts?.provenance ?? [],
          originRunId: opts?.originRunId ?? null,
          points: input.points ?? null,
          labels: input.labels,
          parentId: input.parentId ?? null,
          sprintId: input.sprintId ?? null,
        },
      })
      await this.audit.record(tx, {
        projectId: input.projectId,
        actorKind: 'human',
        actorUserId: actor.id,
        actorLabel: actor.name,
        action: `워크 아이템 생성 — ${input.title}`,
        actionType: 'work_item.create_draft',
        decision: 'allow',
        subjectType: 'work_item',
        subjectId: id,
        evidence: { number, kind: input.kind, epicId },
      })
      return created
    })

    // 커밋 이후에 발행한다 — 트랜잭션 안에서 발행하면 구독자가 아직 안 보이는 데이터를 읽는다.
    // 초안은 백로그에 진입하지 않으므로 노티도 울리지 않는다(FR-7).
    if (!created.draft) {
      await this.bus.emit({
        name: 'work_item.created',
        at: new Date(),
        projectId: created.projectId,
        payload: {
          workItemId: created.id,
          actorId: actor.id,
          title: created.title,
          assigneeId: created.assigneeId,
          reporterId: created.reporterId,
        },
      })
    }
    return created
  }

  async update(id: string, input: UpdateWorkItem, actor: Principal) {
    const item = await this.prisma.workItem.findUnique({ where: { id } })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertPermission(item.projectId, actor.id, 'item_edit')

    // 상태 전이가 있으면 전이 권한을 별도로 요구하고 워크플로 규칙을 검증한다 (FR-30·36).
    if (input.status !== undefined && input.status !== item.status) {
      await this.projects.assertPermission(item.projectId, actor.id, 'item_transition')
      await this.workflow.validateTransition(
        item.projectId,
        item.status as WorkItemStatus,
        input.status,
        { ...item, ...input },
      )
    }

    const row = await this.prisma.$transaction(async (tx) => {
      // 타입이나 부모가 바뀌면 계층을 다시 푼다 — 레벨 위반과 에픽 역참조가 함께 걸린다.
      const nextKind = (input.kind ?? item.kind) as WorkItemKind
      const nextParentId =
        input.parentId !== undefined ? input.parentId : item.parentId
      const hierarchyTouched =
        (input.kind !== undefined && input.kind !== item.kind) ||
        (input.parentId !== undefined && input.parentId !== item.parentId)

      const epicId = hierarchyTouched
        ? await this.resolveHierarchy(
            tx as unknown as PrismaService,
            item.projectId,
            nextKind,
            nextParentId,
          )
        : item.epicId

      const row = await tx.workItem.update({
        where: { id },
        data: { ...input, ...(hierarchyTouched ? { epicId } : {}) },
      })

      // 표준 이슈의 에픽이 바뀌면 그 하위 태스크도 따라가야 한다 — 역참조가 어긋나면
      // 에픽 스코프 조회가 자식을 빠뜨린다.
      if (hierarchyTouched && levelOf(nextKind) === 'standard' && epicId !== item.epicId) {
        await tx.workItem.updateMany({ where: { parentId: id }, data: { epicId } })
      }

      // 활동 이력 기록 (FR-31) — 변경된 필드의 before→after
      const changes: Array<{ field: string; from: string | null; to: string | null }> = []
      for (const [field, newVal] of Object.entries(input)) {
        const oldVal = (item as Record<string, unknown>)[field]
        if (oldVal !== newVal) {
          changes.push({
            field,
            from: oldVal === null || oldVal === undefined ? null : String(oldVal),
            to: newVal === null || newVal === undefined ? null : String(newVal),
          })
        }
      }
      if (changes.length > 0) {
        await this.issueExt.recordActivity(tx, id, actor, changes)
      }

      await this.audit.record(tx, {
        projectId: item.projectId,
        actorKind: 'human',
        actorUserId: actor.id,
        actorLabel: actor.name,
        action: `워크 아이템 변경 — ${row.title}`,
        actionType: 'work_item.update',
        decision: 'allow',
        subjectType: 'work_item',
        subjectId: id,
        evidence: { changed: Object.keys(input) },
      })
      return row
    })

    // 커밋 이후 알림 이벤트 발행 (FR-36) — 변경 종류별로 나눈다. 스킴이 이벤트별로 수신자를
    // 다르게 정할 수 있어야 하기 때문이다(담당 배정은 담당자에게, 상태 전이는 워처에게 등).
    const statusChanged = input.status !== undefined && input.status !== item.status
    const assigneeChanged = input.assigneeId !== undefined && input.assigneeId !== item.assigneeId
    const otherChanged = Object.keys(input).some(
      (k) =>
        k !== 'status' &&
        k !== 'assigneeId' &&
        (input as Record<string, unknown>)[k] !== (item as Record<string, unknown>)[k],
    )
    const base = {
      workItemId: row.id,
      actorId: actor.id,
      title: row.title,
      assigneeId: row.assigneeId,
      reporterId: row.reporterId,
    }
    if (assigneeChanged && row.assigneeId) {
      await this.bus.emit({ name: 'work_item.assigned', at: new Date(), projectId: item.projectId, payload: base })
    }
    if (statusChanged) {
      await this.bus.emit({
        name: 'work_item.status_changed',
        at: new Date(),
        projectId: item.projectId,
        payload: { ...base, status: row.status },
      })
    }
    if (otherChanged) {
      await this.bus.emit({ name: 'work_item.updated', at: new Date(), projectId: item.projectId, payload: base })
    }
    return row
  }

  /**
   * AI 분해 초안 목록 (FR-7).
   *
   * 초안은 **승인 전 백로그(정본 컬렉션)에 진입하지 않는다** — 보드 질의(`board`)가
   * `draft: false` 로 거르므로, 초안은 이 별도 표면에서만 보인다.
   */
  async listDrafts(projectId: string, viewer: Principal, epicId?: string) {
    await this.projects.assertMember(projectId, viewer.id)
    const drafts = await this.prisma.workItem.findMany({
      where: { projectId, draft: true, ...(epicId ? { parentId: epicId } : {}) },
      orderBy: { number: 'asc' },
      include: { parent: { select: { id: true, number: true, title: true } } },
    })
    const project = await this.projects.get(projectId)
    return drafts.map(({ parent, ...d }) => ({
      ...d,
      displayId: `${project.key}-${d.number}`,
      epic: parent ? { id: parent.id, displayId: `${project.key}-${parent.number}`, title: parent.title } : null,
    }))
  }

  /** 추정 제안이 붙어 있고 아직 사람이 결정하지 않은 항목 (FR-8). */
  async listEstimateProposals(projectId: string, viewer: Principal) {
    await this.projects.assertMember(projectId, viewer.id)
    const rows = await this.prisma.workItem.findMany({
      where: { projectId, draft: false, proposedPoints: { not: null } },
      orderBy: { number: 'asc' },
    })
    const project = await this.projects.get(projectId)
    return rows.map((r) => ({ ...r, displayId: `${project.key}-${r.number}` }))
  }

  /**
   * 추정 제안 수락/거절 (FR-8).
   *
   * 수락해야 `points` 가 바뀐다 — AI 제안이 정본을 직접 덮는 경로는 없다. 두 결정 모두
   * 제안을 비워 같은 제안이 다시 뜨지 않게 하고, 근거를 감사에 남긴다.
   */
  async resolveEstimate(id: string, decision: 'accept' | 'reject', actor: Principal) {
    const item = await this.prisma.workItem.findUnique({ where: { id } })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    if (item.proposedPoints === null) throw new BadRequestException('대기 중인 추정 제안이 없습니다')
    await this.projects.assertMember(item.projectId, actor.id)

    return this.prisma.$transaction(async (tx) => {
      const row = await tx.workItem.update({
        where: { id },
        data: {
          ...(decision === 'accept' ? { points: item.proposedPoints } : {}),
          proposedPoints: null,
          proposalProvenance: [],
        },
      })
      await this.audit.record(tx, {
        projectId: item.projectId,
        actorKind: 'human',
        actorUserId: actor.id,
        actorLabel: actor.name,
        action: `AI 추정 ${decision === 'accept' ? '수락' : '거절'} — ${item.title} (${item.proposedPoints}pt)`,
        actionType: 'work_item.update',
        decision: 'allow',
        subjectType: 'work_item',
        subjectId: id,
        evidence: { proposedPoints: item.proposedPoints, decision, provenance: item.proposalProvenance },
      })
      return row
    })
  }

  /**
   * 초안 승인 — 정본 컬렉션에 진입시킨다.
   *
   * 일괄 승인은 UI 가 "모두 펼쳐 검토" 이후에만 활성화한다(UX-DR12). 서버는 개별 승인의
   * 반복으로 취급하며, 승인·폐기 모두 감사에 남는다.
   */
  async resolveDrafts(ids: string[], decision: 'approve' | 'discard', actor: Principal) {
    const items = await this.prisma.workItem.findMany({ where: { id: { in: ids } } })
    if (items.length !== ids.length) throw new NotFoundException('일부 초안을 찾을 수 없습니다')
    const confirmed = items.filter((i) => !i.draft)
    if (confirmed.length) throw new BadRequestException('이미 확정된 항목이 포함되어 있습니다')

    // 프로젝트별로 한 번씩만 멤버십을 확인한다 — 항목 수만큼 조회할 이유가 없다.
    for (const projectId of new Set(items.map((i) => i.projectId))) {
      await this.projects.assertMember(projectId, actor.id)
    }

    // 부분 성공을 남기지 않는다 — 일괄 승인은 한 번의 사람 결정이므로 원자적이어야 한다.
    return this.prisma.$transaction(async (tx) => {
      for (const item of items) {
        if (decision === 'approve') {
          await tx.workItem.update({ where: { id: item.id }, data: { draft: false } })
        } else {
          await tx.workItem.delete({ where: { id: item.id } })
        }
        await this.audit.record(tx, {
          projectId: item.projectId,
          actorKind: 'human',
          actorUserId: actor.id,
          actorLabel: actor.name,
          action: `AI 초안 ${decision === 'approve' ? '승인' : '폐기'} — ${item.title}`,
          actionType: decision === 'approve' ? 'work_item.update' : 'work_item.delete',
          decision: 'allow',
          subjectType: 'work_item',
          subjectId: item.id,
          // 승인 근거를 감사에 남긴다 — 나중에 "무엇을 보고 승인했나"에 답할 수 있어야 한다.
          evidence: { decision, batchSize: ids.length, provenance: item.provenance },
        })
      }
      return { count: items.length, decision }
    })
  }

  /**
   * 삭제는 **우회 불가 액션**이다(FR-22). 직접 삭제 경로를 두지 않고 승인 요청을 열어야
   * 하므로 여기에는 delete 메서드가 없다 — 승인 후 safety 의 ConfirmRegistry 가 호출한다.
   */

  async link(blockerId: string, blockedId: string, actor: Principal) {
    if (blockerId === blockedId) throw new BadRequestException('자기 자신을 막을 수 없습니다')
    const [blocker, blocked] = await Promise.all([
      this.prisma.workItem.findUnique({ where: { id: blockerId } }),
      this.prisma.workItem.findUnique({ where: { id: blockedId } }),
    ])
    if (!blocker || !blocked) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    if (blocker.projectId !== blocked.projectId) {
      throw new BadRequestException('다른 프로젝트의 항목과 연결할 수 없습니다')
    }
    await this.projects.assertMember(blocker.projectId, actor.id)

    // 순환 블로킹은 데드락이므로 막는다.
    const reverse = await this.prisma.workItemLink.findUnique({
      where: { blockerId_blockedId: { blockerId: blockedId, blockedId: blockerId } },
    })
    if (reverse) throw new BadRequestException('이미 반대 방향으로 블로킹되어 있습니다')

    return this.prisma.workItemLink.upsert({
      where: { blockerId_blockedId: { blockerId, blockedId } },
      create: { blockerId, blockedId },
      update: {},
    })
  }

  /* ── 스프린트 ─────────────────────────────────────────── */

  /**
   * 스프린트 생성.
   *
   * 주기(주 1회/2주)를 주면 종료일을 계산한다 — 매번 손으로 날짜를 잡으면 스프린트
   * 길이가 들쭉날쭉해져 벨로시티를 비교할 수 없다. `custom` 은 계산하지 않는다.
   */
  async createSprint(input: CreateSprint, actor: Principal) {
    await this.projects.assertPermission(input.projectId, actor.id, 'sprint_manage')
    const startsOn = input.startsOn ? new Date(input.startsOn) : null
    let endsOn = input.endsOn ? new Date(input.endsOn) : null
    if (!endsOn && startsOn && input.cadence !== 'custom') {
      endsOn = new Date(startsOn)
      endsOn.setUTCDate(endsOn.getUTCDate() + CADENCE_DAYS[input.cadence])
    }
    return this.prisma.sprint.create({
      data: {
        id: ulid(),
        projectId: input.projectId,
        name: input.name,
        goal: input.goal,
        state: 'planned',
        cadence: input.cadence,
        startsOn,
        endsOn,
      },
    })
  }

  async listSprints(projectId: string, viewer: Principal) {
    await this.projects.assertMember(projectId, viewer.id)
    return this.prisma.sprint.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' } })
  }

  /** 활성 스프린트는 프로젝트당 하나다 — 시작하면 기존 활성 스프린트를 닫는다. */
  async startSprint(sprintId: string, actor: Principal) {
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } })
    if (!sprint) throw new NotFoundException('스프린트를 찾을 수 없습니다')
    await this.projects.assertPermission(sprint.projectId, actor.id, 'sprint_manage')
    if (sprint.state === 'closed') throw new BadRequestException('종료된 스프린트입니다')

    const started = await this.prisma.$transaction(async (tx) => {
      await tx.sprint.updateMany({
        where: { projectId: sprint.projectId, state: 'active' },
        data: { state: 'closed' },
      })
      return tx.sprint.update({ where: { id: sprintId }, data: { state: 'active' } })
    })
    await this.bus.emit({
      name: 'sprint.started',
      at: new Date(),
      projectId: sprint.projectId,
      payload: { sprintId: started.id, actorId: actor.id, name: started.name },
    })
    return started
  }

  async closeSprint(sprintId: string, actor: Principal) {
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } })
    if (!sprint) throw new NotFoundException('스프린트를 찾을 수 없습니다')
    await this.projects.assertPermission(sprint.projectId, actor.id, 'sprint_manage')
    if (sprint.state !== 'active') throw new ForbiddenException('활성 스프린트만 종료할 수 있습니다')
    const closed = await this.prisma.sprint.update({ where: { id: sprintId }, data: { state: 'closed' } })
    await this.bus.emit({
      name: 'sprint.closed',
      at: new Date(),
      projectId: sprint.projectId,
      payload: { sprintId: closed.id, actorId: actor.id, name: closed.name },
    })
    return closed
  }
}
