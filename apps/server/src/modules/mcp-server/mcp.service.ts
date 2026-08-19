import { Injectable } from '@nestjs/common'
import { McpServer, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { Principal } from '@waggle/contracts'
import { BundleService } from '../context-hub/bundle.service.js'
import { DocService } from '../context-hub/doc.service.js'
import { ProjectService } from '../work-graph/project.service.js'
import { SessionMappingService } from '../work-graph/session-mapping.service.js'
import { WorkItemService } from '../work-graph/work-item.service.js'
import { AuditService } from '../safety/audit.service.js'

/**
 * MCP 컨텍스트 서버 — `context-hub`·`work-graph` 의 **경계 어댑터**(AD-9, FR-3·38).
 *
 * 리소스로 노출되는 것은 **승인 팀 문서 스냅샷**뿐이다. 초안·검토 중 문서와 타인의 개인
 * 문서는 어떤 경로로도 나가지 않는다(FR-2).
 *
 * **행동 도구(FR-38, v1.x)**: 프로젝트 목록·내 스토리·번들 로드·세션 매핑을 폐쇄 열거된
 * 도구로 노출한다 — "자연어 → 도구 호출"로 Claude Desktop 에서 스토리 컨텍스트 세션을
 * 여는 경로다. **도구는 이 닫힌 목록에서 자라지 않는다** — MCP 표면이 제2의 범용 쓰기 API 로
 * 커지는 것을 막는다(AD-9). 유일한 쓰기인 `map_session` 도 도메인 변이가 아니라 귀속
 * 메타데이터만 남긴다(§8: 대화 내용 미수집).
 *
 * 도메인 로직은 두지 않는다(AD-1: 경계 어댑터에 도메인 로직 금지) — 전부 소유 서비스를 경유한다.
 * 인증은 사용자 단위이며 사람과 그 MCP 클라이언트는 **동일 아이덴티티**다(AD-12).
 */
@Injectable()
export class McpService {
  constructor(
    private readonly docs: DocService,
    private readonly projects: ProjectService,
    private readonly audit: AuditService,
    private readonly bundle: BundleService,
    private readonly items: WorkItemService,
    private readonly sessions: SessionMappingService,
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

    this.registerActionTools(server, principal)
    return server
  }

  /**
   * FR-38 행동 도구 — 프로젝트 목록·내 스토리·번들 로드·세션 매핑. 폐쇄 열거다.
   *
   * 전부 소유 서비스를 경유한다(AD-1). 소속 검증도 그 서비스 안의 `assertMember` 가 하므로
   * 여기서는 principal 만 넘긴다.
   */
  private registerActionTools(server: McpServer, principal: Principal): void {
    server.registerTool(
      'list_projects',
      {
        title: '내 프로젝트 목록',
        description:
          '내가 속한 Waggle 프로젝트 목록을 돌려줍니다. 스토리를 고르기 전 프로젝트 선택의 시작점입니다.',
      },
      async () => {
        const projects = await this.projects.listForUser(principal.id)
        const list = projects.map((p) => ({ id: p.id, key: p.key, name: p.name }))
        return { content: [{ type: 'text', text: JSON.stringify(list, null, 2) }] }
      },
    )

    server.registerTool(
      'list_my_stories',
      {
        title: '내 스토리 목록',
        description: '지정한 프로젝트에서 내게 배정된 스토리·태스크·버그를 돌려줍니다.',
        inputSchema: { projectId: z.string().describe('프로젝트 ULID (list_projects 의 id)') },
      },
      async ({ projectId }) => {
        const stories = await this.items.listAssignedTo(projectId, principal)
        return { content: [{ type: 'text', text: JSON.stringify(stories, null, 2) }] }
      },
    )

    server.registerTool(
      'load_bundle',
      {
        title: '컨텍스트 번들 로드',
        description:
          '스토리의 컨텍스트 번들(팀 문서 조각·코드 경로·유사 스토리·수용 기준)을 마크다운으로 돌려줍니다. 번들이 없으면 알려줍니다.',
        inputSchema: { workItemId: z.string().describe('스토리 ULID (list_my_stories 의 id)') },
      },
      async ({ workItemId }) => {
        // get 은 비구성원이면 던지고, 번들이 없으면 null 이다 — 권한 오류를 "번들 없음"으로 삼키지 않는다.
        const bundle = await this.bundle.get(workItemId, principal)
        if (!bundle) {
          return {
            content: [
              {
                type: 'text',
                text: '이 스토리에는 아직 컨텍스트 번들이 없습니다. 보드에서 «컨텍스트 번들» 을 먼저 생성하세요.',
              },
            ],
          }
        }
        // apiOrigin 은 마크다운에 안 쓰이므로 빈 문자열로 둔다(스니펫에만 쓰인다).
        const exported = await this.bundle.exportBundle(workItemId, '', principal)
        return { content: [{ type: 'text', text: exported.markdown }] }
      },
    )

    server.registerTool(
      'map_session',
      {
        title: '세션 매핑 시작',
        description:
          '지금 세션이 이 스토리를 작업한다고 서버에 기록합니다. 대화 내용은 저장되지 않고 귀속 메타(스토리·클라이언트)만 남습니다. 스토리 상세의 연결 세션 이력에 나타납니다.',
        inputSchema: {
          workItemId: z.string().describe('스토리 ULID'),
          client: z.string().optional().describe('클라이언트 라벨 (기본: Claude Desktop)'),
          note: z.string().optional().describe('세션 메모(선택)'),
        },
      },
      async ({ workItemId, client, note }) => {
        const mapping = await this.sessions.map(
          { workItemId, client: client ?? 'Claude Desktop', note },
          principal,
        )
        return {
          content: [
            {
              type: 'text',
              text: `세션이 스토리에 매핑되었습니다 — ${mapping.client} · ${mapping.sessionKey}`,
            },
          ],
        }
      },
    )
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
