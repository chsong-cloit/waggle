import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { ulid } from 'ulid'
import type {
  AttachChatDoc,
  ChatMessage,
  CreateChatSession,
  Principal,
  Provenance,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { LlmGateway, type ChatMessage as LlmMessage } from '../llm-gateway/llm-gateway.module.js'
import { ProjectService } from '../work-graph/project.service.js'

/** 모델에 싣는 직전 대화 수. 넘으면 앞부분을 요약 없이 잘라낸다. */
const HISTORY_WINDOW = 20
/** 첨부 문서 하나에서 싣는 최대 길이. */
const DOC_BUDGET = 4000

/**
 * 워크스페이스 채팅 (FR-18).
 *
 * 두 가지가 이 서비스의 형태를 정한다:
 *
 *  ① **세션은 개인 스코프다.** 다른 사람의 세션은 관리자도 열지 못한다 — 감사는 감시가
 *    아니고(§8 프라이버시), 워크스페이스는 기획자가 혼자 생각을 정리하는 자리다.
 *
 *  ② **AI 가 죽어도 대화는 남는다.** 사용자 메시지는 LLM 호출 **전에** 저장한다.
 *    호출 후에 저장하면 장애 시 사용자가 쓴 글이 사라지고, 그것은 저하가 아니라 데이터 손실이다.
 */
@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
    private readonly llm: LlmGateway,
  ) {}

  /**
   * 세션 생성.
   *
   * `team` 은 프로젝트 구성원 확인을 거치고, `personal` 은 프로젝트 밖이라 확인할 대상이
   * 없다 — 대신 에픽에도 묶이지 않는다(계약이 강제한다). 개인 대화도 LLM 호출은 사내
   * vLLM 단일 포트를 지난다(NFR-1).
   */
  async create(input: CreateChatSession, actor: Principal) {
    if (input.scope === 'team') {
      await this.projects.assertMember(input.projectId!, actor.id)
      if (input.epicId) await this.assertEpic(input.projectId!, input.epicId)
    }
    return this.prisma.chatSession.create({
      data: {
        id: ulid(),
        scope: input.scope,
        projectId: input.scope === 'team' ? input.projectId! : null,
        epicId: input.epicId ?? null,
        ownerId: actor.id,
        ownerName: actor.name,
        title: input.title,
      },
    })
  }

  /** 에픽 스코프 검증 — 에픽이 아닌 워크 아이템에 대화를 묶지 않는다. */
  private async assertEpic(projectId: string, epicId: string) {
    const epic = await this.prisma.workItem.findUnique({
      where: { id: epicId },
      select: { kind: true, projectId: true },
    })
    if (!epic || epic.projectId !== projectId) {
      throw new NotFoundException('에픽을 찾을 수 없습니다')
    }
    if (epic.kind !== 'epic') throw new BadRequestException('에픽이 아닌 이슈입니다')
  }

  /**
   * 세션 목록.
   *
   * `projectId` 를 주면 그 프로젝트의 팀 대화, 주지 않으면 **내 개인 대화**다.
   * 어느 쪽이든 소유자 조건이 빠지면 즉시 타인의 대화가 노출되므로 한 곳에서만 만든다.
   */
  async list(projectId: string | undefined, viewer: Principal, q?: string, epicId?: string) {
    if (projectId) await this.projects.assertMember(projectId, viewer.id)
    return this.prisma.chatSession.findMany({
      where: {
        ...(projectId
          ? { scope: 'team', projectId, ...(epicId ? { epicId } : {}) }
          : { scope: 'personal' }),
        ownerId: viewer.id,
        ...(q ? { title: { contains: q, mode: 'insensitive' as const } } : {}),
      },
      orderBy: { updatedAt: 'desc' },
    })
  }

  /** 소유자 확인은 단일 지점에 둔다 — 세션에 닿는 모든 경로가 여기를 지난다. */
  private async own(sessionId: string, viewer: Principal) {
    const session = await this.prisma.chatSession.findUnique({ where: { id: sessionId } })
    if (!session) throw new NotFoundException('세션을 찾을 수 없습니다')
    if (session.ownerId !== viewer.id) throw new ForbiddenException('내 세션이 아닙니다')
    return session
  }

  async get(sessionId: string, viewer: Principal) {
    const session = await this.own(sessionId, viewer)
    const [messages, docs, executions] = await Promise.all([
      this.prisma.chatMessage.findMany({ where: { sessionId }, orderBy: { createdAt: 'asc' } }),
      this.prisma.chatSessionDoc.findMany({ where: { sessionId } }),
      this.prisma.codeExecution.findMany({ where: { sessionId }, orderBy: { createdAt: 'asc' } }),
    ])
    const attached = await this.prisma.doc.findMany({
      where: { id: { in: docs.map((d) => d.docId) } },
      select: { id: true, title: true },
    })
    return {
      ...session,
      messages,
      executions,
      docs: docs.map((d) => ({
        docId: d.docId,
        revision: d.revision,
        title: attached.find((a) => a.id === d.docId)?.title ?? '(삭제된 문서)',
      })),
    }
  }

  /**
   * 팀 문서 첨부 (FR-18 "권한 범위 내").
   *
   * **승인된 팀 문서만** 붙는다. 개인 문서는 소유자만 보지만 대화 로그는 나중에 다른
   * 표면으로 새어 나갈 수 있으므로, 첨부 가능 범위를 배포 계층과 같게 맞춘다(AD-8).
   * 첨부 시점의 승인 리비전을 고정해 대화 도중 문서가 바뀌어도 근거가 흔들리지 않게 한다.
   */
  async attachDoc(sessionId: string, input: AttachChatDoc, actor: Principal) {
    const session = await this.own(sessionId, actor)
    const doc = await this.prisma.doc.findUnique({ where: { id: input.docId } })
    if (!doc) throw new NotFoundException('문서를 찾을 수 없습니다')

    if (session.scope === 'personal') {
      // 개인 대화에는 **본인 소유 개인 문서**만 붙는다. 팀 문서를 프로젝트 밖 대화로
      // 끌어오면 프로젝트 권한 밖에서 팀 지식이 읽히게 된다.
      if (doc.ownerId !== actor.id || doc.visibility !== 'personal') {
        throw new ForbiddenException('개인 대화에는 내 개인 문서만 첨부할 수 있습니다')
      }
      return this.prisma.chatSessionDoc.upsert({
        where: { sessionId_docId: { sessionId, docId: doc.id } },
        create: { sessionId, docId: doc.id, revision: doc.headRevision },
        update: { revision: doc.headRevision },
      })
    }

    if (doc.projectId !== session.projectId) {
      throw new BadRequestException('다른 프로젝트의 문서는 첨부할 수 없습니다')
    }
    if (doc.status !== 'team' || doc.approvedRevision === null) {
      throw new ForbiddenException('승인된 팀 문서만 첨부할 수 있습니다')
    }
    return this.prisma.chatSessionDoc.upsert({
      where: { sessionId_docId: { sessionId, docId: doc.id } },
      create: { sessionId, docId: doc.id, revision: doc.approvedRevision },
      update: { revision: doc.approvedRevision },
    })
  }

  async detachDoc(sessionId: string, docId: string, actor: Principal) {
    await this.own(sessionId, actor)
    await this.prisma.chatSessionDoc.deleteMany({ where: { sessionId, docId } })
    return { detached: true }
  }

  /**
   * 메시지 전송 → 응답.
   *
   * 저하 시(LLM 장애·예산 소진) 예외를 던지지 않고 **저하 표시가 붙은 assistant 메시지**를
   * 남긴다. 화면이 오류 토스트만 띄우고 끝나면 사용자는 자기 질문이 저장됐는지조차 모른다.
   */
  async send(sessionId: string, content: string, actor: Principal) {
    const session = await this.own(sessionId, actor)

    // ① 사용자 메시지를 먼저 확정한다 — 이후 무슨 일이 나도 사용자의 글은 남는다.
    const userMessage = await this.prisma.chatMessage.create({
      data: { id: ulid(), sessionId, role: 'user', content },
    })

    const [history, attachments] = await Promise.all([
      this.prisma.chatMessage.findMany({
        where: { sessionId },
        orderBy: { createdAt: 'desc' },
        take: HISTORY_WINDOW,
      }),
      this.contextBlock(sessionId),
    ])

    const messages: LlmMessage[] = [
      {
        role: 'system',
        content:
          '너는 사내 협업 플랫폼의 워크스페이스 어시스턴트다. 한국어 존댓말로 답한다. ' +
          (attachments.block
            ? '첨부된 팀 문서를 근거로 답하고, 문서에 없는 내용은 추측하지 말고 없다고 말한다.'
            : '첨부된 팀 문서가 없으므로 일반 지식으로 답하되, 팀 규칙을 아는 것처럼 말하지 않는다.'),
      },
      ...(attachments.block ? [{ role: 'system' as const, content: attachments.block }] : []),
      ...history
        .slice()
        .reverse()
        .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content })),
    ]

    let assistant: ChatMessage
    try {
      const result = await this.llm.chat({
        messages,
        priorityClass: 'interactive',
        projectId: session.projectId,
      })
      const text = result.content?.trim()
      if (!text) throw new Error('빈 응답')
      assistant = (await this.prisma.chatMessage.create({
        data: {
          id: ulid(),
          sessionId,
          role: 'assistant',
          content: text,
          provenance: attachments.provenance,
        },
      })) as unknown as ChatMessage
    } catch (error) {
      const reason = LlmGateway.isBudgetExhausted(error)
        ? 'AI 처리량이 한도에 도달했습니다'
        : 'AI 응답을 받지 못했습니다'
      this.logger.warn(`채팅 저하 — ${reason}: ${String(error)}`)
      // ② 저하도 대화의 일부로 남긴다 — 나중에 이력을 보면 왜 답이 비었는지 알 수 있다.
      assistant = (await this.prisma.chatMessage.create({
        data: {
          id: ulid(),
          sessionId,
          role: 'assistant',
          content: `${reason}. 메시지는 저장되었으니 잠시 후 다시 보내 주세요.`,
          degraded: true,
        },
      })) as unknown as ChatMessage
    }

    await this.prisma.chatSession.update({ where: { id: sessionId }, data: { updatedAt: new Date() } })
    return { userMessage, assistant }
  }

  /** 첨부 문서의 **고정된 승인 리비전** 본문을 컨텍스트로 만든다. */
  private async contextBlock(sessionId: string): Promise<{ block: string | null; provenance: Provenance[] }> {
    const attached = await this.prisma.chatSessionDoc.findMany({ where: { sessionId } })
    if (attached.length === 0) return { block: null, provenance: [] }

    const parts: string[] = []
    const provenance: Provenance[] = []
    for (const a of attached) {
      const [doc, version] = await Promise.all([
        this.prisma.doc.findUnique({ where: { id: a.docId }, select: { title: true } }),
        this.prisma.docVersion.findUnique({
          where: { docId_revision: { docId: a.docId, revision: a.revision } },
        }),
      ])
      if (!doc || !version) continue
      parts.push(`### ${doc.title} (r${a.revision})\n${version.content.slice(0, DOC_BUDGET)}`)
      provenance.push({ kind: 'doc_anchor', ref: `${doc.title}#r${a.revision}` })
    }
    return { block: parts.length ? `## 첨부된 팀 문서\n${parts.join('\n\n')}` : null, provenance }
  }

  async archive(sessionId: string, actor: Principal) {
    await this.own(sessionId, actor)
    // 삭제하지 않는다 — FR-18 이 요구하는 것은 이력 보존이다.
    return this.prisma.chatSession.update({
      where: { id: sessionId },
      data: { archivedAt: new Date() },
    })
  }
}
