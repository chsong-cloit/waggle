import { Injectable } from '@nestjs/common'
import { parseQuery, formatQuery, findField, josa, type QueryNode, type QueryCond, type QueryError } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { RunService } from '../llm/run.service.js'
import { draftSystemPrompt, readDraft } from './query-draft.js'

/**
 * 질의 서비스 — `issues` 화면(R-24~R-25, R-122).
 *
 * T-39: 조건 조합 → 연산자·OR·괄호 · 빌더↔텍스트 양방향 · 오류 토큰 지목
 * P5: 자연어 → 조건 AI 초안 · CSV 내보내기
 */
@Injectable()
export class QueryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * `POST /api/issues/query/parse` — 텍스트 → 조건.
   *
   * 파싱은 **계약의 파서**가 한다(`@waggle/contracts`). 화면도 같은 함수를 부르므로
   * 여기서 다시 파싱하는 이유는 하나뿐이다 — 클라이언트가 보낸 조건을 믿지 않기 위해서.
   */
  parse(text: string): { node: QueryNode | null; text: string; errors: QueryError[] } {
    const r = parseQuery(text ?? '')
    return { node: r.node, text: r.node ? formatQuery(r.node) : (text ?? ''), errors: r.errors }
  }

  /**
   * 조건 AST → Prisma 조건.
   *
   * 값은 사람이 쓴 **이름**이다. 이름을 못 찾으면 그 조건은 «아무것도 맞지 않는다»로
   * 컴파일하고 **왜 0건인지 문장으로 남긴다** — 조용히 0건을 주면 조건이 틀린 건지
   * 정말 없는 건지 구별할 수 없다.
   */
  async compile(
    projectId: string,
    userId: string,
    node: QueryNode | null,
  ): Promise<{ where: Record<string, unknown>; notices: string[] }> {
    const notices: string[] = []
    if (!node) return { where: {}, notices }

    const [statuses, sprints, epics, users] = await Promise.all([
      this.prisma.status.findMany({ where: { projectId }, select: { id: true, name: true, category: true } }),
      this.prisma.sprint.findMany({ where: { projectId }, select: { id: true, name: true, state: true } }),
      this.prisma.issue.findMany({ where: { projectId, level: 'epic', archived: false }, select: { id: true, title: true } }),
      this.prisma.user.findMany({ select: { id: true, name: true, loginId: true } }),
    ])

    const NONE = { id: '__없음__' }

    const byName = <T extends { id: string }>(
      list: T[],
      match: (t: T) => boolean,
      label: string,
      raw: string,
    ): string => {
      const hit = list.find(match)
      if (hit) return hit.id
      notices.push(`«${raw}»${josa(raw, '이라는/라는')} ${label}${josa(label, '이/가')} 없습니다.`)
      return NONE.id
    }

    const resolve = (c: QueryCond, raw: string): string | null => {
      switch (c.field) {
        case 'epic':
          return byName(epics, (e) => e.title === raw, '에픽', raw)
        case 'status':
          return byName(statuses, (s) => s.name === raw, '상태', raw)
        case 'sprint':
          if (raw === '현재' || raw === '활성') {
            const active = sprints.find((s) => s.state === 'active')
            if (active) return active.id
            notices.push('진행 중인 스프린트가 없습니다.')
            return NONE.id
          }
          return byName(sprints, (s) => s.name === raw, '스프린트', raw)
        case 'assignee':
        case 'reporter':
          if (raw === '나' || raw === 'me') return userId
          return byName(users, (u) => u.name === raw || u.loginId === raw, '사람', raw)
        default:
          return null
      }
    }

    const compileCond = (c: QueryCond): Record<string, unknown> | null => {
      const def = findField(c.field)
      if (!def) return null

      // 열거형·참조형은 값을 저장 값으로 바꾼다
      const values = c.values.map((v) => {
        if (def.kind === 'enum' && def.values) return def.values[v] ?? v
        const r = resolve(c, v)
        return r ?? v
      })

      const column =
        c.field === 'epic' ? 'epicId'
        : c.field === 'status' ? 'statusId'
        : c.field === 'assignee' ? 'assigneeId'
        : c.field === 'reporter' ? 'reporterId'
        : c.field === 'sprint' ? 'sprintId'
        : c.field === 'type' ? 'typeKey'
        : c.field === 'priority' ? 'priority'
        : c.field === 'size' ? 'size'
        : c.field === 'due' ? 'dueOn'
        : null

      // 상태 범주 — 범주에 속한 상태 id 집합으로 바꾼다(«완료»는 이름이 아니라 범주다)
      if (c.field === 'status.category') {
        const ids = statuses.filter((s) => values.includes(s.category)).map((s) => s.id)
        if (c.op === '=' || c.op === 'in') return { statusId: { in: ids } }
        if (c.op === '!=' || c.op === 'not in') return { statusId: { notIn: ids } }
        return null
      }

      if (c.field === 'label') {
        if (c.op === '=' || c.op === 'in') return { labels: { hasSome: values } }
        if (c.op === '!=' || c.op === 'not in') return { NOT: { labels: { hasSome: values } } }
        if (c.op === 'is empty') return { labels: { isEmpty: true } }
        if (c.op === 'is not empty') return { NOT: { labels: { isEmpty: true } } }
        return null
      }

      if (c.field === 'text') {
        const q = values[0] ?? ''
        return { OR: [{ title: { contains: q, mode: 'insensitive' } }, { descript: { contains: q, mode: 'insensitive' } }] }
      }

      if (!column) return null

      const cast = (v: string): unknown => {
        if (def.kind === 'number') {
          const n = Number(v)
          if (Number.isNaN(n)) { notices.push(`«${v}»는 숫자가 아닙니다.`); return -1 }
          return n
        }
        if (def.kind === 'date') {
          const d = new Date(v)
          if (Number.isNaN(d.getTime())) { notices.push(`«${v}»는 날짜가 아닙니다. YYYY-MM-DD 로 씁니다.`); return new Date(0) }
          return d
        }
        return v
      }

      switch (c.op) {
        case '=': return { [column]: cast(values[0] ?? '') }
        case '!=': return { NOT: { [column]: cast(values[0] ?? '') } }
        case 'in': return { [column]: { in: values.map(cast) } }
        case 'not in': return { [column]: { notIn: values.map(cast) } }
        case '>': return { [column]: { gt: cast(values[0] ?? '') } }
        case '<': return { [column]: { lt: cast(values[0] ?? '') } }
        case '>=': return { [column]: { gte: cast(values[0] ?? '') } }
        case '<=': return { [column]: { lte: cast(values[0] ?? '') } }
        case 'is empty': return { [column]: null }
        case 'is not empty': return { NOT: { [column]: null } }
        default: return null
      }
    }

    const walk = (n: QueryNode): Record<string, unknown> | null => {
      if (n.kind === 'cond') return compileCond(n)
      const parts = n.nodes.map(walk).filter((x): x is Record<string, unknown> => x !== null)
      if (parts.length === 0) return null
      if (parts.length === 1) return parts[0]
      return n.join === 'and' ? { AND: parts } : { OR: parts }
    }

    return { where: walk(node) ?? {}, notices }
  }

  /**
   * `POST /api/issues/query/draft` — 자연어 → 조건 AI 초안.
   *
   * 모델에게 **계약의 조건식**으로 받고 계약 파서로 읽는다(`query-draft.ts`). 돌려주는 `text` 는
   * 화면이 «적용»할 때 그대로 `parseQuery` 하는 글이다 — 서버가 읽지 못한 답은 초안으로 내보내지 않는다.
   * 상태·스프린트·에픽 이름은 **이 프로젝트의 것**만 싣는다.
   */
  async draft(projectId: string, prompt: string, userId: string) {
    const runs = new RunService(this.prisma)
    if (!(await runs.checkAiAvailable())) {
      return { runId: null, q: null, text: '', explain: [], reason: 'ai_unavailable' }
    }

    const [statuses, sprints, epics] = await Promise.all([
      this.prisma.status.findMany({ where: { projectId }, select: { name: true }, orderBy: { order: 'asc' } }),
      this.prisma.sprint.findMany({ where: { projectId, state: { not: 'closed' } }, select: { name: true } }),
      this.prisma.issue.findMany({ where: { projectId, level: 'epic', archived: false }, select: { title: true } }),
    ])
    const systemPrompt = draftSystemPrompt({
      statuses: statuses.map((s) => s.name),
      sprints: sprints.map((s) => s.name),
      epics: epics.map((e) => e.title),
    })

    const runId = await runs.createRun({ kind: 'query_draft', originKind: 'session', originId: userId, actorId: userId, input: { prompt } as any })

    let raw = ''
    try {
      raw = await runs.callLlm(userId, `자연어: "${prompt}"`, systemPrompt)
    } catch {
      await runs.failRun(runId, 'llm_error')
      return { runId, q: null, text: '', explain: [], reason: 'llm_error' }
    }
    const read = readDraft(raw)
    if (!read.ok) {
      await runs.failRun(runId, 'llm_parse_error')
      return { runId, q: null, text: '', explain: [], reason: 'unparsable' }
    }
    await runs.createArtifact(runId, 'query', { q: read.node, text: read.text, explain: read.explain } as any, [{ kind: 'text', refId: prompt, quote: prompt }])
    await runs.completeRun(runId)
    return { runId, q: read.node, text: read.text, explain: read.explain }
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
