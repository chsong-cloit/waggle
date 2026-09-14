import { Injectable, NotFoundException, ConflictException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { canBeChildOf, Priority, TYPE_LEVEL, type IssueType } from '@waggle/contracts'
import { RunService } from '../llm/run.service.js'
import { TransitionService } from './transition.service.js'
import { RuleRunnerService } from '../automation/rule-runner.service.js'

/**
 * 이슈 서비스 — `issues` · `issue` · `board` 화면(R-22~R-28).
 *
 * 핵심 불변:
 * - **타입→레벨 표 단일 경유** — `TYPE_LEVEL` + `canBeChildOf` 하나로 계층 검증
 * - **키 발급 재사용 금지** — IssueCounter는 단조증가, 삭제해도 되돌아가지 않는다
 * - **하위 등록은 subtask 강제** — 타입을 받지 않는다(R-38)
 * - **에픽은 상태를 갖지 않는다** — statusId=null
 */
@Injectable()
export class IssueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly transitions: TransitionService,
    private readonly rules: RuleRunnerService,
  ) {}

  /** `POST /api/issues` — 이슈 생성 */
  async create(projectId: string, actorId: string, body: {
    type: string
    title: string
    description?: string
    assigneeId?: string | null
    epicId?: string | null
    sprintId?: string | null
    statusId?: string
  }) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId } })
    if (!project) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    // 타입→레벨 경유
    const typeKey = body.type as IssueType
    const level = TYPE_LEVEL[typeKey]
    if (!level) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '알 수 없는 이슈 타입입니다.' })
    }

    // 에픽 배정 검증 — canBeChildOf 단일 경유
    let epicId = body.epicId ?? null
    if (epicId) {
      const epic = await this.prisma.issue.findUnique({ where: { id: epicId } })
      if (!epic || epic.level !== 'epic') {
        throw new UnprocessableEntityException({ code: 'validation_failed', message: '에픽을 찾을 수 없습니다.' })
      }
      if (!canBeChildOf(typeKey, 'epic')) {
        throw new UnprocessableEntityException({ code: 'validation_failed', message: '이 타입은 에픽 하위에 둘 수 없습니다.' })
      }
    }

    // 상태 — 에픽이 아니면 첫 상태(또는 지정된 상태)
    let statusId = body.statusId ?? null
    if (level !== 'epic') {
      if (!statusId) {
        const firstStatus = await this.prisma.status.findFirst({
          where: { projectId },
          orderBy: { order: 'asc' },
        })
        statusId = firstStatus?.id ?? null
      }
    }

    const key = await this.nextKey(projectId, project.key)
    const id = ulid()

    const issue = await this.prisma.issue.create({
      data: {
        id,
        projectId,
        key,
        typeKey,
        level,
        title: body.title,
        descript: body.description?.trim() ? body.description.trim() : '',
        reporterId: actorId,
        assigneeId: body.assigneeId ?? null,
        epicId,
        sprintId: body.sprintId ?? null,
        statusId: level === 'epic' ? null : statusId,
        dod: [],
      },
    })

    // 활동 이력 — 생성
    await this.prisma.activity.create({
      data: {
        id: ulid(),
        issueId: id,
        actorKind: 'human',
        actorId,
        field: 'created',
        after: { key: issue.key, title: issue.title },
      },
    })

    // 규칙이 이 순간을 기다린다(R-24). 기다리지 않는다 — 규칙 셋이 도는 동안
    // 생성 응답이 멈춰 있으면 사람은 제품이 느려진 줄 안다.
    this.rules.fire({ kind: 'issue.created', issueId: id, projectId })

    return this.toDto(issue)
  }

  /**
   * `POST /api/issues` 하위 등록 — **타입만** subtask로 강제한다(R-38).
   *
   * 강제하는 것은 타입·부모·에픽 스코프뿐이고, 나머지 칸은 일반 이슈와 같다.
   * 제목만 받던 시절에는 등록하자마자 그 하위를 열어 담당·크기·기한을 다시
   * 채워야 했다 — 하위 이슈도 이슈 한 건이다.
   */
  async createSubtask(projectId: string, actorId: string, body: {
    parentId: string
    title: string
    description?: string
    assigneeId?: string | null
    priority?: string
    size?: number | null
    startsOn?: string | null
    dueOn?: string | null
  }) {
    const parent = await this.prisma.issue.findUnique({ where: { id: body.parentId } })
    if (!parent) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    // subtask는 standard 하위만 — canBeChildOf 단일 경유
    if (!canBeChildOf('subtask', parent.level as any)) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '하위 이슈를 둘 수 없는 이슈입니다.' })
    }

    const project = await this.prisma.project.findUnique({ where: { id: projectId } })
    if (!project) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    // 모르는 우선순위는 조용히 «보통»으로 눕히지 않는다 — 고른 값이 사라지면 사람이 못 알아챈다
    if (body.priority !== undefined && !Priority.safeParse(body.priority).success) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '알 수 없는 우선순위입니다.' })
    }
    if (body.startsOn && body.dueOn && new Date(body.startsOn) > new Date(body.dueOn)) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '종료 예정일이 시작 예정일보다 앞설 수 없습니다.',
      })
    }

    const key = await this.nextKey(projectId, project.key)
    const id = ulid()

    // 에픽 스코프 — parent의 epicId를 상속
    const epicId = parent.level === 'epic' ? parent.id : parent.epicId

    const issue = await this.prisma.issue.create({
      data: {
        id,
        projectId,
        key,
        typeKey: 'subtask',
        level: 'subtask',
        title: body.title,
        descript: body.description?.trim() ? body.description.trim() : '',
        reporterId: actorId,
        assigneeId: body.assigneeId ?? null,
        parentId: parent.id,
        epicId,
        // 스프린트는 상속하지 않는다 — 하위는 부모를 따라 도는 것이지 따로 담기는 것이 아니다.
        // 담으면 판·용량이 같은 일을 두 번 센다.
        statusId: parent.statusId,
        priority: body.priority ?? 'normal',
        size: body.size ?? null,
        startsOn: body.startsOn ? new Date(body.startsOn) : null,
        dueOn: body.dueOn ? new Date(body.dueOn) : null,
        dod: [],
      },
    })

    await this.prisma.activity.create({
      data: {
        id: ulid(),
        issueId: id,
        actorKind: 'human',
        actorId,
        field: 'created',
        after: { key: issue.key, title: issue.title, parentId: parent.id },
      },
    })

    return this.toDto(issue)
  }

  /**
   * 하위 이슈 **N건을 한 번에** 만든다(원자적) — AI 쪼개기에서 사람이 고른 후보가 온다.
   *
   * 한 건짜리는 `createSubtask` 다. 강제하는 규칙(타입 `subtask` 고정 · 부모 검증 ·
   * 상태·에픽 상속)은 **같다** — 갈라 놓으면 「손으로 만든 하위 이슈와 AI 가 만든
   * 하위 이슈가 다르게 생긴」 상태가 된다.
   *
   * 도중에 실패하면 한 건도 만들지 않는다. 반쯤 만들어진 목록은 되돌릴 수도, 다시
   * 만들 수도 없다 — 사용자는 무엇이 들어갔는지 세어 봐야 한다.
   */
  async createSubtasksBulk(parentId: string, items: Array<{
    title: string
    description?: string
    dod?: Array<{ id: string; text: string; checked: boolean }>
    size?: number | null
  }>, actorId: string): Promise<Array<{ id: string; key: string; title: string }>> {
    const parent = await this.prisma.issue.findUnique({ where: { id: parentId } })
    if (!parent || parent.archived) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (!canBeChildOf('subtask', parent.level as any)) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '하위 이슈를 둘 수 없는 이슈입니다.' })
    }

    const project = await this.prisma.project.findUnique({ where: { id: parent.projectId } })
    if (!project) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    const wanted = items.filter((i) => i.title?.trim())
    if (wanted.length === 0) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '만들 하위 이슈가 없습니다.' })
    }

    const epicId = parent.level === 'epic' ? parent.id : parent.epicId

    return this.prisma.$transaction(async (tx) => {
      const created: Array<{ id: string; key: string; title: string }> = []
      for (const item of wanted) {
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
            typeKey: 'subtask',
            level: 'subtask',
            title,
            descript: item.description?.trim() ? item.description.trim() : '',
            reporterId: actorId,
            parentId: parent.id,
            epicId,
            statusId: parent.statusId,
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
            after: { key, title, parentId: parent.id },
          },
        })
        created.push({ id, key, title })
      }
      return created
    })
  }

  /** `GET /api/issues/:key` — key 또는 ULID로 조회 */
  async getOne(projectId: string, keyOrId: string) {
    const issue = await this.prisma.issue.findFirst({
      where: {
        OR: [{ key: keyOrId }, { id: keyOrId }],
        projectId,
        archived: false,
      },
    })
    if (!issue) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    // 하위 이슈는 이슈 한 장의 일부다 — 「2 / 3」을 세려면 여기 같이 와야 한다
    const children = await this.prisma.issue.findMany({
      where: { parentId: issue.id, archived: false },
      // 행에 보여 줄 것까지 함께 가져온다 — 담당·우선순위·크기·기한을 보려고
      // 하위를 하나씩 열어 봐야 하면 목록이 목록 노릇을 못 한다.
      select: {
        id: true, key: true, title: true, statusId: true, assigneeId: true,
        priority: true, size: true, dueOn: true,
      },
      // 사람이 정한 순서가 먼저다. 안 정했으면(전부 0) 만든 차례로 떨어진다.
      orderBy: [{ rank: 'asc' }, { createdAt: 'asc' }],
    })
    /*
      위로 가는 길 — 하위 이슈를 열면 **어느 이슈의 하위인지**가 화면에 있어야 한다.
      `parentId` 만 주던 때에는 키도 제목도 모르니 화면이 위를 그릴 수 없었고,
      하위 이슈는 한 장에 갇혀 계층이 어디서 끊겼는지 알 수 없었다.
    */
    const parent = issue.parentId
      ? await this.prisma.issue.findUnique({
          where: { id: issue.parentId },
          select: { id: true, key: true, title: true, level: true, typeKey: true },
        })
      : null
    const epic = issue.epicId && issue.epicId !== issue.id
      ? await this.prisma.issue.findUnique({
          where: { id: issue.epicId },
          select: { id: true, key: true, title: true },
        })
      : null

    return {
      ...this.toDto(issue),
      parent: parent ? { ...parent, type: parent.typeKey } : null,
      epic,
      // 날짜는 이슈 본체와 **같은 모양**으로 내보낸다 — 한쪽만 ISO 시각이면 화면이 두 갈래로 갈린다
      children: children.map((c) => ({ ...c, dueOn: c.dueOn ? c.dueOn.toISOString().slice(0, 10) : null })),
    }
  }

  /** `POST /api/issues/query` — 조건 목록 조회 */
  async query(projectId: string, body: {
    where?: Record<string, unknown>
    orderBy?: string
    cursor?: string
    limit?: number
  }) {
    const limit = Math.min(body.limit ?? 50, 200)
    const where: Record<string, unknown> = {
      projectId,
      archived: false,
      ...(body.where ?? {}),
    }

    // level 필터 — 기본적으로 에픽은 제외
    if (!where.level) {
      where.level = { not: 'epic' }
    }

    // grandTotal — «전체 24건 중 4건»의 앞 숫자. 조건이 걸러낸 건지
    // 애초에 없는 건지를 화면이 구별할 수 있어야 한다(시안 Issues5).
    const [items, total, grandTotal] = await Promise.all([
      this.prisma.issue.findMany({
        where: where as any,
        orderBy: body.orderBy ? { [body.orderBy]: 'asc' } : { createdAt: 'desc' },
        take: limit,
        ...(body.cursor ? { skip: 1, cursor: { id: body.cursor } } : {}),
      }),
      this.prisma.issue.count({ where: where as any }),
      this.prisma.issue.count({ where: { projectId, archived: false, level: { not: 'epic' } } }),
    ])

    return {
      items: items.map((i) => this.toDto(i)),
      total,
      grandTotal,
      nextCursor: items.length === limit ? items[items.length - 1].id : null,
    }
  }

  /** `PATCH /api/issues/:id` — 전 필드 편집 (낙관적 잠금) */
  async patch(id: string, body: {
    title?: string
    description?: string
    dod?: Array<{ id: string; text: string; checked: boolean }>
    priority?: string
    size?: number | null
    labels?: string[]
    startsOn?: string | null
    dueOn?: string | null
    assigneeId?: string | null
    epicId?: string | null
    sprintId?: string | null
    version: number
  }, actorId: string) {
    const issue = await this.prisma.issue.findUnique({ where: { id } })
    if (!issue || issue.archived) {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }

    if (issue.version !== body.version) {
      throw new ConflictException({
        code: 'conflict',
        message: '다른 사람이 먼저 수정했습니다. 최신 내용을 불러옵니다.',
      })
    }

    // 시작/종료 예정일 검증
    const newStarts = body.startsOn !== undefined ? body.startsOn : (issue.startsOn ? issue.startsOn.toISOString().slice(0, 10) : null)
    const newDue = body.dueOn !== undefined ? body.dueOn : (issue.dueOn ? issue.dueOn.toISOString().slice(0, 10) : null)
    if (newStarts && newDue && new Date(newStarts) > new Date(newDue)) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '종료 예정일이 시작 예정일보다 앞설 수 없습니다.',
      })
    }

    const data: Record<string, unknown> = { version: { increment: 1 } }
    const changes: Array<{ field: string; before: unknown; after: unknown }> = []

    if (body.title !== undefined && body.title !== issue.title) {
      changes.push({ field: 'title', before: issue.title, after: body.title })
      data.title = body.title
    }
    if (body.description !== undefined && body.description !== issue.descript) {
      changes.push({ field: 'description', before: issue.descript, after: body.description })
      data.descript = body.description
    }
    if (body.dod !== undefined) {
      changes.push({ field: 'dod', before: issue.dod, after: body.dod })
      data.dod = body.dod as any
    }
    if (body.priority !== undefined && body.priority !== issue.priority) {
      changes.push({ field: 'priority', before: issue.priority, after: body.priority })
      data.priority = body.priority
    }
    if (body.size !== undefined && body.size !== issue.size) {
      changes.push({ field: 'size', before: issue.size, after: body.size })
      data.size = body.size
    }
    if (body.labels !== undefined) {
      changes.push({ field: 'labels', before: issue.labels, after: body.labels })
      data.labels = body.labels
    }
    if (body.startsOn !== undefined) {
      changes.push({ field: 'startsOn', before: issue.startsOn, after: body.startsOn })
      data.startsOn = body.startsOn ? new Date(body.startsOn) : null
    }
    if (body.dueOn !== undefined) {
      changes.push({ field: 'dueOn', before: issue.dueOn, after: body.dueOn })
      data.dueOn = body.dueOn ? new Date(body.dueOn) : null
    }
    if (body.assigneeId !== undefined && body.assigneeId !== issue.assigneeId) {
      changes.push({ field: 'assigneeId', before: issue.assigneeId, after: body.assigneeId })
      data.assigneeId = body.assigneeId
    }
    if (body.epicId !== undefined && body.epicId !== issue.epicId) {
      changes.push({ field: 'epicId', before: issue.epicId, after: body.epicId })
      data.epicId = body.epicId
    }
    if (body.sprintId !== undefined && body.sprintId !== issue.sprintId) {
      changes.push({ field: 'sprintId', before: issue.sprintId, after: body.sprintId })
      data.sprintId = body.sprintId
    }

    if (changes.length === 0) {
      return this.toDto(issue)
    }

    const updated = await this.prisma.issue.update({ where: { id }, data: data as any })

    // 활동 이력
    for (const c of changes) {
      await this.prisma.activity.create({
        data: {
          id: ulid(),
          issueId: id,
          actorKind: 'human',
          actorId,
          field: c.field,
          before: c.before as any,
          after: c.after as any,
        },
      })
    }

    return this.toDto(updated)
  }

  /** `POST /api/issues/:id/clone` — 복제 */
  async clone(id: string, actorId: string) {
    const issue = await this.prisma.issue.findUnique({ where: { id } })
    if (!issue || issue.archived) {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }

    const project = await this.prisma.project.findUnique({ where: { id: issue.projectId } })
    if (!project) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    const key = await this.nextKey(issue.projectId, project.key)
    const newId = ulid()

    const cloned = await this.prisma.issue.create({
      data: {
        id: newId,
        projectId: issue.projectId,
        key,
        typeKey: issue.typeKey,
        level: issue.level,
        title: `${issue.title} (복제)`,
        descript: issue.descript,
        dod: issue.dod as any,
        reporterId: actorId,
        epicId: issue.epicId,
        priority: issue.priority,
        size: issue.size,
        labels: issue.labels,
        startsOn: issue.startsOn,
        dueOn: issue.dueOn,
        statusId: issue.statusId,
      },
    })

    return this.toDto(cloned)
  }

  /** `POST /api/issues/:id/archive` — 보관 */
  async archive(id: string, actorId: string) {
    const issue = await this.prisma.issue.findUnique({ where: { id } })
    if (!issue) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    await this.prisma.issue.update({
      where: { id },
      data: { archived: true, version: { increment: 1 } },
    })

    await this.prisma.activity.create({
      data: {
        id: ulid(),
        issueId: id,
        actorKind: 'human',
        actorId,
        field: 'archived',
      },
    })
  }

  /** `DELETE /api/issues/:id` — 삭제 (승인 면역 · 하위 처리 먼저) */
  async remove(id: string, subtaskAction: 'detach' | 'delete', confirmKey: string, _actorId: string) {
    if (confirmKey !== 'DELETE') {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '확인을 위해 DELETE를 입력하세요.' })
    }

    const children = await this.prisma.issue.findMany({
      where: { parentId: id, archived: false },
    })

    if (subtaskAction === 'delete') {
      await this.prisma.issue.updateMany({
        where: { id: { in: children.map((c) => c.id) } },
        data: { archived: true },
      })
    } else {
      await this.prisma.issue.updateMany({
        where: { id: { in: children.map((c) => c.id) } },
        data: { parentId: null },
      })
    }

    await this.prisma.issue.update({
      where: { id },
      data: { archived: true, version: { increment: 1 } },
    })
  }

  /**
   * `POST /api/issues/:id/reorder-children` — 하위 이슈 순서.
   *
   * 예전에는 **받은 것을 그대로 돌려주기만 했다** — 화면은 저장됐다고 믿고,
   * 새로고침하면 순서가 돌아왔다. 저장하지 않으면서 성공을 반환하는 것이
   * 저장 실패보다 나쁘다. 지금은 백로그와 같은 `rank` 에 적는다.
   */
  async reorderChildren(id: string, order: string[]) {
    if (!Array.isArray(order) || order.length === 0) return { order: [] as string[] }

    // 남의 자식을 섞어 보내도 이 부모의 것만 다시 매긴다
    const children = await this.prisma.issue.findMany({
      where: { parentId: id, id: { in: order } },
      select: { id: true },
    })
    const mine = new Set(children.map((c) => c.id))
    const kept = order.filter((x) => mine.has(x))

    await this.prisma.$transaction(
      kept.map((childId, i) => this.prisma.issue.update({ where: { id: childId }, data: { rank: i + 1 } })),
    )
    return { order: kept }
  }

  /** `POST /api/issues/bulk-update` — 벌크 편집 (부분 성공) */
  /**
   * `POST /api/issues/bulk-update` — 고른 것들에 한 번에 같은 변경.
   *
   * **한 건이 막혀도 나머지는 간다.** 대신 막힌 건은 «왜»를 사람 말로 돌려준다 —
   * 「성공 2 · 제외 1」만 보여 주고 이유를 감추면 고칠 수가 없다(시안 Issues4).
   * 상태 변경은 전이 검증을 **우회하지 않는다**. 일괄이라는 이유로 규칙이 느슨해지면
   * 규칙을 피하는 방법이 생긴다.
   */
  async bulkUpdate(ids: string[], patch: Record<string, unknown>, actorId: string) {
    const succeeded: string[] = []
    const skipped: Array<{ id: string; key: string; reason: string }> = []
    /** 옮겨 갈 곳의 마지막 순위. 첫 건에서 한 번만 읽고 이어 붙인다. */
    let nextRank: number | null = null

    for (const id of ids) {
      try {
        const issue = await this.prisma.issue.findUnique({ where: { id } })
        if (!issue || issue.archived) {
          skipped.push({ id, key: '', reason: '대상이 사라졌습니다.' })
          continue
        }

        // 삭제는 값 변경과 섞이지 않는다 — 되돌릴 수 없는 것을 곁다리로 처리하지 않는다
        if (patch.deleted === true) {
          // 하위가 살아 있는 이슈는 일괄로 지우지 않는다 — 딸린 것을 어떻게 할지는
          // 한 건씩 물어야 하는 결정이다(개별 삭제는 detach·delete 를 고르게 한다).
          const live = await this.prisma.issue.count({ where: { parentId: id, archived: false } })
          if (live > 0) {
            skipped.push({ id, key: issue.key, reason: `하위 이슈 ${live}건이 남아 있습니다. 한 건씩 지워야 합니다.` })
            continue
          }
          await this.prisma.issue.update({ where: { id }, data: { archived: true, version: { increment: 1 } } })
          await this.prisma.activity.create({
            data: { id: ulid(), issueId: id, actorKind: 'human', actorId, field: 'archived', after: true as any },
          })
          succeeded.push(id)
          continue
        }

        // 상태는 전이 서비스를 경유한다(검증·후처리 포함)
        if (typeof patch.statusId === 'string' && patch.statusId !== issue.statusId) {
          try {
            await this.transitions.transition(id, { to: patch.statusId, version: issue.version }, actorId)
          } catch (e: any) {
            const failed = e?.response?.detail?.failed as Array<{ message: string }> | undefined
            const why = failed?.length ? failed.map((f) => f.message).join(' · ') : (e?.response?.message ?? '상태를 바꿀 수 없습니다.')
            skipped.push({ id, key: issue.key, reason: `${why} (전이 검증)` })
            continue
          }
        }

        const data: Record<string, unknown> = { version: { increment: 1 } }
        for (const [k, v] of Object.entries(patch)) {
          if (k === 'title') data.title = v
          else if (k === 'priority') data.priority = v
          else if (k === 'size') data.size = v
          else if (k === 'assigneeId') data.assigneeId = v
          else if (k === 'sprintId') data.sprintId = v
          else if (k === 'epicId') data.epicId = v
          else if (k === 'labels') data.labels = v
          else if (k === 'dueOn') data.dueOn = v === null ? null : new Date(v as string)
        }

        // 옮겨 온 것은 **맨 뒤에 붙인다.** 순위를 그대로 두면 남이 정해 둔 순서
        // 한가운데로 끼어들고, 새로 만든 것은 모두 0 이라 맨 위에 쌓인다.
        if (patch.sprintId !== undefined && patch.sprintId !== issue.sprintId) {
          if (nextRank === null) {
            const last = await this.prisma.issue.findFirst({
              where: patch.sprintId
                ? { sprintId: patch.sprintId as string, archived: false }
                : { projectId: issue.projectId, sprintId: null, archived: false },
              orderBy: { rank: 'desc' },
              select: { rank: true },
            })
            nextRank = (last?.rank ?? 0) + 1
          }
          data.rank = nextRank++
        }

        // 상태만 바꾼 경우 — 전이가 이미 반영했으니 빈 업데이트를 또 치지 않는다
        if (Object.keys(data).length > 1) {
          await this.prisma.issue.update({ where: { id }, data: data as any })
        }
        succeeded.push(id)

        await this.prisma.activity.create({
          data: {
            id: ulid(),
            issueId: id,
            actorKind: 'human',
            actorId,
            field: 'bulk_update',
            after: patch as any,
          },
        })
      } catch {
        skipped.push({ id, key: '', reason: '알 수 없는 이유로 처리하지 못했습니다.' })
      }
    }

    return { succeeded, skipped }
  }

  /** `GET /api/issues/:id/activity` — 활동 3주체 병합 뷰 */
  async activity(id: string, filter?: { actor?: string; field?: string; from?: string; to?: string }) {
    const where: Record<string, unknown> = { issueId: id }
    if (filter?.actor) where.actorKind = filter.actor
    if (filter?.field) where.field = filter.field
    if (filter?.from || filter?.to) {
      const range: Record<string, unknown> = {}
      if (filter?.from) range.gte = new Date(filter.from)
      if (filter?.to) range.lte = new Date(filter.to)
      where.createdAt = range
    }

    const activities = await this.prisma.activity.findMany({
      where: where as any,
      orderBy: { createdAt: 'desc' },
      take: 100,
    })

    return activities.map((a) => ({
      id: a.id,
      actorKind: a.actorKind,
      actorId: a.actorId,
      actorLabel: a.actorLabel,
      field: a.field,
      before: a.before,
      after: a.after,
      refRunId: a.refRunId,
      refRuleId: a.refRuleId,
      createdAt: a.createdAt.toISOString(),
    }))
  }

  /** `GET /api/issues/:id/ai-summary` — AI 관여 요약 */
  async aiSummary(id: string) {
    const activities = await this.prisma.activity.findMany({
      where: { issueId: id, actorKind: 'ai' },
      select: { id: true, field: true, after: true, refRunId: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    })

    const runIds = [...new Set(activities.map((a) => a.refRunId).filter(Boolean))] as string[]
    const runs = runIds.length > 0
      ? await this.prisma.run.findMany({ where: { id: { in: runIds } }, select: { id: true, kind: true, state: true, startedAt: true } })
      : []

    return {
      runCount: runIds.length,
      drafts: activities.filter((a) => a.field === 'ai_draft').map((a) => ({
        field: a.field,
        after: a.after,
        runId: a.refRunId,
        createdAt: a.createdAt.toISOString(),
      })),
      runs: runs.map((r) => ({
        id: r.id,
        kind: r.kind,
        state: r.state,
        startedAt: r.startedAt.toISOString(),
      })),
    }
  }

  /** 다음 키 발급 — 재사용 금지 */
  private async nextKey(projectId: string, projectKey: string): Promise<string> {
    const counter = await this.prisma.issueCounter.upsert({
      where: { projectId },
      create: { projectId, next: 2 },
      update: { next: { increment: 1 } },
    })
    return `${projectKey}-${counter.next - 1}`
  }

  /** Prisma 모델 → DTO */
  private toDto(issue: any) {
    return {
      id: issue.id,
      key: issue.key,
      type: issue.typeKey,
      level: issue.level,
      title: issue.title,
      description: issue.descript,
      dod: issue.dod,
      statusId: issue.statusId,
      assigneeId: issue.assigneeId,
      reporterId: issue.reporterId,
      epicId: issue.epicId,
      parentId: issue.parentId,
      sprintId: issue.sprintId,
      priority: issue.priority,
      size: issue.size,
      labels: issue.labels,
      startsOn: issue.startsOn ? issue.startsOn.toISOString().slice(0, 10) : null,
      dueOn: issue.dueOn ? issue.dueOn.toISOString().slice(0, 10) : null,
      archived: issue.archived,
      version: issue.version,
      createdAt: issue.createdAt.toISOString(),
      updatedAt: issue.updatedAt.toISOString(),
    }
  }

  // ===== P5: 이슈 AI =====

  /** `POST /api/issues/:id/draft` — 이슈 AI로 채우기 (description·dod) */
  async draft(id: string, userId: string, fields: string[]) {
    const issue = await this.prisma.issue.findUnique({ where: { id } })
    if (!issue || issue.archived) throw new NotFoundException({ code: 'target_gone', message: '이슈를 찾을 수 없습니다.' })

    // 에픽 초안은 팀 문서를 근거로 하는 에픽 경로가 정본 — 이 경로는 형제 이슈
    // 기반이라 에픽에서는 근거가 성립하지 않는다.
    if (issue.level === 'epic') {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '에픽 초안은 에픽 화면의 «AI로 채우기»를 쓰세요.',
        detail: '에픽 초안은 에픽 화면의 «AI로 채우기»를 쓰세요.',
      })
    }

    const runs = new RunService(this.prisma)
    if (!(await runs.checkAiAvailable())) {
      return { runId: null, drafts: fields.map((f) => ({ field: f, text: null, reason: 'ai_unavailable', grounds: [] })) }
    }

    // 컨텍스트 — 에픽 goal·scope, 형제 이슈
    let context = `이슈 제목: ${issue.title}
타입: ${issue.typeKey}`
    // 근거 칩에도 이 제목을 쓴다 — 블록 밖에서 잡는다.
    const epic = issue.epicId
      ? await this.prisma.issue.findUnique({ where: { id: issue.epicId }, select: { title: true, goal: true, scope: true } })
      : null
    if (epic) context += `
에픽: ${epic.title}
에픽 목표: ${epic.goal}
에픽 범위: ${epic.scope}`
    // 형제는 **같은 에픽 안**에서만 찾는다. epicId 가 없을 때 undefined 를 넣으면
    // Prisma 가 조건을 통째로 지워 «아무 이슈 5개»가 형제 행세를 했다 — 그걸 근거로
    // 만든 초안은 그럴듯한 헛소리다.
    const siblings = issue.epicId
      ? await this.prisma.issue.findMany({
          where: { epicId: issue.epicId, id: { not: id }, archived: false },
          take: 5,
          select: { id: true, title: true, descript: true },
        })
      : []
    if (siblings.length > 0) {
      context += `
형제 이슈:
${siblings.map((s) => `- ${s.title}: ${s.descript.slice(0, 100)}`).join('')}`
    }

    const runId = await runs.createRun({ kind: 'issue_draft', originKind: 'issue', originId: id, actorId: userId, input: { fields, context } as any })

    const drafts: any[] = []
    for (const field of fields) {
      if (field !== 'description' && field !== 'dod') continue
      const llmPrompt = `다음 이슈의 ${field}을(를) 작성해주세요. 사실 기반으로, 근거 없는 내용은 빼주세요.

${context}`
      try {
        const text = await runs.callLlm(userId, llmPrompt, `당신은 숙련된 개발 매니저입니다. 이슈의 ${field}을(를) 간결하게 작성하세요.`)
        // 근거 — 에픽 + 형제 이슈.
        // `label` 은 저장하지 않고 화면으로만 내보낸다 — 칩에 ULID 가 찍히면
        // 「무엇을 읽고 썼나」를 그 자리에서 확인할 수 없다.
        const grounds: any[] = []
        const labels = new Map<string, string>()
        if (issue.epicId) {
          grounds.push({ kind: 'issue', refId: issue.epicId, quote: '에픽' })
          labels.set(issue.epicId, epic?.title ? `에픽 «${epic.title}»` : '이 에픽')
        }
        for (const sib of siblings) {
          grounds.push({ kind: 'issue', refId: sib.id, quote: sib.title })
          labels.set(sib.id, sib.title)
        }

        // 에픽에도 안 붙고 형제도 없는 이슈 — 컨텍스트가 제목뿐이다. 그걸로 만든 문장은
        // 근거가 아니라 모델의 상상이므로 저장하지 않는다(R-87).
        if (grounds.length === 0) {
          drafts.push({ field, text: null, reason: 'no_grounds', grounds: [] })
          continue
        }

        const saved = await runs.createArtifact(runId, field, { text } as any, grounds)
        drafts.push({
          field, text,
          // 화면이 이 초안을 실제로 저장하면 이 id 로 «반영됨»을 남긴다.
          artifactId: saved.artifactId,
          grounds: saved.grounds.map((g) => ({ ...g, label: labels.get(g.refId) ?? g.refId })),
        })
      } catch {
        drafts.push({ field, text: null, reason: 'llm_error', grounds: [] })
      }
    }

    await runs.completeRun(runId)
    return { runId, drafts }
  }

  /** `POST /api/issues/:id/estimate` — 크기 추정 (에픽 형제 중간값 + AI 보완) */
  async estimate(id: string, userId: string) {
    const issue = await this.prisma.issue.findUnique({ where: { id } })
    if (!issue || issue.archived) throw new NotFoundException({ code: 'target_gone', message: '이슈를 찾을 수 없습니다.' })

    if (!issue.epicId) return { size: null, reason: 'no_grounds' }

    const siblings = await this.prisma.issue.findMany({
      where: { epicId: issue.epicId, archived: false, id: { not: id }, size: { not: null } },
      select: { id: true, size: true, title: true },
    })

    if (siblings.length === 0) return { size: null, reason: 'no_grounds' }

    const sizes = siblings.map((s) => s.size!).sort()
    const median = sizes[Math.floor(sizes.length / 2)]

    const runs = new RunService(this.prisma)
    const runId = await runs.createRun({ kind: 'issue_estimate', originKind: 'issue', originId: id, actorId: userId, input: { median, siblings: siblings.length } as any })

    const grounds = siblings.slice(0, 5).map((s) => ({ kind: 'issue', refId: s.id, quote: `${s.title} — size=${s.size}` }))
    await runs.createArtifact(runId, 'estimate', { size: median, median, count: siblings.length } as any, grounds)
    await runs.completeRun(runId)

    return { size: median, grounds: siblings.length, runId }
  }

}
