import { Injectable, NotFoundException, ConflictException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { DEFAULT_NOTIFICATION_ROUTES, DEFAULT_PERMISSION_GRANTS, PROJECT_KEY_RE } from '@waggle/contracts'
import { AuditService } from '../safety/audit.service.js'

/**
 * 프로젝트 서비스 — `project-settings` 화면 일반 탭.
 *
 * A-13: 상태·전이는 프로젝트가 소유한다.
 * A-18: 전원 자동 참여 — 참여 신청·초대 관련이 없다.
 */
@Injectable()
export class ProjectService {
  constructor(
    private readonly prisma: PrismaService,
    /**
     * 만들기·일반 편집은 같은 트랜잭션에 기록한다(A-7). 컨트롤러가 행위자를 넘기지 않는다 —
     * 기록부가 요청의 로그인 사용자로 채운다.
     */
    private readonly audit: AuditService,
  ) {}

  /** `GET /api/projects/:id` — 프로젝트 상세 */
  async get(id: string) {
    const project = await this.prisma.project.findUnique({ where: { id } })
    if (!project) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    return {
      id: project.id,
      key: project.key,
      name: project.name,
      description: project.descript,
      version: project.version,
    }
  }

  /** `PATCH /api/projects/:id` — 프로젝트 일반 편집 */
  async patch(id: string, body: { name?: string; description?: string; version: number }) {
    const existing = await this.prisma.project.findUnique({ where: { id } })
    if (!existing) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    if (existing.version !== body.version) {
      throw new ConflictException({
        code: 'conflict',
        message: '다른 사람이 먼저 수정했습니다. 최신 내용을 불러옵니다.',
      })
    }
    if (body.name !== undefined && !String(body.name).trim()) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '프로젝트 이름은 비울 수 없습니다.' })
    }

    // 버전을 **쓰는 조건에** 건다. 읽고 비교한 뒤 id 로만 쓰면, 그 사이에 먼저 저장한
    // 사람의 변경을 뒤 사람이 말없이 덮는다.
    const written = await this.prisma.$transaction(async (tx) => {
      const r = await tx.project.updateMany({
        where: { id, version: body.version },
        data: {
          ...(body.name !== undefined ? { name: String(body.name).trim() } : {}),
          ...(body.description !== undefined ? { descript: body.description } : {}),
          version: { increment: 1 },
        },
      })
      if (r.count > 0) {
        const changes: Record<string, { from: unknown; to: unknown }> = {}
        if (body.name !== undefined && String(body.name).trim() !== existing.name) changes.name = { from: existing.name, to: String(body.name).trim() }
        if (body.description !== undefined && body.description !== existing.descript) changes.description = { from: existing.descript, to: body.description }
        await this.audit.record({
          action: 'project.updated', actorKind: 'human',
          targetKind: 'project', targetId: id, detail: { key: existing.key, version: body.version + 1, changes },
        }, tx)
      }
      return r
    })
    if (written.count === 0) {
      throw new ConflictException({
        code: 'conflict',
        message: '다른 사람이 먼저 수정했습니다. 최신 내용을 불러옵니다.',
      })
    }
    const updated = await this.prisma.project.findUniqueOrThrow({ where: { id } })

    return {
      id: updated.id,
      key: updated.key,
      name: updated.name,
      description: updated.descript,
      version: updated.version,
    }
  }

  // ===== P3: 프로젝트 설정 추가 라우트 =====

  /**
   * `POST /api/projects` — 새 프로젝트 (기본 상태 3개 자동 생성).
   *
   * **한 덩어리로 만든다.** 프로젝트 행 하나에 상태·전이·타입·카운터·보드·스킴이 딸려
   * 열 번 남짓 쓰는데, 예전에는 하나씩 따로 썼다. 중간에 하나가 실패하면 프로젝트 행만
   * 남고 — 키는 이미 쓰인 것이 되어 같은 키로 다시 만들면 영원히 409, 남은 반쪽은
   * 상태가 없어 이슈를 한 건도 못 만든다. 사람이 손으로 되돌릴 길이 없다.
   *
   * 같은 키로 **동시에** 두 번 만들면 앞의 확인을 둘 다 통과한다. 그때 DB 의 유일 제약이
   * 막는 것(P2002)을 500 으로 흘리지 않고 같은 409 로 돌려준다.
   */
  async create(body: { name: string; key: string }) {
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    const key = typeof body?.key === 'string' ? body.key.trim().toUpperCase() : ''
    if (!name) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '프로젝트 이름을 입력하세요.' })
    }
    // 이슈 키 규칙과 **같은 정규식**이다(contracts). 여기만 느슨하면 만든 뒤 나오는 이슈가
    // 전부 이슈 키 규칙에 걸린다.
    if (!PROJECT_KEY_RE.test(key)) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '키는 영문 대문자로 시작하는 2~10자(영문 대문자, 숫자)여야 합니다.',
      })
    }

    // 키 중복 확인 — 흔한 경우를 먼저 친절하게. 동시 요청은 아래 P2002 가 받는다.
    const existing = await this.prisma.project.findUnique({ where: { key } })
    if (existing) throw new ConflictException({ code: 'conflict', message: '키가 이미 사용 중입니다.' })

    const projectId = ulid()
    try {
      const project = await this.prisma.$transaction(async (tx) => {
        const project = await tx.project.create({
          data: { id: projectId, key, name, descript: '' },
        })

        // 기본 상태 3개 자동 생성
        const states = [
          { id: ulid(), projectId, name: '할 일', category: 'todo', order: 0 },
          { id: ulid(), projectId, name: '진행 중', category: 'doing', order: 1 },
          { id: ulid(), projectId, name: '완료', category: 'done', order: 2 },
        ]
        await tx.status.createMany({ data: states })

        /**
         * **전이를 같이 만든다.**
         *
         * 상태만 만들고 끝내면 보드에서 카드를 **한 칸도 못 옮긴다** — 전이 정의가 없는
         * 이동은 「정의되지 않은 전이」로 걸려 매번 사유를 요구한다. 시드가 같은 실수를
         * 한 적이 있고 그 주석이 아직 거기 남아 있다. 프로젝트를 화면에서 만들 수 있게
         * 되는 순간 같은 함정이 다시 열리므로, 시드와 **같은 것**을 만든다.
         *
         * 완료로 가는 선에는 완료 조건 검증을 건다 — 그래야 보드가 약속한
         * 「완료 이동 시 완료 조건 자동 대조」가 새 프로젝트에서도 지켜진다.
         */
        const doneId = states[2].id
        await tx.transition.createMany({
          data: states.flatMap((from) =>
            states
              .filter((to) => to.id !== from.id)
              .map((to) => ({
                id: ulid(), projectId, fromStatusId: from.id, toStatusId: to.id, name: to.name,
                validators: to.id === doneId
                  ? [{ type: 'dod_checked', message: '완료 조건을 다 채워야 완료로 옮길 수 있습니다.' }]
                  : [],
              })),
          ) as never,
        })

        // 타입이 없으면 이슈를 **한 건도 못 만든다.** 계층은 3단 그대로다.
        await tx.issueTypeDef.createMany({
          data: [
            { id: ulid(), projectId, key: 'story', name: '스토리', level: 'standard', builtin: true },
            { id: ulid(), projectId, key: 'task', name: '태스크', level: 'standard', builtin: true },
            { id: ulid(), projectId, key: 'bug', name: '버그', level: 'standard', builtin: true },
            { id: ulid(), projectId, key: 'subtask', name: '하위 이슈', level: 'subtask', builtin: true },
          ],
        })

        // 키 카운터 초기화
        await tx.issueCounter.create({ data: { projectId, next: 1 } })

        await tx.boardConfig.create({ data: { id: ulid(), projectId, swimlaneBy: 'epic' } })

        // 스킴이 없으면 설정 화면이 빈 표를 그리고, 저장할 곳이 없어 켜고 끌 수도 없다.
        // 기본값은 contracts 한 곳에 있다 — 스킴을 읽는 쪽과 만드는 쪽이 다른 표를 들면 안 된다.
        await tx.permissionScheme.create({
          data: {
            id: ulid(), projectId,
            grants: Object.fromEntries(
              Object.entries(DEFAULT_PERMISSION_GRANTS).map(([action, roles]) => [action, [...roles]]),
            ),
          },
        })
        // 알림 스킴도 contracts 의 표 하나에서 — 예전에는 여기만 `assigned`·`comment_added` 같은 옛 이름을 넣어서
        // 알림 탭 표(`issue.assigned` …)에서 꺼져 보였다(UI 시험 2026-10-24).
        await tx.notificationScheme.create({
          data: {
            id: ulid(), projectId,
            routes: Object.fromEntries(
              Object.entries(DEFAULT_NOTIFICATION_ROUTES).map(([event, who]) => [event, [...who]]),
            ),
          },
        })
        await this.audit.record({
          action: 'project.created', actorKind: 'human',
          targetKind: 'project', targetId: projectId, detail: { key, name },
        }, tx)
        return project
      })
      return { id: project.id, key: project.key, name: project.name }
    } catch (e: any) {
      if (e?.code === 'P2002') {
        throw new ConflictException({ code: 'conflict', message: '키가 이미 사용 중입니다.' })
      }
      throw e
    }
  }

  /** `GET /api/projects/:id/issue-types` — 이슈 타입 목록 */
  async listIssueTypes(projectId: string) {
    return this.prisma.issueTypeDef.findMany({
      where: { projectId },
      orderBy: { key: 'asc' },
    })
  }

  /**
   * `POST /api/projects/:id/issue-types` — 타입 추가.
   * **레벨은 3단 그대로다**(GLOSSARY §1-1). 타입이 늘어도 계층은 늘지 않는다.
   */
  async createIssueType(projectId: string, body: { key: string; name: string; level?: string; icon?: string }) {
    if (body.level && body.level !== 'standard' && body.level !== 'subtask') {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '레벨은 standard 또는 subtask 만 됩니다. 타입을 늘려도 계층은 3단 그대로입니다.',
      })
    }
    try {
      return await this.prisma.issueTypeDef.create({
        data: {
          id: ulid(), projectId,
          key: body.key, name: body.name,
          level: body.level ?? 'standard',
          icon: body.icon ?? '',
          builtin: false,
        },
      })
    } catch (e: any) {
      if (e?.code === 'P2002') {
        throw new ConflictException({ code: 'conflict', message: '같은 키의 타입이 이미 있습니다.' })
      }
      throw e
    }
  }

  /**
   * `PATCH /api/projects/:id/issue-types/:typeId` — 이름·아이콘·사용 여부.
   * **쓰이고 있는 타입은 끄지 못한다.** 끄면 그 이슈들이 무슨 타입인지 말할 수 없다.
   */
  async patchIssueType(projectId: string, typeId: string, body: { name?: string; icon?: string; active?: boolean; level?: string }) {
    // 이 프로젝트의 타입만 찾는다 — 주소의 프로젝트와 다른 프로젝트의 타입을 고치지 않는다.
    const def = await this.prisma.issueTypeDef.findFirst({ where: { id: typeId, projectId } })
    if (!def) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    if (body.active === false) {
      const used = await this.prisma.issue.count({ where: { projectId: def.projectId, typeKey: def.key, archived: false } })
      if (used > 0) {
        throw new UnprocessableEntityException({
          code: 'validation_failed',
          message: `이 타입을 쓰는 이슈가 ${used}건 있습니다. 먼저 타입을 옮겨야 끌 수 있습니다.`,
          detail: `이 타입을 쓰는 이슈가 ${used}건 있습니다. 먼저 타입을 옮겨야 끌 수 있습니다.`,
        })
      }
    }
    if (body.level && def.builtin) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '기본 타입의 레벨은 바꿀 수 없습니다.' })
    }

    return this.prisma.issueTypeDef.update({
      where: { id: typeId },
      data: {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.icon !== undefined ? { icon: body.icon } : {}),
        ...(body.active !== undefined ? { active: body.active } : {}),
        ...(body.level !== undefined ? { level: body.level } : {}),
      },
    })
  }

  /** 이 프로젝트의 컴포넌트인가 — 없거나 다른 프로젝트의 것이면 404 `target_gone`. */
  private async mustHaveComponent(projectId: string, componentId: string): Promise<void> {
    const c = await this.prisma.component.findFirst({ where: { id: componentId, projectId }, select: { id: true } })
    if (!c) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
  }

  /** `PATCH /api/projects/:id/components/:componentId` */
  async patchComponent(projectId: string, componentId: string, body: { name?: string; descript?: string; defaultAssignee?: string | null }) {
    await this.mustHaveComponent(projectId, componentId)
    try {
      return await this.prisma.component.update({
        where: { id: componentId },
        data: body,
        select: { id: true, name: true, descript: true, defaultAssignee: true },
      })
    } catch (e: any) {
      if (e?.code === 'P2002') throw new ConflictException({ code: 'conflict', message: '같은 이름의 컴포넌트가 이미 있습니다.' })
      if (e?.code === 'P2025') throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
      throw e
    }
  }

  /**
   * `DELETE /api/projects/:id/components/:componentId`
   * 붙어 있는 이슈가 있으면 지우지 않는다 — 이슈의 «어느 구획인지»가 조용히 사라진다.
   *
   * 없는 id 는 404 `target_gone` 이다. 예전에는 `delete` 가 P2025 를 던져 500 으로 떨어졌다 —
   * 두 사람이 같은 컴포넌트를 거의 같이 지우면 늦은 쪽이 «서버에서 처리하지 못했습니다» 를 봤다.
   */
  async removeComponent(projectId: string, componentId: string) {
    await this.mustHaveComponent(projectId, componentId)
    const used = await this.prisma.issueComponent.count({ where: { componentId } })
    if (used > 0) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: `이 컴포넌트를 쓰는 이슈가 ${used}건 있습니다. 먼저 떼어 내야 지울 수 있습니다.`,
        detail: `이 컴포넌트를 쓰는 이슈가 ${used}건 있습니다. 먼저 떼어 내야 지울 수 있습니다.`,
      })
    }
    // 확인과 삭제 사이에 남이 먼저 지웠으면 0 건이다 — 그것도 «대상이 사라졌습니다».
    const r = await this.prisma.component.deleteMany({ where: { id: componentId, projectId } })
    if (r.count === 0) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    return { id: componentId }
  }

  /** `GET /api/projects/:id/screens/:typeId` — 화면 배치 조회 */
  async getScreen(projectId: string, typeId: string) {
    const layout = await this.prisma.screenLayout.findUnique({
      where: { projectId_typeKey: { projectId, typeKey: typeId } },
    })
    if (!layout) return { typeKey: typeId, layout: [] }
    return { typeKey: layout.typeKey, layout: layout.layout }
  }

  /** `PUT /api/projects/:id/screens/:typeId` — 화면 배치 저장 (필수 필드 숨김 422) */
  async putScreen(projectId: string, typeId: string, layout: unknown[]) {
    // 필수 필드 숨김 검사 — 제목·설명 등은 숨길 수 없음
    const requiredFields = ['title', 'description']
    for (const section of layout as any[]) {
      for (const field of section.fields ?? []) {
        if (requiredFields.includes(field.key) && field.hidden) {
          throw new UnprocessableEntityException({ code: 'required_field_hidden', message: `필수 필드 '${field.key}'는 숨길 수 없습니다.` })
        }
      }
    }

    return this.prisma.screenLayout.upsert({
      where: { projectId_typeKey: { projectId, typeKey: typeId } },
      create: { id: ulid(), projectId, typeKey: typeId, layout: layout as any },
      update: { layout: layout as any },
      select: { id: true, typeKey: true, layout: true },
    })
  }

  /** `GET /api/projects/:id/board-config` — 보드 설정 조회 */
  async getBoardConfig(projectId: string) {
    const config = await this.prisma.boardConfig.findUnique({ where: { projectId } })
    if (!config) {
      // 기본값 반환
      return {
        projectId,
        swimlaneBy: 'epic',
        wipLimits: {},
        quickFilters: [],
        cardFields: ['type', 'assignee', 'epic'],
        version: 0,
      }
    }
    return config
  }

  /** `PUT /api/projects/:id/board-config` — 보드 설정 저장 */
  async putBoardConfig(projectId: string, body: { swimlaneBy?: string; wipLimits?: any; quickFilters?: any; cardFields?: any; version?: number }) {
    const existing = await this.prisma.boardConfig.findUnique({ where: { projectId } })
    if (existing && body.version !== undefined && existing.version !== body.version) {
      throw new ConflictException({ code: 'conflict', message: '다른 사람이 먼저 수정했습니다.' })
    }

    const data: any = {}
    if (body.swimlaneBy !== undefined) data.swimlaneBy = body.swimlaneBy
    if (body.wipLimits !== undefined) data.wipLimits = body.wipLimits
    if (body.quickFilters !== undefined) data.quickFilters = body.quickFilters
    if (body.cardFields !== undefined) data.cardFields = body.cardFields

    // 새로 만들 때와 고칠 때의 `version` 은 **다른 값**이다.
    // 만드는 쪽에 `{ increment: 1 }` 을 그대로 넘기면 Prisma 가 Int 를 기대하는 자리에
    // 객체를 받아 500 으로 떨어진다 — 저장이 한 번도 성공하지 못했다.
    return this.prisma.boardConfig.upsert({
      where: { projectId },
      create: { id: ulid(), projectId, ...data, version: 0 },
      update: { ...data, version: { increment: 1 } },
    })
  }

  /** `GET /api/projects/:id/components` — 컴포넌트 목록 */
  async listComponents(projectId: string) {
    return this.prisma.component.findMany({
      where: { projectId },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, descript: true, defaultAssignee: true },
    })
  }

  /** `POST /api/projects/:id/components` — 컴포넌트 생성 */
  async createComponent(projectId: string, body: { name: string; descript?: string; defaultAssignee?: string }) {
    try {
      return await this.prisma.component.create({
        data: {
          id: ulid(),
          projectId,
          name: body.name,
          descript: body.descript ?? '',
          defaultAssignee: body.defaultAssignee,
        },
        select: { id: true, name: true, descript: true, defaultAssignee: true },
      })
    } catch (e: any) {
      if (e?.code === 'P2002') {
        throw new ConflictException({ code: 'conflict', message: '같은 이름의 컴포넌트가 이미 있습니다.' })
      }
      throw e
    }
  }
}
