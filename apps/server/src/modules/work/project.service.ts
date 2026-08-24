import { Injectable, NotFoundException, ConflictException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'

/**
 * 프로젝트 서비스 — `project-settings` 화면 일반 탭.
 *
 * A-13: 상태·전이는 프로젝트가 소유한다.
 * A-18: 전원 자동 참여 — 참여 신청·초대 관련이 없다.
 */
@Injectable()
export class ProjectService {
  constructor(private readonly prisma: PrismaService) {}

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

    const updated = await this.prisma.project.update({
      where: { id },
      data: {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.description !== undefined ? { descript: body.description } : {}),
        version: { increment: 1 },
      },
    })

    return {
      id: updated.id,
      key: updated.key,
      name: updated.name,
      description: updated.descript,
      version: updated.version,
    }
  }

  // ===== P3: 프로젝트 설정 추가 라우트 =====

  /** `POST /api/projects` — 새 프로젝트 (기본 상태 3개 자동 생성) */
  async create(body: { name: string; key: string }) {
    // 키 중복 확인
    const existing = await this.prisma.project.findUnique({ where: { key: body.key.toUpperCase() } })
    if (existing) throw new ConflictException({ code: 'conflict', message: '키가 이미 사용 중입니다.' })

    const projectId = ulid()
    const project = await this.prisma.project.create({
      data: {
        id: projectId,
        key: body.key.toUpperCase(),
        name: body.name,
        descript: '',
      },
    })

    // 기본 상태 3개 자동 생성
    const states = [
      { id: ulid(), projectId, name: '할 일', category: 'todo', order: 0 },
      { id: ulid(), projectId, name: '진행 중', category: 'doing', order: 1 },
      { id: ulid(), projectId, name: '완료', category: 'done', order: 2 },
    ]
    for (const s of states) {
      await this.prisma.status.create({ data: s })
    }

    // 키 카운터 초기화
    await this.prisma.issueCounter.create({ data: { projectId, next: 1 } })

    return { id: project.id, key: project.key, name: project.name }
  }

  /** `GET /api/projects/:id/issue-types` — 이슈 타입 목록 */
  async listIssueTypes(projectId: string) {
    return this.prisma.issueTypeDef.findMany({
      where: { projectId },
      orderBy: { key: 'asc' },
    })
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
