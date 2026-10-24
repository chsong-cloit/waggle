import { Injectable, NotFoundException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'

/**
 * 보드 고도화 서비스 — T-81~T-88.
 * 스윔레인 · WIP · 퀵필터 · 카드 필드 · 이슈 타입 · 커스텀 필드.
 * 대부분 3순위 IssueService를 확장.
 */
@Injectable()
export class BoardAdvancedService {
  constructor(private readonly prisma: PrismaService) {}

  /** `GET /api/projects/:id/custom-fields` — 커스텀 필드 정의 */
  async listCustomFields(projectId: string) {
    return this.prisma.customFieldDef.findMany({ where: { projectId } })
  }

  /** `POST /api/projects/:id/custom-fields` — 커스텀 필드 정의 */
  async createCustomField(projectId: string, body: { name: string; kind: string; options?: unknown[]; required?: boolean; appliesTo?: string[] }) {
    return this.prisma.customFieldDef.create({
      data: {
        id: ulid(),
        projectId,
        name: body.name,
        kind: body.kind,
        options: (body.options ?? []) as any,
        required: body.required ?? false,
        appliesTo: (body.appliesTo ?? []) as any,
      },
    })
  }

  /**
   * `PATCH /api/projects/:id/custom-fields/:fieldId` — 커스텀 필드 수정.
   *
   * **이 프로젝트의 필드만** 고친다. 없거나 다른 프로젝트의 것이면 404 `target_gone` —
   * 예전에는 `update` 가 P2025 를 던져 500 이었고, 주소의 프로젝트를 보지 않았다.
   * 바꿀 수 있는 칸은 이름·필수 둘이다 — 본문을 통째로 넘기면 `projectId` 까지 바뀐다.
   */
  async updateCustomField(projectId: string, fieldId: string, body: { name?: string; required?: boolean }) {
    const data: { name?: string; required?: boolean } = {}
    if (typeof body?.name === 'string') data.name = body.name
    if (typeof body?.required === 'boolean') data.required = body.required
    const r = await this.prisma.customFieldDef.updateMany({ where: { id: fieldId, projectId }, data })
    if (r.count === 0) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    return this.prisma.customFieldDef.findUniqueOrThrow({ where: { id: fieldId } })
  }

  /** `DELETE /api/projects/:id/custom-fields/:fieldId` — 커스텀 필드 삭제. 없는 id 는 404 `target_gone`. */
  async removeCustomField(projectId: string, fieldId: string) {
    const r = await this.prisma.customFieldDef.deleteMany({ where: { id: fieldId, projectId } })
    if (r.count === 0) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    return { id: fieldId }
  }

  /** `PATCH /api/issues/:id/custom-fields` — 이슈 커스텀 필드 값 설정 */
  async setCustomValue(issueId: string, fieldId: string, value: unknown) {
    const existing = await this.prisma.customFieldValue.findUnique({
      where: { fieldId_issueId: { fieldId, issueId } },
    })
    if (existing) {
      return this.prisma.customFieldValue.update({
        where: { fieldId_issueId: { fieldId, issueId } },
        data: { value: value as any },
      })
    }
    return this.prisma.customFieldValue.create({
      data: { fieldId, issueId, value: value as any },
    })
  }

  /** `GET /api/issues/:id/custom-fields` — 이슈 커스텀 필드 값 */
  async getCustomValues(issueId: string) {
    return this.prisma.customFieldValue.findMany({
      where: { issueId },
      include: { field: { select: { name: true, kind: true } } },
    })
  }
}
