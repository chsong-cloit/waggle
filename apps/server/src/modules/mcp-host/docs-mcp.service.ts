import { Injectable } from '@nestjs/common'
import { z } from 'zod'
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/server'
import { PrismaService } from '../../prisma.service.js'
import { DocService } from '../knowledge/doc.service.js'
import type { DocAudit } from '../knowledge/doc-audit.js'
import { searchDocs } from '../knowledge/doc-search.js'
import type { TokenOwner } from '../auth/access-token.service.js'
import type { AuditAction } from '@waggle/contracts'
import { docScopeWhere } from '../llm/grounding.js'
import { guarded, pickSections, renderDoc, renderDocList } from './doc-render.js'

/**
 * Waggle 팀 문서를 **MCP 도구로** 내준다 — Claude Code · Cursor 같은 바깥 도구가 읽고 쓴다.
 *
 * 무엇을 지키나
 * ─────────────
 *  · **토큰 주인의 눈으로만 본다.** 모든 도구가 `DocService` 를 토큰 주인 id 로 부른다 —
 *    화면에서 그 사람이 못 보는 문서(남의 개인 문서)는 여기서도 없다. 규칙을 두 벌 두지 않는다.
 *  · **팀 문서로 가는 문은 `publish_doc` 하나다.** `create_doc` · `update_doc` 은 개인 문서만 만들고 고친다 —
 *    초안을 쓰다가 팀의 근거를 덮어쓰는 일이 없게, 「팀에 올린다」 는 뜻이 도구 이름에 있을 때만 팀에 나간다.
 *    코딩 세션의 `publish_doc` 과 같은 규칙이다(A-8 · A-11 2026-11-10 개정 — 팀 문서는 올리는 순간 팀에 나간다).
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

  /**
   * 요청 하나에 서버 하나 — 토큰 주인이 정해진 채로 만든다(SDK 의 요청별 팩토리).
   * `more` 는 안내문에 이어 붙일 줄이다 — 같은 서버에 일 도구(`WorkMcpService`)가 함께 걸린다.
   */
  build(owner: TokenOwner, more: string[] = []): McpServer {
    const server = new McpServer(
      { name: 'waggle', title: 'Waggle', version: '1.1.0' },
      {
        instructions: [
          'Waggle 의 팀 문서와 일(이슈 · 스프린트)에 닿는 도구입니다.',
          '팀 문서는 팀이 함께 보는 글이고 팀의 AI 가 근거로 읽습니다. 개인 문서는 쓴 사람만 보는 글입니다 — 팀의 결정으로 읽지 마세요.',
          '찾을 때는 search_docs, 읽을 때는 read_doc(id)을 씁니다.',
          owner.scope === 'write'
            ? 'create_doc · update_doc 은 개인 문서(초안)를 쓰고 고칩니다. 팀이 함께 볼 글은 publish_doc 으로 올립니다 — 올리는 순간 팀에 나갑니다.'
            : '이 연결은 읽기 전용입니다.',
          ...more,
        ].join('\n'),
      },
    )

    const read = { readOnlyHint: true, openWorldHint: false } as const

    server.registerTool('list_docs', {
      title: '팀 문서 목록',
      description: '볼 수 있는 문서 목록 — 팀 문서 · 내 개인 문서. 에픽(키나 제목)이나 상태로 좁힐 수 있다. 내용을 찾으려면 search_docs 가 낫다.',
      inputSchema: z.object({
        epic: z.string().optional().describe('에픽 키(예: WGL-12) 또는 제목. 「common」이면 전체 공통 문서만'),
        state: z.enum(['team', 'personal']).optional().describe('team 팀 문서 · personal 내 개인 문서'),
        limit: z.number().int().min(1).max(200).optional().describe('최대 건수 (기본 50)'),
      }),
      annotations: read,
    }, async (args) => guarded(async () => {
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
    }, async ({ query }) => guarded(async () => {
      const hits = await searchDocs(this.prisma, owner.userId, query, { take: 20 })
      return renderDocList(
        await this.withMeta(hits.map((h) => ({ ...h, lastApprovedAt: null }))),
        `«${query}» 와 맞는 문서가 없습니다. 다른 말로 찾아 보세요.`,
      )
    }))

    server.registerTool('read_doc', {
      title: '팀 문서 읽기',
      description:
        '문서 한 장을 읽는다. 팀 문서는 팀의 AI 가 근거로 읽는 판을 절 단위로 주고, 개인 문서는 지금 본문을 준다. ' +
        '개인 문서를 고치려면 여기서 받은 version 을 update_doc 에 그대로 준다. 긴 문서는 section 에 절 제목 일부를 주면 그 절만 온다.',
      inputSchema: z.object({
        doc: z.string().min(1).describe('문서 id (list_docs · search_docs 가 준 것) 또는 정확한 제목'),
        which: z.enum(['approved', 'draft']).optional().describe('approved 팀에 나간 판(팀 문서의 기본) · draft 지금 본문 통째로(개인 문서의 기본)'),
        section: z.string().optional().describe('절 제목 일부 — 주면 그 절만'),
      }),
      annotations: read,
    }, async (args) => guarded(async () => renderDoc(await this.view(owner.userId, args.doc, args.which, args.section))))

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
      { title: '팀 문서', description: 'Waggle 문서 한 장 — 팀 문서면 팀에 나간 판', mimeType: 'text/markdown' },
      async (uri, variables) => {
        const id = String(Array.isArray(variables.id) ? variables.id[0] : variables.id)
        return { contents: [{ uri: uri.href, mimeType: 'text/markdown', text: renderDoc(await this.view(owner.userId, id)) }] }
      },
    )

    if (owner.scope !== 'write') return server

    server.registerTool('create_doc', {
      title: '문서 쓰기',
      description:
        '새 문서를 **내 개인 문서**(나만 보는 초안)로 만든다. 팀이 함께 볼 글이면 이 도구가 아니라 publish_doc 을 쓴다. ' +
        '본문은 마크다운 — 「# 제목」·「## 절」 단위로 쓰면 팀 문서가 됐을 때 절마다 근거로 쓰인다.',
      inputSchema: z.object({
        title: z.string().min(1).max(200),
        content: z.string().max(DOC_CONTENT_MAX).describe(`마크다운 본문 (${DOC_CONTENT_MAX.toLocaleString('en-US')}자까지)`),
        epic: z.string().optional().describe('소속 에픽 키(예: WGL-12) 또는 제목. 비우면 전체 공통'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async (args) => guarded(async () => {
      const epicId = args.epic ? (await this.epicOf(args.epic)).id : undefined
      const made = await this.docs.create(
        owner.userId,
        { title: args.title, content: args.content, epicId },
        // 제목은 싣지 않는다 — 새 문서는 개인 문서이고, 개인 문서의 제목은 기록에 남지 않는다(`docEvent`).
        auditOf(owner, 'doc.created', {}),
      )
      return `개인 문서를 만들었습니다 — id: ${made.id} · version: ${made.version}. 나만 봅니다. 팀에 올리려면 publish_doc(doc: "${made.id}") 을 부릅니다.`
    }))

    server.registerTool('update_doc', {
      title: '문서 고치기',
      description:
        '**내 개인 문서**의 본문(또는 제목)을 통째로 바꾼다. 먼저 read_doc(which: "draft")으로 지금 본문과 version 을 읽고, 고친 전체 본문을 보낸다. ' +
        '그사이 고쳐졌으면 거절된다(version 이 다름) — 다시 읽고 고친다. **팀 문서는 이 도구로 고치지 않는다** — 팀이 보는 글은 publish_doc 으로 고친다.',
      inputSchema: z.object({
        doc: z.string().min(1).describe('문서 id 또는 정확한 제목'),
        version: z.number().int().min(0).describe('read_doc 이 준 version'),
        content: z.string().max(DOC_CONTENT_MAX).optional().describe(`바꿀 전체 본문(마크다운, ${DOC_CONTENT_MAX.toLocaleString('en-US')}자까지)`),
        title: z.string().min(1).max(200).optional(),
      }),
      // 본문을 통째로 바꾼다 — 개인 문서의 본문은 이력이 없으므로 되돌릴 수 없다. 클라이언트가 사람에게 묻게 한다.
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    }, async (args) => guarded(async () => {
      if (args.content === undefined && args.title === undefined) return '바꿀 것(content 또는 title)이 없습니다.'
      const doc = await this.docOf(owner.userId, args.doc)
      /*
        **팀 문서는 이 도구로 고치지 않는다.** 팀 문서는 저장하는 순간 팀에 나가 전원의 AI 맥락에 실린다 —
        초안을 다듬는 도구가 그 문까지 겸하면, 개인 문서인 줄 알고 보낸 고침이 팀의 근거를 바꾼다.
        팀에 나가는 쓰기는 이름이 그렇게 말하는 `publish_doc` 하나로 모은다.
      */
      if (doc.state !== 'personal') {
        throw new Error(`«${doc.title}» 는 팀 문서입니다. 팀 문서는 publish_doc(doc: "${doc.id}") 으로 고칩니다 — 고치는 순간 팀에 나갑니다.`)
      }
      const done = await this.docs.update(
        doc.id,
        { title: args.title, content: args.content },
        args.version,
        owner.userId,
        auditOf(owner, 'doc.updated', { title: args.title ?? doc.title, version: args.version + 1 }),
      )
      return `고쳤습니다 — version: ${done.version}.`
    }))

    server.registerTool('publish_doc', {
      title: '팀 문서로 올리기',
      description:
        '**팀이 함께 보는 문서**를 올리거나 고친다 — 올리는 순간 팀에 나가고, 같은 에픽의 다른 사람·다른 AI 가 근거로 읽는다. ' +
        'API · 데이터 모양 · 화면 규칙처럼 다른 개발자가 맞춰야 하는 것을 정하거나 바꿨을 때 쓴다. ' +
        'doc 을 주면 그 문서를 고치고(내 개인 문서면 팀 문서로 올린다), 비우면 같은 제목의 팀 문서를 고치거나 새로 올린다 — 같은 주제의 문서를 둘로 늘리지 않는다. ' +
        '고칠 때는 먼저 read_doc 으로 지금 본문을 읽고 **고친 전체 본문**을 보낸다(앞 판은 저장 이력에 남는다).',
      inputSchema: z.object({
        title: z.string().min(1).max(200),
        content: z.string().min(1).max(DOC_CONTENT_MAX).describe(`마크다운 전체 본문 (${DOC_CONTENT_MAX.toLocaleString('en-US')}자까지) — 「## 절」 단위로 쓰면 절마다 근거로 쓰인다`),
        doc: z.string().optional().describe('고칠 문서 id 또는 정확한 제목. 비우면 같은 제목의 팀 문서를 찾고, 없으면 새로 올린다'),
        issue: z.string().optional().describe('이 문서가 나온 일의 이슈 키(예: WGL-142) — 그 이슈의 에픽에 묶는다'),
        epic: z.string().optional().describe('소속 에픽 키 또는 제목. issue 도 epic 도 비우면 전체 공통'),
        version: z.number().int().min(0).optional().describe('read_doc 이 준 version — 주면 그사이 남이 고쳤을 때 거절된다'),
      }),
      // 팀 문서의 본문을 통째로 바꾼다. 앞 판은 저장 이력에 남지만, 나가는 순간 팀이 읽는다 — 클라이언트가 사람에게 묻게 한다.
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    }, async (args) => guarded(async () => {
      const epicId = args.epic ? (await this.epicOf(args.epic)).id
        : args.issue ? await this.epicOfIssue(args.issue)
        : null
      // 고칠 문서 — 지정한 것, 없으면 **이 범위에서 같은 제목의 팀 문서**
      const target = args.doc
        ? await this.docOf(owner.userId, args.doc)
        : await this.prisma.doc.findFirst({
            where: { AND: [docScopeWhere(epicId), { title: args.title.trim() }] } as never,
            select: { id: true, title: true, state: true },
          })
      if (!target) {
        const made = await this.docs.create(
          owner.userId,
          { title: args.title, content: args.content, epicId, state: 'team' },
          auditOf(owner, 'doc.created', { title: args.title, state: 'team' }),
        )
        return `팀 문서 «${made.title}» 을 올렸습니다 — id: ${made.id} · version: ${made.version}. 팀에 나갔습니다.`
      }
      const now = await this.docs.get(target.id, owner.userId)
      const lifted = target.state === 'personal'
      const done = await this.docs.update(
        target.id,
        { title: args.title, content: args.content, ...(lifted ? { state: 'team', ...(epicId ? { epicId } : {}) } : {}) },
        args.version ?? now.version,
        owner.userId,
        auditOf(owner, lifted ? 'doc.published' : 'doc.updated', { title: args.title, version: (args.version ?? now.version) + 1 }),
      )
      return `팀 문서 «${done.title}» 을 ${lifted ? '올렸습니다' : '고쳤습니다'} — id: ${done.id} · version: ${done.version}. 팀에 나갔습니다.`
    }))

    return server
  }

  /** 이슈 키 → 그 이슈의 에픽(없으면 전체 공통). */
  private async epicOfIssue(ref: string): Promise<string | null> {
    const r = ref.trim()
    const issue = await this.prisma.issue.findFirst({
      where: { archived: false, level: { not: 'epic' }, OR: [{ id: r }, { key: r.toUpperCase() }] },
      select: { epicId: true },
    })
    if (!issue) throw new Error(`이슈 «${ref}» 를 찾을 수 없습니다. 키(예: WGL-142)를 주세요.`)
    return issue.epicId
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
    if (use === 'approved' && !hasApproved) throw new Error(`«${doc.title}» 는 개인 문서라 팀에 나간 판이 없습니다. which: "draft" 로 읽으세요.`)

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
