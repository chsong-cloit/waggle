import { Injectable } from '@nestjs/common'
import { z } from 'zod'
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/server'
import { PrismaService } from '../../prisma.service.js'
import { DocService } from '../knowledge/doc.service.js'
import type { DocAudit } from '../knowledge/doc-audit.js'
import { searchDocs } from '../knowledge/doc-search.js'
import type { TokenOwner } from '../auth/access-token.service.js'
import type { AuditAction } from '@waggle/contracts'
import { errorText, pickSections, renderDoc, renderDocList } from './doc-render.js'

/**
 * Waggle 팀 문서를 **MCP 도구로** 내준다 — Claude Code · Cursor 같은 바깥 도구가 읽고 쓴다.
 *
 * 무엇을 지키나
 * ─────────────
 *  · **토큰 주인의 눈으로만 본다.** 모든 도구가 `DocService` 를 토큰 주인 id 로 부른다 —
 *    화면에서 그 사람이 못 보는 문서(남의 개인 문서)는 여기서도 없다. 규칙을 두 벌 두지 않는다.
 *  · **승인은 여기 없다.** 바깥 AI 가 할 수 있는 것은 쓰기 · 고치기 · 「검토해 달라」까지다.
 *    팀 지식이 되는 것은 Waggle 화면에서 팀장이 누를 때뿐이다(A-6 면역 목록 · A-8 · A-11).
 *  · **`read` 토큰에는 쓰는 도구가 아예 안 보인다.** 거절이 아니라 목록에서 빼기 — 모델이
 *    부를 수 없는 도구를 목록에 두면 부르고 실패하는 왕복만 는다.
 *  · **쓴 것은 감사 기록에 남는다**(A-7) — 「바깥 도구가 이 사람 토큰으로」. 기록은 쓰기와 **같은
 *    트랜잭션**이다(`DocAudit`): 기록이 실패하면 쓰기도 없던 일이 된다. 따로 적던 때는 문서가 생긴
 *    뒤 기록이 실패해 도구가 실패를 돌려줬고, 바깥 AI 가 다시 불러 같은 문서가 둘이 됐다.
 *    제목은 **승인본이 있는 문서만** 남는다 — 판정은 `DocService` 가 적을 때 `docEvent` 가 한다.
 */

/**
 * 바깥 도구가 한 번에 보내는 본문 상한(글자).
 *
 * 화면은 사람이 치는 만큼이지만 바깥 AI 는 파일 하나를 통째로 붙여 보낼 수 있다. 문서는 승인되면
 * 절로 나뉘어 전원의 AI 맥락 후보가 된다 — 수십만 자짜리 «문서» 는 문서가 아니라 첨부감이다.
 */
const DOC_CONTENT_MAX = 100_000

@Injectable()
export class DocsMcpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly docs: DocService,
  ) {}

  /** 요청 하나에 서버 하나 — 토큰 주인이 정해진 채로 만든다(SDK 의 요청별 팩토리). */
  build(owner: TokenOwner): McpServer {
    const server = new McpServer(
      { name: 'waggle', title: 'Waggle 팀 문서', version: '1.0.0' },
      {
        instructions: [
          'Waggle 팀 문서를 읽고 쓰는 도구입니다.',
          '팀 문서는 «승인본»이 기준입니다 — 팀장이 승인한 판만 팀의 결정입니다. 고치는 중인 수정본을 팀의 결정으로 읽지 마세요.',
          '찾을 때는 search_docs, 읽을 때는 read_doc(id)을 씁니다.',
          owner.scope === 'write'
            ? '쓴 문서는 개인 문서로 시작합니다. 팀 문서가 되려면 request_review 로 검토를 요청하고, 팀장이 Waggle 화면에서 승인해야 합니다. 이 도구로는 승인할 수 없습니다.'
            : '이 연결은 읽기 전용입니다.',
        ].join('\n'),
      },
    )

    const read = { readOnlyHint: true, openWorldHint: false } as const

    server.registerTool('list_docs', {
      title: '팀 문서 목록',
      description: '볼 수 있는 팀 문서 목록 — 팀 문서 · 검토 중 · 내 개인 문서. 에픽(키나 제목)이나 상태로 좁힐 수 있다. 내용을 찾으려면 search_docs 가 낫다.',
      inputSchema: z.object({
        epic: z.string().optional().describe('에픽 키(예: WGL-12) 또는 제목. 「common」이면 전체 공통 문서만'),
        state: z.enum(['team', 'review', 'personal']).optional().describe('team 팀 문서 · review 검토 중 · personal 내 개인 문서'),
        limit: z.number().int().min(1).max(200).optional().describe('최대 건수 (기본 50)'),
      }),
      annotations: read,
    }, async (args) => this.guard(async () => {
      const epicId = args.epic === undefined ? undefined
        : args.epic.trim().toLowerCase() === 'common' ? null
        : (await this.epicOf(args.epic)).id
      const rows = await this.docs.list(owner.userId, { state: args.state })
      const picked = rows.filter((r) => epicId === undefined || r.epicId === epicId).slice(0, args.limit ?? 50)
      return renderDocList(await this.withMeta(picked), '조건에 맞는 문서가 없습니다.')
    }))

    server.registerTool('search_docs', {
      title: '팀 문서 찾기',
      description: '팀 문서를 제목 · 본문 · 요약 · 핵심어 · 절 제목에서 찾는다(대소문자 무시). 결과마다 어디서 맞았는지 적는다. 읽으려면 read_doc 에 id 를 준다.',
      inputSchema: z.object({ query: z.string().min(1).describe('찾을 말') }),
      annotations: read,
    }, async ({ query }) => this.guard(async () => {
      const hits = await searchDocs(this.prisma, owner.userId, query, { take: 20 })
      return renderDocList(
        await this.withMeta(hits.map((h) => ({ ...h, lastApprovedAt: null }))),
        `«${query}» 와 맞는 문서가 없습니다. 다른 말로 찾아 보세요.`,
      )
    }))

    server.registerTool('read_doc', {
      title: '팀 문서 읽기',
      description:
        '문서 한 장을 읽는다. 기본은 **승인본**(팀의 AI 가 근거로 읽는 판)이고, 승인본이 없으면 지금 본문이다. ' +
        '고치려면 여기서 받은 version 을 update_doc 에 그대로 준다. 긴 문서는 section 에 절 제목 일부를 주면 그 절만 온다.',
      inputSchema: z.object({
        doc: z.string().min(1).describe('문서 id (list_docs · search_docs 가 준 것) 또는 정확한 제목'),
        which: z.enum(['approved', 'draft']).optional().describe('approved 승인본(기본) · draft 고치는 중인 본문'),
        section: z.string().optional().describe('절 제목 일부 — 주면 그 절만'),
      }),
      annotations: read,
    }, async (args) => this.guard(async () => renderDoc(await this.view(owner.userId, args.doc, args.which, args.section))))

    // 문서를 @ 로 집어 붙이는 클라이언트를 위해 — 같은 것을 리소스로도 내준다.
    server.registerResource(
      'doc',
      new ResourceTemplate('waggle://doc/{id}', {
        list: async () => {
          const rows = (await this.docs.list(owner.userId, {})).slice(0, 200)
          return {
            resources: rows.map((r) => ({
              uri: `waggle://doc/${r.id}`,
              name: r.title,
              title: r.title,
              mimeType: 'text/markdown',
            })),
          }
        },
      }),
      { title: '팀 문서', description: 'Waggle 팀 문서 한 장 — 승인본이 있으면 승인본', mimeType: 'text/markdown' },
      async (uri, variables) => {
        const id = String(Array.isArray(variables.id) ? variables.id[0] : variables.id)
        return { contents: [{ uri: uri.href, mimeType: 'text/markdown', text: renderDoc(await this.view(owner.userId, id)) }] }
      },
    )

    if (owner.scope !== 'write') return server

    server.registerTool('create_doc', {
      title: '문서 쓰기',
      description:
        '새 문서를 **내 개인 문서**로 만든다. 팀 문서가 되려면 request_review 로 검토를 요청하고 팀장이 Waggle 에서 승인해야 한다. ' +
        '본문은 마크다운 — 「# 제목」·「## 절」 단위로 쓰면 승인 뒤 절마다 근거로 쓰인다.',
      inputSchema: z.object({
        title: z.string().min(1).max(200),
        content: z.string().max(DOC_CONTENT_MAX).describe(`마크다운 본문 (${DOC_CONTENT_MAX.toLocaleString('en-US')}자까지)`),
        epic: z.string().optional().describe('소속 에픽 키(예: WGL-12) 또는 제목. 비우면 전체 공통'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async (args) => this.guard(async () => {
      const epicId = args.epic ? (await this.epicOf(args.epic)).id : undefined
      const made = await this.docs.create(
        owner.userId,
        { title: args.title, content: args.content, epicId },
        // 제목은 싣지 않는다 — 새 문서는 개인 문서이고, 개인 문서의 제목은 기록에 남지 않는다(`docEvent`).
        auditOf(owner, 'doc.created', {}),
      )
      return `개인 문서를 만들었습니다 — id: ${made.id} · version: ${made.version}. 팀 문서로 올리려면 request_review 를 부르세요.`
    }))

    server.registerTool('update_doc', {
      title: '문서 고치기',
      description:
        '문서의 본문(또는 제목)을 **통째로** 바꾼다. 먼저 read_doc(which: "draft")으로 지금 본문과 version 을 읽고, 고친 전체 본문을 보낸다. ' +
        '그사이 남이 고쳤으면 거절된다(version 이 다름) — 다시 읽고 고친다. 팀 문서를 고치면 **승인본은 그대로**이고, 고친 것은 검토를 요청해 승인받아야 반영된다.',
      inputSchema: z.object({
        doc: z.string().min(1).describe('문서 id 또는 정확한 제목'),
        version: z.number().int().min(0).describe('read_doc 이 준 version'),
        content: z.string().max(DOC_CONTENT_MAX).optional().describe(`바꿀 전체 본문(마크다운, ${DOC_CONTENT_MAX.toLocaleString('en-US')}자까지)`),
        title: z.string().min(1).max(200).optional(),
      }),
      // 본문을 통째로 바꾼다 — 승인 전 본문은 이력이 없으므로 되돌릴 수 없다. 클라이언트가 사람에게 묻게 한다.
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    }, async (args) => this.guard(async () => {
      if (args.content === undefined && args.title === undefined) return '바꿀 것(content 또는 title)이 없습니다.'
      const doc = await this.docOf(owner.userId, args.doc)
      // 검토 중인 문서는 여기서도 못 고친다 — 같은 `DocService.update` 가 막는다(팀장이 보고 있는 본문이다).
      const done = await this.docs.update(
        doc.id,
        { title: args.title, content: args.content },
        args.version,
        owner.userId,
        auditOf(owner, 'doc.updated', { title: args.title ?? doc.title, version: args.version + 1 }),
      )
      return doc.state === 'personal'
        ? `고쳤습니다 — version: ${done.version}.`
        : `고쳤습니다 — version: ${done.version}. 승인본은 그대로입니다. 반영하려면 request_review 로 검토를 요청하세요.`
    }))

    server.registerTool('request_review', {
      title: '검토 요청',
      description: '내가 쓴 문서를 팀장에게 검토 요청한다(개인 문서 → 팀 문서, 또는 팀 문서의 수정본). 승인은 팀장이 Waggle 화면에서 한다.',
      inputSchema: z.object({ doc: z.string().min(1).describe('문서 id 또는 정확한 제목') }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async ({ doc: ref }) => this.guard(async () => {
      const doc = await this.docOf(owner.userId, ref)
      await this.docs.promote(doc.id, owner.userId, auditOf(owner, 'doc.review_requested', { title: doc.title }))
      return `«${doc.title}» 의 검토를 요청했습니다. 팀장·관리자의 「나를 기다리는 것」에 올라갔습니다.`
    }))

    return server
  }

  /**
   * 도구 결과로 감싼다 — 실패는 **던지지 않고** 사람 말로 돌려준다(`isError`).
   * 던지면 바깥 AI 는 「도구 실행 실패」만 보고, 왜인지(버전이 다름 · 남의 문서)를 모른다.
   */
  private async guard(run: () => Promise<string>) {
    try {
      return { content: [{ type: 'text' as const, text: await run() }] }
    } catch (err) {
      return { content: [{ type: 'text' as const, text: errorText(err) }], isError: true }
    }
  }

  /** 문서 id 또는 정확한 제목 → 토큰 주인이 볼 수 있는 문서 하나. */
  private async docOf(userId: string, ref: string): Promise<{ id: string; title: string; state: string }> {
    const rows = await this.docs.list(userId, {})
    const byId = rows.find((r) => r.id === ref.trim())
    if (byId) return byId
    const want = ref.trim().toLowerCase()
    const byTitle = rows.filter((r) => r.title.trim().toLowerCase() === want)
    if (byTitle.length === 1) return byTitle[0]!
    if (byTitle.length > 1) {
      throw new Error(`«${ref}» 라는 제목이 ${byTitle.length}개입니다. id 로 주세요: ${byTitle.map((r) => r.id).join(', ')}`)
    }
    throw new Error(`«${ref}» 를 찾을 수 없습니다. search_docs 로 찾아 id 를 주세요.`)
  }

  /** 에픽 키 · id · 정확한 제목 → 에픽. */
  private async epicOf(ref: string): Promise<{ id: string; key: string; title: string }> {
    const r = ref.trim()
    const epic = await this.prisma.issue.findFirst({
      where: { level: 'epic', archived: false, OR: [{ id: r }, { key: r.toUpperCase() }, { title: r }] },
      select: { id: true, key: true, title: true },
    })
    if (!epic) throw new Error(`에픽 «${ref}» 를 찾을 수 없습니다. 키(예: WGL-12)나 정확한 제목을 주세요.`)
    return epic
  }

  /** 목록 줄에 에픽 이름과 승인본 요약을 붙인다 — 한 번에 모아 온다. */
  private async withMeta<T extends { id: string; title: string; state: string; epicId: string | null; lastApprovedAt: Date | string | null; currentSnapshotId?: string | null; match?: { field: string; text: string } | null }>(rows: T[]) {
    const epicIds = [...new Set(rows.map((r) => r.epicId).filter((x): x is string => !!x))]
    const snapIds = rows.map((r) => r.currentSnapshotId).filter((x): x is string => !!x)
    const [epics, snaps] = await Promise.all([
      epicIds.length > 0 ? this.prisma.issue.findMany({ where: { id: { in: epicIds } }, select: { id: true, key: true, title: true } }) : [],
      snapIds.length > 0 ? this.prisma.docSnapshot.findMany({ where: { id: { in: snapIds } }, select: { id: true, summary: true } }) : [],
    ])
    const epicBy = new Map(epics.map((e) => [e.id, `${e.key} ${e.title}`]))
    const sumBy = new Map(snaps.map((s) => [s.id, s.summary]))
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      state: r.state,
      epic: r.epicId ? epicBy.get(r.epicId) ?? null : null,
      lastApprovedAt: r.lastApprovedAt,
      summary: r.currentSnapshotId ? sumBy.get(r.currentSnapshotId) ?? null : null,
      match: r.match ?? null,
    }))
  }

  /**
   * 문서 한 장의 보기. 볼 수 있는지는 `DocService.get` 이 판정한다(남의 개인 문서는 «없음»).
   * 승인본은 **절 단위**로 준다 — 승인본의 절이 팀 AI 가 근거로 읽는 단위와 같다.
   */
  private async view(userId: string, ref: string, which?: 'approved' | 'draft', section?: string) {
    const found = await this.docOf(userId, ref)
    const doc = await this.docs.get(found.id, userId)
    const epic = doc.epicId
      ? await this.prisma.issue.findUnique({ where: { id: doc.epicId }, select: { key: true, title: true } })
      : null
    const hasApproved = doc.approvedBody !== null && !!doc.currentSnapshotId
    const use: 'approved' | 'draft' = which ?? (hasApproved ? 'approved' : 'draft')
    if (use === 'approved' && !hasApproved) throw new Error(`«${doc.title}» 에는 아직 승인본이 없습니다. which: "draft" 로 읽으세요.`)

    const base = {
      id: doc.id,
      title: doc.title,
      state: doc.state,
      epic: epic ? `${epic.key} ${epic.title}` : null,
      version: doc.version,
      which: use,
      approvedAt: doc.approvedAt,
      hasPendingEdit: hasApproved && doc.body !== doc.approvedBody,
      summary: use === 'approved' ? doc.digest?.summary ?? null : null,
      keywords: use === 'approved' ? doc.digest?.keywords || null : null,
    }
    if (use === 'draft') return { ...base, body: doc.body }

    const all = await this.prisma.docSection.findMany({
      where: { snapshotId: doc.currentSnapshotId! },
      orderBy: { order: 'asc' },
      select: { heading: true, body: true },
    })
    const picked = section ? pickSections(all, section) : all
    if (section && picked.length === 0) {
      throw new Error(`«${doc.title}» 에 «${section}» 가 든 절이 없습니다. 절: ${all.map((s) => s.heading).join(' · ')}`)
    }
    return {
      ...base,
      sections: picked.filter((s) => s.body.trim()),
      otherSections: section ? all.filter((s) => !picked.includes(s)).map((s) => s.heading) : undefined,
    }
  }
}

/**
 * 감사 기록 — **쓰기와 같은 트랜잭션으로, 실패하면 실패로**(A-7). 행위자는 사람이 아니라 그 사람
 * 토큰을 든 바깥 AI 다: `actorKind: 'ai'` · `actorId` 는 토큰 주인 · `detail` 에 어느 토큰으로 왔는지.
 * 적는 것은 `DocService` 가 쓰기 트랜잭션 안에서 `AuditService` 로 한다 — 행위명은 계약의 닫힌 목록이다.
 */
function auditOf(owner: TokenOwner, action: AuditAction, extra: Record<string, unknown>): DocAudit {
  return {
    actorKind: 'ai',
    actorId: owner.userId,
    action,
    detail: { via: 'mcp', tokenId: owner.tokenId, tokenName: owner.tokenName, ...extra },
  }
}
