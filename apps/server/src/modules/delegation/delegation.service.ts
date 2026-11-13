import {
  ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnprocessableEntityException, type OnModuleInit,
} from '@nestjs/common'
import { ulid } from 'ulid'
import {
  DELEGATION_LIVE, MAX_LIVE_DELEGATIONS,
  type DelegationState, type DelegationView, type IssueDelegation, type RepoProvider,
} from '@waggle/contracts'
import { loadConfig } from '../../config.js'
import { PrismaService } from '../../prisma.service.js'
import { openSecret } from '../../secret-box.js'
import { BrokerHub } from '../broker/broker.hub.js'
import { CodeSessionService, type SessionEvent } from '../code-session/code-session.service.js'
import { InboxService } from '../inbox/inbox.service.js'
import { SseService } from '../inbox/sse.service.js'
import { JobsService, type SweepContext } from '../jobs/jobs.service.js'
import { issueUrl } from '../messenger/message.js'
import { guardedGet } from '../repo/egress-get.js'
import { guardedDownload, guardedSend } from '../repo/egress-send.js'
import { hostFor, writeHostFor } from '../repo/hosts.js'
import { hostWriteHttp, RepoHostError } from '../repo/http.js'
import { changeLabel } from '../repo/moves.js'
import { REPO_TOKEN_BOX, REPO_WRITE_TOKEN_BOX } from '../repo/repo.service.js'
import { AuditService } from '../safety/audit.service.js'
import { workspaceIdOf, workspacePathOf } from '../workspace/paths.js'
import { WorkspaceClient, WorkspaceError } from '../workspace/workspace.client.js'
import {
  branchName, changeBody, changeTitle, commitMessage, firstPrompt, skippedNote, toHostFiles, writableBranch,
} from './brief.js'

/** 준비가 이보다 오래 걸리면 죽은 것으로 본다 — 준비 잡의 시간 상한과 같다. */
const PREPARE_STALE_MS = 20 * 60_000
/** 줄 없는 작업 공간을 지우기까지 — 세우는 것과 줄을 쓰는 것 사이의 틈을 넉넉히 덮는다. */
const ORPHAN_GRACE_MS = 30 * 60_000

/** «작업 중» 인데 도는 턴이 없는 채로 이만큼 지나면 끝나지 못한 것이다(worker 가 죽었다). */
const WORKING_STALE_MS = 3 * 60_000

interface Row {
  id: string
  projectId: string
  issueId: string
  connectionId: string
  ownerId: string
  sessionId: string | null
  state: string
  branch: string
  baseBranch: string
  baseSha: string | null
  headSha: string | null
  pushCount: number
  prNumber: number | null
  prUrl: string | null
  note: string | null
  workspace: string
  workspaceGoneAt: Date | null
  createdAt: Date
  updatedAt: Date
}

/**
 * 이슈를 AI에게 맡기기 (R-148 · T-20).
 *
 * 사람이 이슈에서 누르면:
 *   1. 맡긴 사람의 코딩 세션이 선다 — 작업 폴더는 서버 작업 공간이고, 묻지 않고 돈다.
 *   2. worker 가 읽기 토큰으로 기본 브랜치의 소스를 받아 작업 공간에 넘긴다(`prepare`).
 *   3. 이슈의 제목 · 설명 · 완료 조건이 첫 턴이 된다. 그 뒤는 여느 코딩 세션과 같은 루프다.
 *   4. 턴이 끝까지 가면 바뀐 파일을 **쓰기 토큰으로** `waggle/` 가지에 올리고, 처음이면 PR 을 연다(`publish`).
 *
 * ## 서버가 팀의 저장소에 쓰는 유일한 자리다
 *
 * 쓰는 길은 `repo/host-write.ts` 의 둘뿐이고(가지에 커밋 · PR 열기), 부르기 전에 가지 이름을 다시 본다(`writableBranch`).
 * 올리기와 PR 열기는 호스트를 부르기 **전에** 감사 기록에 적는다(A-7) — 적지 못하면 올리지 않는다.
 * **토큰은 작업 공간에 가지 않는다**: 받는 것도 올리는 것도 이 프로세스(worker)가 한다.
 *
 * ## 세션은 맡긴 사람의 것이다(A-10)
 *
 * 이슈를 보는 사람에게 내려가는 것은 누가 맡겼고 어디까지 왔는지뿐이다. 세션 id 는 맡긴 사람에게만 간다.
 */
@Injectable()
export class DelegationService implements OnModuleInit {
  private readonly log = new Logger('delegation')

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    private readonly workspaces: WorkspaceClient,
    private readonly hub: BrokerHub,
    private readonly sessions: CodeSessionService,
    private readonly inbox: InboxService,
    private readonly sse: SseService,
  ) {}

  onModuleInit(): void {
    this.jobs.handle('delegation.prepare', ({ delegationId }) => this.prepare(delegationId))
    this.jobs.sweep('delegation', (ctx) => this.sweep(ctx))
    this.sessions.subscribe((event) => this.onSession(event))
  }

  /* ── 이슈 한 장의 자리 ────────────────────────────── */

  /** `GET /api/delegation` — 배포가 이 기능을 켰는가(A-18). 화면에 켜고 끄는 자리는 없다. */
  status(): { enabled: boolean } {
    return { enabled: this.workspaces.enabled() }
  }

  /** `GET /api/issues/:id/delegation` */
  async forIssue(issueId: string, userId: string, lead: boolean): Promise<IssueDelegation> {
    const issue = await this.prisma.issue.findUnique({
      where: { id: issueId }, select: { id: true, projectId: true, level: true, statusId: true, archived: true },
    })
    if (!issue) throw gone('이슈를 찾을 수 없습니다.')
    const enabled = this.workspaces.enabled()
    const [connections, last] = await Promise.all([
      enabled
        ? this.prisma.repoConnection.findMany({
            where: { projectId: issue.projectId, writeToken: { not: null } },
            orderBy: { createdAt: 'asc' },
            select: { id: true, provider: true, repo: true },
          })
        : [],
      this.prisma.delegation.findFirst({ where: { issueId }, orderBy: { createdAt: 'desc' }, include: { connection: true } }),
    ])
    const current = last ? await this.view(last, last.connection, userId) : null
    return {
      enabled,
      repos: connections.map((c) => ({ id: c.id, provider: c.provider as RepoProvider, repo: c.repo })),
      current,
      blocked: enabled ? await this.blocked(issue) : null,
      canStop: !!last && isLive(last.state) && (lead || last.ownerId === userId),
    }
  }

  /** 지금 맡길 수 없는 사유 — 없으면 `null`. 진행 중인 맡김은 사유가 아니다(화면이 그 줄을 보인다). */
  private async blocked(issue: { projectId: string; level: string; statusId: string | null; archived: boolean }): Promise<string | null> {
    if (issue.archived) return '보관한 이슈는 맡길 수 없습니다.'
    if (issue.level === 'epic') return '에픽은 맡길 수 없습니다. 에픽 아래의 이슈를 맡기세요.'
    // 끝난 이슈인가 — 상태 이름이 아니라 범주로 본다(A-13)
    const done = issue.statusId
      ? (await this.prisma.status.findUnique({ where: { id: issue.statusId }, select: { category: true } }))?.category === 'done'
      : false
    if (done) return '끝난 이슈는 맡길 수 없습니다.'
    const live = await this.prisma.delegation.count({ where: { projectId: issue.projectId, state: { in: [...DELEGATION_LIVE] } } })
    if (live >= MAX_LIVE_DELEGATIONS) return `이 프로젝트에서 함께 도는 맡김은 ${MAX_LIVE_DELEGATIONS}개까지입니다. 하나가 끝난 뒤에 맡기세요.`
    return null
  }

  /* ── 맡기기 ───────────────────────────────────────── */

  /** `POST /api/issues/:id/delegation` — 세션을 세우고 준비를 줄에 넣는다. 도는 것은 worker 다(A-2). */
  async start(issueId: string, userId: string, connectionId: string): Promise<DelegationView> {
    if (!this.workspaces.enabled()) throw invalid('이 서버에는 서버 작업 공간이 켜져 있지 않습니다.')
    const issue = await this.prisma.issue.findUnique({
      where: { id: issueId },
      select: { id: true, key: true, projectId: true, level: true, statusId: true, archived: true },
    })
    if (!issue) throw gone('이슈를 찾을 수 없습니다.')
    const blocked = await this.blocked(issue)
    if (blocked) throw invalid(blocked)

    const connection = await this.prisma.repoConnection.findFirst({ where: { id: connectionId, projectId: issue.projectId } })
    if (!connection) throw gone('저장소 연결을 찾을 수 없습니다.')
    if (!connection.writeToken) throw invalid('이 저장소에는 쓰기 토큰이 없습니다. 팀장, 관리자가 프로젝트 설정의 코드 저장소에서 넣습니다.')
    if (!connection.defaultBranch) throw invalid('이 저장소의 기본 브랜치를 아직 모릅니다. 프로젝트 설정에서 연결을 확인하세요.')

    const there = await this.prisma.delegation.findFirst({ where: { issueId, state: { in: [...DELEGATION_LIVE] } }, select: { id: true } })
    if (there) throw new ConflictException({ code: 'conflict', message: '이 이슈는 이미 AI에게 맡겨져 있습니다.' })

    const id = ulid()
    const branch = branchName(issue.key, id)
    const workspace = workspacePathOf(id)
    // 세션부터 세운다 — 맡김 줄이 가리킬 세션이 있어야 한다. 이슈에서 연 세션과 같은 길이고, 작업 폴더만 서버 작업 공간이다.
    const session = await this.sessions.create(userId, { issueId, workspace })

    let row: Row
    try {
      row = await this.prisma.$transaction(async (tx) => {
        const made = await tx.delegation.create({
          data: {
            id, projectId: issue.projectId, issueId, connectionId, ownerId: userId, sessionId: session.id,
            state: 'preparing', branch, baseBranch: connection.defaultBranch!, workspace,
          },
        })
        await this.audit.record({
          action: 'delegation.started', actorKind: 'human', actorId: userId,
          targetKind: 'issue', targetId: issueId,
          detail: { provider: connection.provider, repo: connection.repo, branch, sessionId: session.id, delegationId: id },
        }, tx)
        await this.jobs.send('delegation.prepare', { delegationId: id }, { key: id, tx })
        return made
      })
    } catch (e) {
      // 맡김이 서지 못했다(같은 순간에 누가 먼저 맡겼다 · 줄에 넣지 못했다) — 세운 세션을 남겨 두지 않는다.
      await this.prisma.workSession.update({ where: { id: session.id }, data: { closedAt: new Date() } }).catch(() => undefined)
      if (isUniqueViolation(e)) throw new ConflictException({ code: 'conflict', message: '이 이슈는 이미 AI에게 맡겨져 있습니다.' })
      throw e
    }
    await this.sse.broadcast('issue', { id: issueId })
    return this.view(row, connection, userId)
  }

  /* ── 준비 (worker) ────────────────────────────────── */

  /** 소스를 받아 작업 공간을 세우고 첫 턴을 연다. 실패는 던지지 않고 맡김 줄에 사유로 남긴다. */
  private async prepare(id: string): Promise<void> {
    const row = await this.prisma.delegation.findUnique({ where: { id }, include: { connection: true } })
    if (!row || row.state !== 'preparing' || !row.sessionId) return
    const conn = row.connection
    try {
      const token = openSecret(REPO_TOKEN_BOX, conn.token)
      if (token === null) throw new RepoHostError('저장된 읽기 토큰을 읽지 못했습니다. 프로젝트 설정에서 토큰을 다시 넣으세요.')
      const config = loadConfig()
      const host = hostFor(conn.provider)
      const headers = host.headers(token)
      // 받는 길에서는 읽기만 한다 — `send` 는 불리지 않는다(읽기 토큰으로는 어차피 못 쓴다).
      const http = hostWriteHttp(conn.baseUrl, headers, config.REPO_TIMEOUT_MS, guardedGet, guardedSend)
      const source = await writeHostFor(conn.provider).source(http, conn.repo, row.baseBranch)

      const download = await guardedDownload(`${conn.baseUrl.replace(/\/+$/, '')}${source.archivePath}`, headers, config.REPO_TIMEOUT_MS)
      if (download.status < 200 || download.status >= 300) {
        download.stream.resume()
        throw new RepoHostError(`저장소가 소스를 내주지 않았습니다(${download.status}): 읽기 토큰의 권한을 확인하세요.`, download.status)
      }
      const made = await this.workspaces.create(row.id, download.stream, row.baseBranch)
      if (made.files === 0) throw new WorkspaceError('받은 소스에 파일이 없습니다.')

      // 그사이 사람이 그만뒀으면 세운 것을 치우고 끝낸다.
      const moved = await this.prisma.delegation.updateMany({
        where: { id, state: 'preparing' }, data: { state: 'working', baseSha: source.sha, note: null },
      })
      if (moved.count === 0) {
        await this.dropWorkspace(row)
        return
      }
      const issue = await this.prisma.issue.findUnique({
        where: { id: row.issueId }, select: { key: true, title: true, descript: true, dod: true },
      })
      if (!issue) throw new Error('이슈가 지워졌습니다.')
      await this.sessions.createTurn(row.sessionId, row.ownerId, firstPrompt({
        key: issue.key, title: issue.title, description: issue.descript, dod: openDod(issue.dod),
      }, row.branch, row.baseBranch))
      await this.sse.broadcast('issue', { id: row.issueId })
    } catch (e) {
      await this.fail(row, `작업 공간을 준비하지 못했습니다. ${reasonOf(e)}`)
      await this.dropWorkspace(row)
    }
  }

  /* ── 턴이 돌고 끝날 때 (worker) ───────────────────── */

  private async onSession(event: SessionEvent): Promise<void> {
    const row = await this.prisma.delegation.findFirst({
      where: { sessionId: event.sessionId }, orderBy: { createdAt: 'desc' }, include: { connection: true },
    })
    if (!row) return
    if (event.kind === 'closed') {
      // 세션을 닫으면 작업 공간도 지운다 — 올린 것은 가지에 남아 있다.
      if (isLive(row.state)) await this.prisma.delegation.updateMany({ where: { id: row.id, state: { in: [...DELEGATION_LIVE] } }, data: { state: 'stopped' } })
      await this.dropWorkspace(row)
      await this.sse.broadcast('issue', { id: row.issueId })
      return
    }
    if (row.state === 'stopped' || row.workspaceGoneAt) return
    if (event.kind === 'turn_start') {
      // 맡긴 사람이 세션에서 말을 이었다 — 다시 «작업 중» 이다.
      if (row.state !== 'working' && row.state !== 'preparing') {
        await this.prisma.delegation.update({ where: { id: row.id }, data: { state: 'working', note: null } })
        await this.sse.broadcast('issue', { id: row.issueId })
      }
      return
    }
    await this.publish(row, row.connection, event.turnId)
  }

  /**
   * 턴이 끝났다 — 바뀐 것을 가지에 올리고, 처음이면 PR 을 연다.
   *
   * **끝까지 간 턴의 것만 올린다.** 멈춘 턴 · 실패한 턴이 남긴 반쯤 고친 코드를 팀의 저장소에 올리지 않는다
   * (이슈에 반영할 때와 같은 기준이다 — `settleShared`). 그 파일은 작업 공간에 남아 다음 턴이 이어 간다.
   */
  private async publish(row: Row, conn: ConnectionRow, turnId: string): Promise<void> {
    const turn = await this.prisma.sessionTurn.findUnique({ where: { id: turnId }, select: { state: true } })
    if (!turn) return
    if (turn.state === 'cancelled') {
      await this.settle(row, 'failed', '턴을 멈췄습니다. 바뀐 것은 올리지 않았습니다. 세션에서 이어서 하면 다시 올립니다.')
      return
    }
    if (turn.state !== 'done') {
      await this.settle(row, 'failed', '턴이 끝까지 가지 못했습니다. 바뀐 것은 올리지 않았습니다. 세션을 열어 사유를 확인하세요.')
      return
    }

    try {
      const workspaceId = workspaceIdOf(row.workspace)
      if (!workspaceId) throw new Error('작업 공간의 경로가 올바르지 않습니다.')
      const changes = await this.workspaces.changes(workspaceId)
      if (changes.refused) {
        await this.settle(row, 'failed', changes.refused)
        return
      }
      if (changes.files.length === 0) {
        // 이미 올린 것이 있으면 그 PR 이 그대로다 — «바뀐 것 없음» 은 한 번도 올린 적 없을 때만이다.
        await this.settle(row, row.headSha ? 'published' : 'empty', skippedNote(changes.skipped))
        return
      }

      // 쓰기 전에 가지를 다시 본다 — 이 한 줄이 «기본 브랜치에 쓰지 않는다» 를 지킨다.
      if (!writableBranch(row.branch, row.baseBranch)) throw new Error('맡김의 브랜치 이름이 올바르지 않습니다.')
      const parentSha = row.headSha ?? row.baseSha
      if (!parentSha) throw new Error('브랜치가 갈라져 나올 자리를 모릅니다.')
      const writeToken = conn.writeToken ? openSecret(REPO_WRITE_TOKEN_BOX, conn.writeToken) : null
      if (!writeToken) throw new RepoHostError('이 저장소의 쓰기 토큰이 없거나 읽지 못했습니다. 프로젝트 설정에서 다시 넣으세요.')

      const issue = await this.prisma.issue.findUnique({ where: { id: row.issueId }, select: { key: true, title: true } })
      if (!issue) throw new Error('이슈가 지워졌습니다.')
      const config = loadConfig()
      const http = hostWriteHttp(conn.baseUrl, hostFor(conn.provider).headers(writeToken), config.REPO_TIMEOUT_MS, guardedGet, guardedSend)
      const writer = writeHostFor(conn.provider)
      const nth = row.pushCount + 1

      // 호스트에 쓰기 **전에** 적는다(A-7) — 적지 못하면 올리지 않는다. 파일 내용은 싣지 않는다.
      await this.audit.record({
        action: 'delegation.pushed', actorKind: 'ai', actorId: row.ownerId,
        targetKind: 'issue', targetId: row.issueId,
        detail: { via: 'delegation', delegationId: row.id, provider: conn.provider, repo: conn.repo, branch: row.branch, files: changes.files.length },
      })
      const pushed = await writer.commit(http, conn.repo, {
        branch: row.branch, parentSha, create: row.headSha === null,
        message: commitMessage(issue, nth), files: toHostFiles(changes.files),
      })
      await this.prisma.delegation.update({ where: { id: row.id }, data: { headSha: pushed.sha, pushCount: nth } })
      // 올린 것을 작업 공간에도 적는다 — 다음에는 그 뒤에 바뀐 것만 나온다. 못 적어도 올린 것은 올린 것이다.
      await this.workspaces.commit(workspaceId, `${row.branch} ${pushed.sha}`).catch((e) => {
        this.log.warn({ err: reasonOf(e), delegationId: row.id }, '올린 것을 작업 공간에 적지 못했습니다 — 다음 올리기에 같은 파일이 다시 실립니다')
      })

      let change = row.prNumber !== null && row.prUrl ? { number: row.prNumber, url: row.prUrl } : null
      if (!change) {
        const owner = await this.prisma.user.findUnique({ where: { id: row.ownerId }, select: { name: true } })
        await this.audit.record({
          action: 'delegation.opened', actorKind: 'ai', actorId: row.ownerId,
          targetKind: 'issue', targetId: row.issueId,
          detail: { via: 'delegation', delegationId: row.id, provider: conn.provider, repo: conn.repo, branch: row.branch, base: row.baseBranch },
        })
        change = await writer.open(http, conn.repo, {
          branch: row.branch, base: row.baseBranch, title: changeTitle(issue),
          body: changeBody({
            issueKey: issue.key, by: owner?.name ?? '팀원', issueUrl: issueUrl(config.APP_URL, issue.key),
            skipped: changes.skipped.map((s) => s.path),
          }),
        })
      }
      await this.prisma.delegation.update({
        where: { id: row.id },
        data: { state: 'published', prNumber: change.number, prUrl: change.url, note: skippedNote(changes.skipped) },
      })
      await this.sse.broadcast('issue', { id: row.issueId })
      await this.inbox.create({
        userId: row.ownerId, kind: 'change',
        title: `맡긴 이슈 ${issue.key} 의 변경이 올라왔습니다 (${changeLabel(conn.provider as RepoProvider, String(change.number))})`,
        deepLink: `#/issue?key=${issue.key}`,
        refKind: 'issue', refId: row.issueId,
      }).catch(() => undefined)
      // 기다리지 않고 한 번 끌어온다 — 방금 연 PR 이 이슈의 «개발» 절에 붙는다(웹훅이 닿지 않는 망에서도).
      this.jobs.post('repo.sync', { connectionId: conn.id }, { key: conn.id })
    } catch (e) {
      await this.fail(row, `바뀐 것을 올리지 못했습니다. ${reasonOf(e)}`)
    }
  }

  /* ── 그만두기 ─────────────────────────────────────── */

  /** `POST /api/issues/:id/delegation/stop` — 도는 턴을 멈추고 작업 공간을 지운다. 올라간 가지와 PR 은 그대로 둔다. */
  async stop(issueId: string, userId: string, lead: boolean): Promise<IssueDelegation> {
    const row = await this.prisma.delegation.findFirst({ where: { issueId }, orderBy: { createdAt: 'desc' } })
    if (!row || !isLive(row.state)) throw invalid('지금 도는 맡김이 없습니다.')
    if (!lead && row.ownerId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '맡긴 사람이나 팀장, 관리자가 그만둘 수 있습니다.' })
    }

    const moved = await this.prisma.$transaction(async (tx) => {
      const done = await tx.delegation.updateMany({ where: { id: row.id, state: { in: [...DELEGATION_LIVE] } }, data: { state: 'stopped', note: null } })
      if (done.count > 0) {
        await this.audit.record({
          action: 'delegation.stopped', actorKind: 'human', actorId: userId,
          targetKind: 'issue', targetId: issueId, detail: { delegationId: row.id, branch: row.branch },
        }, tx)
      }
      return done.count
    })
    if (moved > 0) {
      // 도는 턴을 멈춘다 — 세션 주인의 이름으로(팀장이 눌렀어도 세션은 주인의 것이다). 그사이 끝났으면 그대로 둔다.
      if (row.sessionId) {
        const running = await this.prisma.sessionTurn.findFirst({ where: { sessionId: row.sessionId, state: 'running' }, select: { id: true } })
        if (running) await this.sessions.cancelTurn(row.sessionId, running.id, row.ownerId).catch(() => undefined)
      }
      await this.dropWorkspace(row)
      await this.sse.broadcast('issue', { id: issueId })
    }
    return this.forIssue(issueId, userId, lead)
  }

  /* ── 복구 · 정리 (worker · 1분마다) ───────────────── */

  private async sweep(ctx: SweepContext): Promise<void> {
    const now = ctx.now.getTime()
    const live = await this.prisma.delegation.findMany({ where: { state: { in: [...DELEGATION_LIVE] } } })
    for (const row of live) {
      const quiet = now - row.updatedAt.getTime()
      if (row.state === 'preparing' && quiet > PREPARE_STALE_MS) {
        await this.fail(row, '작업 공간을 준비하지 못했습니다. 서버가 다시 시작되었을 수 있습니다. 다시 맡기세요.')
        await this.dropWorkspace(row)
      } else if (row.state === 'working' && quiet > WORKING_STALE_MS && row.sessionId) {
        // 턴이 끝났는데 올리기가 돌지 못했다(worker 가 그 사이에 죽었다) — 영영 «작업 중» 으로 남기지 않는다.
        const running = await this.prisma.sessionTurn.count({ where: { sessionId: row.sessionId, state: 'running' } })
        if (running === 0) await this.fail(row, '작업이 끝까지 가지 못했습니다. 세션을 열어 이어서 하면 다시 올립니다.')
      }
    }

    // 조용한 작업 공간을 지운다 — 닫힌 세션 · 그만둔 맡김 · 오래 조용한 것.
    const ttl = loadConfig().WORKSPACE_TTL_HOURS * 3_600_000
    const kept = await this.prisma.delegation.findMany({ where: { workspaceGoneAt: null, state: { notIn: [...DELEGATION_LIVE] } } })
    for (const row of kept) {
      const closed = row.sessionId
        ? (await this.prisma.workSession.findUnique({ where: { id: row.sessionId }, select: { closedAt: true } }))?.closedAt != null
        : true
      if (closed || row.state === 'stopped' || now - row.updatedAt.getTime() > ttl) await this.dropWorkspace(row)
    }

    await this.dropOrphans(now).catch((e) => {
      this.log.warn({ err: reasonOf(e) }, '주인 없는 작업 공간을 살피지 못했습니다 — 다음 순회에서 다시 합니다')
    })
  }

  /**
   * **주인(맡김) 없는 작업 공간을 지운다.** 저장소 연결을 해제하면 그 연결의 맡김이 함께 지워지는데, 그때 작업 공간의 폴더는
   * 남는다 — 가리키는 줄이 없으니 아무도 지우지 않는다. 작업 공간 컨테이너에 있는 것을 물어 줄이 없는 것을 지운다.
   * 방금 세운 것(줄을 쓰기 직전일 수 있다)은 건드리지 않는다 — id 가 만든 때를 말해 준다(ULID).
   */
  private async dropOrphans(now: number): Promise<void> {
    if (!this.workspaces.enabled()) return
    const ids = await this.workspaces.list()
    if (ids.length === 0) return
    const known = new Set((await this.prisma.delegation.findMany({ where: { id: { in: ids }, workspaceGoneAt: null }, select: { id: true } })).map((r) => r.id))
    for (const id of ids) {
      if (known.has(id)) continue
      const madeAt = ulidTime(id)
      if (madeAt === null || now - madeAt < ORPHAN_GRACE_MS) continue
      await this.workspaces.remove(id)
      this.hub.forgetWorkspace(workspacePathOf(id))
    }
  }

  /* ── 도우미 ───────────────────────────────────────── */

  private async settle(row: Row, state: DelegationState, note: string | null): Promise<void> {
    await this.prisma.delegation.update({ where: { id: row.id }, data: { state, note } })
    await this.sse.broadcast('issue', { id: row.issueId })
  }

  /** 실패로 닫고 맡긴 사람에게 한 줄 알린다 — 앞에 없는 사람이 «안 됐다» 를 알 길이 이것뿐이다. */
  private async fail(row: Row, note: string): Promise<void> {
    const moved = await this.prisma.delegation.updateMany({ where: { id: row.id, state: { not: 'stopped' } }, data: { state: 'failed', note } })
    if (moved.count === 0) return
    await this.sse.broadcast('issue', { id: row.issueId })
    const issue = await this.prisma.issue.findUnique({ where: { id: row.issueId }, select: { key: true } })
    if (!issue) return
    await this.inbox.create({
      userId: row.ownerId, kind: 'change',
      title: `맡긴 이슈 ${issue.key} 가 끝나지 못했습니다`,
      notice: note,
      deepLink: `#/issue?key=${issue.key}`,
      refKind: 'issue', refId: row.issueId,
    }).catch(() => undefined)
  }

  /** 작업 공간을 지우고 그 사실을 적는다. 못 지웠으면 적지 않는다 — 다음 순회가 다시 해 본다. */
  private async dropWorkspace(row: { id: string; workspace: string; workspaceGoneAt: Date | null }): Promise<void> {
    if (row.workspaceGoneAt) return
    const workspaceId = workspaceIdOf(row.workspace)
    try {
      if (workspaceId && this.workspaces.enabled()) await this.workspaces.remove(workspaceId)
    } catch (e) {
      this.log.warn({ err: reasonOf(e), delegationId: row.id }, '작업 공간을 지우지 못했습니다 — 다음 순회에서 다시 합니다')
      return
    }
    await this.prisma.delegation.update({ where: { id: row.id }, data: { workspaceGoneAt: new Date() } })
    this.hub.forgetWorkspace(row.workspace)
  }

  private async view(row: Row, conn: { provider: string; repo: string }, viewerId: string): Promise<DelegationView> {
    const owner = await this.prisma.user.findUnique({ where: { id: row.ownerId }, select: { name: true } })
    return {
      id: row.id,
      state: row.state as DelegationState,
      provider: conn.provider as RepoProvider,
      repo: conn.repo,
      branch: row.branch,
      change: row.prNumber !== null && row.prUrl ? { number: row.prNumber, url: row.prUrl } : null,
      note: row.note,
      by: { id: row.ownerId, name: owner?.name ?? '' },
      // 세션은 맡긴 사람만 연다(A-10) — 남에게는 id 도 내려가지 않는다. 작업 공간을 지운 뒤에는 이어 갈 수 없다.
      sessionId: viewerId === row.ownerId ? row.sessionId : null,
      startedAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }
  }
}

interface ConnectionRow {
  id: string
  provider: string
  baseUrl: string
  repo: string
  token: string
  writeToken: string | null
}

function isLive(state: string): boolean {
  return (DELEGATION_LIVE as readonly string[]).includes(state)
}

/** 켜지지 않은 완료 조건의 글만. */
function openDod(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((d): d is { text: string; checked?: boolean } => !!d && typeof d === 'object' && typeof (d as { text?: unknown }).text === 'string')
    .filter((d) => d.checked !== true)
    .map((d) => d.text)
}

/** 사람이 읽을 사유 — 호스트 · 작업 공간이 말한 문장은 그대로, 그 밖은 오류의 글. */
function reasonOf(e: unknown): string {
  if (e instanceof RepoHostError || e instanceof WorkspaceError) return e.message
  return e instanceof Error ? e.message : String(e)
}

/** ULID 가 만들어진 때(ms). ULID 가 아니면 `null`. */
function ulidTime(id: string): number | null {
  if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) return null
  const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
  let ms = 0
  for (const ch of id.slice(0, 10)) ms = ms * 32 + ALPHABET.indexOf(ch)
  return ms
}

function isUniqueViolation(e: unknown): boolean {
  return (e as { code?: string })?.code === 'P2002'
}

function gone(message: string): NotFoundException {
  return new NotFoundException({ code: 'target_gone', message })
}

function invalid(message: string): UnprocessableEntityException {
  return new UnprocessableEntityException({ code: 'validation_failed', message })
}
