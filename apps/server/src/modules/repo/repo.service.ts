import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { randomBytes } from 'node:crypto'
import { ulid } from 'ulid'
import {
  REPO_DEFAULT_BASE_URL, RepoMove,
  type CodeRefView, type IssueCodeRefs, type RepoConnectionCreated, type RepoConnectionInput,
  type RepoConnectionPatch, type RepoConnectionView, type RepoProbeResult, type RepoProvider,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { loadConfig } from '../../config.js'
import { openSecret, sealSecret } from '../../secret-box.js'
import { AuditService } from '../safety/audit.service.js'
import { JobsService } from '../jobs/jobs.service.js'
import { hostFor, writeHostFor } from './hosts.js'
import { guardedGet, repoEgressProblem } from './egress-get.js'
import { guardedSend } from './egress-send.js'
import { hostHttp, hostWriteHttp, RepoHostError } from './http.js'
import { changeLabel } from './moves.js'
import { reviewView } from './repo-review.service.js'

/** 봉투의 용도 — 용도마다 열쇠가 다르다(`secret-box.ts`). 토큰 봉투를 웹훅 비밀 값 칸에 밀어 넣지 못한다. */
export const REPO_TOKEN_BOX = 'repo-token/v1'
export const REPO_HOOK_BOX = 'repo-hook-secret/v1'
/** 쓰기 토큰의 봉투 — 읽기 토큰과 열쇠가 다르다. 「AI에게 맡기기」 만 연다(T-20). */
export const REPO_WRITE_TOKEN_BOX = 'repo-write-token/v1'

/** «맞추는 중» 이 이보다 오래면 죽은 것으로 본다 — 워커가 죽어도 화면이 영영 «맞추는 중» 으로 남지 않게. */
export const SYNC_STALE_MS = 15 * 60_000

/** 저장소 연결 한 줄(DB). */
export interface RepoRow {
  id: string
  projectId: string
  provider: string
  baseUrl: string
  repo: string
  defaultBranch: string | null
  headSha: string | null
  token: string
  writeToken: string | null
  hookId: string
  hookSecret: string
  hookSeenAt: Date | null
  onOpen: unknown
  onMerge: unknown
  syncing: boolean
  triedAt: Date | null
  syncedAt: Date | null
  cursor: Date | null
  lastError: string | null
  createdBy: string
  createdAt: Date
}

/**
 * 코드 저장소 **연결** — 만들고 · 고치고 · 지우고 · 닿는지 본다(R-134 · R-137). 이슈에 붙은 것을 읽고 떼는 것도 여기다(R-135).
 *
 * 끌어오고 붙이고 옮기는 것은 `RepoSyncService` 다. 여기서 호스트를 부르는 것은 **연결 확인 한 번**뿐이다 —
 * 사람이 그 답을 기다린다(api 에 남는 동기 호출 — `entry/api.ts` 머리).
 *
 * 토큰과 웹훅 비밀 값은 봉투로만 저장하고, **화면에 내려가는 모양(`view`)에는 없다.** 비밀 값만 만든 직후와
 * 새로 받은 직후에 한 번 내려간다 — 사람이 호스트의 웹훅 설정에 붙여 넣어야 하기 때문이다.
 */
@Injectable()
export class RepoService {
  constructor(
    private readonly prisma: PrismaService,
    /** 연결·해제·토큰 바꾸기는 그 쓰기와 같은 트랜잭션에 기록한다(A-7). 토큰·비밀 값은 적지 않는다. */
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
  ) {}

  /* ── 보기 ─────────────────────────────────────────── */

  /** `GET /api/projects/:projectId/repos` */
  async list(projectId: string): Promise<RepoConnectionView[]> {
    const pid = await this.projectOf(projectId)
    const rows = await this.prisma.repoConnection.findMany({ where: { projectId: pid }, orderBy: { createdAt: 'asc' } })
    return rows.map((r) => view(r))
  }

  /* ── 연결 · 고치기 · 해제 ─────────────────────────── */

  /** `POST /api/projects/:projectId/repos` — **닿는지 확인한 뒤에만** 연결한다. */
  async create(projectId: string, userId: string, input: RepoConnectionInput): Promise<RepoConnectionCreated> {
    const pid = await this.projectOf(projectId)
    const baseUrl = normalizeBase(input.baseUrl ?? REPO_DEFAULT_BASE_URL[input.provider])
    await this.assertMoves(pid, [input.onOpen, input.onMerge])

    const there = await this.prisma.repoConnection.findFirst({
      where: { projectId: pid, provider: input.provider, baseUrl, repo: { equals: input.repo, mode: 'insensitive' } },
      select: { id: true },
    })
    if (there) throw invalid('이미 연결된 저장소입니다.')

    // 못 닿는 저장소를 연결해 두면 「연결했는데 아무것도 안 붙는다」가 된다 — 사유는 지금 말한다.
    const found = await this.reach(input.provider, baseUrl, input.repo, input.token)

    const hookSecret = newSecret()
    const row = await this.prisma.$transaction(async (tx) => {
      const made = await tx.repoConnection.create({
        data: {
          id: ulid(),
          projectId: pid,
          provider: input.provider,
          baseUrl,
          // 호스트가 말한 이름으로 적는다 — 사람이 대소문자를 다르게 쳐도 한 저장소다
          repo: found.repo,
          defaultBranch: found.defaultBranch,
          token: sealSecret(REPO_TOKEN_BOX, input.token),
          hookId: randomBytes(18).toString('base64url'),
          hookSecret: sealSecret(REPO_HOOK_BOX, hookSecret),
          onOpen: input.onOpen,
          onMerge: input.onMerge,
          createdBy: userId,
        },
      })
      await this.audit.record({
        action: 'repo.connected', actorKind: 'human', actorId: userId,
        targetKind: 'repo', targetId: made.id, detail: auditDetail(made),
      }, tx)
      return made
    })

    // 연결하자마자 한 번 끌어온다 — 넣지 못해도 연결은 됐고, 주기 동기화가 곧 집는다.
    await this.requestSync(row.id).catch(() => undefined)
    const fresh = await this.prisma.repoConnection.findUnique({ where: { id: row.id } })
    return { ...view(fresh ?? row), hookSecret }
  }

  /** `PATCH /api/repos/:id` — 토큰 · 옮길 상태. 새 토큰은 닿는지 확인한 뒤에만 바꾼다. */
  async update(id: string, userId: string, patch: RepoConnectionPatch): Promise<RepoConnectionView> {
    const row = await this.own(id)
    await this.assertMoves(row.projectId, [patch.onOpen, patch.onMerge])
    const found = patch.token !== undefined ? await this.reach(row.provider as RepoProvider, row.baseUrl, row.repo, patch.token) : null
    // 쓰기 토큰도 닿는지 본 뒤에만 넣는다 — 못 올리는 토큰을 넣어 두면 맡긴 일이 끝에서야 실패한다.
    if (typeof patch.writeToken === 'string') await this.reachForWrite(row.provider as RepoProvider, row.baseUrl, row.repo, patch.writeToken)

    const changed = [
      ...(patch.token !== undefined ? ['token'] : []),
      ...(patch.writeToken !== undefined ? [patch.writeToken === null ? 'writeTokenRemoved' : 'writeToken'] : []),
      ...(patch.onOpen !== undefined ? ['onOpen'] : []),
      ...(patch.onMerge !== undefined ? ['onMerge'] : []),
    ]
    const next = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.repoConnection.update({
        where: { id },
        data: {
          ...(patch.token !== undefined ? { token: sealSecret(REPO_TOKEN_BOX, patch.token), lastError: null } : {}),
          ...(patch.writeToken !== undefined
            ? { writeToken: patch.writeToken === null ? null : sealSecret(REPO_WRITE_TOKEN_BOX, patch.writeToken) }
            : {}),
          ...(found ? { defaultBranch: found.defaultBranch } : {}),
          ...(patch.onOpen !== undefined ? { onOpen: patch.onOpen } : {}),
          ...(patch.onMerge !== undefined ? { onMerge: patch.onMerge } : {}),
        },
      })
      await this.audit.record({
        action: 'repo.updated', actorKind: 'human', actorId: userId,
        targetKind: 'repo', targetId: id, detail: { ...auditDetail(updated), changed },
      }, tx)
      return updated
    })
    return view(next)
  }

  /** `POST /api/repos/:id/hook-secret` — 웹훅 비밀 값을 새로 만든다. 옛 값으로 서명한 사건은 그 순간부터 거절된다. */
  async rotateHookSecret(id: string, userId: string): Promise<RepoConnectionCreated> {
    await this.own(id)
    const hookSecret = newSecret()
    const next = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.repoConnection.update({ where: { id }, data: { hookSecret: sealSecret(REPO_HOOK_BOX, hookSecret) } })
      await this.audit.record({
        action: 'repo.updated', actorKind: 'human', actorId: userId,
        targetKind: 'repo', targetId: id, detail: { ...auditDetail(updated), changed: ['hookSecret'] },
      }, tx)
      return updated
    })
    return { ...view(next), hookSecret }
  }

  /** `DELETE /api/repos/:id` — 여기서 붙은 브랜치·커밋·PR 도 함께 지워진다(연결이 사라지면 그 줄의 출처가 없다). */
  async remove(id: string, userId: string): Promise<{ id: string }> {
    const row = await this.own(id)
    await this.prisma.$transaction(async (tx) => {
      await tx.repoConnection.delete({ where: { id } })
      await this.audit.record({
        action: 'repo.disconnected', actorKind: 'human', actorId: userId,
        targetKind: 'repo', targetId: id, detail: auditDetail(row),
      }, tx)
    })
    return { id }
  }

  /* ── 확인 · 맞추기 ────────────────────────────────── */

  /** `POST /api/repos/:id/probe` — 못 닿은 것은 오류가 아니라 **답**이다(사유를 그 줄 아래에 보인다). */
  async probe(id: string): Promise<RepoProbeResult> {
    const row = await this.own(id)
    const token = openSecret(REPO_TOKEN_BOX, row.token)
    if (token === null) return { ok: false, error: TOKEN_UNREADABLE }
    try {
      const host = hostFor(row.provider)
      const found = await host.probe(hostHttp(row.baseUrl, host.headers(token), loadConfig().REPO_TIMEOUT_MS, guardedGet), row.repo)
      if (found.defaultBranch !== row.defaultBranch) {
        await this.prisma.repoConnection.update({ where: { id }, data: { defaultBranch: found.defaultBranch } })
      }
      return { ok: true, repo: found.repo, defaultBranch: found.defaultBranch }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }

  /**
   * `POST /api/repos/:id/sync` — **지금 맞추기.** 잡 큐에 넣고 돌아온다(끌어오는 것은 worker — A-2).
   * 화면은 목록의 `syncState` 로 «맞추는 중» 을, `syncedAt` 으로 끝난 것을 안다.
   */
  async sync(id: string): Promise<RepoConnectionView> {
    await this.own(id)
    await this.requestSync(id)
    return view(await this.own(id))
  }

  /** 끌어오기를 줄에 세운다. 이미 서 있으면(같은 키) 넣지 않는다 — 그 차례가 곧 돈다. */
  private async requestSync(id: string): Promise<void> {
    await this.prisma.repoConnection.update({ where: { id }, data: { syncing: true, triedAt: new Date() } })
    try {
      await this.jobs.send('repo.sync', { connectionId: id }, { key: id })
    } catch (e) {
      await this.prisma.repoConnection.update({ where: { id }, data: { syncing: false } }).catch(() => undefined)
      throw e
    }
  }

  /* ── 이슈에 붙은 것 ───────────────────────────────── */

  /** `GET /api/issues/:id/code-refs` — «개발» 절. PR 이 먼저(열린 것부터), 그다음 브랜치, 커밋. */
  async issueRefs(issueId: string): Promise<IssueCodeRefs> {
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId }, select: { id: true, projectId: true } })
    if (!issue) throw new NotFoundException({ code: 'target_gone', message: '이슈를 찾을 수 없습니다.' })
    const [connections, links, reviews] = await Promise.all([
      this.prisma.repoConnection.count({ where: { projectId: issue.projectId } }),
      this.prisma.codeRefLink.findMany({
        where: { issueId, dismissed: false },
        include: { ref: { include: { connection: { select: { provider: true } } } } },
        take: 300,
      }),
      // 팀 문서에 비춰 본 결과 — (PR, 이 이슈) 마다 마지막 것 하나
      this.prisma.codeReview.findMany({ where: { issueId } }),
    ])
    const reviewOf = new Map(reviews.map((r) => [r.refId, r]))
    const refs: CodeRefView[] = links.map((l) => {
      const provider = l.ref.connection.provider as RepoProvider
      return {
        id: l.ref.id,
        kind: l.ref.kind as CodeRefView['kind'],
        provider,
        label: l.ref.kind === 'change' ? changeLabel(provider, l.ref.externalId)
          : l.ref.kind === 'commit' ? l.ref.externalId.slice(0, 7)
          : l.ref.externalId,
        title: l.ref.title,
        url: l.ref.url,
        state: (l.ref.state as CodeRefView['state']) ?? null,
        draft: l.ref.draft,
        checks: (l.ref.checks as CodeRefView['checks']) ?? null,
        branch: l.ref.branch,
        author: l.ref.author,
        at: l.ref.occurredAt.toISOString(),
        via: l.via as CodeRefView['via'],
        moveNote: l.moveNote,
        review: reviewOf.has(l.ref.id) ? reviewView(reviewOf.get(l.ref.id)!, l.ref.headSha) : null,
      }
    })
    return { connected: connections > 0, refs: refs.sort(refOrder) }
  }

  /**
   * `DELETE /api/issues/:id/code-refs/:refId` — «연결 끊기».
   *
   * 줄을 지우지 않고 **끊었다고 적어 둔다.** 지우면 다음 동기화가 같은 키를 보고 다시 붙인다 —
   * 사람이 「이건 이 이슈의 일이 아니다」라고 한 판단이 5분 뒤에 사라진다.
   */
  async unlink(issueId: string, refId: string, userId: string): Promise<{ id: string }> {
    const link = await this.prisma.codeRefLink.findUnique({
      where: { refId_issueId: { refId, issueId } },
      include: { ref: { include: { connection: { select: { provider: true, repo: true } } } } },
    })
    if (!link || link.dismissed) throw new NotFoundException({ code: 'target_gone', message: '붙어 있는 것을 찾을 수 없습니다.' })
    const provider = link.ref.connection.provider as RepoProvider
    await this.prisma.$transaction(async (tx) => {
      await tx.codeRefLink.update({ where: { refId_issueId: { refId, issueId } }, data: { dismissed: true, moveNote: null } })
      await this.audit.record({
        action: 'repo.ref_unlinked', actorKind: 'human', actorId: userId,
        targetKind: 'issue', targetId: issueId,
        detail: {
          provider, repo: link.ref.connection.repo, kind: link.ref.kind,
          ref: link.ref.kind === 'change' ? changeLabel(provider, link.ref.externalId) : link.ref.externalId,
        },
      }, tx)
    })
    return { id: refId }
  }

  /* ── 안쪽 ─────────────────────────────────────────── */

  private async projectOf(projectId: string): Promise<string> {
    const found = await this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true } })
    if (!found) throw new NotFoundException({ code: 'target_gone', message: '프로젝트를 찾을 수 없습니다.' })
    return found.id
  }

  private async own(id: string): Promise<RepoRow> {
    const row = await this.prisma.repoConnection.findUnique({ where: { id } })
    if (!row) throw new NotFoundException({ code: 'target_gone', message: '연결된 저장소를 찾을 수 없습니다.' })
    return row
  }

  /** 저장소에 닿는가 — 못 닿으면 호스트가 말한 사유로 422. */
  private async reach(provider: RepoProvider, baseUrl: string, repo: string, token: string) {
    let hostname: string
    try {
      hostname = new URL(baseUrl).hostname
    } catch {
      throw invalid('주소를 읽지 못했습니다.')
    }
    const blocked = repoEgressProblem(hostname)
    if (blocked) throw invalid(blocked)
    try {
      const host = hostFor(provider)
      return await host.probe(hostHttp(baseUrl, host.headers(token), loadConfig().REPO_TIMEOUT_MS, guardedGet), repo)
    } catch (e) {
      if (e instanceof RepoHostError) throw invalid(e.message)
      throw e
    }
  }

  /**
   * 쓰기 토큰이 이 저장소에 닿고, 호스트가 말해 주는 한 **가지를 올릴 수 있는지** 본다. 아무것도 쓰지 않는다 —
   * 저장소 정보를 한 번 읽을 뿐이다. 호스트가 권한을 말해 주지 않으면(범위를 좁힌 토큰) 그대로 받는다.
   */
  private async reachForWrite(provider: RepoProvider, baseUrl: string, repo: string, token: string): Promise<void> {
    try {
      const http = hostWriteHttp(baseUrl, hostFor(provider).headers(token), loadConfig().REPO_TIMEOUT_MS, guardedGet, guardedSend)
      const can = await writeHostFor(provider).canPush(http, repo)
      if (can === false) throw invalid('이 토큰으로는 이 저장소에 브랜치를 올릴 수 없습니다. 쓰기 권한이 있는 토큰을 넣으세요.')
    } catch (e) {
      if (e instanceof RepoHostError) throw invalid(e.message)
      throw e
    }
  }

  /** 고른 상태는 **이 프로젝트의 것**이어야 한다 — 남의 프로젝트 상태로 옮기면 어느 열에도 없는 카드가 된다. */
  private async assertMoves(projectId: string, moves: Array<RepoMove | undefined>): Promise<void> {
    const ids = moves.flatMap((m) => (m?.kind === 'status' ? [m.statusId] : []))
    if (ids.length === 0) return
    const found = await this.prisma.status.count({ where: { projectId, id: { in: ids } } })
    if (found !== new Set(ids).size) throw invalid('고른 상태가 이 프로젝트에 없습니다.')
  }
}

const TOKEN_UNREADABLE = `저장된 토큰을 읽지 못했습니다. '토큰 바꾸기'로 다시 넣어 주세요.`

function invalid(message: string): UnprocessableEntityException {
  return new UnprocessableEntityException({ code: 'validation_failed', message })
}

function newSecret(): string {
  return randomBytes(24).toString('base64url')
}

/** 끝의 `/` 를 뗀다 — `https://gitlab.사내/` 와 `https://gitlab.사내` 가 다른 연결이 되지 않게. */
function normalizeBase(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

/** DB 의 값이 계약에서 벗어났으면(옛 줄 · 손으로 고친 줄) 기본인 «자동» 으로 읽는다 — 화면을 깨뜨리지 않는다. */
export function moveOf(raw: unknown): RepoMove {
  const parsed = RepoMove.safeParse(raw)
  return parsed.success ? parsed.data : { kind: 'auto' }
}

/** 화면에 내려가는 모양 — **토큰도 비밀 값도 없다.** */
export function view(r: RepoRow): RepoConnectionView {
  const syncing = r.syncing && r.triedAt !== null && Date.now() - r.triedAt.getTime() < SYNC_STALE_MS
  return {
    id: r.id,
    provider: r.provider as RepoProvider,
    baseUrl: r.baseUrl,
    repo: r.repo,
    defaultBranch: r.defaultBranch,
    onOpen: moveOf(r.onOpen),
    onMerge: moveOf(r.onMerge),
    syncState: syncing ? 'syncing' : 'idle',
    syncedAt: r.syncedAt?.toISOString() ?? null,
    lastError: r.lastError,
    hookPath: `/api/hooks/repo/${r.hookId}`,
    hookSeenAt: r.hookSeenAt?.toISOString() ?? null,
    canWrite: r.writeToken !== null,
    createdAt: r.createdAt.toISOString(),
  }
}

/** 감사 기록에 싣는 것 — 어느 호스트의 어느 저장소인가. 토큰·비밀 값·웹훅 이름은 싣지 않는다. */
function auditDetail(r: { provider: string; baseUrl: string; repo: string }): Record<string, unknown> {
  return { provider: r.provider, baseUrl: r.baseUrl, repo: r.repo }
}

const KIND_ORDER: Record<string, number> = { change: 0, branch: 1, commit: 2 }
const STATE_ORDER: Record<string, number> = { open: 0, merged: 1, closed: 2 }

/** «개발» 절의 차례 — PR(열린 것 먼저) · 브랜치 · 커밋. 같은 종류 안에서는 최근 것부터. */
function refOrder(a: CodeRefView, b: CodeRefView): number {
  const kind = (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9)
  if (kind !== 0) return kind
  if (a.kind === 'change') {
    const state = (STATE_ORDER[a.state ?? 'closed'] ?? 9) - (STATE_ORDER[b.state ?? 'closed'] ?? 9)
    if (state !== 0) return state
  }
  return b.at.localeCompare(a.at)
}
