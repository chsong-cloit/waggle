import { Injectable, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import type { CodeReview, CodeReviewFinding, CodeReviewReason, RepoProvider } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { loadConfig } from '../../config.js'
import { openSecret } from '../../secret-box.js'
import { RunService } from '../llm/run.service.js'
import { CITE_RULE, dedupeSections, extractJson, groundLabel, renderSections, resolveCites, toGrounds, type Section } from '../llm/grounding.js'
import { docBudget, selectDocContext } from '../llm/doc-selector.js'
import { reportLabel } from '../llm/doc-context.js'
import { guardedGet } from './egress-get.js'
import { hostFor } from './hosts.js'
import { hostHttp, RepoHostError } from './http.js'
import { changeLabel } from './moves.js'
import { REPO_TOKEN_BOX } from './repo.service.js'
import { clipDiff, normalizeFinding, reviewQuery, type ReviewFinding } from './review.js'

/** 저장된 한 줄(DB) → 화면에 내려가는 모양. `headNow` 는 그 PR 의 지금 머리다. */
export function reviewView(
  row: {
    runId: string; createdAt: Date; headSha: string | null; summary: string; findings: unknown
    dropped: number; reason: string | null; partial: boolean; skipped: unknown
  },
  headNow: string | null,
): CodeReview {
  return {
    runId: row.runId,
    at: row.createdAt.toISOString(),
    headSha: row.headSha,
    // 머리를 모르면(호스트가 안 줬다) 낡았다고 말하지 않는다 — 모르는 것을 지어내지 않는다
    outdated: !!row.headSha && !!headNow && row.headSha !== headNow,
    summary: row.summary,
    findings: Array.isArray(row.findings) ? (row.findings as CodeReviewFinding[]) : [],
    dropped: row.dropped,
    reason: (row.reason as CodeReviewReason | null) ?? null,
    partial: row.partial,
    skipped: Array.isArray(row.skipped) ? (row.skipped as string[]) : [],
  }
}

/**
 * **PR 을 팀 문서에 비춰 본다** (R-139) — 사람이 «개발» 절에서 누르고 그 답을 기다린다(api 에 남는 동기 호출).
 *
 * 일반 리뷰 봇과 다른 것은 근거다. 변경 내용과 **이 이슈의 범위 안 팀 문서**(이 에픽 + 전체 공통)를 함께 싣고,
 * 「이 줄이 이 절과 어긋난다」 만 받는다. 근거를 못 댄 지적은 버린다(A-12) — 모델의 취향은 팀의 규칙이 아니다.
 * 팀 문서가 없으면 모델을 부르지 않는다: 그때 나오는 지적은 이 팀이 아니라 모델의 사전학습 지식이다.
 *
 * 결과는 **Waggle 안에만 남는다.** PR 에 코멘트를 달지 않는다 — 저장소에 쓰지 않는다(A-17). 이슈의 «개발» 절에서
 * 그 PR 줄 아래에 보이고, 무엇을 근거로 실었는지는 실행 이력에 남는다(실행 종류 `code_review`).
 *
 * 변경은 호스트에서 그때 읽는다(읽기 토큰). 큰 변경은 다 싣지 못한다 — 무엇을 못 봤는지를 결과에 적는다.
 */
@Injectable()
export class RepoReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: RunService,
  ) {}

  /** `POST /api/issues/:id/code-refs/:refId/review` */
  async review(issueId: string, refId: string, actorId: string): Promise<CodeReview> {
    const link = await this.prisma.codeRefLink.findUnique({
      where: { refId_issueId: { refId, issueId } },
      include: { ref: { include: { connection: true } }, issue: { select: { id: true, key: true, title: true, epicId: true } } },
    })
    if (!link || link.dismissed) throw new NotFoundException({ code: 'target_gone', message: '붙어 있는 것을 찾을 수 없습니다.' })
    const { ref, issue } = link
    const provider = ref.connection.provider as RepoProvider
    if (ref.kind !== 'change') {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '브랜치와 커밋은 비춰 볼 수 없습니다 — PR 에서 누르세요.' })
    }
    if (!(await this.runs.checkAiAvailable())) {
      throw new ServiceUnavailableException({ code: 'ai_unavailable', message: 'AI가 연결되지 않았습니다. 관리자에게 문의하세요.' })
    }

    // 변경 내용 — 못 읽으면 호스트가 말한 사유로 답한다(실행을 열기 전이다: 볼 것이 없는데 실행 이력에 줄을 세우지 않는다)
    const token = openSecret(REPO_TOKEN_BOX, ref.connection.token)
    if (token === null) throw invalid('저장된 토큰을 읽지 못했습니다 — 팀장이 «토큰 바꾸기» 로 다시 넣어야 합니다.')
    const host = hostFor(provider)
    let diff
    try {
      const http = hostHttp(ref.connection.baseUrl, host.headers(token), loadConfig().REPO_TIMEOUT_MS, guardedGet)
      diff = await host.diff(http, ref.connection.repo, Number(ref.externalId))
    } catch (e) {
      if (e instanceof RepoHostError) throw invalid(e.message)
      throw e
    }
    const clipped = clipDiff(diff.files)
    const label = changeLabel(provider, ref.externalId)

    const docs = await selectDocContext(this.prisma, {
      epicId: issue.epicId,
      query: reviewQuery(`${ref.title}\n${issue.title}`, diff.files.map((f) => f.path)),
      budgetTokens: docBudget(await this.runs.inputRoom()),
    })
    // 본문을 실은 절이 앞 번호를 받고, 목록 줄(요약)은 뒤다 — 다른 AI 자리와 같은 차례
    const sections: Section[] = [...docs.sections, ...docs.catalog]

    const runId = await this.runs.createRun({
      kind: 'code_review', originKind: 'issue', originId: issue.id, actorId,
      input: { ref: label, repo: ref.connection.repo, title: ref.title, headSha: ref.headSha, files: clipped.shown.length },
    })
    const save = (r: { summary?: string; findings?: CodeReviewFinding[]; dropped?: number; reason: CodeReviewReason | null }) => {
      const data = {
        runId, headSha: ref.headSha, summary: r.summary ?? '', findings: (r.findings ?? []) as object[], dropped: r.dropped ?? 0,
        reason: r.reason, partial: clipped.clipped || clipped.skipped.length > 0 || diff.more, skipped: clipped.skipped, createdBy: actorId,
        createdAt: new Date(),
      }
      return this.prisma.codeReview.upsert({
        where: { refId_issueId: { refId, issueId } },
        create: { id: ulid(), refId, issueId, ...data },
        update: data,
      })
    }

    try {
      await this.runs.recordStep(runId, reportLabel(docs.report), docs.report)

      if (clipped.shown.length === 0) {
        await this.runs.completeRun(runId)
        return reviewView(await save({ reason: 'no_diff' }), ref.headSha)
      }
      if (sections.length === 0) {
        await this.runs.completeRun(runId)
        return reviewView(await save({ reason: 'no_sections' }), ref.headSha)
      }

      const prompt = `다음은 ${label} «${ref.title}» 의 변경입니다. 이 변경이 아래 «근거 목록» 의 팀 문서와 **어긋나는 곳만** 찾으세요.

${CITE_RULE}
- 근거 목록의 어느 절과 어긋나는지 말할 수 없는 지적은 내지 마세요. 취향·일반론·칭찬은 적지 않습니다.
- path 는 아래 변경의 파일 경로 그대로, line 은 새 파일 기준 줄 번호입니다(모르면 0).
- severity 는 문서가 «해야 한다 · 하지 않는다» 고 못 박은 것을 어겼으면 "must", 살펴볼 것이면 "should" 입니다.
- 어긋나는 곳이 없으면 findings 를 빈 배열로 두세요.
- summary 는 이 변경이 팀 문서에 비춰 어떤지 한두 문장입니다.

변경:
${clipped.text}

근거 목록:
${renderSections(sections)}

JSON 만 출력하세요.
형식: {"summary":"...","findings":[{"path":"...","line":12,"severity":"should","comment":"...","cites":[1]}]}`

      let raw: unknown[] = []
      let summary = ''
      let failure: 'llm_failed' | 'unparsable' | null = null
      try {
        const parsed = extractJson(await this.runs.callLlm(actorId, prompt)) as { findings?: unknown; summary?: unknown } | null
        if (parsed && Array.isArray(parsed.findings)) {
          raw = parsed.findings
          summary = typeof parsed.summary === 'string' ? parsed.summary.trim().slice(0, 600) : ''
        } else {
          failure = 'unparsable'
        }
      } catch {
        failure = 'llm_failed'
      }
      if (failure) {
        await this.runs.failRun(runId, failure)
        return reviewView(await save({ reason: failure }), ref.headSha)
      }

      // 근거를 못 댄 지적 · 보지 않은 파일의 지적은 버린다 — 남으면 사람이 팀의 규칙인 줄 알고 고친다
      const cited = raw
        .map((f) => ({ item: normalizeFinding(f, clipped.shown), cites: resolveCites((f as { cites?: unknown } | null)?.cites, sections) }))
        .filter((c): c is { item: ReviewFinding; cites: Section[] } => c.item !== null && c.cites.length > 0)
      const dropped = raw.length - cited.length

      if (cited.length === 0) {
        await this.runs.completeRun(runId)
        return reviewView(await save({ summary, dropped, reason: dropped > 0 ? 'no_cites' : 'clean' }), ref.headSha)
      }

      const saved = await this.runs.createArtifact(
        runId, 'code_review',
        { ref: label, summary, findings: cited.map((c) => c.item) },
        toGrounds(dedupeSections(cited.flatMap((c) => c.cites))),
      )
      // 지적마다의 칩은 방금 저장한 근거 행을 가리킨다 — 되찾는 키는 저장할 때 쓴 그 변환이다(`issue-ai.service.ts` 와 같은 방식)
      const keyOf = (g: { kind: string; refId: string }) => `${g.kind}:${g.refId}`
      const byRef = new Map(saved.grounds.map((g) => [keyOf(g), g]))
      const findings: CodeReviewFinding[] = cited.map(({ item, cites }) => ({
        ...item,
        grounds: cites.flatMap((sec) => {
          const g = byRef.get(keyOf(toGrounds([sec])[0]!))
          return g ? [{ ...g, label: groundLabel(sec) }] : []
        }),
      })).filter((f) => f.grounds.length > 0)

      await this.runs.completeRun(runId)
      return reviewView(await save({ summary, findings, dropped, reason: null }), ref.headSha)
    } catch (e) {
      // 실행을 연 뒤에 넘어졌으면 실패로 닫는다 — 안 닫으면 실행 이력에 «진행 중» 으로 영영 남는다
      await this.runs.failRun(runId, e instanceof Error ? e.message : String(e)).catch(() => undefined)
      throw e
    }
  }
}

function invalid(message: string): UnprocessableEntityException {
  return new UnprocessableEntityException({ code: 'validation_failed', message })
}
