import { createHash } from 'node:crypto'
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common'
import { ulid } from 'ulid'
import type { CreateDoc, Principal, RequestPromotion, UpdateDoc } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { EventBus } from '../../events/event-bus.js'
import { ApprovalService } from '../safety/approval.service.js'
import { AuditService } from '../safety/audit.service.js'
import { ConfirmRegistry } from '../safety/confirm-registry.js'
import { ProjectService } from '../work-graph/project.service.js'
import { SkillService } from '../skills/skill.service.js'
import { DocIndexService } from './doc-index.service.js'

const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex')

/**
 * 문서 저장소 + 컨텍스트 계약 (FR-1·2·5, AD-8).
 *
 * 핵심 불변식:
 *  - **`team` 등급은 승인 게이트 경유로만 도달한다.** 이 서비스에 상태를 직접 team 으로
 *    바꾸는 공개 경로가 없다 — 확정은 `ConfirmRegistry` 에 등록한 핸들러로만 일어난다.
 *  - 승인된 리비전은 **불변 content-addressed 스냅샷**이다. 수정은 새 초안 → 재승인 → 새 스냅샷.
 *  - 초안 변경도 리비전으로 append 되어 이력·되돌리기를 지원한다(FR-1).
 *  - 개인 문서는 소유자 스코프다 — 승격 승인 전 타인에게 노출되지 않는다.
 */
@Injectable()
export class DocService implements OnModuleInit {
  private readonly logger = new Logger(DocService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
    private readonly approvals: ApprovalService,
    private readonly audit: AuditService,
    private readonly confirm: ConfirmRegistry,
    private readonly bus: EventBus,
    private readonly index: DocIndexService,
    private readonly skills: SkillService,
  ) {}

  /**
   * 승격 **확정**은 safety 가 승인 후 호출한다 — context-hub 가 자체 경로로 확정하지 않는다.
   * 이것이 "미승인 문서는 어떤 배포 경로로도 노출되지 않는다"(FR-2)의 성립 조건이다.
   */
  onModuleInit(): void {
    this.confirm.register('doc.promote_confirm', async (ctx) => {
      await this.confirmPromotion(ctx.subjectId, ctx.subjectRevision, ctx.approverId, ctx.approverName)
    })
  }

  /* ── 조회 ────────────────────────────────────────────── */

  /**
   * 문서 목록.
   *
   * `epicId` 를 주면 그 에픽에 묶인 문서만 — 에픽 단위 컨텍스트의 문서 축이다.
   * 에픽 스코프는 **묶음**이지 권한이 아니므로 가시성 규칙은 그대로 적용된다.
   */
  async list(projectId: string, viewer: Principal, epicId?: string) {
    await this.projects.assertMember(projectId, viewer.id)
    return this.prisma.doc.findMany({
      where: {
        projectId,
        ...(epicId ? { epicId } : {}),
        // 개인 문서는 소유자에게만 보인다(FR-5). 관리자에게도 열지 않는다 — 감사는 감시가 아니다.
        OR: [{ visibility: 'team' }, { ownerId: viewer.id }],
      },
      orderBy: { updatedAt: 'desc' },
    })
  }

  /** 에픽 스코프 검증 — 에픽이 아닌 워크 아이템에 문서를 묶지 않는다. */
  private async assertEpic(projectId: string, epicId: string): Promise<void> {
    const epic = await this.prisma.workItem.findUnique({
      where: { id: epicId },
      select: { kind: true, projectId: true },
    })
    if (!epic || epic.projectId !== projectId) {
      throw new NotFoundException('에픽을 찾을 수 없습니다')
    }
    if (epic.kind !== 'epic') throw new BadRequestException('에픽이 아닌 이슈입니다')
  }

  async get(docId: string, viewer: Principal) {
    const doc = await this.prisma.doc.findUnique({ where: { id: docId } })
    if (!doc) throw new NotFoundException('문서를 찾을 수 없습니다')
    await this.projects.assertMember(doc.projectId, viewer.id)
    if (doc.visibility === 'personal' && doc.ownerId !== viewer.id) {
      throw new ForbiddenException('문서에 접근할 수 없습니다')
    }
    const head = await this.prisma.docVersion.findUnique({
      where: { docId_revision: { docId, revision: doc.headRevision } },
    })
    return { ...doc, head }
  }

  async history(docId: string, viewer: Principal) {
    await this.get(docId, viewer)
    return this.prisma.docVersion.findMany({
      where: { docId },
      orderBy: { revision: 'desc' },
      select: {
        id: true,
        revision: true,
        contentHash: true,
        authorName: true,
        createdAt: true,
        approvedAt: true,
        approvedBy: true,
        restoredFrom: true,
      },
    })
  }

  /**
   * **배포 계층 전용 조회** — 승인 스냅샷만 돌려준다.
   * MCP 컨텍스트 서버(Epic 2)와 향후 메시가 소비하는 유일한 경로다(AD-8·AD-9).
   */
  async listApprovedSnapshots(projectId: string) {
    const docs = await this.prisma.doc.findMany({
      where: { projectId, status: 'team', visibility: 'team', approvedRevision: { not: null } },
      orderBy: { updatedAt: 'desc' },
    })
    return Promise.all(
      docs.map(async (doc) => ({
        doc,
        snapshot: await this.prisma.docVersion.findUnique({
          where: { docId_revision: { docId: doc.id, revision: doc.approvedRevision as number } },
        }),
      })),
    )
  }

  /**
   * 에픽에 묶인 **승인된 팀 문서**만 — 에픽 단위 컨텍스트의 문서 축(FR-26·FR-27).
   *
   * 다른 모듈(코딩 세션·작업실)이 에픽 컨텍스트를 만들 때 쓰는 query port 다.
   * 미승인 초안은 절대 섞이지 않는다 — 승인 게이트를 우회하는 유출 경로가 되기 때문이다(AD-8).
   */
  async listApprovedForEpic(projectId: string, epicId: string) {
    const docs = await this.prisma.doc.findMany({
      where: {
        projectId,
        epicId,
        status: 'team',
        visibility: 'team',
        approvedRevision: { not: null },
      },
      orderBy: { updatedAt: 'desc' },
      take: 20,
    })
    return Promise.all(
      docs.map(async (doc) => ({
        id: doc.id,
        title: doc.title,
        revision: doc.approvedRevision as number,
        content:
          (
            await this.prisma.docVersion.findUnique({
              where: { docId_revision: { docId: doc.id, revision: doc.approvedRevision as number } },
            })
          )?.content ?? '',
      })),
    )
  }

  /* ── 변이 ────────────────────────────────────────────── */

  async create(input: CreateDoc, actor: Principal) {
    await this.projects.assertMember(input.projectId, actor.id)
    if (input.epicId) await this.assertEpic(input.projectId, input.epicId)

    const doc = await this.prisma.$transaction(async (tx) => {
      const id = ulid()
      const created = await tx.doc.create({
        data: {
          id,
          projectId: input.projectId,
          epicId: input.epicId ?? null,
          kind: input.kind,
          // 팀 등급으로 시작할 수 없다 — 어떤 입력이 와도 초안에서 출발한다.
          visibility: input.visibility,
          status: 'draft',
          title: input.title,
          ownerId: actor.id,
          ownerName: actor.name,
          headRevision: 1,
          approvedRevision: null,
          originRunId: input.originRunId ?? null,
          originSkillHash: input.originSkillHash ?? null,
          versions: {
            create: {
              id: ulid(),
              revision: 1,
              content: input.content,
              contentHash: sha256(input.content),
              authorId: actor.id,
              authorName: actor.name,
            },
          },
        },
      })
      await this.audit.record(tx, {
        projectId: input.projectId,
        actorKind: 'human',
        actorUserId: actor.id,
        actorLabel: actor.name,
        action: `문서 초안 생성 — ${input.title}`,
        actionType: 'doc.create_draft',
        decision: 'allow',
        subjectType: 'doc',
        subjectId: id,
        evidence: { contentHash: sha256(input.content) },
      })
      return created
    })

    await this.bus.emit({
      name: 'doc.created',
      at: new Date(),
      projectId: doc.projectId,
      payload: { docId: doc.id, title: doc.title, ownerId: doc.ownerId },
    })
    return doc
  }

  /** 초안 변경은 리비전 append 다 — 이전 내용을 덮어쓰지 않는다(FR-1 이력·되돌리기). */
  async update(docId: string, input: UpdateDoc, actor: Principal) {
    const doc = await this.prisma.doc.findUnique({ where: { id: docId } })
    if (!doc) throw new NotFoundException('문서를 찾을 수 없습니다')
    await this.projects.assertMember(doc.projectId, actor.id)
    if (doc.ownerId !== actor.id) throw new ForbiddenException('문서 소유자만 수정할 수 있습니다')

    // 낙관적 잠금 — 충돌은 409 다(NFR-3).
    if (input.baseRevision !== doc.headRevision) {
      throw new ConflictException(
        `문서가 이미 변경되었습니다 (현재 리비전 ${doc.headRevision}, 보낸 값 ${input.baseRevision})`,
      )
    }

    if (input.epicId) await this.assertEpic(doc.projectId, input.epicId)

    const content = input.content ?? ''
    const nextRevision = doc.headRevision + 1

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.docVersion.create({
        data: {
          id: ulid(),
          docId,
          revision: nextRevision,
          content,
          contentHash: sha256(content),
          authorId: actor.id,
          authorName: actor.name,
        },
      })
      const row = await tx.doc.update({
        where: { id: docId },
        data: {
          headRevision: nextRevision,
          ...(input.title ? { title: input.title } : {}),
          ...(input.epicId !== undefined ? { epicId: input.epicId } : {}),
          // 승인본이 있는 문서를 고치면 다시 초안 상태로 내려간다 —
          // 승인 스냅샷은 그대로 남고 배포 계층은 계속 그것만 본다.
          status: 'draft',
        },
      })
      await this.audit.record(tx, {
        projectId: doc.projectId,
        actorKind: 'human',
        actorUserId: actor.id,
        actorLabel: actor.name,
        action: `문서 수정 — ${row.title} (리비전 ${nextRevision})`,
        actionType: 'doc.update_draft',
        decision: 'allow',
        subjectType: 'doc',
        subjectId: docId,
        evidence: { revision: nextRevision, contentHash: sha256(content) },
      })
      return row
    })

    await this.bus.emit({
      name: 'doc.revised',
      at: new Date(),
      projectId: doc.projectId,
      payload: { docId, revision: nextRevision },
    })
    return updated
  }

  /** 되돌리기는 과거 리비전을 **새 리비전으로 append** 한다 — 이력을 지우지 않는다. */
  async restore(docId: string, revision: number, actor: Principal) {
    const doc = await this.prisma.doc.findUnique({ where: { id: docId } })
    if (!doc) throw new NotFoundException('문서를 찾을 수 없습니다')
    await this.projects.assertMember(doc.projectId, actor.id)
    if (doc.ownerId !== actor.id) throw new ForbiddenException('문서 소유자만 되돌릴 수 있습니다')

    const source = await this.prisma.docVersion.findUnique({
      where: { docId_revision: { docId, revision } },
    })
    if (!source) throw new NotFoundException('해당 리비전이 없습니다')

    const nextRevision = doc.headRevision + 1
    return this.prisma.$transaction(async (tx) => {
      await tx.docVersion.create({
        data: {
          id: ulid(),
          docId,
          revision: nextRevision,
          content: source.content,
          contentHash: source.contentHash,
          authorId: actor.id,
          authorName: actor.name,
          restoredFrom: revision,
        },
      })
      const row = await tx.doc.update({
        where: { id: docId },
        data: { headRevision: nextRevision, status: 'draft' },
      })
      await this.audit.record(tx, {
        projectId: doc.projectId,
        actorKind: 'human',
        actorUserId: actor.id,
        actorLabel: actor.name,
        action: `문서 되돌리기 — 리비전 ${revision} → ${nextRevision}`,
        actionType: 'doc.update_draft',
        decision: 'allow',
        subjectType: 'doc',
        subjectId: docId,
        evidence: { restoredFrom: revision, revision: nextRevision },
      })
      return row
    })
  }

  /**
   * 승격 **요청**. 여기서 팀 문서가 되는 것이 아니라 승인 요청이 열릴 뿐이다.
   * 확정은 승인 후 safety 가 `doc.promote_confirm` 핸들러를 호출할 때 일어난다.
   */
  async requestPromotion(docId: string, input: RequestPromotion, actor: Principal) {
    const doc = await this.prisma.doc.findUnique({ where: { id: docId } })
    if (!doc) throw new NotFoundException('문서를 찾을 수 없습니다')
    await this.projects.assertMember(doc.projectId, actor.id)
    if (doc.ownerId !== actor.id) {
      throw new ForbiddenException('문서 소유자만 승격을 요청할 수 있습니다')
    }

    const revision = input.revision ?? doc.headRevision
    const version = await this.prisma.docVersion.findUnique({
      where: { docId_revision: { docId, revision } },
    })
    if (!version) throw new BadRequestException('승격 대상 리비전이 없습니다')
    if (doc.approvedRevision === revision) {
      throw new BadRequestException('이미 승인된 리비전입니다')
    }

    // **스킬 문서 승격 시 매니페스트 검증** (AD-17, 설계 §2).
    // 승격 요청 전에 검증해 반려 사유를 작성자에게 전달한다.
    if (doc.kind === 'skill') {
      const result = this.skills.validateForPromotion(version.content)
      if (!result.ok) {
        throw new BadRequestException({
          message: '스킬 매니페스트 검증 실패',
          rejections: result.rejections,
        })
      }
    }

    const request = await this.approvals.open({
      projectId: doc.projectId,
      kind: 'promotion',
      // 우회 불가 3종 중 하나 — 정책 설정으로도 자동 허용이 되지 않는다.
      actionType: 'doc.promote_confirm',
      subjectType: 'doc',
      subjectId: docId,
      subjectLabel: `${doc.title} (리비전 ${revision})`,
      subjectRevision: revision,
      requester: actor,
      requesterKind: 'human',
      reviewerId: input.reviewerId ?? null,
    })

    // 검토 중 표시는 승격 요청이 열린 뒤에만 붙는다.
    await this.prisma.doc.update({ where: { id: docId }, data: { status: 'in_review' } })

    await this.bus.emit({
      name: 'approval_request.created',
      at: new Date(),
      projectId: doc.projectId,
      payload: {
        approvalRequestId: request.id,
        kind: 'promotion',
        subjectLabel: request.subjectLabel,
        requesterId: actor.id,
        requesterName: actor.name,
        reviewerId: request.reviewerId,
        immune: request.immune,
        deepLink: `/docs/${docId}`,
      },
    })

    return request
  }

  /**
   * 승격 확정 — **safety 의 ConfirmRegistry 를 통해서만 도달한다.**
   * private 이 아니라 public 인 이유는 등록 콜백에서 호출하기 때문이며,
   * 컨트롤러에는 이 메서드로 가는 경로를 두지 않는다.
   */
  private async confirmPromotion(
    docId: string,
    revision: number | null,
    approverId: string,
    approverName: string,
  ): Promise<void> {
    const doc = await this.prisma.doc.findUnique({ where: { id: docId } })
    if (!doc) throw new NotFoundException('문서를 찾을 수 없습니다')
    const target = revision ?? doc.headRevision

    await this.prisma.$transaction(async (tx) => {
      // 승인 스냅샷은 불변이다 — 승인 시각을 한 번 찍고 이후 이 리비전의 내용은 바뀌지 않는다.
      await tx.docVersion.update({
        where: { docId_revision: { docId, revision: target } },
        data: { approvedAt: new Date(), approvedBy: approverId },
      })
      await tx.doc.update({
        where: { id: docId },
        data: { status: 'team', visibility: 'team', approvedRevision: target },
      })
      await this.audit.record(tx, {
        projectId: doc.projectId,
        actorKind: 'human',
        actorUserId: approverId,
        actorLabel: approverName,
        action: `팀 문서 승격 확정 — ${doc.title} (리비전 ${target})`,
        actionType: 'doc.promote_confirm',
        decision: 'allow',
        subjectType: 'doc',
        subjectId: docId,
        evidence: {
          revision: target,
          // 스킬 실행 산출물인 경우 실행 출처 기록 (AD-17, FR-27).
          originRunId: doc.originRunId,
          originSkillHash: doc.originSkillHash,
        },
      })
    })

    // 색인은 승인 **확정 후**에만 갱신된다 — 이 순서가 "미승인 내용이 질의 근거가 되지
    // 않는다"를 성립시킨다(FR-24 · AD-8). 실패해도 승격은 되돌리지 않는다: 색인은
    // 파생물이고 재색인으로 복구 가능하지만, 승격 확정은 사람의 결정이다.
    try {
      await this.index.indexApproved(docId)
    } catch (error) {
      this.logger.error(`승격 후 색인 실패 — ${docId}: ${String(error)}. 재색인이 필요합니다.`)
    }

    await this.bus.emit({
      name: 'doc.promoted',
      at: new Date(),
      projectId: doc.projectId,
      payload: { docId, revision: target, title: doc.title, ownerId: doc.ownerId },
    })

    // **스킬 문서 승격 확정 시 스킬 인덱스 리로드** (AD-17).
    // 승인된 스킬이 실행 가능 목록에 즉시 반영된다.
    if (doc.kind === 'skill') {
      await this.skills.reloadTeamSkills()
    }
  }
}
