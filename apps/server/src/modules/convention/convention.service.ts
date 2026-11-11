import { Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import {
  MAX_CONVENTIONS,
  type CandidateEvidence, type ConventionSource, type ConventionView, type MyConventionCandidate,
  type ProjectConventions, type ProposedConvention,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { currentProjectId } from '../../current-project.js'
import { AuditService } from '../safety/audit.service.js'
import { InboxService } from '../inbox/inbox.service.js'
import { repeats, sameTopic, termsOf, type Utterance } from './corrections.js'

/** 되풀이를 찾을 때 돌아보는 기간 — 석 달 전의 말은 지금의 규칙이 아닐 수 있다. */
const LOOKBACK_DAYS = 90
/** 한 번에 읽는 턴 수 — 한 사람의 석 달치로 넉넉하다. */
const MAX_TURNS = 400
const CANDIDATE_REF = 'convention_candidate'

type ConventionRow = { id: string; rule: string; source: string; createdBy: string | null; createdAt: Date }

/**
 * **팀 컨벤션** (R-144) — 이 프로젝트의 코딩 세션이 늘 따르는 한 줄 규칙.
 *
 * 두 길로 생긴다:
 *  1. 팀장·관리자가 프로젝트 설정 «팀 컨벤션» 에 직접 적는다.
 *  2. 팀원이 **여러 세션에서 되풀이한 정정**이 후보가 된다 → 주인이 문장을 다듬어 제안 → 팀장·관리자가 받아들인다.
 *
 * 두 번째 길이 두 단계인 이유는 세션이 개인 소유이기 때문이다(A-10). 세션에서 한 말이 주인 모르게 팀장에게 가면
 * «남이 못 보는 자리» 라는 약속이 깨진다. 그래서 후보는 먼저 주인에게만 보이고, 팀장에게 가는 것은 **주인이 다듬은 문장과
 * 세션 수**뿐이다 — 어느 세션에서 무슨 말을 했는지는 끝까지 주인만 본다.
 *
 * 되풀이 판정에는 모델을 부르지 않는다(`corrections.ts`). 컨벤션은 매 턴 맥락에 실린다(`AgentService.buildContext`).
 */
@Injectable()
export class ConventionService {
  private readonly logger = new Logger('convention')
  /** 같은 사람의 관찰이 겹쳐 돌면 같은 후보가 둘 선다 — 도는 동안은 건너뛴다(다음 턴이 다시 본다). */
  private readonly observing = new Set<string>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly inbox: InboxService,
  ) {}

  // ───────────────────────── 컨벤션 ─────────────────────────

  /** 코딩 세션의 맥락에 실을 줄 — 적은 차례대로. */
  async rulesFor(projectId: string): Promise<string[]> {
    if (!projectId) return []
    const rows = await this.prisma.convention.findMany({
      where: { projectId }, orderBy: { createdAt: 'asc' }, take: MAX_CONVENTIONS, select: { rule: true },
    })
    return rows.map((r) => r.rule)
  }

  /** `GET /api/projects/:projectId/conventions` — 컨벤션은 누구나 본다. 후보는 팀장·관리자만. */
  async list(projectId: string, userId: string): Promise<ProjectConventions> {
    const me = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } })
    const canEdit = me?.role === 'lead' || me?.role === 'admin'
    const [rules, candidates] = await Promise.all([
      this.prisma.convention.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } }),
      canEdit
        ? this.prisma.conventionCandidate.findMany({ where: { projectId, state: 'proposed' }, orderBy: { proposedAt: 'asc' } })
        : Promise.resolve([]),
    ])
    const names = await this.names([...rules.map((r) => r.createdBy), ...candidates.map((c) => c.ownerId)])
    return {
      rules: rules.map((r) => view(r, names)),
      candidates: candidates.map((c): ProposedConvention => ({
        id: c.id, rule: c.rule, sessions: c.sessions,
        proposedBy: names.get(c.ownerId) ?? null,
        proposedAt: (c.proposedAt ?? c.updatedAt).toISOString(),
      })),
      canEdit,
    }
  }

  /** `POST /api/projects/:projectId/conventions` — 팀장·관리자가 직접 적는다. */
  async add(projectId: string, userId: string, rule: string): Promise<ConventionView> {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true } })
    if (!project) throw new NotFoundException({ code: 'target_gone', message: '프로젝트를 찾을 수 없습니다.' })
    await this.assertRoom(projectId, rule)
    const made = await this.prisma.$transaction(async (tx) => {
      const row = await tx.convention.create({ data: { id: ulid(), projectId, source: 'manual', rule, createdBy: userId } })
      await this.audit.record({
        action: 'convention.added', actorKind: 'human', actorId: userId,
        targetKind: 'convention', targetId: row.id, detail: { rule },
      }, tx)
      return row
    })
    return view(made, await this.names([userId]))
  }

  /** `PATCH /api/conventions/:id` */
  async update(id: string, userId: string, rule: string): Promise<ConventionView> {
    const prev = await this.prisma.convention.findUnique({ where: { id } })
    if (!prev) throw new NotFoundException({ code: 'target_gone', message: '컨벤션을 찾을 수 없습니다.' })
    if (prev.rule !== rule && prev.projectId) await this.assertRoom(prev.projectId, rule, id)
    const next = await this.prisma.$transaction(async (tx) => {
      const row = await tx.convention.update({ where: { id }, data: { rule } })
      await this.audit.record({
        action: 'convention.updated', actorKind: 'human', actorId: userId,
        targetKind: 'convention', targetId: id, detail: { rule, before: prev.rule },
      }, tx)
      return row
    })
    return view(next, await this.names([next.createdBy]))
  }

  /** `DELETE /api/conventions/:id` */
  async remove(id: string, userId: string): Promise<{ id: string }> {
    const prev = await this.prisma.convention.findUnique({ where: { id } })
    if (!prev) throw new NotFoundException({ code: 'target_gone', message: '컨벤션을 찾을 수 없습니다.' })
    await this.prisma.$transaction(async (tx) => {
      await tx.convention.delete({ where: { id } })
      // 지운 뒤에는 무엇이었는지 알 길이 없다 — 문장을 기록에 남긴다
      await this.audit.record({
        action: 'convention.removed', actorKind: 'human', actorId: userId,
        targetKind: 'convention', targetId: id, detail: { rule: prev.rule, source: prev.source },
      }, tx)
    })
    return { id }
  }

  // ───────────────────────── 후보 ─────────────────────────

  /**
   * 이 사람의 코딩 세션에서 **되풀이한 정정**을 찾아 후보로 세운다. 턴을 보낼 때마다 불린다(가볍다 — 모델 없음).
   *
   * - 이미 컨벤션인 것 · 이미 올린 적 있는 것(제안했든 넘겼든)은 다시 세우지 않는다 — 넘긴 것을 되살리면 잔소리가 된다.
   * - 아직 주인만 보는 후보(`suggested`)는 근거와 세션 수만 새로 고친다. 문장은 건드리지 않는다.
   * - 새 후보가 서면 주인의 «나를 기다리는 것» 에 한 줄.
   *
   * 실패해도 턴은 간다 — 부르는 쪽이 기다리지 않는다.
   */
  async observe(ownerId: string): Promise<number> {
    if (this.observing.has(ownerId)) return 0
    this.observing.add(ownerId)
    try {
      const projectId = await currentProjectId(this.prisma)
      if (!projectId) return 0
      const since = new Date(Date.now() - LOOKBACK_DAYS * 86_400_000)
      const turns = await this.prisma.sessionTurn.findMany({
        where: { createdAt: { gte: since }, session: { ownerId, kind: 'code' } },
        orderBy: { createdAt: 'desc' }, take: MAX_TURNS,
        select: { sessionId: true, input: true, steer: true, createdAt: true },
      })
      const said: Utterance[] = []
      for (const t of turns) {
        // `/스킬` 은 사람의 말이 아니라 명령이다
        if (!t.input.startsWith('/')) said.push({ sessionId: t.sessionId, text: t.input, at: t.createdAt.toISOString() })
        // 도는 중에 끼어든 말 — 정정은 여기서 가장 자주 나온다
        for (const s of Array.isArray(t.steer) ? (t.steer as Array<Record<string, unknown>>) : []) {
          const text = typeof s.raw === 'string' ? s.raw : typeof s.text === 'string' ? s.text : ''
          if (text) said.push({ sessionId: t.sessionId, text, at: typeof s.at === 'string' ? s.at : t.createdAt.toISOString() })
        }
      }
      const groups = repeats(said)
      if (groups.length === 0) return 0

      const [mine, rules] = await Promise.all([
        this.prisma.conventionCandidate.findMany({ where: { ownerId, projectId }, select: { id: true, terms: true, state: true } }),
        this.rulesFor(projectId),
      ])
      const ruleTerms = rules.map((r) => termsOf(r))
      let made = 0
      for (const g of groups) {
        if (ruleTerms.some((t) => sameTopic(t, g.terms))) continue
        const evidence = g.items.map((i) => ({ sessionId: i.sessionId, text: i.text.slice(0, 400), at: i.at }))
        const known = mine.find((c) => sameTopic(c.terms, g.terms))
        if (known) {
          if (known.state === 'suggested') {
            await this.prisma.conventionCandidate.update({ where: { id: known.id }, data: { evidence, sessions: g.sessions } })
          }
          continue
        }
        const row = await this.prisma.conventionCandidate.create({
          data: { id: ulid(), projectId, ownerId, rule: g.rule, terms: g.terms, evidence, sessions: g.sessions },
        })
        mine.push({ id: row.id, terms: row.terms, state: row.state })
        made += 1
        await this.inbox.create({
          userId: ownerId, kind: 'suggestion',
          title: `같은 말을 세션 ${g.sessions}개에서 했습니다 — 팀 컨벤션으로 제안할까요?`,
          notice: g.rule,
          deepLink: '#/my-settings?section=conventions',
          refKind: CANDIDATE_REF, refId: row.id,
        }).catch(() => undefined)
      }
      return made
    } catch (e) {
      this.logger.warn(`되풀이한 정정 관찰 실패 (${ownerId}): ${e instanceof Error ? e.message : String(e)}`)
      return 0
    } finally {
      this.observing.delete(ownerId)
    }
  }

  /** `GET /api/me/convention-candidates` — 내 후보. 넘긴 것은 내리지 않는다. */
  async mine(userId: string): Promise<MyConventionCandidate[]> {
    const rows = await this.prisma.conventionCandidate.findMany({
      where: { ownerId: userId, state: { not: 'dismissed' } },
      orderBy: [{ createdAt: 'desc' }], take: 50,
    })
    const raw = rows.map((r) => ({ r, ev: evidenceOf(r.evidence) }))
    const ids = [...new Set(raw.flatMap((x) => x.ev.map((e) => e.sessionId)))]
    // 주인의 세션만 — 다른 사람에게 넘어간 세션은 없지만, 지워진 세션은 줄에서 빠진다
    const sessions = ids.length > 0
      ? await this.prisma.workSession.findMany({ where: { id: { in: ids }, ownerId: userId }, select: { id: true, title: true } })
      : []
    const title = new Map(sessions.map((s) => [s.id, s.title]))
    return raw.map(({ r, ev }): MyConventionCandidate => ({
      id: r.id, rule: r.rule,
      state: r.state as MyConventionCandidate['state'],
      sessions: Math.max(1, r.sessions),
      evidence: ev.filter((e) => title.has(e.sessionId)).map((e): CandidateEvidence => ({ ...e, sessionTitle: title.get(e.sessionId) ?? '' })),
      createdAt: r.createdAt.toISOString(),
      proposedAt: r.proposedAt?.toISOString() ?? null,
    }))
  }

  /** `POST /api/convention-candidates/:id/propose` `{ rule }` — 주인이 다듬은 문장을 팀에 내놓는다. */
  async propose(id: string, userId: string, rule: string): Promise<{ id: string; state: 'proposed' }> {
    const c = await this.own(id, userId)
    if (c.state !== 'suggested') throw invalid('이미 제안했거나 넘긴 후보입니다.')
    await this.prisma.$transaction(async (tx) => {
      await tx.conventionCandidate.update({ where: { id }, data: { rule, state: 'proposed', proposedAt: new Date() } })
      // 팀에 나가는 것은 이 문장과 세션 수다 — 어느 세션에서 무슨 말을 했는지는 싣지 않는다
      await this.audit.record({
        action: 'convention.proposed', actorKind: 'human', actorId: userId,
        targetKind: 'convention', targetId: id, detail: { rule, sessions: c.sessions },
      }, tx)
    })
    await this.inbox.resolveByRef({ kind: 'suggestion', refKind: CANDIDATE_REF, refId: id }).catch(() => undefined)

    // 받을지는 팀장·관리자가 정한다 — 한 사람에게만 넣으면 그 사람이 없을 때 멈춘다
    const [who, leads] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
      this.prisma.user.findMany({ where: { active: true, role: { in: ['lead', 'admin'] }, id: { not: userId } }, select: { id: true } }),
    ])
    await Promise.all(leads.map((l) => this.inbox.create({
      userId: l.id, kind: 'suggestion',
      title: `«${who?.name ?? '팀원'}» 님이 팀 컨벤션을 제안했습니다`,
      notice: rule,
      deepLink: '#/project-settings?tab=conventions',
      refKind: CANDIDATE_REF, refId: id,
    }).catch(() => undefined)))
    return { id, state: 'proposed' }
  }

  /** `POST /api/convention-candidates/:id/dismiss` — 주인이 넘긴다. 같은 말을 또 해도 다시 세우지 않는다. */
  async dismiss(id: string, userId: string): Promise<{ id: string; state: 'dismissed' }> {
    const c = await this.own(id, userId)
    if (c.state !== 'suggested') throw invalid('이미 제안했거나 넘긴 후보입니다.')
    await this.prisma.conventionCandidate.update({ where: { id }, data: { state: 'dismissed' } })
    await this.inbox.resolveByRef({ kind: 'suggestion', refKind: CANDIDATE_REF, refId: id }).catch(() => undefined)
    return { id, state: 'dismissed' }
  }

  /** `POST /api/convention-candidates/:id/accept` `{ rule? }` — 팀장·관리자가 받아들인다. 그 순간부터 세션에 실린다. */
  async accept(id: string, userId: string, rule?: string): Promise<ConventionView> {
    const c = await this.prisma.conventionCandidate.findUnique({ where: { id } })
    if (!c || c.state === 'suggested' || c.state === 'dismissed') throw gone()
    if (c.state !== 'proposed') throw invalid('이미 처리한 제안입니다.')
    const text = rule ?? c.rule
    await this.assertRoom(c.projectId, text)
    const made = await this.prisma.$transaction(async (tx) => {
      const row = await tx.convention.create({
        data: { id: ulid(), projectId: c.projectId, source: 'correction', refId: c.id, rule: text, createdBy: userId },
      })
      await tx.conventionCandidate.update({
        where: { id }, data: { state: 'accepted', decidedBy: userId, decidedAt: new Date(), conventionId: row.id },
      })
      await this.audit.record({
        action: 'convention.accepted', actorKind: 'human', actorId: userId,
        targetKind: 'convention', targetId: row.id, detail: { rule: text, candidateId: c.id, proposedBy: c.ownerId },
      }, tx)
      return row
    })
    await this.inbox.resolveByRef({ kind: 'suggestion', refKind: CANDIDATE_REF, refId: id }).catch(() => undefined)
    return view(made, await this.names([userId]))
  }

  /** `POST /api/convention-candidates/:id/decline` — 받지 않는다. 제안한 사람의 «컨벤션 후보» 에 그렇게 보인다. */
  async decline(id: string, userId: string): Promise<{ id: string; state: 'declined' }> {
    const c = await this.prisma.conventionCandidate.findUnique({ where: { id } })
    if (!c || c.state === 'suggested' || c.state === 'dismissed') throw gone()
    if (c.state !== 'proposed') throw invalid('이미 처리한 제안입니다.')
    await this.prisma.$transaction(async (tx) => {
      await tx.conventionCandidate.update({ where: { id }, data: { state: 'declined', decidedBy: userId, decidedAt: new Date() } })
      await this.audit.record({
        action: 'convention.declined', actorKind: 'human', actorId: userId,
        targetKind: 'convention', targetId: id, detail: { rule: c.rule, proposedBy: c.ownerId },
      }, tx)
    })
    await this.inbox.resolveByRef({ kind: 'suggestion', refKind: CANDIDATE_REF, refId: id }).catch(() => undefined)
    return { id, state: 'declined' }
  }

  // ───────────────────────── 안쪽 ─────────────────────────

  /** 내 후보인가 — 남의 것은 «없다» 고 답한다(있다는 사실도 세션에서 나온 것이다). */
  private async own(id: string, userId: string) {
    const c = await this.prisma.conventionCandidate.findUnique({ where: { id } })
    if (!c || c.ownerId !== userId) throw gone()
    return c
  }

  /** 자리가 있나 · 같은 문장이 이미 있나. */
  private async assertRoom(projectId: string, rule: string, exceptId?: string): Promise<void> {
    const rows = await this.prisma.convention.findMany({ where: { projectId }, select: { id: true, rule: true } })
    const others = rows.filter((r) => r.id !== exceptId)
    const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase()
    if (others.some((r) => same(r.rule, rule))) throw invalid('같은 컨벤션이 이미 있습니다.')
    if (!exceptId && others.length >= MAX_CONVENTIONS) {
      throw invalid(`컨벤션은 ${MAX_CONVENTIONS}개까지입니다 — 안 쓰는 것을 삭제한 뒤 더하세요.`)
    }
  }

  private async names(ids: ReadonlyArray<string | null>): Promise<Map<string, { id: string; name: string }>> {
    const wanted = [...new Set(ids.filter((x): x is string => !!x))]
    if (wanted.length === 0) return new Map()
    const users = await this.prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true } })
    return new Map(users.map((u) => [u.id, u]))
  }
}

function view(r: ConventionRow, names: Map<string, { id: string; name: string }>): ConventionView {
  return {
    id: r.id, rule: r.rule, source: r.source as ConventionSource,
    createdBy: r.createdBy ? names.get(r.createdBy) ?? null : null,
    createdAt: r.createdAt.toISOString(),
  }
}

function evidenceOf(raw: unknown): Array<{ sessionId: string; text: string; at: string }> {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((e) => {
    const x = e as Record<string, unknown> | null
    return x && typeof x.sessionId === 'string' && typeof x.text === 'string' && typeof x.at === 'string'
      ? [{ sessionId: x.sessionId, text: x.text, at: x.at }]
      : []
  })
}

const gone = () => new NotFoundException({ code: 'target_gone', message: '후보를 찾을 수 없습니다.' })
const invalid = (message: string) => new UnprocessableEntityException({ code: 'validation_failed', message })
