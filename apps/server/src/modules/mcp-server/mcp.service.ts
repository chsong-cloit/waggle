import { Injectable } from '@nestjs/common'
import { McpServer, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server'
import type { Principal } from '@waggle/contracts'
import { DocService } from '../context-hub/doc.service.js'
import { ProjectService } from '../work-graph/project.service.js'
import { AuditService } from '../safety/audit.service.js'

/**
 * MCP 컨텍스트 서버 — `context-hub` 의 **읽기 전용 프로젝션 어댑터**(AD-9, FR-3).
 *
 * 노출 대상은 **승인 팀 문서 스냅샷**뿐이다. 초안·검토 중 문서와 타인의 개인 문서는
 * 어떤 경로로도 나가지 않는다 — 이것이 "미승인 문서는 어떤 팀원의 AI에도 노출되지
 * 않는다"(FR-2)의 배포 계층 쪽 성립 조건이다.
 *
 * **v1 에 쓰기 도구를 두지 않는다** — MCP 표면이 제2의 쓰기 API 로 자라는 것을 막는다.
 * 도메인 로직도 두지 않는다(AD-1: 경계 어댑터에 도메인 로직 금지) — 조회는 전부
 * context-hub 의 서비스를 경유한다.
 *
 * 인증은 사용자 단위다. 사람과 그 사람의 MCP 클라이언트는 **동일 아이덴티티**이며
 * 별도 서비스 계정을 만들지 않는다(AD-12).
 */
@Injectable()
export class McpService {
  constructor(
    private readonly docs: DocService,
    private readonly projects: ProjectService,
    private readonly audit: AuditService,
  ) {}

  /**
   * 요청마다 서버 인스턴스를 새로 만든다(stateless).
   *
   * 노출 범위가 **요청자의 프로젝트 소속**에 묶이므로 인스턴스를 공유하면 다른 사용자의
   * 문서가 새어 나갈 수 있다. 세션 재사용 최적화보다 격리가 우선이다.
   */
  private async buildServer(principal: Principal): Promise<McpServer> {
    const server = new McpServer(
      { name: 'waggle-context', version: '0.1.0' },
      {
        instructions:
          'Waggle 팀 컨텍스트 서버입니다. 노출되는 것은 팀이 승인한 팀 문서 스냅샷뿐이며, ' +
          '초안·검토 중 문서와 타인의 개인 문서는 제공되지 않습니다.',
      },
    )

    const projects = await this.projects.listForUser(principal.id)

    for (const project of projects) {
      const snapshots = await this.docs.listApprovedSnapshots(project.id)
      for (const { doc, snapshot } of snapshots) {
        if (!snapshot) continue
        // URI 는 name 이 아니라 ULID 로 고정한다 — rename 에도 URI 가 불변이어야 한다(AD-17).
        const uri = `waggle://docs/${doc.id}`
        server.registerResource(
          doc.id,
          uri,
          {
            title: doc.title,
            description: `${project.key} · 승인 리비전 r${doc.approvedRevision} · 스냅샷 ${snapshot.contentHash.slice(0, 12)}`,
            mimeType: 'text/markdown',
          },
          async () => {
            // 조회형 감사도 남긴다 — 변이가 아니므로 단독 트랜잭션 INSERT 다(AD-7).
            await this.audit.recordStandalone({
              projectId: project.id,
              actorKind: 'human',
              actorUserId: principal.id,
              actorLabel: principal.name,
              action: `MCP 조회 — ${doc.title}`,
              subjectType: 'doc',
              subjectId: doc.id,
              evidence: { via: 'mcp', contentHash: snapshot.contentHash },
            })
            return {
              contents: [
                {
                  uri,
                  mimeType: 'text/markdown',
                  text: snapshot.content,
                },
              ],
            }
          },
        )
      }
    }

    return server
  }

  /** 요청자가 볼 수 있는 승인 팀 문서 수 — mcp-connect-card 의 "팀 문서 N건 구독 중". */
  async subscribedDocCount(principal: Principal): Promise<number> {
    const projects = await this.projects.listForUser(principal.id)
    let total = 0
    for (const project of projects) {
      const snapshots = await this.docs.listApprovedSnapshots(project.id)
      total += snapshots.filter((s) => s.snapshot !== null).length
    }
    return total
  }

  /** Web 표준 Request 를 받아 Response 를 돌려준다 — Fastify 어댑터가 다리를 놓는다. */
  async handle(principal: Principal, request: Request): Promise<Response> {
    const server = await this.buildServer(principal)
    const transport = new WebStandardStreamableHTTPServerTransport({
      // stateless — 세션 ID 를 발급하지 않는다.
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    })
    await server.connect(transport)
    try {
      return await transport.handleRequest(request)
    } finally {
      void transport.close()
    }
  }
}
