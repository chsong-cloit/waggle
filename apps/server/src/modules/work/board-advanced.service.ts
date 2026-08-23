import { Injectable } from '@nestjs/common'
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

  /** `PATCH /api/projects/:id/custom-fields/:fieldId` — 커스텀 필드 수정 */
  async updateCustomField(_projectId: string, fieldId: string, body: { name?: string; required?: boolean }) {
    return this.prisma.customFieldDef.update({ where: { id: fieldId }, data: body })
  }

  /** `DELETE /api/projects/:id/custom-fields/:fieldId` — 커스텀 필드 삭제 */
  async removeCustomField(_projectId: string, fieldId: string) {
    await this.prisma.customFieldDef.delete({ where: { id: fieldId } })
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
