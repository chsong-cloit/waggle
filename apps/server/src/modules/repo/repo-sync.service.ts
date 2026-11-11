import { HttpException, Injectable, Logger, NotFoundException, UnauthorizedException, type OnModuleInit } from '@nestjs/common'
import { ulid } from 'ulid'
import type { RepoMove, RepoProvider } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { loadConfig } from '../../config.js'
import { openSecret } from '../../secret-box.js'
import { AuditService } from '../safety/audit.service.js'
import { JobsService, type SweepContext } from '../jobs/jobs.service.js'
import { SseService } from '../inbox/sse.service.js'
import { TransitionService } from '../work/transition.service.js'
import { DocStaleService } from '../knowledge/doc-stale.service.js'
import type { HostBatch, HostChange } from './host.js'
import { hostFor } from './hosts.js'
import { guardedGet } from './egress-get.js'
import { hostHttp } from './http.js'
import { commitTitle, issueKeysIn, keysOfChange, type KeySource } from './keys.js'
import { blockedNote, changeEvent, changeLabel, changeWord, NO_ROUTE, planMove, type ChangeEvent } from './moves.js'
import { moveOf, REPO_HOOK_BOX, REPO_TOKEN_BOX, SYNC_STALE_MS, type RepoRow } from './repo.service.js'

/** 끌어올 때 지난 차례와 겹쳐 보는 폭 — 호스트의 시계와 우리 시계가 어긋나도 사이에 낀 것을 놓치지 않게. */
const OVERLAP_MS = 2 * 60_000
/** 한 차례에 줄에 세우는 연결 수 — 팀 하나짜리 서버라 넉넉하다. */
const SWEEP_BATCH = 20

type Headers = Record<string, string | string[] | undefined>

/**
 * 저장소에서 온 것을 **이슈에 붙이고, PR 사건으로 이슈를 옮긴다**(R-135 · R-136).
 *
 * 들어오는 길이 둘이다.
 *  · **웹훅**(`receive`) — 호스트가 사건마다 바로 알린다. api 가 받는다.
 *  · **주기 동기화**(`sync`) — worker 가 간격마다 끌어온다. 웹훅이 서버에 닿지 못하는 망(사내 서버 ← github.com)과
 *    놓친 웹훅을 메우는 바닥이다.
 * 둘 다 어댑터가 같은 모양(`HostBatch`)으로 옮겨 주고, 그 뒤는 `ingest` 하나다 — 그래서 같은 PR 이 두 길로 와도
 * 줄은 하나이고(`connectionId + kind + externalId`), 이슈는 한 번만 옮겨진다(상태가 **바뀐 때만** 사건이다).
 *
 * ## 옮기기
 *
 * 쓰기는 전부 `work` 의 전이 서비스가 한다 — 전이 규칙(조건 · 검증 · 후처리) · 활동 이력 · 자동화 규칙 · 알림이
 * 사람이 옮길 때와 **같은 길**이다. 여기서 정하는 것은 «옮길 것인가 · 어디로» 뿐이고(`moves.ts`), 규칙이 막으면
 * 넘지 않고 사유를 그 줄에 남긴다(`moveNote`). 조건(누가 옮기나)은 **그 이슈의 담당자**로 본다 — PR 을 연 사람이
 * 대개 그 사람이다. 담당이 없으면 저장소를 연결한 사람으로 본다.
 *
 * 기록은 둘이다: 활동 이력에는 «코드 저장소 · PR #128» 이 옮긴 것으로, 감사 기록에는 `repo.issue_moved`
 * (행위자 `system`)로. 감사 기록은 전이 **전에** 적는다 — 쓰기가 `work` 의 트랜잭션이라 같이 묶지 못한다.
 */
@Injectable()
export class RepoSyncService implements OnModuleInit {
  private readonly log = new Logger('repo')

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    private readonly transitions: TransitionService,
    private readonly sse: SseService,
    /** 기본 브랜치에 들어온 변경을 팀 문서와 견준다 — 어느 문서가 그 파일을 말하는지는 문서 모듈이 안다(A-1). */
    private readonly staleDocs: DocStaleService,
  ) {}

  onModuleInit(): void {
    this.jobs.handle('repo.sync', ({ connectionId }) => this.sync(connectionId))
    this.jobs.sweep('repo.sync', (ctx) => this.schedule(ctx))
  }

  /* ── 주기 동기화 ──────────────────────────────────── */

  /**
   * 차례가 된 연결을 줄에 세운다 — worker 가 뜰 때와 1분마다(`JobsService` 의 복구 순회를 빌린다).
   *
   * 「마지막으로 **맞추려 한** 때」로 잰다(`triedAt`). 성공한 때로 재면 못 닿는 저장소를 1분마다 두드린다 —
   * 토큰이 만료된 연결 하나가 호스트의 호출 한도를 태운다.
   */
  private async schedule(ctx: SweepContext): Promise<void> {
    const every = loadConfig().REPO_SYNC_MINUTES * 60_000
    const due = new Date(ctx.now.getTime() - every)
    const stale = new Date(ctx.now.getTime() - SYNC_STALE_MS)
    const rows = await this.prisma.repoConnection.findMany({
      where: {
        OR: [
          { triedAt: null },
          // 도는 중이 아니고 차례가 됐다
          { syncing: false, triedAt: { lt: due } },
          // «맞추는 중» 인데 너무 오래됐다 — 그 차례를 돌리던 워커가 죽었다
          { syncing: true, triedAt: { lt: stale } },
        ],
      },
      orderBy: { triedAt: { sort: 'asc', nulls: 'first' } },
      take: SWEEP_BATCH,
      select: { id: true },
    })
    for (const row of rows) {
      await this.prisma.repoConnection.updateMany({ where: { id: row.id }, data: { syncing: true, triedAt: ctx.now } })
      this.jobs.post('repo.sync', { connectionId: row.id }, { key: row.id })
    }
  }

  /**
   * 연결 하나를 끌어온다(worker). **던지지 않는다** — 못 끌어온 사유는 연결 줄에 남고(`lastError`), 붙어 있던
   * 것은 그대로 둔다. 다음 차례는 순회가 다시 넣는다.
   */
  async sync(connectionId: string): Promise<void> {
    const row = await this.prisma.repoConnection.findUnique({ where: { id: connectionId } })
    if (!row) return
    const started = new Date()
    await this.prisma.repoConnection.updateMany({ where: { id: row.id }, data: { syncing: true, triedAt: started } })
    try {
      const token = openSecret(REPO_TOKEN_BOX, row.token)
      if (token === null) throw new Error('저장된 토큰을 읽지 못했습니다 — «토큰 바꾸기» 로 다시 넣어 주세요.')
      const host = hostFor(row.provider)
      const http = hostHttp(row.baseUrl, host.headers(token), loadConfig().REPO_TIMEOUT_MS, guardedGet)
      const since = row.cursor ? new Date(row.cursor.getTime() - OVERLAP_MS) : null
      const { batch, defaultBranch, head } = await host.pull(http, row.repo, { since, defaultBranch: row.defaultBranch, head: row.headSha })
      await this.ingest({ ...row, defaultBranch }, batch, 'sync')
      // 다음 차례는 **이번에 시작한 때** 뒤의 것을 본다 — 끌어오는 동안 바뀐 것을 놓치지 않는다
      await this.prisma.repoConnection.updateMany({
        where: { id: row.id },
        // 머리를 못 알아냈으면 지난 것을 지우지 않는다 — 다음 차례가 거기서부터 견준다
        data: { syncing: false, syncedAt: new Date(), cursor: started, lastError: null, defaultBranch, ...(head ? { headSha: head } : {}) },
      })
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e)
      this.log.warn(`저장소를 끌어오지 못했습니다(${row.provider} · ${row.repo}): ${reason}`)
      await this.prisma.repoConnection.updateMany({ where: { id: row.id }, data: { syncing: false, lastError: reason.slice(0, 500) } })
    }
  }

  /* ── 웹훅 ─────────────────────────────────────────── */

  /**
   * `POST /api/hooks/repo/:hookId` — 호스트가 부른다. **로그인이 없다** — 그 연결의 비밀 값으로 서명을 본다.
   *
   * 모르는 이름과 틀린 서명에 같은 답을 주지 않는 이유는 없다(이름은 추측할 수 없는 값이다) — 다만 둘 다
   * 아무것도 하지 않고 끝난다. 우리가 보지 않는 사건은 받았다고만 답한다(호스트가 실패로 세고 웹훅을 끄지 않게).
   */
  async receive(hookId: string, headers: Headers, raw: Buffer | undefined, body: unknown): Promise<{ ignored: boolean; linked: number }> {
    const row = await this.prisma.repoConnection.findUnique({ where: { hookId } })
    if (!row) throw new NotFoundException({ code: 'target_gone', message: '이 주소로 받는 웹훅이 없습니다.' })
    const secret = openSecret(REPO_HOOK_BOX, row.hookSecret)
    const host = hostFor(row.provider)
    // 원문 바이트가 없으면 서명을 볼 수 없다 — 통과시키지 않는다
    if (secret === null || !raw || !host.verify(headers, raw, secret)) {
      throw new UnauthorizedException({ code: 'forbidden', message: '웹훅의 서명이 맞지 않습니다 — 비밀 값을 확인하세요.' })
    }
    const batch = host.webhook(headers, body)
    await this.prisma.repoConnection.updateMany({ where: { id: row.id }, data: { hookSeenAt: new Date() } })
    if (!batch) return { ignored: true, linked: 0 }
    return { ignored: false, linked: await this.ingest(row, batch, 'webhook') }
  }

  /* ── 붙이기 ───────────────────────────────────────── */

  /**
   * 묶음 하나를 받아 이슈에 붙인다. 돌려주는 것은 새로 붙은 줄 수.
   *
   * **이슈 키가 적힌 것만 둔다.** 키 없는 PR·브랜치·커밋은 저장하지 않는다 — 이슈에 붙지 않는 것을 쌓아 두면
   * 저장소의 사본이 될 뿐이다. 이미 둔 PR 은 키가 사라져도 상태를 계속 맞춘다(붙어 있는 줄이 낡지 않게).
   */
  private async ingest(conn: RepoRow, batch: HostBatch, origin: 'webhook' | 'sync'): Promise<number> {
    const project = await this.prisma.project.findUnique({ where: { id: conn.projectId }, select: { key: true } })
    if (!project) return 0
    const provider = conn.provider as RepoProvider

    const changeKeys = batch.changes.map((c) => keysOfChange(c, project.key))
    const branchKeys = batch.branches.map((b) => issueKeysIn(b.name, project.key))
    const commitKeys = batch.commits.map((c) => issueKeysIn(c.message, project.key))
    const wanted = new Set<string>([
      ...changeKeys.flatMap((m) => [...m.keys()]), ...branchKeys.flat(), ...commitKeys.flat(),
    ])
    const issues = wanted.size > 0
      ? await this.prisma.issue.findMany({
          where: { projectId: conn.projectId, archived: false, key: { in: [...wanted] } },
          select: { id: true, key: true },
        })
      : []
    const issueId = new Map(issues.map((i) => [i.key, i.id]))

    let linked = 0
    const touched = new Set<string>()
    const moved = new Set<string>()

    for (const [i, change] of batch.changes.entries()) {
      const targets = [...changeKeys[i]!].flatMap(([key, via]) => {
        const id = issueId.get(key)
        return id ? [{ issueId: id, via }] : []
      })
      const where = { connectionId_kind_externalId: { connectionId: conn.id, kind: 'change', externalId: String(change.number) } }
      const prev = await this.prisma.codeRef.findUnique({
        where, select: { id: true, state: true, headSha: true, title: true, draft: true, links: { where: { dismissed: false }, select: { issueId: true } } },
      })
      if (!prev && targets.length === 0) continue

      const event = changeEvent(prev, change, conn.createdAt)
      const ref = await this.keep(conn, 'change', String(change.number), {
        ...changeColumns(change),
        // 새 커밋이 올라왔으면 앞 커밋의 검사 결과는 이 PR 의 것이 아니다 — 새 결과가 올 때까지 비운다
        ...(prev && prev.headSha !== change.headSha ? { checks: null } : {}),
      })
      linked += await this.link(ref.id, targets, touched)
      // 보이는 것이 바뀌었으면(상태 · 새 커밋 · 제목 · 초안) 열어 둔 이슈 화면이 따라온다 — «새 커밋이 올라왔습니다» 가 그 자리에서 선다
      if (prev && (prev.state !== change.state || prev.headSha !== change.headSha || prev.title !== change.title || prev.draft !== change.draft)) {
        for (const l of prev.links) touched.add(l.issueId)
      }

      if (!event) continue
      const active = await this.prisma.codeRefLink.findMany({ where: { refId: ref.id, dismissed: false }, select: { issueId: true } })
      for (const l of active) {
        if (await this.move(conn, provider, { id: ref.id, number: change.number }, l.issueId, event)) moved.add(l.issueId)
        touched.add(l.issueId)
      }
    }

    for (const [i, branch] of batch.branches.entries()) {
      const targets = branchKeys[i]!.flatMap((key) => (issueId.has(key) ? [{ issueId: issueId.get(key)!, via: 'branch' as const }] : []))
      if (targets.length === 0) continue
      const ref = await this.keep(conn, 'branch', branch.name, {
        title: branch.name, url: branch.url, branch: branch.name, headSha: branch.sha,
      })
      linked += await this.link(ref.id, targets, touched)
    }

    if (batch.deletedBranches.length > 0) {
      const gone = await this.prisma.codeRef.findMany({
        where: { connectionId: conn.id, kind: 'branch', externalId: { in: batch.deletedBranches } },
        select: { id: true, links: { select: { issueId: true } } },
      })
      for (const g of gone) for (const l of g.links) touched.add(l.issueId)
      if (gone.length > 0) await this.prisma.codeRef.deleteMany({ where: { id: { in: gone.map((g) => g.id) } } })
    }

    for (const [i, commit] of batch.commits.entries()) {
      const targets = commitKeys[i]!.flatMap((key) => (issueId.has(key) ? [{ issueId: issueId.get(key)!, via: 'commit' as const }] : []))
      if (targets.length === 0) continue
      const ref = await this.keep(conn, 'commit', commit.sha, {
        title: commitTitle(commit.message), url: commit.url, author: commit.author, headSha: commit.sha, occurredAt: new Date(commit.at),
      })
      linked += await this.link(ref.id, targets, touched)
    }

    for (const check of batch.checks) {
      // 웹훅이 «결과 없음» 을 말한 것은 모르는 것이다 — 알고 있던 결과를 지우지 않는다
      if (origin === 'webhook' && check.state === null) continue
      // 그 커밋을 머리로 둔 PR 가운데 결과가 달라지는 것만 — 같은 값을 또 적어 화면을 흔들지 않는다
      const hit = (await this.prisma.codeRef.findMany({
        where: { connectionId: conn.id, kind: 'change', headSha: check.sha },
        select: { id: true, checks: true, links: { where: { dismissed: false }, select: { issueId: true } } },
      })).filter((h) => h.checks !== check.state)
      if (hit.length === 0) continue
      await this.prisma.codeRef.updateMany({ where: { id: { in: hit.map((h) => h.id) } }, data: { checks: check.state } })
      for (const h of hit) for (const l of h.links) touched.add(l.issueId)
    }

    /*
      기본 브랜치에 들어온 변경 — 팀 문서가 가리키는 파일이면 그 문서에 «낡았을 수 있습니다» 가 선다(F-11 · R-138).
      다른 브랜치의 변경은 아직 팀의 코드가 아니다. 문서 쪽이 넘어져도 붙이기는 끝난 일이다 — 삼키고 로그에 남긴다.
    */
    for (const push of batch.pushes) {
      if (!conn.defaultBranch || push.branch !== conn.defaultBranch) continue
      if (push.paths.length > 0) {
        await this.staleDocs.flag({
          repo: conn.repo, sha: push.sha,
          url: push.url && /^https?:\/\//i.test(push.url) ? push.url.slice(0, 2_000) : null,
          paths: push.paths,
        }).catch((e) => this.log.warn(`문서 낡음 표시 실패(${conn.repo}): ${e instanceof Error ? e.message : String(e)}`))
      }
      // 웹훅으로 본 머리도 적어 둔다 — 다음 끌어오기가 같은 변경을 또 묻지 않게
      if (origin === 'webhook' && push.sha) {
        await this.prisma.repoConnection.updateMany({ where: { id: conn.id }, data: { headSha: push.sha } })
      }
    }

    // 열어 둔 이슈 화면이 따라오게 — 옮긴 이슈는 전이 서비스가 이미 알렸다
    for (const id of touched) {
      if (!moved.has(id)) await this.sse.broadcast('issue', { id })
    }
    return linked
  }

  /**
   * 저장소의 것 한 줄을 두거나 고친다. 웹훅(api)과 주기 동기화(worker)가 같은 것을 동시에 처음 볼 수 있다 —
   * 그때 한쪽이 유일 제약에 걸리므로 한 번 더 한다(두 번째는 고치기로 간다).
   */
  private async keep(
    conn: RepoRow, kind: 'change' | 'branch' | 'commit', externalId: string,
    data: {
      title: string; url: string; state?: string | null; draft?: boolean; branch?: string | null
      headSha?: string | null; author?: string | null; occurredAt?: Date; checks?: string | null
    },
  ): Promise<{ id: string }> {
    const where = { connectionId_kind_externalId: { connectionId: conn.id, kind, externalId } }
    // 주소는 저장소에서 온 글자다 — 화면이 링크로 그리므로 http · https 가 아닌 것(`javascript:` 등)은 비운다
    const row = { ...data, url: /^https?:\/\//i.test(data.url) ? data.url.slice(0, 2_000) : '' }
    const write = () => this.prisma.codeRef.upsert({
      where,
      create: { id: ulid(), connectionId: conn.id, projectId: conn.projectId, kind, externalId, occurredAt: new Date(), ...row },
      update: row,
      select: { id: true },
    })
    try {
      return await write()
    } catch (e) {
      if ((e as { code?: string })?.code !== 'P2002') throw e
      return write()
    }
  }

  /** 이슈에 건다. 이미 걸려 있으면(끊은 것 포함) 그대로 둔다 — **끊은 것을 다시 잇지 않는다.** */
  private async link(refId: string, targets: Array<{ issueId: string; via: KeySource }>, touched: Set<string>): Promise<number> {
    if (targets.length === 0) return 0
    const made = await this.prisma.codeRefLink.createMany({
      data: targets.map((t) => ({ refId, issueId: t.issueId, via: t.via })),
      skipDuplicates: true,
    })
    if (made.count > 0) for (const t of targets) touched.add(t.issueId)
    return made.count
  }

  /* ── 옮기기 ───────────────────────────────────────── */

  /**
   * PR 사건 하나로 이슈 하나를 옮긴다. 옮겼으면 `true`. 못 옮긴 사유는 그 줄에 남는다.
   *
   * **머지됐는데 이슈가 아직 «할 일» 범주면 «진행 중» 범주를 거쳐 간다**(설정이 «자동» 일 때). «할 일 → 완료» 로
   * 바로 가는 길이 없는 워크플로가 흔하고(기본 워크플로가 그렇다), 연결하기 전에 열린 PR 은 «열림» 사건이 없었다 —
   * 그대로 두면 머지된 일이 «할 일» 에 남는다. 건너뛰는 것이 아니라 **정의된 길을 두 번** 가는 것이다.
   */
  private async move(
    conn: RepoRow, provider: RepoProvider, ref: { id: string; number: number }, issueId: string, event: ChangeEvent,
  ): Promise<boolean> {
    if (event === 'merged' && moveOf(conn.onMerge).kind === 'auto') {
      await this.step(conn, provider, ref, issueId, 'opened', { kind: 'auto' }, false)
    }
    return this.step(conn, provider, ref, issueId, event, moveOf(event === 'opened' ? conn.onOpen : conn.onMerge), true)
  }

  /** 한 걸음. `leaveNote` 가 꺼져 있으면(거쳐 가는 걸음) 못 가도 사유를 남기지 않는다 — 마지막 걸음이 말한다. */
  private async step(
    conn: RepoRow, provider: RepoProvider, ref: { id: string; number: number }, issueId: string,
    event: ChangeEvent, target: RepoMove, leaveNote: boolean,
  ): Promise<boolean> {
    const note = async (text: string | null) => {
      if (leaveNote) await this.prisma.codeRefLink.updateMany({ where: { refId: ref.id, issueId }, data: { moveNote: text } })
    }
    // 에픽은 상태를 갖지 않는다 — 붙기만 한다
    const issue = await this.prisma.issue.findFirst({
      where: { id: issueId, archived: false, level: { not: 'epic' } },
      select: { id: true, key: true, projectId: true, statusId: true, assigneeId: true },
    })
    if (!issue) return false

    const statuses = await this.prisma.status.findMany({
      where: { projectId: issue.projectId }, orderBy: { order: 'asc' }, select: { id: true, name: true, category: true },
    })
    const otherOpen = event === 'merged'
      ? (await this.prisma.codeRefLink.count({
          where: { issueId, dismissed: false, refId: { not: ref.id }, ref: { kind: 'change', state: 'open' } },
        })) > 0
      : false
    const plan = planMove(
      event, target,
      statuses.find((s) => s.id === issue.statusId) ?? null, statuses,
      { otherOpen, word: changeWord(provider) },
    )
    if (plan.kind === 'skip') {
      await note(null)
      return false
    }
    if (plan.kind === 'blocked') {
      await note(blockedNote(plan.to, plan.reason))
      return false
    }

    const label = changeLabel(provider, ref.number)
    const actorId = issue.assigneeId ?? conn.createdBy
    let reason: string | null = null
    for (const next of plan.candidates) {
      try {
        const check = await this.transitions.checkTransition(issue.id, next.id)
        if (!check.ok) {
          // 길이 정의돼 있는데 검증이 막았으면 그 말을 남긴다. 길 자체가 없으면 다음 후보를 본다
          if (check.defined) reason ??= check.checks.filter((c) => !c.ok).map((c) => c.message || c.label).join(' · ')
          continue
        }
        const fresh = await this.prisma.issue.findUnique({ where: { id: issue.id }, select: { version: true } })
        if (!fresh) return false
        await this.audit.record({
          action: 'repo.issue_moved', actorKind: 'system', actorId: null,
          targetKind: 'issue', targetId: issue.id,
          detail: {
            via: 'repo', provider, repo: conn.repo, ref: label, event,
            fromStatusId: issue.statusId, toStatusId: next.id, as: actorId,
          },
        })
        await this.transitions.transition(issue.id, { to: next.id, version: fresh.version }, actorId, { label: `코드 저장소 · ${label}` })
        // 옮겨졌으면 이 이슈에 남아 있던 «못 옮겼습니다» 는 전부 지난 말이다 — 다른 PR 의 줄에 남은 것까지
        await this.prisma.codeRefLink.updateMany({ where: { issueId, moveNote: { not: null } }, data: { moveNote: null } })
        return true
      } catch (e) {
        // 조건(누가 옮기나)이 막았거나 그사이 이슈가 바뀌었다 — 다음 후보를 보고, 끝내 못 가면 이 말을 남긴다
        reason ??= denial(e)
      }
    }
    await note(blockedNote(plan.candidates[0]!.name, reason ?? NO_ROUTE))
    return false
  }
}

/** PR 한 줄에 적는 칸들 — 호스트가 말한 그대로. */
function changeColumns(change: HostChange) {
  return {
    title: change.title,
    url: change.url,
    state: change.state,
    draft: change.draft,
    branch: change.branch || null,
    headSha: change.headSha,
    author: change.author,
    occurredAt: new Date(change.updatedAt),
  }
}

/** 전이 서비스의 거절에서 사람이 읽을 말을 꺼낸다 — 검사 목록의 말이 있으면 그것을. */
function denial(e: unknown): string {
  if (e instanceof HttpException) {
    const body = e.getResponse() as { detail?: { failed?: Array<{ message?: string }> }; message?: unknown }
    const failed = body?.detail?.failed?.map((f) => f.message).filter(Boolean)
    if (failed && failed.length > 0) return failed.join(' · ')
    if (typeof body?.message === 'string') return body.message
  }
  return e instanceof Error ? e.message : String(e)
}
