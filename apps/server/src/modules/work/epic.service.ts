import { Injectable, NotFoundException, ConflictException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { RuleRunnerService } from '../automation/rule-runner.service.js'
import { docScopeWhere } from '../llm/grounding.js'
import { DATE_ORDER_MESSAGE, datesOutOfOrder, epicProgress, isIsoDay } from './epic-rules.js'

/**
 * 에픽 서비스 — `epics` 화면(R-12 · R-13 · R-14).
 *
 * 에픽은 Issue level='epic' 항목이다. 담당·우선순위 필드가 없다.
 * 의존 추가 시 순환 감지 → 422.
 * 삭제 시 하위 처리(detach|delete)를 먼저 확인해야 한다.
 */
@Injectable()
export class EpicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: RuleRunnerService,
  ) {}

  /** `GET /api/epics?from=&to=` — 시간축 로드 */
  async list(projectId: string, from?: string, to?: string) {
    const where: Record<string, unknown> = {
      projectId,
      level: 'epic',
      archived: false,
    }

    /**
     * 기간 필터 — 에픽 기간이 [from, to]와 교차하면 포함.
     *
     * **기간 미정 에픽은 어떤 기간을 골라도 빠지지 않는다.** 날짜가 null 인 행에
     * `gte`·`lte` 를 걸면 Prisma 가 전부 탈락시켜, 화면이 축 범위를 바꾸는 순간
     * 미정 에픽이 «미정 트레이»로 가는 게 아니라 **응답에서 통째로 사라졌다**.
     * 미정은 「이 기간에 없다」가 아니라 「아직 어느 기간인지 모른다」이므로,
     * 기간을 좁혔다고 숨길 대상이 아니다.
     */
    if (from || to) {
      // 에픽 기간이 [from,to]와 겹치는 조건: epicStartsOn <= to AND epicEndsOn >= from
      const conds: Record<string, unknown>[] = []
      if (from) conds.push({ epicEndsOn: { gte: new Date(from) } })
      if (to) conds.push({ epicStartsOn: { lte: new Date(to) } })
      where.OR = [
        { AND: conds },
        { epicStartsOn: null },
        { epicEndsOn: null },
      ]
    }

    const epics = await this.prisma.issue.findMany({
      where,
      orderBy: { epicStartsOn: 'asc' },
    })

    // 진척·의존·릴리스 마커 조인
    const epicIds = epics.map((e) => e.id)
    const deps = await this.prisma.epicDependency.findMany({
      where: { epicId: { in: epicIds } },
    })
    const depMap = new Map<string, string[]>()
    for (const d of deps) {
      if (!depMap.has(d.epicId)) depMap.set(d.epicId, [])
      depMap.get(d.epicId)!.push(d.dependsOn)
    }

    return Promise.all(epics.map((e) => this.withProgress(e, depMap.get(e.id) ?? [])))
  }

  /** `POST /api/epics` — 새 에픽 (담당·우선순위 없음) */
  /**
   * `POST /api/epics` — 만들 때 받는 것은 **제목과 설명**이다.
   *
   * Jira 도 만들 때 제목(필수)과 설명을 함께 받는다. 예전 우리 기획서는 «제목만»이라
   * 적었는데, 그러면 방금 머릿속에 있던 한 문단을 **화면을 옮겨 다시 적어야 한다.**
   * 기간·목표·완료 조건은 여기서 묻지 않는다 — 그건 만든 뒤에 정해지는 것들이다.
   */
  async create(projectId: string, actorId: string, title: string, description?: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId } })
    if (!project) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    // 고칠 때 막는 것을 만들 때도 막는다 — 제목 없는 에픽은 타임라인에 이름 없는 막대가 된다.
    const cleanTitle = typeof title === 'string' ? title.trim() : ''
    if (!cleanTitle) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '에픽 제목은 비울 수 없습니다.',
        detail: '에픽 제목은 비울 수 없습니다.',
      })
    }

    const key = await this.nextKey(projectId, project.key)
    const id = ulid()

    const epic = await this.prisma.issue.create({
      data: {
        id,
        projectId,
        key,
        typeKey: 'epic',
        level: 'epic',
        title: cleanTitle,
        descript: description?.trim() ? description.trim() : '',
        reporterId: actorId,
        dod: [],
      },
    })

    // 에픽도 이슈 한 건이다 — 이슈 생성과 **같이** 활동에 남기고 «이슈가 생기면» 규칙을 물린다.
    // 예전에는 이 길만 둘 다 빠져, 에픽의 활동 이력은 «만들어짐» 없이 시작했다.
    await this.prisma.activity.create({
      data: {
        id: ulid(),
        issueId: id,
        actorKind: 'human',
        actorId,
        field: 'created',
        after: { key: epic.key, title: epic.title },
      },
    })
    this.rules.fire({ kind: 'issue.created', issueId: id, projectId })

    return { id: epic.id, key: epic.key, title: epic.title }
  }

  /** `PATCH /api/epics/:id` — 기간·상세 편집 (낙관적 잠금) */
  async patch(id: string, body: {
    title?: string
    startsOn?: string
    endsOn?: string
    goal?: string
    scope?: string
    dod?: Array<{ id: string; text: string; checked: boolean }>
    version: number
  }) {
    const epic = await this.prisma.issue.findUnique({ where: { id } })
    if (!epic || epic.level !== 'epic') {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }

    if (epic.version !== body.version) {
      throw new ConflictException({
        code: 'conflict',
        message: '다른 사람이 먼저 수정했습니다. 최신 내용을 불러옵니다.',
      })
    }

    if (body.title !== undefined && !body.title.trim()) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '에픽 제목은 비울 수 없습니다.',
        detail: '에픽 제목은 비울 수 없습니다.',
      })
    }

    /**
     * dod 는 체크리스트 배열이어야 한다. 한때 화면이 AI 초안 **문자열**을 그대로
     * 보냈고, 여기서 안 거르니 그대로 저장돼 이슈 화면이 백지로 죽었다.
     * 문자열이 오면 항목 하나로 감싸 준다 — 데이터를 버리지 않되 모양은 지킨다.
     */
    /*
      **기간은 순서를 지킨다**(기획서 §7 「종료일이 시작일보다 앞설 수 없습니다.」).
      한쪽만 보내도 저장된 다른 쪽과 대조한다 — 화면은 칸을 하나씩 떠나며 저장하므로
      «종료만» 오는 요청이 대부분이다. 예전에는 순서를 안 봐서 거꾸로 된 기간이 200 으로 앉았고,
      시간축은 폭이 음수인 막대를 그렸다. 날짜 꼴이 아닌 값은 Prisma 에서 500 이 되므로 여기서 거른다.
    */
    for (const [k, v] of [['startsOn', body.startsOn], ['endsOn', body.endsOn]] as const) {
      if (v !== undefined && v !== null && v !== '' && (typeof v !== 'string' || !isIsoDay(v))) {
        throw new UnprocessableEntityException({
          code: 'validation_failed',
          message: '날짜 형식이 올바르지 않습니다.',
          detail: `${k === 'startsOn' ? '시작' : '종료'}일은 YYYY-MM-DD 로 적어야 합니다.`,
        })
      }
    }
    const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null)
    const nextStart = body.startsOn !== undefined ? (body.startsOn || null) : day(epic.epicStartsOn)
    const nextEnd = body.endsOn !== undefined ? (body.endsOn || null) : day(epic.epicEndsOn)
    if (datesOutOfOrder(nextStart, nextEnd)) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: DATE_ORDER_MESSAGE,
        detail: DATE_ORDER_MESSAGE,
      })
    }

    let dod = body.dod
    if (dod !== undefined && !Array.isArray(dod)) {
      if (typeof dod === 'string' && (dod as string).trim()) {
        dod = [{ id: ulid(), text: (dod as string).trim(), checked: false }]
      } else {
        throw new UnprocessableEntityException({
          code: 'validation_failed',
          message: '완료 조건은 체크리스트 배열이어야 합니다.',
          detail: '완료 조건은 체크리스트 배열이어야 합니다.',
        })
      }
    }
    if (Array.isArray(dod) && dod.some((d) => !d || typeof d.text !== 'string' || typeof d.id !== 'string')) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '완료 조건 항목 형식이 올바르지 않습니다.',
        detail: '완료 조건 항목 형식이 올바르지 않습니다.',
      })
    }

    const updated = await this.prisma.issue.update({
      where: { id },
      data: {
        ...(body.title !== undefined ? { title: body.title.trim() } : {}),
        ...(body.startsOn !== undefined ? { epicStartsOn: body.startsOn ? new Date(body.startsOn) : null } : {}),
        ...(body.endsOn !== undefined ? { epicEndsOn: body.endsOn ? new Date(body.endsOn) : null } : {}),
        ...(body.goal !== undefined ? { goal: body.goal } : {}),
        ...(body.scope !== undefined ? { scope: body.scope } : {}),
        ...(dod !== undefined ? { dod } : {}),
        version: { increment: 1 },
      },
    })

    return {
      id: updated.id,
      key: updated.key,
      title: updated.title,
      goal: updated.goal,
      scope: updated.scope,
      dod: updated.dod,
      startsOn: updated.epicStartsOn ? updated.epicStartsOn.toISOString().slice(0, 10) : null,
      endsOn: updated.epicEndsOn ? updated.epicEndsOn.toISOString().slice(0, 10) : null,
      version: updated.version,
    }
  }

  /** `POST /api/epics/:id/deps` — 의존 추가 (순환 거부) */
  async addDep(epicId: string, dependsOn: string) {
    if (epicId === dependsOn) {
      throw new UnprocessableEntityException({
        code: 'cycle_detected',
        message: '자기 자신에게 의존할 수 없습니다.',
      })
    }

    // 순환 감지 — dependsOn이 epicId에 의존하는 경로가 있으면 순환
    const hasCycle = await this.detectCycle(epicId, dependsOn)
    if (hasCycle) {
      throw new UnprocessableEntityException({
        code: 'cycle_detected',
        message: '순환 의존이 발생합니다.',
      })
    }

    try {
      await this.prisma.epicDependency.create({
        data: { id: ulid(), epicId, dependsOn },
      })
    } catch (e: any) {
      if (e?.code === 'P2002') {
        throw new ConflictException({ code: 'conflict', message: '이미 의존합니다.' })
      }
      throw e
    }

    return this.listDeps(epicId)
  }

  /** `DELETE /api/epics/:id/deps` — 의존 제거 */
  async removeDep(epicId: string, dependsOn: string) {
    await this.prisma.epicDependency.deleteMany({
      where: { epicId, dependsOn },
    })
    return this.listDeps(epicId)
  }

  /** `DELETE /api/epics/:id` — 하위 처리 먼저 확인 */
  async remove(epicId: string, childAction: 'detach' | 'delete', confirmKey: string) {
    if (confirmKey !== 'DELETE') {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '확인을 위해 DELETE를 입력하세요.',
      })
    }

    const children = await this.prisma.issue.findMany({
      where: { epicId, archived: false },
    })

    if (childAction === 'delete') {
      await this.prisma.issue.updateMany({
        where: { id: { in: children.map((c) => c.id) } },
        data: { archived: true },
      })
    } else {
      // detach — 하위 이슈의 epicId를 null로
      await this.prisma.issue.updateMany({
        where: { id: { in: children.map((c) => c.id) } },
        data: { epicId: null },
      })
    }

    // 의존 관계 정리
    await this.prisma.epicDependency.deleteMany({
      where: { OR: [{ epicId }, { dependsOn: epicId }] },
    })

    // 에픽 삭제
    await this.prisma.issue.update({
      where: { id: epicId },
      data: { archived: true },
    })
  }

  /** 순환 감지 DFS */
  private async detectCycle(startId: string, targetId: string): Promise<boolean> {
    // targetId → ... → startId 경로가 있으면 순환
    const visited = new Set<string>()
    const queue = [targetId]
    while (queue.length > 0) {
      const current = queue.shift()!
      if (current === startId) return true
      if (visited.has(current)) continue
      visited.add(current)
      const deps = await this.prisma.epicDependency.findMany({
        where: { epicId: current },
        select: { dependsOn: true },
      })
      queue.push(...deps.map((d) => d.dependsOn))
    }
    return false
  }

  private async listDeps(epicId: string) {
    const deps = await this.prisma.epicDependency.findMany({
      where: { epicId },
      select: { dependsOn: true },
    })
    return deps.map((d) => d.dependsOn)
  }

  /** 진척 집계 — 완료 범주 기준 */
  private async withProgress(epic: any, deps: string[]) {
    const children = await this.prisma.issue.findMany({
      where: { epicId: epic.id, archived: false, level: { not: 'epic' } },
      select: { id: true, size: true, statusId: true },
    })

    // 하위가 없어도 **같은 모양**을 돌려준다.
    // 예전에는 여기서 별도 객체를 만들어 `version`·`dod` 가 빠졌고, 그 에픽은
    // 화면에서 편집이 통째로 막혔다(버전 없이 보낸 저장은 늘 충돌로 튕긴다).
    const base = {
      id: epic.id,
      key: epic.key,
      title: epic.title,
      goal: epic.goal,
      scope: epic.scope,
      dod: epic.dod,
      version: epic.version,
      startsOn: epic.epicStartsOn ? epic.epicStartsOn.toISOString().slice(0, 10) : null,
      endsOn: epic.epicEndsOn ? epic.epicEndsOn.toISOString().slice(0, 10) : null,
      deps,
    }

    const releaseMarkers = await this.releaseMarkers(epic)

    if (children.length === 0) {
      return {
        ...base,
        progress: null, // 하위 0건은 «없음» — 0%로 안 그려진다
        delay: false,
        releaseMarkers,
      }
    }

    // 완료 범주 판정
    const statusIds = [...new Set(children.map((c: any) => c.statusId).filter(Boolean))] as string[]
    const statuses = statusIds.length > 0
      ? await this.prisma.status.findMany({ where: { id: { in: statusIds } }, select: { id: true, category: true } })
      : []
    const doneStatusIds = new Set(statuses.filter((s) => s.category === 'done').map((s) => s.id))

    // 건수·크기 두 기준을 함께 낸다 — 화면이 기준을 바꿔도 다시 묻지 않는다(§4-9).
    const progress = epicProgress(children.map((c: any) => ({
      size: c.size ?? null,
      done: !!c.statusId && doneStatusIds.has(c.statusId),
    })))
    const { done, total } = progress

    // 지연 판정 — 경과율 − 진척 > 25%p
    let delay = false
    if (epic.epicStartsOn && epic.epicEndsOn) {
      const now = Date.now()
      const start = epic.epicStartsOn.getTime()
      const end = epic.epicEndsOn.getTime()
      const total2 = end - start
      const elapsed = now - start
      if (total2 > 0 && elapsed > 0) {
        const elapsedPct = Math.min(100, (elapsed / total2) * 100)
        const progressPct = total > 0 ? (done / total) * 100 : 0
        delay = elapsedPct - progressPct > 25
      }
    }

    // **버전을 함께 준다.** 없으면 화면이 낙관적 잠금을 걸 수 없어
    // 어떤 편집이든 «다른 사람이 먼저 고쳤습니다» 로 튕긴다.
    return { ...base, progress, delay, releaseMarkers }
  }

  /**
   * 릴리스 마커 — 에픽 기간 안에 **예정일**(`dueOn`)이 있는 릴리스. 이미 낸 것은 낸 날로 잰다.
   *
   * 예전에는 낸 날(`releasedAt`)만 봐서 계획 중인 릴리스는 마커가 될 수 없었다 — 기획서 §4-13 은
   * «릴리스 예정일»이다. 또 하위 이슈가 없는 에픽은 마커를 아예 안 셌다(하위 유무와 상관없는 사실이다).
   */
  private async releaseMarkers(epic: any): Promise<Array<{ id: string; name: string; date: string }>> {
    if (!epic.epicStartsOn || !epic.epicEndsOn) return []
    const within = { gte: epic.epicStartsOn, lte: epic.epicEndsOn }
    const releases = await this.prisma.releaseVersion.findMany({
      where: { projectId: epic.projectId, OR: [{ dueOn: within }, { dueOn: null, releasedAt: within }] },
      select: { id: true, name: true, dueOn: true, releasedAt: true },
    })
    return releases
      .map((r) => ({ id: r.id, name: r.name, date: (r.dueOn ?? r.releasedAt)?.toISOString().slice(0, 10) ?? '' }))
      .filter((r) => r.date !== '')
  }

  /**
   * `GET /api/epics/:id/docs` — «이 에픽의 문서»(기획서 §4-31, `knowledge` 역방향).
   *
   * 범위는 AI 가 이 에픽에서 읽는 것과 **같은 한 벌**(`docScopeWhere` — 이 에픽 + 전체 공통의 승인본)이다.
   * 여기서 따로 조건을 적으면 «목록에는 있는데 AI 는 안 읽는» 문서가 생기고, 그 차이는 화면에서 설명되지 않는다.
   * 승인본이 없는 개인 문서는 나오지 않는다 — 제목도 남의 것이다.
   */
  async docs(epicId: string): Promise<Array<{ id: string; title: string; scope: 'epic' | 'common'; updatedAt: string }>> {
    const epic = await this.prisma.issue.findUnique({ where: { id: epicId }, select: { level: true } })
    if (!epic || epic.level !== 'epic') {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }
    const rows = await this.prisma.doc.findMany({
      where: docScopeWhere(epicId) as never,
      select: { id: true, title: true, epicId: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
    })
    // 이 에픽의 것이 먼저, 전체 공통이 뒤 — 같은 갈래 안에서는 최근에 고친 것부터.
    return rows
      .map((d) => ({ id: d.id, title: d.title, scope: (d.epicId ? 'epic' : 'common') as 'epic' | 'common', updatedAt: d.updatedAt.toISOString() }))
      .sort((a, b) => Number(a.scope === 'common') - Number(b.scope === 'common'))
  }

  /** 다음 이슈 키 생성 — WGL-142 */
  private async nextKey(projectId: string, projectKey: string): Promise<string> {
    const counter = await this.prisma.issueCounter.upsert({
      where: { projectId },
      create: { projectId, next: 2 },
      update: { next: { increment: 1 } },
    })
    return `${projectKey}-${counter.next - 1}`
  }
}
