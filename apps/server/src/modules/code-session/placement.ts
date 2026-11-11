/**
 * **코딩이 먼저다 — 이슈·에픽은 따라온다.**
 *
 * 예전에는 에픽을 만들고, 이슈를 만들고, 그 이슈에서 세션을 열어야 코딩이 시작됐다. 관리가 코딩의 입장권이었다.
 * 이제 폴더와 첫 말만으로 시작한다. 그 첫 말이 «어느 이슈의 일인가» 는 여기서 정한다 — 하던 이슈를 잇는 말이면
 * 그 이슈에 붙이고, 아니면 새 이슈를 세워 맞는 에픽에 묶는다.
 *
 * 이 파일은 Nest·Prisma·모델을 모른다 — **물을 글을 짓고(`placementPrompt`), 받은 답을 믿을 수 있는 모양으로
 * 고르는 일(`resolvePlacement`)** 만 한다. 단위 시험(`test/placement.unit.ts`)이 그대로 부른다.
 *
 * 모델의 답은 «제안» 이다. 준 번호 밖의 이슈·에픽은 버리고(없는 것을 지어내도 붙지 않는다), 모델이 답하지
 * 못했거나 엉뚱한 답을 내도 **코딩은 시작돼야 한다** — 그때는 이 폴더에서 앞서 쓰던 에픽, 없으면 새 에픽으로 간다.
 */

/** 고를 수 있는 에픽 한 줄. */
export interface EpicCandidate {
  id: string
  key: string
  title: string
  /** 이 폴더에서 앞서 연 세션이 쓰던 에픽인가 — 같은 저장소의 일은 같은 에픽일 가능성이 높다. */
  usedHere?: boolean
}

/** 이어서 할 수 있는 이슈 한 줄 — 이 사람의 끝나지 않은 이슈. */
export interface IssueCandidate {
  id: string
  key: string
  title: string
  epicId: string | null
}

/** 새로 세울 수 있는 이슈 타입 — 에픽·하위 이슈는 여기서 만들지 않는다. */
export const PLACED_ISSUE_TYPES = ['task', 'bug', 'story'] as const
export type PlacedIssueType = (typeof PLACED_ISSUE_TYPES)[number]

/** 정해진 자리 — 이슈(있던 것 또는 새로 세울 것)와 에픽(있던 것 또는 새로 세울 것). */
export interface Placement {
  issue:
    | { existing: IssueCandidate }
    | { create: { title: string; type: PlacedIssueType; dod: string[] } }
  epic:
    | { existing: EpicCandidate }
    | { create: { title: string } }
  /** 무엇이 정했나 — `model` 모델의 답 · `fallback` 모델 없이(답이 없거나 못 읽을 답). 화면과 기록이 말한다. */
  by: 'model' | 'fallback'
}

const TITLE_MAX = 80
const DOD_MAX = 6

/** 첫 말에서 제목 — 첫 줄, 길면 자른다. `/스킬 …` 의 빗금 명령은 떼지 않는다(사람이 친 그대로가 제목이다). */
export function titleFromInput(input: string): string {
  const line = input.split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1)}…` : line
}

/** 폴더 경로에서 에픽 이름 — 마지막 마디(저장소 이름). */
export function epicTitleFromFolder(folder: string | null | undefined): string | null {
  const last = (folder ?? '').trim().replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''
  return last && last !== '~' ? last : null
}

/**
 * 폴더 이름과 **같은 이름의 에픽** — 폴더 승인 기록이 없는 자리(바깥 도구 · 처음 쓰는 폴더)의 «이 폴더의 에픽».
 *
 * 모델이 답하지 못하면 폴더 이름으로 에픽을 세운다. 그 에픽을 다음에 다시 찾지 못하면 같은 이름의 에픽이
 * 부를 때마다 하나씩 더 선다 — 그래서 이름으로 되찾는다(대소문자·앞뒤 공백 무시).
 */
export function epicByFolderName<T extends { title: string }>(epics: T[], folder: string | null | undefined): T | null {
  const want = epicTitleFromFolder(folder)?.toLowerCase()
  return want ? epics.find((e) => e.title.trim().toLowerCase() === want) ?? null : null
}

/**
 * 모델에게 물을 글. 후보에는 `E1`·`I1` 번호를 붙인다 — 모델이 id 를 베끼다 틀리지 않게, 그리고
 * 없는 이슈를 지어내면 번호가 안 맞아 버려지게.
 */
export function placementPrompt(input: string, epics: EpicCandidate[], issues: IssueCandidate[]): string {
  const epicNo = new Map(epics.map((e, i) => [e.id, `E${i + 1}`]))
  const epicLines = epics.length > 0
    ? epics.map((e, i) => `[E${i + 1}] ${e.key} ${e.title}${e.usedHere ? ' (이 폴더에서 앞서 쓰던 에픽)' : ''}`)
    : ['(없음)']
  const issueLines = issues.length > 0
    ? issues.map((x, i) => `[I${i + 1}] ${x.key} ${x.title}${x.epicId && epicNo.has(x.epicId) ? ` (에픽 ${epicNo.get(x.epicId)})` : ''}`)
    : ['(없음)']
  return [
    '개발자가 코딩 세션을 시작하며 한 첫 요청입니다. 이 일이 어느 이슈·어느 에픽의 일인지 정하세요.',
    '',
    '규칙:',
    '- 요청이 아래 «하던 이슈» 중 하나를 **이어서 하는 일**이면 그 번호를 issue 에 적으세요. 비슷한 주제일 뿐이면 새 이슈입니다.',
    '- 새 이슈면 issue 에 "new" 를 적고, title(한 줄 · 무엇을 하는지) · type(task | bug | story) · dod(끝났다고 볼 조건 2~4개)를 채우세요.',
    '- epic 에는 이 일이 속할 에픽 번호를 적으세요. 맞는 에픽이 없으면 "new" 와 epicTitle(새 에픽 이름)을 적으세요.',
    '- 목록에 없는 번호를 지어내지 마세요.',
    '',
    `요청:\n${input.trim().slice(0, 4000)}`,
    '',
    `에픽:\n${epicLines.join('\n')}`,
    '',
    `하던 이슈:\n${issueLines.join('\n')}`,
    '',
    'JSON 하나로만 답하세요.',
    '형식: {"issue":"I1 또는 new","title":"새 이슈 제목","type":"task","dod":["완료 조건"],"epic":"E1 또는 new","epicTitle":"새 에픽 이름"}',
  ].join('\n')
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** `I3` · `[I3]` · `i3` → 3번째. 그 밖의 글(「I1 또는 new」 같은 견본 그대로)은 번호가 아니다. */
function pick<T>(raw: unknown, letter: 'E' | 'I', list: T[]): T | null {
  const m = text(raw).match(new RegExp(`^\\[?${letter}(\\d+)\\]?$`, 'i'))
  if (!m) return null
  return list[Number(m[1]) - 1] ?? null
}

/**
 * 모델의 답을 **믿을 수 있는 자리**로 고른다.
 *
 * - 이슈: 번호가 후보에 있으면 그 이슈. 아니면 새 이슈 — 제목은 답의 것, 없으면 첫 말의 첫 줄.
 * - 에픽: 있던 이슈를 이으면 **그 이슈의 에픽**이 이긴다(이슈가 이미 그 에픽에 있다). 아니면 답의 번호,
 *   답이 "new" 면 새 에픽, 답을 못 읽었으면 이 폴더에서 쓰던 에픽 → 폴더 이름의 새 에픽 → 첫 말의 새 에픽.
 */
export function resolvePlacement(
  answer: unknown,
  input: string,
  epics: EpicCandidate[],
  issues: IssueCandidate[],
  folder?: string | null,
): Placement {
  const a = (answer && typeof answer === 'object' && !Array.isArray(answer) ? answer : {}) as Record<string, unknown>
  const readable = answer !== null && typeof answer === 'object' && !Array.isArray(answer)

  const existingIssue = pick(a.issue, 'I', issues)
  const type = (PLACED_ISSUE_TYPES as readonly string[]).includes(text(a.type)) ? (text(a.type) as PlacedIssueType) : 'task'
  const dod = (Array.isArray(a.dod) ? a.dod : []).map(text).filter(Boolean).slice(0, DOD_MAX)
  // 견본을 그대로 돌려준 답(「새 이슈 제목」)은 제목이 아니다 — 첫 말에서 뽑는다
  const said = text(a.title)
  const title = (said && said !== '새 이슈 제목' ? said.slice(0, TITLE_MAX) : '') || titleFromInput(input) || '코딩 세션 작업'
  const issue: Placement['issue'] = existingIssue
    ? { existing: existingIssue }
    : { create: { title, type, dod: dod.filter((d) => d !== '완료 조건') } }

  const usedHere = epics.find((e) => e.usedHere) ?? null
  const ofIssue = existingIssue?.epicId ? epics.find((e) => e.id === existingIssue.epicId) ?? null : null
  const picked = pick(a.epic, 'E', epics)
  const saidNew = text(a.epic).toLowerCase() === 'new'
  const newTitle = text(a.epicTitle)

  let epic: Placement['epic']
  let trusted = readable
  if (ofIssue) epic = { existing: ofIssue }
  else if (picked) epic = { existing: picked }
  else if (saidNew && newTitle && newTitle !== '새 에픽 이름') epic = { create: { title: newTitle.slice(0, TITLE_MAX) } }
  else {
    // 답이 없거나 못 읽을 답 — 코딩은 시작돼야 한다. 같은 폴더의 일은 같은 에픽으로 본다.
    trusted = false
    epic = usedHere
      ? { existing: usedHere }
      : { create: { title: epicTitleFromFolder(folder) ?? title } }
  }

  return { issue, epic, by: trusted ? 'model' : 'fallback' }
}
