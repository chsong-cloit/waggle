import { Injectable } from '@nestjs/common'
import { PrismaService } from '../../prisma.service.js'
import { RunService } from '../llm/run.service.js'

/**
 * 질의 서비스 — `issues` 화면(R-24~R-25, R-122).
 *
 * T-39: 조건 조합 → 연산자·OR·괄호 · 빌더↔텍스트 양방향 · 오류 토큰 지목
 * P5: 자연어 → 조건 AI 초안 · CSV 내보내기
 */
@Injectable()
export class QueryService {
  constructor(private readonly prisma: PrismaService) {}

  /** `POST /api/issues/query/draft` — 자연어 → 조건 AI 초안 */
  async draft(prompt: string, userId: string) {
    const runs = new RunService(this.prisma)
    if (!(await runs.checkAiAvailable())) {
      return { runId: null, where: {}, text: '', explain: [], reason: 'ai_unavailable' }
    }

    // 상태 목록을 컨텍스트로 제공
    const statuses = await this.prisma.status.findMany({ select: { id: true, name: true, category: true } })
    const statusList = statuses.map((s) => `${s.name}(${s.category})`).join(', ')

    const runId = await runs.createRun({ kind: 'query_draft', originKind: 'session', originId: userId, actorId: userId, input: { prompt } as any })

    const systemPrompt = `당신은 Jira 질의 언어 전문가입니다. 자연어를 조건 JSON으로 변환하세요.
사용 가능한 상태: ${statusList}
출력 형식: {"where": {...}, "explain": [{"phrase": "...", "expr": "..."}]}
- statusId는 상태 id 목록으로, assigneeId는 "me"로, level은 "epic"|"standard"|"subtask"로.
- JSON만 출력하세요.`

    try {
      const raw = await runs.callLlm(`자연어: "${prompt}"`, systemPrompt)
      const parsed = JSON.parse(raw)
      const where = parsed.where ?? {}
      const explain = parsed.explain ?? []
      const text = Object.entries(where).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(' AND ')
      await runs.createArtifact(runId, 'query', { where, text, explain } as any, [{ kind: 'text', refId: prompt, quote: prompt }])
      await runs.completeRun(runId)
      return { runId, where, text, explain }
    } catch {
      await runs.failRun(runId, 'llm_parse_error')
      return { runId, where: {}, text: '', explain: [], reason: 'llm_error' }
    }
  }

  /** `POST /api/issues/export` — CSV 내보내기 */
  async exportCsv(where: any, columns: string[], _userId: string) {
    const issues = await this.prisma.issue.findMany({
      where: { ...where, archived: false },
      select: {
        key: true, title: true, typeKey: true, level: true, statusId: true,
        assigneeId: true, epicId: true, sprintId: true, size: true,
        priority: true, dueOn: true, createdAt: true, updatedAt: true,
      },
    })

    // CSV 생성
    const cols = columns.length > 0 ? columns : ['key', 'title', 'type', 'status', 'assignee', 'size', 'priority', 'dueOn']
    const header = cols.join(',')
    const rows = issues.map((i) => cols.map((c) => {
      const v = (i as any)[c] ?? ''
      return typeof v === 'string' ? `"${v.replace(/"/g, '""')}"` : String(v ?? '')
    }).join(','))

    return { csv: [header, ...rows].join('\n'), count: issues.length }
  }
}
