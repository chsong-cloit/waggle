import { Injectable, Logger, NotFoundException, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common'
import { randomBytes } from 'node:crypto'
import { ulid } from 'ulid'
import {
  MAX_ERROR_ISSUES_PER_HOUR, MAX_ERROR_SOURCES,
  type ErrorLevel, type ErrorProvider, type ErrorSourceCreated, type ErrorSourceInput, type ErrorSourcePatch,
  type ErrorSourceView, type IssueErrors,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { openSecret, sealSecret } from '../../secret-box.js'
import { AuditService } from '../safety/audit.service.js'
import { IssueService } from '../work/issue.service.js'
import { InboxService } from '../inbox/inbox.service.js'
import { atLeast, issueDraft, parse, verify, type ErrorEvent, type Headers } from './ingest.js'

export const ERROR_HOOK_BOX = 'error-hook-secret/v1'
/** 자리만 잡아 둔 묶음 — 이슈를 세우는 동안 같은 오류가 또 와도 이슈가 둘 서지 않게. */
const PENDING = 'pending'
/** 끝낸 이슈의 오류가 계속 날 때 «다시 발생» 을 알리는 간격 — 올 때마다 알리면 수신함이 그 줄로 찬다. */
const REGRESSION_QUIET_MS = 24 * 3_600_000

type SourceRow = {
  id: string; projectId: string; provider: string; name: string; hookId: string; hookSecret: string
  minLevel: string; enabled: boolean; lastEventAt: Date | null; lastError: string | null
  createdBy: string | null; createdAt: Date
}

/**
 * **오류 추적 연동** (R-146) — 도구(Sentry · 직접 보내기)가 알린 오류 묶음 하나가 버그 이슈 하나가 된다.
 *
 * 받기만 한다. Waggle 은 도구를 부르지 않고(읽기 토큰이 없다), 도구 쪽의 오류를 «해결됨» 으로 바꾸지도 않는다(A-17).
 * 도구가 Waggle 의 웹훅(`POST /api/hooks/errors/:hookId`)을 부르고, 서명이 맞는 것만 받는다.
 *
 * - **같은 오류는 이슈 하나다.** 묶는 것은 도구가 정한 묶음이다(`ingest.ts`). 또 오면 횟수와 마지막으로 난 때만 고친다.
 * - **끝낸 이슈의 오류가 또 나면 다시 열지 않는다** — 이슈에 «끝난 뒤 다시 발생» 이 서고 담당자에게 한 줄 간다.
 *   다시 열지는 사람이 정한다(전이 규칙을 넘는 자리이고, 배포 전의 옛 판에서 난 것일 수도 있다).
 * - **쏟아지면 멈춘다.** 도구 하나가 한 시간에 세울 수 있는 새 이슈에 상한이 있다 — 장애 한 번이 백로그를 덮지 않게.
 * - 이슈는 `work` 의 이슈 서비스가 세운다(자동화 규칙 · 채팅방 소식이 사람이 만든 이슈와 똑같이 돈다).
 *   활동 이력의 행위자는 `system` 과 그 도구의 이름이다.
 */
@Injectable()
export class ErrorSourceService {
  private readonly logger = new Logger('error-source')

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly issues: IssueService,
    private readonly inbox: InboxService,
  ) {}

  // ───────────────────────── 연결 ─────────────────────────

  async list(projectId: string): Promise<ErrorSourceView[]> {
    const rows = await this.prisma.errorSource.findMany({
      where: { projectId }, orderBy: { createdAt: 'asc' }, include: { _count: { select: { groups: true } } },
    })
    return rows.map((r) => view(r, r._count.groups))
  }

  async create(projectId: string, userId: string, input: ErrorSourceInput): Promise<ErrorSourceCreated> {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true } })
    if (!project) throw new NotFoundException({ code: 'target_gone', message: '프로젝트를 찾을 수 없습니다.' })
    if (await this.prisma.errorSource.count({ where: { projectId } }) >= MAX_ERROR_SOURCES) {
      throw invalid(`오류 추적 도구는 ${MAX_ERROR_SOURCES}개까지 연결합니다.`)
    }
    // Sentry 는 비밀 값을 Sentry 가 만든다(통합의 Client Secret) — 사람이 넣은 값을 쓴다. 직접 보내기는 Waggle 이 만든다
    const generated = input.provider === 'sentry' ? null : newSecret()
    const hookSecret = generated ?? input.secret ?? ''
    if (!hookSecret) throw invalid('Sentry 내부 통합의 Client Secret 을 넣으세요.')
    const made = await this.prisma.$transaction(async (tx) => {
      const row = await tx.errorSource.create({
        data: {
          id: ulid(), projectId, provider: input.provider, name: input.name, minLevel: input.minLevel,
          hookId: randomBytes(18).toString('base64url'),
          hookSecret: sealSecret(ERROR_HOOK_BOX, hookSecret),
          createdBy: userId,
        },
      })
      await this.audit.record({
        action: 'error_source.connected', actorKind: 'human', actorId: userId,
        targetKind: 'error_source', targetId: row.id, detail: auditDetail(row),
      }, tx)
      return row
    })
    return { ...view(made, 0), hookSecret: generated }
  }

  async update(id: string, userId: string, patch: ErrorSourcePatch): Promise<ErrorSourceView> {
    await this.find(id)
    const changed = (Object.keys(patch) as Array<keyof ErrorSourcePatch>).filter((k) => patch[k] !== undefined)
    const next = await this.prisma.$transaction(async (tx) => {
      const row = await tx.errorSource.update({
        where: { id },
        data: {
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.minLevel !== undefined ? { minLevel: patch.minLevel } : {}),
          ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        },
        include: { _count: { select: { groups: true } } },
      })
      await this.audit.record({
        action: 'error_source.updated', actorKind: 'human', actorId: userId,
        targetKind: 'error_source', targetId: id, detail: { ...auditDetail(row), changed },
      }, tx)
      return row
    })
    return view(next, next._count.groups)
  }

  /**
   * 웹훅 비밀 값 바꾸기. 옛 값으로 서명한 웹훅은 그때부터 거절된다.
   *
   * 직접 보내기 — Waggle 이 새로 만들어 이 응답에만 싣는다. Sentry — 사람이 넣은 새 Client Secret 을 쓴다(되돌려주지 않는다).
   */
  async rotateSecret(id: string, userId: string, given?: string): Promise<ErrorSourceCreated> {
    const prev = await this.find(id)
    const generated = prev.provider === 'sentry' ? null : newSecret()
    const hookSecret = generated ?? given ?? ''
    if (!hookSecret) throw invalid('Sentry 내부 통합의 Client Secret 을 넣으세요.')
    const next = await this.prisma.$transaction(async (tx) => {
      const row = await tx.errorSource.update({
        where: { id }, data: { hookSecret: sealSecret(ERROR_HOOK_BOX, hookSecret) },
        include: { _count: { select: { groups: true } } },
      })
      await this.audit.record({
        action: 'error_source.updated', actorKind: 'human', actorId: userId,
        targetKind: 'error_source', targetId: id, detail: { ...auditDetail(row), changed: ['hookSecret'] },
      }, tx)
      return row
    })
    return { ...view(next, next._count.groups), hookSecret: generated }
  }

  /** 연결 해제 — 세운 이슈는 남는다(이슈는 이미 팀의 일이다). 이슈의 «오류» 절만 사라진다. */
  async remove(id: string, userId: string): Promise<{ id: string }> {
    const prev = await this.find(id)
    await this.prisma.$transaction(async (tx) => {
      await tx.errorSource.delete({ where: { id } })
      await this.audit.record({
        action: 'error_source.disconnected', actorKind: 'human', actorId: userId,
        targetKind: 'error_source', targetId: id, detail: auditDetail(prev),
      }, tx)
    })
    return { id }
  }

  // ───────────────────────── 받기 ─────────────────────────

  /**
   * `POST /api/hooks/errors/:hookId` — 도구가 부른다.
   *
   * 돌려주는 `ignored` 는 «받았지만 이슈로 세울 일이 아니었다» 다(다른 소식 · 낮은 수준 · 꺼 둠 · 상한).
   * 서명이 틀리면 401 이다 — 받지 않은 것이다.
   */
  async receive(hookId: string, headers: Headers, raw: Buffer | undefined, body: unknown): Promise<{ ignored: boolean; issueKey?: string }> {
    const source = await this.prisma.errorSource.findUnique({ where: { hookId } })
    if (!source) throw new NotFoundException({ code: 'target_gone', message: '이 주소로 받는 웹훅이 없습니다.' })
    const secret = openSecret(ERROR_HOOK_BOX, source.hookSecret)
    // 원문 바이트가 없으면 서명을 볼 수 없다 — 통과시키지 않는다
    if (secret === null || !raw || !verify(source.provider, headers, raw, secret)) {
      throw new UnauthorizedException({ code: 'forbidden', message: '웹훅의 서명이 맞지 않습니다 — 비밀 값을 확인하세요.' })
    }
    await this.prisma.errorSource.updateMany({ where: { id: source.id }, data: { lastEventAt: new Date() } })
    if (!source.enabled) return { ignored: true }

    const event = parse(source.provider, headers, body)
    if (!event || !atLeast(event.level, source.minLevel)) return { ignored: true }

    const known = await this.prisma.errorGroup.findUnique({ where: { sourceId_externalId: { sourceId: source.id, externalId: event.externalId } } })
    if (known) {
      const again = await this.seenAgain(known, event)
      if (again) return again
      // 그 이슈가 지워졌다 — 줄을 걷고 새로 세운다
      await this.prisma.errorGroup.delete({ where: { id: known.id } }).catch(() => undefined)
    }
    return this.open(source, event)
  }

  /** 이미 이슈가 된 오류가 또 왔다. 그 이슈가 없어졌으면 `null`. */
  private async seenAgain(
    group: { id: string; issueId: string; regressedAt: Date | null },
    event: ErrorEvent,
  ): Promise<{ ignored: boolean; issueKey?: string } | null> {
    const seen = { count: { increment: 1 }, lastSeenAt: new Date(), level: event.level, ...(event.url ? { url: event.url } : {}) }
    // 이슈를 세우는 중이다 — 횟수만 더한다
    if (group.issueId === PENDING) {
      await this.prisma.errorGroup.update({ where: { id: group.id }, data: seen })
      return { ignored: false }
    }
    const issue = await this.prisma.issue.findUnique({
      where: { id: group.issueId }, select: { id: true, key: true, statusId: true, assigneeId: true, reporterId: true },
    })
    if (!issue) return null

    // 끝낸 이슈인가 — 상태 이름이 아니라 범주로 본다(A-13)
    const done = issue.statusId
      ? (await this.prisma.status.findUnique({ where: { id: issue.statusId }, select: { category: true } }))?.category === 'done'
      : false
    const tell = done && (!group.regressedAt || Date.now() - group.regressedAt.getTime() > REGRESSION_QUIET_MS)
    await this.prisma.errorGroup.update({ where: { id: group.id }, data: { ...seen, ...(tell ? { regressedAt: new Date() } : {}) } })
    if (tell) {
      await this.inbox.create({
        userId: issue.assigneeId ?? issue.reporterId, kind: 'change',
        title: `끝낸 이슈 ${issue.key} 의 오류가 다시 발생했습니다`,
        notice: event.title,
        deepLink: `#/issue?key=${issue.key}`,
        refKind: 'issue', refId: issue.id,
      }).catch(() => undefined)
    }
    return { ignored: false, issueKey: issue.key }
  }

  /** 처음 보는 오류 — 버그 이슈를 세운다. */
  private async open(source: SourceRow, event: ErrorEvent): Promise<{ ignored: boolean; issueKey?: string }> {
    const recent = await this.prisma.errorGroup.count({
      where: { sourceId: source.id, firstSeenAt: { gte: new Date(Date.now() - 3_600_000) } },
    })
    if (recent >= MAX_ERROR_ISSUES_PER_HOUR) {
      await this.note(source.id, `한 시간에 새 오류가 ${MAX_ERROR_ISSUES_PER_HOUR}건을 넘어, 그 뒤의 새 오류는 이슈로 세우지 않았습니다.`)
      return { ignored: true }
    }
    // 이슈는 보고자가 있어야 선다 — 이 도구를 건 사람. 그 계정이 없어졌으면 관리자
    const reporter = (source.createdBy && await this.prisma.user.findFirst({ where: { id: source.createdBy, active: true }, select: { id: true } }))
      || await this.prisma.user.findFirst({ where: { active: true, role: 'admin' }, orderBy: { createdAt: 'asc' }, select: { id: true } })
    if (!reporter) {
      await this.note(source.id, '이슈의 보고자로 세울 사람이 없어 이슈를 만들지 못했습니다.')
      return { ignored: true }
    }

    // **자리를 먼저 잡는다** — 같은 오류의 웹훅 둘이 나란히 오면 여기서 하나만 지난다(이슈가 둘 서지 않는다)
    const groupId = ulid()
    try {
      await this.prisma.errorGroup.create({
        data: {
          id: groupId, sourceId: source.id, externalId: event.externalId, issueId: PENDING,
          title: event.title, level: event.level, culprit: event.culprit, environment: event.environment, url: event.url,
        },
      })
    } catch (e) {
      if ((e as { code?: string })?.code === 'P2002') return { ignored: false }
      throw e
    }

    try {
      const draft = issueDraft(event, source.name)
      // 쓰기는 `work` 의 서비스가 자기 트랜잭션으로 한다 — 같이 묶지 못하므로 **전에** 적는다(A-7). 메시지 본문은 싣지 않는다
      await this.audit.record({
        action: 'error_source.issue_created', actorKind: 'system', actorId: null,
        targetKind: 'error_source', targetId: source.id,
        detail: { via: 'error_source', source: source.name, provider: source.provider, externalId: event.externalId, level: event.level, title: draft.title },
      })
      const issue = await this.issues.create(source.projectId, reporter.id, { type: 'bug', title: draft.title, description: draft.description }, { label: source.name })
      await this.prisma.errorGroup.update({ where: { id: groupId }, data: { issueId: issue.id } })
      await this.prisma.errorSource.updateMany({ where: { id: source.id, lastError: { not: null } }, data: { lastError: null } })
      return { ignored: false, issueKey: issue.key }
    } catch (e) {
      // 이슈를 못 세웠으면 잡아 둔 자리를 걷는다 — 다음에 같은 오류가 오면 다시 해 본다
      await this.prisma.errorGroup.delete({ where: { id: groupId } }).catch(() => undefined)
      await this.note(source.id, `이슈를 만들지 못했습니다 — ${e instanceof Error ? e.message : String(e)}`)
      this.logger.warn(`오류를 이슈로 세우지 못했습니다(${source.name}): ${String(e)}`)
      throw e
    }
  }

  // ───────────────────────── 이슈 한 장 ─────────────────────────

  /** `GET /api/issues/:id/errors` — 이 이슈가 된 오류 묶음. */
  async issueErrors(issueId: string): Promise<IssueErrors> {
    const rows = await this.prisma.errorGroup.findMany({
      where: { issueId }, orderBy: { firstSeenAt: 'asc' }, include: { source: { select: { name: true, provider: true } } },
    })
    return {
      errors: rows.map((g) => ({
        id: g.id,
        source: { name: g.source.name, provider: g.source.provider as ErrorProvider },
        title: g.title, level: g.level as ErrorLevel,
        culprit: g.culprit, environment: g.environment, url: g.url,
        count: Math.max(1, g.count),
        firstSeenAt: g.firstSeenAt.toISOString(), lastSeenAt: g.lastSeenAt.toISOString(),
        regressedAt: g.regressedAt?.toISOString() ?? null,
      })),
    }
  }

  // ───────────────────────── 안쪽 ─────────────────────────

  private note(id: string, lastError: string): Promise<unknown> {
    return this.prisma.errorSource.updateMany({ where: { id }, data: { lastError } }).catch(() => undefined)
  }

  private async find(id: string): Promise<SourceRow> {
    const row = await this.prisma.errorSource.findUnique({ where: { id } })
    if (!row) throw new NotFoundException({ code: 'target_gone', message: '오류 추적 연결을 찾을 수 없습니다.' })
    return row
  }
}

function view(r: SourceRow, groups: number): ErrorSourceView {
  return {
    id: r.id, provider: r.provider as ErrorProvider, name: r.name,
    hookPath: `/api/hooks/errors/${r.hookId}`,
    minLevel: r.minLevel as ErrorLevel, enabled: r.enabled, groups,
    lastEventAt: r.lastEventAt?.toISOString() ?? null, lastError: r.lastError,
    createdAt: r.createdAt.toISOString(),
  }
}

const auditDetail = (r: { provider: string; name: string; minLevel: string; enabled: boolean }) =>
  ({ provider: r.provider, name: r.name, minLevel: r.minLevel, enabled: r.enabled })

const newSecret = () => randomBytes(24).toString('base64url')
const invalid = (message: string) => new UnprocessableEntityException({ code: 'validation_failed', message })
