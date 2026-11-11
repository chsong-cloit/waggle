import { Injectable, Logger } from '@nestjs/common'
import { PrismaService } from '../../prisma.service.js'
import { loadConfig } from '../../config.js'
import { openSecret } from '../../secret-box.js'
import { repoCodeSection, type Section } from '../llm/grounding.js'
import { codeTerms, excerptAround, rankHits } from './code-query.js'
import { guardedGet } from './egress-get.js'
import { hostFor } from './hosts.js'
import { hostHttp } from './http.js'
import { REPO_TOKEN_BOX } from './repo.service.js'

/** 한 번에 싣는 파일 수 — 파일마다 호스트 호출 하나다. */
const MAX_FILES = 4
/** 파일 하나에서 싣는 글자 수. */
const FILE_CHARS = 3_000
/** 한 턴에 보는 연결 수 — 저장소가 여럿이어도 앞의 둘만 찾는다. */
const MAX_REPOS = 2

/** 무엇을 찾아 무엇을 실었나 — 실행 단계에 그대로 남는다(조용히 싣지 않는다 — A-9). */
export interface CodeContextReport {
  repos: string[]
  /** 찾은 낱말 — 물음에서 규칙으로 뽑았다 */
  terms: string[]
  /** 실린 파일 */
  files: Array<{ repo: string; path: string; lines: string; partial: boolean }>
  /** 못 찾았거나 못 닿았을 때의 사정 */
  note: string | null
}

/**
 * **코드에 묻기** (R-140) — 물음과 맞는 저장소의 코드를 근거 절로 내준다.
 *
 * 부르는 곳은 문서 세션의 턴이다(worker). 사람이 그 세션에서 «코드 저장소도 읽기» 를 켰을 때만 온다.
 * 낱말은 모델 없이 규칙으로 뽑고(`code-query.ts`), 호스트의 검색으로 찾고, 맞은 자리 둘레만 읽어 싣는다.
 *
 * **읽기만 한다**(A-17) · **기본 브랜치만 본다** — 아직 머지되지 않은 가지의 코드는 팀의 코드가 아니다.
 * 못 닿거나 못 찾아도 턴은 그대로 간다 — 코드 없이 답하게 두고, 왜 없는지를 실행 단계에 남긴다.
 */
@Injectable()
export class RepoCodeService {
  private readonly log = new Logger('repo')

  constructor(private readonly prisma: PrismaService) {}

  /** 이 프로젝트에 연결된 저장소 이름들 — 화면이 «코드 저장소도 읽기» 를 그릴지 정한다(없으면 그리지 않는다). */
  async reposOf(projectId: string | null): Promise<string[]> {
    if (!projectId) return []
    const rows = await this.prisma.repoConnection.findMany({
      where: { projectId }, orderBy: { createdAt: 'asc' }, take: MAX_REPOS, select: { repo: true },
    })
    return rows.map((r) => r.repo)
  }

  /** 물음과 맞는 코드. 연결이 없으면 `null`(보고할 것도 없다). */
  async contextFor(projectId: string | null, prompt: string): Promise<{ sections: Section[]; report: CodeContextReport } | null> {
    if (!projectId) return null
    const conns = await this.prisma.repoConnection.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' }, take: MAX_REPOS })
    if (conns.length === 0) return null

    const terms = codeTerms(prompt)
    const report: CodeContextReport = { repos: conns.map((c) => c.repo), terms, files: [], note: null }
    if (terms.length === 0) {
      report.note = '물음에서 찾을 낱말을 뽑지 못했습니다 — 함수·파일 이름을 적어 주면 찾습니다.'
      return { sections: [], report }
    }

    const sections: Section[] = []
    const problems: string[] = []
    // 파일 수는 연결끼리 나눈다 — 저장소 하나가 자리를 다 먹지 않게
    const perRepo = Math.max(1, Math.floor(MAX_FILES / conns.length))
    for (const conn of conns) {
      try {
        const token = openSecret(REPO_TOKEN_BOX, conn.token)
        if (token === null) throw new Error('저장된 토큰을 읽지 못했습니다.')
        const host = hostFor(conn.provider)
        const http = hostHttp(conn.baseUrl, host.headers(token), loadConfig().REPO_TIMEOUT_MS, guardedGet)
        const opts = { baseUrl: conn.baseUrl, defaultBranch: conn.defaultBranch }
        const perTerm = []
        for (const term of terms) perTerm.push(await host.search(http, conn.repo, term, opts))
        for (const hit of rankHits(perTerm, perRepo)) {
          const text = await host.file(http, conn.repo, hit.path, conn.defaultBranch)
          // 파일을 못 읽었으면(이진 · 너무 큼 · 권한) 검색이 준 조각이라도 싣는다
          const source = text ?? hit.fragment
          if (!source.trim()) continue
          const ex = text ? excerptAround(text, terms, FILE_CHARS) : { body: source.slice(0, FILE_CHARS), startLine: 1, endLine: 1, partial: true }
          sections.push(repoCodeSection({
            repo: conn.repo, path: hit.path,
            // 주소는 호스트에서 온 글자다 — http · https 가 아니면 가리키지 않는다
            url: /^https?:\/\//i.test(hit.url) ? hit.url.split('#')[0]!.slice(0, 2_000) : `${conn.repo}/${hit.path}`,
            startLine: ex.startLine, endLine: ex.endLine, body: ex.body,
          }))
          report.files.push({
            repo: conn.repo, path: hit.path,
            lines: text ? `${ex.startLine}–${ex.endLine}` : '조각',
            partial: ex.partial,
          })
        }
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e)
        this.log.warn(`코드를 찾지 못했습니다(${conn.repo}): ${reason}`)
        problems.push(`${conn.repo} — ${reason}`)
      }
    }
    if (problems.length > 0) report.note = problems.join(' · ')
    else if (sections.length === 0) report.note = `«${terms.join('» · «')}» 로 찾았지만 맞는 코드가 없었습니다.`
    return { sections, report }
  }
}

/** 실행 단계의 한 줄 — 팀 문서 보고(`reportLabel`)와 같은 말투. */
export function codeReportLabel(r: CodeContextReport): string {
  if (r.files.length === 0) return `저장소 코드 — 실린 것 없음${r.note ? ` (${r.note})` : ''}`
  return `저장소 코드 ${r.files.length}곳 — «${r.terms.join('» · «')}» 로 찾음`
}
