import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { DOC_GROUND_KINDS, type GroundCompare, type GroundVersion, type RunArtifactGrounds } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { DOC_SUMMARY_KIND, PUBLISHED_DOC_WHERE, resolveGround, type ResolvedGround } from '../llm/grounding.js'
import { matchSection } from './ground-compare.js'
import { periodRange } from './period.js'

type Ground = { id: string; kind: string; refId: string; quote: string }

/**
 * 실행 이력 서비스 — T-91~T-93(R-63~R-65).
 * 실행 상세(5요소) · 승인 당시 원문 · 전체 조회(팀장).
 * 기록은 1순위부터 Run·RunStep·Artifact에 쌓여 있다.
 */
@Injectable()
export class ExecutionHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  // 실행 상세(`GET /api/runs/:id`)는 RunService.getRun 이 단일 출처다.
  // 여기 있던 두 번째 구현은 라우트가 붙지 않은 채 남아 있었고, 붙어 있는 쪽과
  // 돌려주는 것이 서로 달랐다 — 두 벌은 반드시 갈라진다.

  /**
   * `GET /api/runs/:id/grounds/:artifactId` — 산출물의 근거마다 **그때 판과 지금 판**.
   *
   * 예전에는 근거 원문(`body`) 하나만 줬고 화면은 `then`·`now` 를 읽었다 — 두 칸이 늘
   * «내용이 없습니다.» 였다. 모양은 contracts `RunArtifactGrounds` 한 곳이다.
   *
   * 누가 여는지는 부르는 쪽(컨트롤러)이 실행 상세와 같은 규칙(`runFor … 'see'`)으로 이미 걸렀다.
   * 실행을 볼 수 있으면 그 실행이 읽은 것도 본다. «지금» 은 팀에 나와 있는 승인본만 —
   * 팀에 나온 문서는 팀 누구에게나 보이는 것이다(`PUBLISHED_DOC_WHERE`).
   */
  async getArtifactGrounds(runId: string, artifactId: string): Promise<RunArtifactGrounds> {
    const artifact = await this.prisma.artifact.findFirst({
      where: { id: artifactId, runId },
    })
    if (!artifact) throw new NotFoundException({ code: 'target_gone', message: '산출물을 찾을 수 없습니다.' })

    const grounds = await this.prisma.provenance.findMany({ where: { artifactId }, orderBy: { id: 'asc' } })
    const compared = await Promise.all(grounds.map((g) => this.compare(g)))
    return { artifactId: artifact.id, kind: artifact.kind, grounds: compared }
  }

  /** 근거 하나 — 그때 판은 근거 해석기(`resolveGround`) 그대로, 지금 판은 같은 해석기로 지금 승인본을 읽는다. */
  private async compare(g: Ground): Promise<GroundCompare> {
    const base = { id: g.id, kind: g.kind, refId: g.refId, quote: g.quote }
    if (!DOC_GROUND_KINDS.includes(g.kind)) {
      return { ...base, docId: null, docTitle: null, then: null, now: null, nowMissing: null }
    }

    const then = await resolveGround(this.prisma, g)
    if (then.gone || !then.docId || !then.snapshotId) {
      // 문서를 삭제하면 승인본도 함께 지워진다 — 그때 판도 지금 판도 없다.
      return { ...base, docId: null, docTitle: null, then: null, now: null, nowMissing: 'doc' }
    }

    const doc = await this.prisma.doc.findFirst({
      where: { id: then.docId, ...PUBLISHED_DOC_WHERE },
      select: { title: true, currentSnapshotId: true },
    })
    const docTitle = doc?.title ?? then.docTitle ?? null

    let now: ResolvedGround | null = null
    let nowMissing: GroundCompare['nowMissing'] = doc?.currentSnapshotId ? null : 'doc'
    if (doc?.currentSnapshotId) {
      const current = doc.currentSnapshotId
      if (g.kind === DOC_SUMMARY_KIND) {
        now = await resolveGround(this.prisma, { ...g, refId: current })
      } else {
        const sections = await this.prisma.docSection.findMany({
          where: { snapshotId: current },
          orderBy: { order: 'asc' },
          select: { anchor: true, heading: true },
        })
        const pick = matchSection({ anchor: then.anchor ?? null, heading: then.heading ?? null }, sections)
        if (pick) now = await resolveGround(this.prisma, { ...g, refId: pick.anchor ? `${current}#${pick.anchor}` : current })
        else nowMissing = 'section'
      }
      if (now?.gone) { now = null; nowMissing = 'doc' }
    }

    const ids = [then.snapshotId, now?.snapshotId].filter((x): x is string => !!x)
    const approved = new Map(
      (await this.prisma.docSnapshot.findMany({ where: { id: { in: ids } }, select: { id: true, approvedAt: true } }))
        .map((s) => [s.id, s.approvedAt.toISOString()]),
    )
    const version = (r: ResolvedGround | null): GroundVersion | null =>
      r?.snapshotId && approved.has(r.snapshotId)
        ? { snapshotId: r.snapshotId, approvedAt: approved.get(r.snapshotId)!, heading: r.heading ?? null, body: r.body ?? '' }
        : null

    return { ...base, docId: then.docId, docTitle, then: version(then), now: version(now), nowMissing }
  }

  /**
   * `GET /api/runs?actorId=&kind=&from=&to=` — 목록.
   *
   * 누구의 실행까지 보이는지(`scope`)는 부르는 쪽이 `runListScope` 로 정해 넘긴다 —
   * 여기서 따로 정하면 판정이 두 벌이 된다.
   *
   * 줄마다 **무엇에 대한 실행인지**(`originTitle`)를 같이 준다. «종류 · 시각 · 상태» 만으로는
   * 같은 종류의 실행 열 줄이 서로 구별되지 않는다 — 시안도 «에픽 채우기 · 온보딩 개선» 으로 그린다.
   */
  async list(scope: Record<string, unknown>, params: { kind?: string; from?: string; to?: string }) {
    const period = periodRange(params.from, params.to)
    if (!period) throw new BadRequestException({ code: 'validation_failed', message: '기간을 날짜로 읽을 수 없습니다.' })
    const where: any = { ...scope }
    if (params.kind) where.kind = params.kind
    if (period.range) where.startedAt = period.range

    const rows = await this.prisma.run.findMany({
      where,
      // 같은 시각이면 id 로 — 순서가 정해지지 않으면 다시 부를 때마다 줄이 섞인다.
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: 100,
      select: {
        id: true, kind: true, state: true, actorId: true,
        startedAt: true, endedAt: true, terminalReason: true,
        originKind: true, originId: true,
      },
    })
    const titles = await this.originTitles(rows)
    return rows.map(({ originKind, originId, ...r }) => ({ ...r, originTitle: titles.get(`${originKind}:${originId}`) ?? null }))
  }

  /**
   * 실행 대상의 이름 — 에픽은 제목, 이슈는 키, 스프린트는 이름, 세션 턴은 세션 제목.
   *
   * 지금 이름이다(실행 때 이름이 아니다) — 목록에서 찾는 사람은 지금 이름으로 기억한다.
   * 대상이 없어졌거나 이름이 비었으면 `null` — 화면은 종류만 적는다. 지어내지 않는다.
   */
  private async originTitles(rows: Array<{ originKind: string; originId: string }>): Promise<Map<string, string>> {
    const idsOf = (kind: string) => [...new Set(rows.filter((r) => r.originKind === kind).map((r) => r.originId))]
    const workIds = [...idsOf('epic'), ...idsOf('issue')]
    const sprintIds = idsOf('sprint')
    const turnIds = idsOf('session_turn')

    const [work, sprints, turns] = await Promise.all([
      workIds.length ? this.prisma.issue.findMany({ where: { id: { in: workIds } }, select: { id: true, key: true, title: true } }) : [],
      sprintIds.length ? this.prisma.sprint.findMany({ where: { id: { in: sprintIds } }, select: { id: true, name: true } }) : [],
      turnIds.length ? this.prisma.sessionTurn.findMany({ where: { id: { in: turnIds } }, select: { id: true, session: { select: { title: true } } } }) : [],
    ])

    const out = new Map<string, string>()
    const put = (key: string, name: string | null | undefined) => { if (name?.trim()) out.set(key, name.trim()) }
    for (const w of work) {
      put(`epic:${w.id}`, w.title)
      put(`issue:${w.id}`, w.key)
    }
    for (const s of sprints) put(`sprint:${s.id}`, s.name)
    for (const t of turns) put(`session_turn:${t.id}`, t.session?.title)
    return out
  }
}
