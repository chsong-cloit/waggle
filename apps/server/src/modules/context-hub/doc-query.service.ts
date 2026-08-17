import { Injectable, Logger } from '@nestjs/common'
import type { DocQuery, DocQueryAnswer, DocQuerySource, Principal } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { LlmGateway } from '../llm-gateway/llm-gateway.module.js'
import { AuditService } from '../safety/audit.service.js'
import { ProjectService } from '../work-graph/project.service.js'

/** 답변 합성에 싣는 절 수. 늘릴수록 컨텍스트가 커지고 인용 정확도가 떨어진다. */
const TOP_K = 6
/** 인용 발췌 길이 — 절 전체가 아니라 사람이 눈으로 확인할 만큼만. */
const EXCERPT = 400

interface Hit {
  docId: string
  title: string
  revision: number
  anchor: string
  heading: string
  content: string
  rank: number
  matchedBy: 'fts' | 'substring'
}

/**
 * 팀 문서 자연어 질의 (FR-24).
 *
 * 두 가지를 구조로 못 박는다:
 *
 *  ① **근거 없이는 답하지 않는다.** 검색 결과가 비면 LLM 을 호출조차 하지 않는다 —
 *    모델에게 빈 컨텍스트를 주고 답을 받으면 그것은 팀 문서가 아니라 사전학습 지식이고,
 *    사용자는 그 차이를 화면에서 구분할 수 없다(AD-14).
 *
 *  ② **AI 가 없어도 이 기능은 동작한다.** LLM 이 죽었거나 예산이 소진되면 요약을 포기하고
 *    검색된 원문 절을 그대로 돌려준다(NFR-4). 질의 기능 전체가 AI 가용성에 묶이면
 *    "AI 빼고 바로 쓸 수 있는 것"이 아니게 된다.
 */
@Injectable()
export class DocQueryService {
  private readonly logger = new Logger(DocQueryService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
    private readonly llm: LlmGateway,
    private readonly audit: AuditService,
  ) {}

  /** 프로젝트 구성원 확인 — 질의·재색인 모두 같은 경계를 쓴다(AD-1). */
  async assertReadable(projectId: string, viewer: Principal): Promise<void> {
    await this.projects.assertMember(projectId, viewer.id)
  }

  async ask(input: DocQuery, viewer: Principal): Promise<DocQueryAnswer> {
    await this.projects.assertMember(input.projectId, viewer.id)

    const hits = await this.retrieve(input.projectId, input.question)
    const sources: DocQuerySource[] = hits.map((h) => ({
      docId: h.docId,
      title: h.title,
      revision: h.revision,
      anchor: h.anchor,
      heading: h.heading,
      excerpt: h.content.slice(0, EXCERPT),
      matchedBy: h.matchedBy,
    }))

    // 감사: 누가 무엇을 물었고 어떤 절이 근거로 걸렸는지. 내용은 남기지 않는다 —
    // 감사 로그가 문서 본문의 우회 사본이 되면 개인 문서 스코프가 무의미해진다.
    await this.prisma.$transaction(async (tx) => {
      await this.audit.record(tx, {
        projectId: input.projectId,
        actorKind: 'human',
        actorUserId: viewer.id,
        actorLabel: viewer.name,
        action: `문서 질의 — ${input.question.slice(0, 80)}`,
        actionType: 'doc.query',
        decision: 'allow',
        subjectType: 'project',
        subjectId: input.projectId,
        evidence: { hits: sources.map((s) => `${s.docId}${s.anchor}`) },
      })
    })

    if (sources.length === 0) {
      // 근거 없음은 실패가 아니라 **답변의 한 형태**다. 빈 화면 대신 무엇이 없는지 말한다.
      return {
        question: input.question,
        answer: null,
        state: 'no_evidence',
        notice: '승인된 팀 문서에서 관련 절을 찾지 못했습니다. 문서가 아직 승격되지 않았을 수 있습니다.',
        sources: [],
      }
    }

    try {
      const answer = await this.synthesize(input.question, hits, input.projectId)
      return { question: input.question, answer, state: 'answered', notice: null, sources }
    } catch (error) {
      // 저하 경로(NFR-4): 요약만 포기하고 검색 결과는 그대로 준다.
      const reason = LlmGateway.isBudgetExhausted(error)
        ? 'AI 처리량이 한도에 도달했습니다'
        : 'AI 응답을 받지 못했습니다'
      this.logger.warn(`문서 질의 저하 — ${reason}: ${String(error)}`)
      return {
        question: input.question,
        answer: null,
        state: 'degraded',
        notice: `${reason}. 요약 없이 관련 문서 절 ${sources.length}개를 그대로 보여줍니다.`,
        sources,
      }
    }
  }

  /**
   * 검색 — FTS 우선, 비면 부분 문자열.
   *
   * 한국어는 조사가 붙어 토큰이 어긋난다("결제를" ≠ "결제"). `simple` 사전은 어간을 자르지
   * 않으므로 FTS 가 헛치는 경우가 실제로 생기고, 그때 조용히 "결과 없음"을 반환하면
   * 사용자는 문서가 없다고 오해한다 — 그래서 트라이그램 색인 위의 폴백을 둔다.
   */
  private async retrieve(projectId: string, question: string): Promise<Hit[]> {
    const terms = question
      .split(/[^\p{L}\p{N}]+/u)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2)
      .slice(0, 12)
    if (terms.length === 0) return []

    // 접두 매칭 OR — websearch_to_tsquery 는 한국어 조사 변형을 잡지 못한다.
    const tsquery = terms.map((t) => `${t.replace(/[:&|!()<>*']/g, '')}:*`).join(' | ')

    const fts = await this.prisma.$queryRaw<Hit[]>`
      SELECT s.doc_id       AS "docId",
             d.title        AS "title",
             s.revision     AS "revision",
             s.anchor       AS "anchor",
             s.heading      AS "heading",
             s.content      AS "content",
             ts_rank_cd(s.tsv, to_tsquery('simple', ${tsquery})) AS "rank",
             'fts'          AS "matchedBy"
      FROM doc_section s
      JOIN doc d ON d.id = s.doc_id
      WHERE s.project_id = ${projectId}
        AND s.tsv @@ to_tsquery('simple', ${tsquery})
      ORDER BY "rank" DESC, s.ordinal ASC
      LIMIT ${TOP_K}
    `
    if (fts.length > 0) return fts

    // 폴백: 가장 긴 항(정보량이 큰 쪽)으로 부분 문자열 매칭.
    const needle = terms.slice().sort((a, b) => b.length - a.length)[0]
    return this.prisma.$queryRaw<Hit[]>`
      SELECT s.doc_id   AS "docId",
             d.title    AS "title",
             s.revision AS "revision",
             s.anchor   AS "anchor",
             s.heading  AS "heading",
             s.content  AS "content",
             similarity(s.content, ${needle}) AS "rank",
             'substring' AS "matchedBy"
      FROM doc_section s
      JOIN doc d ON d.id = s.doc_id
      WHERE s.project_id = ${projectId}
        AND (s.content ILIKE ${'%' + needle + '%'} OR s.heading ILIKE ${'%' + needle + '%'})
      ORDER BY "rank" DESC, s.ordinal ASC
      LIMIT ${TOP_K}
    `
  }

  /**
   * 답변 합성.
   *
   * 인용 표기를 프롬프트로 "부탁"하지 않는다 — 절에 `[1] [2]` 번호를 미리 붙여 주고 그
   * 번호로만 말하게 한다. 그래도 모델이 어기면 화면은 `sources` 를 항상 렌더하므로
   * 사용자는 근거를 잃지 않는다: 인용은 프롬프트가 아니라 **응답 구조**가 보장한다.
   */
  private async synthesize(question: string, hits: Hit[], projectId: string): Promise<string> {
    const context = hits
      .map((h, i) => `[${i + 1}] ${h.title}${h.anchor} — ${h.heading}\n${h.content.slice(0, 1200)}`)
      .join('\n\n')

    const result = await this.llm.chat({
      priorityClass: 'interactive',
      projectId,
      messages: [
        {
          role: 'system',
          content:
            '너는 팀 문서 질의 응답기다. **아래 제공된 절만** 근거로 답한다. ' +
            '제공된 절에 없는 내용은 추측하지 말고 "문서에 없습니다"라고 답한다. ' +
            '문장마다 근거 번호를 `[n]` 으로 표기한다. 한국어 존댓말로 5문장 이내.',
        },
        { role: 'user', content: `## 참고 절\n${context}\n\n## 질문\n${question}` },
      ],
    })
    const content = result.content?.trim()
    if (!content) throw new Error('빈 응답')
    return content
  }
}
