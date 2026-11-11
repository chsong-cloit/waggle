import { Injectable } from '@nestjs/common'
import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/server'
import type { AuditAction, AuditEventInput } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { AuditService } from '../safety/audit.service.js'
import { currentProjectId } from '../../current-project.js'
import { docScopeWhere } from '../llm/grounding.js'
import { IssueService } from '../work/issue.service.js'
import { TransitionService } from '../work/transition.service.js'
import { CommentService } from '../work/comment.service.js'
import { WorkAutoService } from '../code-session/work-auto.service.js'
import type { TokenOwner } from '../auth/access-token.service.js'
import { guarded } from './doc-render.js'
import { advanceTargets, dodOf, pickDod, renderDod, renderMyWork, renderStarted, type IssueView, type StatusRow } from './work-render.js'

/**
 * **바깥 도구에서 코딩만 해도 Waggle 의 스프린트가 움직이게 한다** — 일의 시작 · 진행 · 마무리를 MCP 도구로 내준다.
 *
 * Waggle 의 코딩 세션은 첫 말에서 이슈·에픽을 세우고, 코딩을 시작하면 «진행 중» 으로 옮기고, 턴이 끝나면
 * 완료 조건·코멘트·상태를 저절로 반영한다. Claude Code · Cursor 에서 일하는 사람에게는 그 길이 없었다 —
 * 코드는 바깥에서 짜고, 이슈는 Waggle 에 들어와 손으로 만들고 옮겨야 했다. 여기가 그 길이다.
 *
 * 무엇을 지키나
 * ─────────────
 *  · **같은 길로 쓴다.** 자리 정하기·시작하기는 코딩 세션과 같은 `WorkAutoService`, 완료 조건·코멘트·상태는
 *    `work` 모듈의 서비스가 쓴다 — 전이 검증 · 권한 스킴 · 활동 기록 · 자동화 규칙이 화면에서 누를 때와 같이 돈다.
 *    **전이 규칙이 막으면 넘지 않는다**(예외 전이는 사람이 이슈 화면에서 사유를 적어서 한다).
 *  · **토큰 주인의 이름으로, AI 가 했다고 남긴다**(A-7). 이슈의 활동 줄에는 토큰 주인이 서고, 감사 기록에는
 *    `actorKind: 'ai'` · `detail.via: 'mcp'` · 어느 토큰인지가 남는다. 쓰기는 `work` 서비스의 트랜잭션이라
 *    같이 묶지 못한다 — 그래서 **쓰기 전에** 적는다. 적지 못하면 쓰지 않는다.
 *  · **`read` 토큰에는 `my_work` 만 보인다.** 나머지는 목록에서 뺀다(`DocsMcpService` 와 같은 규칙).
 */
@Injectable()
export class WorkMcpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auto: WorkAutoService,
    private readonly issues: IssueService,
    private readonly transitions: TransitionService,
    private readonly comments: CommentService,
    private readonly audit: AuditService,
  ) {}

  /** 서버 안내문에 더할 줄 — 바깥 AI 가 «언제 무엇을 부르나» 를 여기서 배운다. */
  instructions(owner: TokenOwner): string[] {
    if (owner.scope !== 'write') return ['my_work 로 이번 스프린트와 내가 맡은 일을 볼 수 있습니다.']
    return [
      '이 연결은 코딩하는 동안 Waggle 의 이슈·스프린트를 저절로 맞춥니다 — 사람이 보드를 손으로 옮기지 않습니다.',
      '· 코드를 고치는 요청을 받으면 **먼저 start_work**(요청 원문, 작업 폴더)를 한 번 부르세요. 이슈·에픽·스프린트가 정해지고 «진행 중» 이 됩니다. 같은 일을 이어 갈 때는 다시 부르지 말고 받은 이슈 키를 쓰세요.',
      '· 일이 끝나면 **finish_work**(무엇을 했는지 요약, 채운 완료 조건 번호)를 부르세요. 코멘트가 남고 상태가 다음 단계로 갑니다. 중간에 남길 것은 update_work 입니다.',
      '· 다른 개발자가 맞춰야 하는 것(API · 데이터 모양 · 화면 규칙)을 정하거나 바꿨으면 **publish_doc** 으로 팀 문서에 올리세요. 올리는 순간 팀의 다른 AI 가 읽습니다.',
      '· 질문에 답하기만 하는 대화(코드를 고치지 않음)에서는 start_work 를 부르지 마세요.',
    ]
  }

  /** 도구를 서버에 건다 — `DocsMcpService.build` 가 만든 서버에 이어 붙인다. */
  register(server: McpServer, owner: TokenOwner): void {
    server.registerTool('my_work', {
      title: '내 일과 이번 스프린트',
      description: '이번 스프린트(끝나는 날 · 몇 건 중 몇 건 끝남)와 내가 맡은 끝나지 않은 이슈를 본다. 이슈 키는 start_work · update_work · finish_work 의 issue 에 그대로 준다.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    }, async () => guarded(async () => renderMyWork(await this.myWork(owner.userId))))

    if (owner.scope !== 'write') return

    server.registerTool('start_work', {
      title: '작업 시작',
      description:
        '코드를 고치는 일을 시작할 때 **한 번** 부른다. 요청이 하던 이슈를 잇는 일이면 그 이슈에, 아니면 새 이슈를 만들어 맞는 에픽에 묶는다' +
        '(에픽이 없으면 폴더 이름으로 만든다). 담당을 나로 하고, 진행 중인 스프린트에 넣고(없으면 연다), 상태를 «진행 중» 으로 옮긴다. ' +
        '답으로 이슈 키 · 완료 조건(번호) · 이 일이 볼 수 있는 팀 문서 목록이 온다.',
      inputSchema: z.object({
        request: z.string().min(1).max(8000).describe('사람이 한 요청 원문 — 줄이지 말고 그대로'),
        folder: z.string().max(1000).optional().describe('작업 폴더 경로(저장소 루트). 같은 폴더의 일은 같은 에픽으로 본다'),
        issue: z.string().max(100).optional().describe('이어서 할 이슈 키(예: WGL-142). 주면 새로 정하지 않고 그 이슈로 시작한다'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async (args) => guarded(async () => this.start(owner, args.request, args.folder?.trim() || null, args.issue)))

    server.registerTool('update_work', {
      title: '진행 남기기',
      description:
        '일하는 중간에 이슈에 남긴다 — 채운 완료 조건을 켜고(done), 알려 둘 것을 코멘트로 적는다(note). ' +
        '상태는 옮기지 않는다. 다 끝났으면 finish_work 를 쓴다.',
      inputSchema: z.object({
        issue: z.string().max(100).optional().describe('이슈 키. 비우면 내가 하고 있는 이슈가 하나일 때 그것'),
        note: z.string().max(8000).optional().describe('이슈에 남길 코멘트(마크다운) — 무엇을 정했고 무엇이 남았나'),
        done: z.array(z.string().max(300)).max(20).optional().describe('채운 완료 조건 — start_work 가 준 번호("1") 또는 조건 글의 일부'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async (args) => guarded(async () => {
      if (!args.note?.trim() && !(args.done?.length)) return '남길 것(note 또는 done)이 없습니다.'
      const issue = await this.issueOf(owner.userId, args.issue)
      const lines = [
        ...(args.done?.length ? [await this.checkDod(owner, issue, args.done)] : []),
        ...(args.note?.trim() ? [await this.comment(owner, issue, args.note)] : []),
      ]
      return [`${issue.key} ${issue.title}`, ...lines].join('\n')
    }))

    server.registerTool('finish_work', {
      title: '작업 마무리',
      description:
        '일을 마쳤을 때 부른다. 채운 완료 조건을 켜고, 요약을 코멘트로 남기고, 상태를 **다음 단계**로 옮긴다' +
        '(워크플로가 「진행 중 → 리뷰 → 완료」 면 리뷰로). 전이 규칙이 막으면(예: 완료 조건이 다 안 켜짐) 옮기지 않고 무엇이 막았는지 알려 준다.',
      inputSchema: z.object({
        issue: z.string().max(100).optional().describe('이슈 키. 비우면 내가 하고 있는 이슈가 하나일 때 그것'),
        summary: z.string().min(1).max(8000).describe('무엇을 했는지 — 바꾼 것 · 확인한 것 · 남은 것. 이슈의 코멘트가 된다'),
        done: z.array(z.string().max(300)).max(20).optional().describe('채운 완료 조건 — 번호("1") 또는 조건 글의 일부. 실제로 채운 것만'),
        to: z.string().max(100).optional().describe('옮길 상태 이름. 비우면 다음 단계'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async (args) => guarded(async () => {
      const issue = await this.issueOf(owner.userId, args.issue)
      // 순서가 뜻을 갖는다 — 완료 조건을 먼저 켜야 「완료 조건이 다 켜져야 넘어간다」는 전이가 통과한다.
      const lines = [
        ...(args.done?.length ? [await this.checkDod(owner, issue, args.done)] : []),
        await this.comment(owner, issue, args.summary),
        await this.advance(owner, issue, args.to),
      ]
      return [`${issue.key} ${issue.title}`, ...lines].join('\n')
    }))
  }

  /** `start_work` — 자리를 정하고(또는 준 이슈로), 시작한다. */
  private async start(owner: TokenOwner, request: string, folder: string | null, issueRef?: string): Promise<string> {
    let placed: { by: string; issue: { id: string; key: string; created: boolean }; epicCreated: boolean }
    if (issueRef?.trim()) {
      const found = await this.issueOf(owner.userId, issueRef)
      placed = { by: 'given', issue: { id: found.id, key: found.key, created: false }, epicCreated: false }
    } else {
      const p = await this.auto.place(owner.userId, request, folder, 'mcp')
      placed = { by: p.by, issue: p.issue, epicCreated: p.epic.created }
    }

    // 「바깥 도구가 이 일을 시작했다」 — 담당·스프린트·상태를 옮기기 **전에** 적는다(A-7).
    await this.audit.record(this.event(owner, 'work.started', placed.issue, {
      created: placed.issue.created, epicCreated: placed.epicCreated, by: placed.by,
    }))
    // 보드를 맞추지 못해도(전이 규칙 · 그사이 바뀜) 일은 시작된다 — 무엇이 안 움직였는지는 아래 상태가 말한다.
    const begun = await this.auto.begin(placed.issue.id, owner.userId).catch(() => ({ sprint: null, movedTo: null }))

    const view = await this.viewOf(placed.issue.id)
    const epicId = view.epicId
    const docs = await this.prisma.doc.findMany({
      where: docScopeWhere(epicId) as never,
      orderBy: { updatedAt: 'desc' }, take: 12,
      select: { id: true, title: true, updatedAt: true },
    })
    return renderStarted({
      issue: view.issue,
      issueCreated: placed.issue.created,
      epicCreated: placed.epicCreated,
      movedTo: begun.movedTo,
      docs: docs.map((d) => ({ id: d.id, title: d.title, savedAt: d.updatedAt })),
    })
  }

  /** 완료 조건 켜기 — 번호나 글로 받은 것을 이슈의 조건과 대조해, 맞는 것만. */
  private async checkDod(owner: TokenOwner, ref: { id: string; key: string }, refs: string[]): Promise<string> {
    const issue = await this.prisma.issue.findUnique({ where: { id: ref.id }, select: { dod: true, version: true } })
    const dod = dodOf(issue?.dod)
    const { turn, already, unknown } = pickDod(dod, refs)
    const notes = [
      ...(already.length > 0 ? [`이미 켜져 있음 ${already.length}개`] : []),
      ...(unknown.length > 0 ? [`못 찾음: ${unknown.map((u) => `«${u}»`).join(' · ')}`] : []),
    ]
    if (!issue || turn.length === 0) {
      return [`완료 조건: 켠 것이 없습니다${notes.length > 0 ? ` (${notes.join(' · ')})` : ''}.`, renderDod(dod)].join('\n')
    }
    const ids = new Set(turn.map((d) => d.id))
    const after = dod.map((d) => (ids.has(d.id) ? { ...d, checked: true } : d))
    await this.audit.record(this.event(owner, 'work.dod_checked', ref, { turned: turn.length, total: dod.length }))
    await this.issues.patch(ref.id, { dod: after, version: issue.version }, owner.userId)
    return [`완료 조건 ${turn.length}개를 켰습니다${notes.length > 0 ? ` (${notes.join(' · ')})` : ''}.`, renderDod(after)].join('\n')
  }

  /**
   * 코멘트 남기기. **본문 끝에 출처 한 줄을 붙인다** — 코멘트에는 «누가 썼나» 칸이 하나뿐이고 토큰 주인이
   * 거기 들어간다. 그대로 두면 두 주 뒤에 이슈를 여는 사람은 이 글을 사람이 앉아서 쓴 것으로 읽는다.
   */
  private async comment(owner: TokenOwner, ref: { id: string; key: string }, text: string): Promise<string> {
    const body = `${text.trim()}\n\n— 바깥 도구(«${owner.tokenName}» 토큰)의 AI 가 남겼습니다.`
    await this.audit.record(this.event(owner, 'work.commented', ref, { bodyChars: body.length }))
    await this.comments.create(ref.id, owner.userId, body)
    return '코멘트를 남겼습니다.'
  }

  /**
   * 상태를 다음 단계로 — 차례(`advanceTargets`)대로 물어 **전이 규칙이 허락하는 첫 것**으로 옮긴다.
   * 아무것도 허락하지 않으면 옮기지 않고, 가장 가까운 단계를 무엇이 막았는지 말한다.
   */
  private async advance(owner: TokenOwner, ref: { id: string; key: string }, to?: string): Promise<string> {
    const issue = await this.prisma.issue.findUnique({ where: { id: ref.id }, select: { projectId: true, statusId: true } })
    if (!issue) return '상태: 이슈를 찾을 수 없습니다.'
    const statuses: StatusRow[] = await this.prisma.status.findMany({
      where: { projectId: issue.projectId }, select: { id: true, name: true, category: true, order: true },
    })
    const now = statuses.find((s) => s.id === issue.statusId)
    const { targets, unknown } = advanceTargets(statuses, issue.statusId, to)
    if (unknown) return `상태: «${unknown}» 라는 상태가 없습니다. 고를 수 있는 상태 — ${[...statuses].sort((a, b) => a.order - b.order).map((s) => s.name).join(' · ')}`
    if (targets.length === 0) return `상태: «${now?.name ?? '?'}» 그대로입니다 — 더 옮길 단계가 없습니다.`

    let blocked: string | null = null
    for (const next of targets) {
      const check = await this.transitions.checkTransition(ref.id, next.id)
      if (!check.ok) {
        // 길이 나 있는데 조건이 막은 첫 단계의 사유를 들고 간다 — 길 자체가 없는 단계는 사유가 아니다.
        if (check.defined && !blocked) {
          blocked = `«${next.name}» 로 가는 길을 막은 것 — ${check.checks.filter((c) => !c.ok).map((c) => c.message || c.label).join(' · ')}`
        }
        continue
      }
      const fresh = await this.prisma.issue.findUnique({ where: { id: ref.id }, select: { version: true } })
      if (!fresh) break
      await this.audit.record(this.event(owner, 'work.moved', ref, { fromStatusId: issue.statusId, toStatusId: next.id }))
      await this.transitions.transition(ref.id, { to: next.id, version: fresh.version }, owner.userId)
      return `상태를 «${now?.name ?? '?'}» 에서 «${next.name}» 로 옮겼습니다.`
    }
    return `상태: «${now?.name ?? '?'}» 그대로입니다 — ${blocked ?? '이 상태에서 갈 수 있는 다음 단계가 워크플로에 없습니다.'} 사람이 Waggle 에서 확인해야 합니다.`
  }

  /**
   * 이슈 키 · id → 이슈. 비웠으면 **내가 하고 있는 이슈가 하나일 때** 그것 —
   * 둘 이상이면 고르지 않는다(엉뚱한 이슈에 코멘트를 남기고 상태를 옮기는 것보다 묻는 편이 낫다).
   */
  private async issueOf(userId: string, ref?: string): Promise<{ id: string; key: string; title: string }> {
    const projectId = await currentProjectId(this.prisma)
    const select = { id: true, key: true, title: true } as const
    const r = ref?.trim()
    if (r) {
      const found = await this.prisma.issue.findFirst({
        where: { archived: false, level: { not: 'epic' }, OR: [{ id: r }, { key: r.toUpperCase() }], ...(projectId ? { projectId } : {}) },
        select,
      })
      if (!found) throw new Error(`이슈 «${r}» 를 찾을 수 없습니다. my_work 로 내 이슈의 키를 확인하세요.`)
      return found
    }
    const doing = await this.prisma.status.findMany({ where: { category: 'doing', ...(projectId ? { projectId } : {}) }, select: { id: true } })
    const mine = await this.prisma.issue.findMany({
      where: { archived: false, level: { not: 'epic' }, assigneeId: userId, statusId: { in: doing.map((s) => s.id) } },
      orderBy: { updatedAt: 'desc' }, take: 6, select,
    })
    if (mine.length === 1) return mine[0]!
    if (mine.length === 0) throw new Error('하고 있는 이슈가 없습니다. start_work 로 일을 시작하거나 issue 에 키를 주세요.')
    throw new Error(`하고 있는 이슈가 여럿입니다 — issue 에 키를 주세요: ${mine.map((i) => `${i.key} ${i.title}`).join(' · ')}`)
  }

  /** 이슈 한 건의 보기 — 상태·에픽·스프린트 이름을 붙여서. */
  private async viewOf(issueId: string): Promise<{ issue: IssueView; epicId: string | null }> {
    const row = await this.prisma.issue.findUnique({
      where: { id: issueId },
      select: { key: true, title: true, typeKey: true, statusId: true, epicId: true, sprintId: true, dod: true },
    })
    if (!row) throw new Error('이슈를 찾을 수 없습니다.')
    const [status, epic, sprint] = await Promise.all([
      row.statusId ? this.prisma.status.findUnique({ where: { id: row.statusId }, select: { name: true } }) : null,
      row.epicId ? this.prisma.issue.findUnique({ where: { id: row.epicId }, select: { key: true, title: true } }) : null,
      row.sprintId ? this.prisma.sprint.findUnique({ where: { id: row.sprintId }, select: { name: true } }) : null,
    ])
    return {
      epicId: row.epicId,
      issue: {
        key: row.key, title: row.title, type: row.typeKey,
        status: status?.name ?? null,
        epic: epic ? `${epic.key} ${epic.title}` : null,
        sprint: sprint?.name ?? null,
        dod: dodOf(row.dod),
      },
    }
  }

  /** `my_work` — 이번 스프린트와 내가 맡은 끝나지 않은 이슈. */
  private async myWork(userId: string) {
    const projectId = await currentProjectId(this.prisma)
    const scope = projectId ? { projectId } : {}
    const [sprint, statuses] = await Promise.all([
      this.prisma.sprint.findFirst({ where: { state: 'active', ...scope }, orderBy: { startsOn: 'desc' }, select: { id: true, name: true, endsOn: true } }),
      this.prisma.status.findMany({ where: scope, select: { id: true, name: true, category: true } }),
    ])
    const statusOf = new Map(statuses.map((s) => [s.id, s]))
    const doneIds = statuses.filter((s) => s.category === 'done').map((s) => s.id)
    const [inSprint, mine] = await Promise.all([
      sprint
        ? this.prisma.issue.findMany({ where: { sprintId: sprint.id, archived: false, level: { not: 'epic' } }, select: { statusId: true } })
        : Promise.resolve([]),
      this.prisma.issue.findMany({
        where: { ...scope, archived: false, level: { not: 'epic' }, assigneeId: userId, ...(doneIds.length > 0 ? { NOT: { statusId: { in: doneIds } } } : {}) },
        orderBy: { updatedAt: 'desc' }, take: 20,
        select: { key: true, title: true, statusId: true, epicId: true, sprintId: true, dod: true },
      }),
    ])
    const epicIds = [...new Set(mine.map((i) => i.epicId).filter((x): x is string => !!x))]
    const epics = epicIds.length > 0
      ? await this.prisma.issue.findMany({ where: { id: { in: epicIds } }, select: { id: true, key: true, title: true } })
      : []
    const epicOf = new Map(epics.map((e) => [e.id, `${e.key} ${e.title}`]))
    return {
      sprint: sprint
        ? {
            name: sprint.name, endsOn: sprint.endsOn,
            issueCount: inSprint.length,
            issueDone: inSprint.filter((i) => i.statusId && doneIds.includes(i.statusId)).length,
          }
        : null,
      issues: mine.map((i) => {
        const dod = dodOf(i.dod)
        const status = i.statusId ? statusOf.get(i.statusId) ?? null : null
        return {
          key: i.key, title: i.title,
          status: status?.name ?? null, category: status?.category ?? null,
          epic: i.epicId ? epicOf.get(i.epicId) ?? null : null,
          inSprint: !!sprint && i.sprintId === sprint.id,
          dodDone: dod.filter((d) => d.checked).length, dodTotal: dod.length,
        }
      }),
    }
  }

  /**
   * 감사 기록 한 줄 — 행위자는 사람이 아니라 그 사람 토큰을 든 바깥 AI 다(`DocsMcpService` 의 `auditOf` 와 같은 모양).
   * 코멘트 본문·요청 원문은 싣지 않는다 — 길이와 개수만.
   */
  private event(owner: TokenOwner, action: AuditAction, issue: { id: string; key: string }, extra: Record<string, unknown>): AuditEventInput {
    return {
      action, actorKind: 'ai', actorId: owner.userId,
      targetKind: 'issue', targetId: issue.id,
      detail: { via: 'mcp', tokenId: owner.tokenId, tokenName: owner.tokenName, issueKey: issue.key, ...extra },
    }
  }
}
