import { DELEGATION_BRANCH_PREFIX } from '@waggle/contracts'
import type { HostFileChange } from '../repo/host-write.js'

/**
 * 맡긴 일의 **글과 이름** — 가지 이름 · 모델에게 주는 첫 말 · 커밋 메시지 · PR 의 제목과 본문(T-20).
 *
 * DB 도 호스트도 모른다(단위 시험 `delegation-brief.unit.ts`). 호스트에 올라가는 글(커밋 · PR)은 사람이 읽는 글이라
 * 화면 문구와 같은 규칙을 따른다(T-19). 모델에게 주는 첫 말은 그 규칙의 대상이 아니다.
 *
 * ⚠ 런타임 import 는 계약뿐이다 — 단위 시험이 이 파일을 바로 읽는다.
 */

export interface BriefIssue {
  key: string
  title: string
  description: string
  /** 완료 조건 — 켜지지 않은 것만 준다 */
  dod: string[]
}

/** 작업 공간이 말한 바뀐 파일 하나(`WorkspaceClient.changes`). */
export interface ChangedFile {
  path: string
  status: 'A' | 'M' | 'D'
  executable?: boolean
  contentBase64?: string
}

/**
 * 가지 이름 — `waggle/WGL-142-9k2m4x`.
 *
 * - **이슈 키가 들어간다.** 앞서 만든 연동(`repo/keys.ts`)이 가지와 PR 을 이 키로 이슈에 붙인다.
 * - 끝의 여섯 글자는 맡김 id 의 끝이다 — 같은 이슈를 다시 맡겨도 가지가 겹치지 않는다.
 * - 제목을 넣지 않는다. 한글 · 공백 · 기호가 섞인 가지 이름은 호스트마다 다르게 받는다.
 */
export function branchName(issueKey: string, delegationId: string): string {
  return `${DELEGATION_BRANCH_PREFIX}${issueKey}-${delegationId.slice(-6).toLowerCase()}`
}

/** 이 가지가 맡김의 가지인가 — 쓰는 길은 이것이 참일 때만 부른다. 기본 브랜치와 같으면 거짓이다. */
export function writableBranch(branch: string, baseBranch: string): boolean {
  if (!branch.startsWith(DELEGATION_BRANCH_PREFIX) || branch === baseBranch) return false
  const rest = branch.slice(DELEGATION_BRANCH_PREFIX.length)
  // 주소에 그대로 들어간다 — 다른 길을 가리킬 글자를 받지 않는다
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(rest) && !rest.includes('..')
}

/** 설명이 길면 이만큼만 싣는다 — 첫 말이 맥락 예산을 혼자 먹지 않게. */
const DESCRIPTION_CHARS = 6_000

/**
 * 모델에게 주는 **첫 말.** 세션의 첫 턴으로 들어간다.
 *
 * 앞에 사람이 없다는 것과, 올리는 일은 서버가 한다는 것을 말해 준다 — 모르면 모델은 물어보고 기다리거나
 * `git push` 를 하려다 실패한 것을 고치느라 턴을 쓴다.
 */
export function firstPrompt(issue: BriefIssue, branch: string, baseBranch: string): string {
  const description = issue.description.trim()
  const clipped = description.length > DESCRIPTION_CHARS
    ? `${description.slice(0, DESCRIPTION_CHARS)}\n(설명이 길어 앞부분만 실었습니다. 전체는 read_issue 로 읽으세요.)`
    : description
  return [
    `이슈 ${issue.key} 를 맡았습니다. 이 이슈가 끝나도록 코드를 고치세요.`,
    '',
    `## ${issue.key} ${issue.title}`,
    clipped || '(설명 없음)',
    ...(issue.dod.length > 0 ? ['', '완료 조건:', ...issue.dod.map((d) => `- ${d}`)] : []),
    '',
    '## 일하는 방식',
    `- 작업 폴더는 서버 작업 공간입니다. 저장소의 ${baseBranch} 브랜치를 방금 받아 온 상태입니다.`,
    '- 앞에 사람이 없습니다. 묻고 기다리지 말고 판단해서 끝까지 진행하세요. 판단한 근거와 남은 일은 이슈의 코멘트로 남기세요.',
    `- 턴이 끝나면 바뀐 파일이 브랜치 ${branch} 에 올라가고 PR 이 열립니다. 직접 올리지 마세요(git push 는 여기서 되지 않습니다).`,
    '- 시험이나 타입 검사가 있으면 돌려 보고, 결과를 코멘트에 적으세요. 못 돌렸으면 못 돌렸다고 적으세요.',
    '- 이 이슈와 상관없는 파일은 고치지 마세요.',
  ].join('\n')
}

const TITLE_CHARS = 180

/** PR 제목 — 이슈 키가 앞에 온다(연동이 이 키로 이슈에 붙인다). */
export function changeTitle(issue: { key: string; title: string }): string {
  const title = issue.title.replace(/\s+/g, ' ').trim()
  return `${issue.key} ${title.length > TITLE_CHARS ? `${title.slice(0, TITLE_CHARS)}...` : title}`
}

/** 커밋 메시지 — 첫 커밋은 이슈의 제목, 그 뒤는 몇 번째로 이어 고친 것인지. */
export function commitMessage(issue: { key: string; title: string }, nth: number): string {
  const head = changeTitle(issue)
  return nth <= 1 ? head : `${head} (이어서 고침 ${nth})`
}

/**
 * PR 본문 — 누가 맡겼고 무엇으로 만들어졌는지. 세션의 내용은 싣지 않는다(A-10).
 * `issueUrl` 은 서버가 바깥 주소를 알 때만 있다(`APP_URL`).
 */
export function changeBody(input: { issueKey: string; by: string; issueUrl: string | null; skipped: string[] }): string {
  return [
    `Waggle 에서 ${input.by} 님이 이슈 ${input.issueKey} 를 AI에게 맡겨 만든 변경입니다.`,
    ...(input.issueUrl ? ['', `이슈: ${input.issueUrl}`] : []),
    '',
    '사람이 확인한 변경이 아닙니다. 머지하기 전에 읽어 보세요.',
    ...(input.skipped.length > 0 ? ['', '올리지 못한 파일:', ...input.skipped.map((s) => `- ${s}`)] : []),
  ].join('\n')
}

/** 작업 공간의 말(`A` · `M` · `D`)을 호스트에 쓰는 포트의 말로. */
export function toHostFiles(files: ChangedFile[]): HostFileChange[] {
  return files.map((f) => f.status === 'D'
    ? { path: f.path, action: 'delete' as const }
    : {
        path: f.path,
        action: f.status === 'A' ? 'create' as const : 'update' as const,
        contentBase64: f.contentBase64 ?? '',
        executable: f.executable === true,
      })
}

/** 올리지 못한 파일을 맡김 줄에 적을 한 문장으로. 없으면 `null`. */
export function skippedNote(skipped: Array<{ path: string; reason: string }>): string | null {
  if (skipped.length === 0) return null
  const shown = skipped.slice(0, 5).map((s) => s.path).join(', ')
  return `올리지 못한 파일 ${skipped.length}개: ${shown}${skipped.length > 5 ? ' 외' : ''}. ${skipped[0]!.reason}`
}
