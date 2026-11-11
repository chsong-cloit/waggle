/**
 * 바깥 AI 에게 돌려주는 **일의 모양** — 이슈 · 스프린트를 MCP 도구 결과로 옮기고, 바깥 AI 가 준 말
 * (완료 조건 번호 · 옮길 상태 이름)을 Waggle 의 것과 대조한다.
 *
 * 받는 쪽은 Claude Code · Cursor 같은 바깥 AI 다. 그쪽은 Waggle 의 보드를 모른다 — 그래서 돌려주는 글마다
 * **무엇이 저절로 움직였고 다음에 무엇을 부르면 되는지**를 적는다. 완료 조건에는 번호를 붙인다: 바깥 AI 가
 * id 를 베끼다 틀리지 않게, 그리고 없는 조건을 지어내면 번호가 안 맞아 버려지게(`placement.ts` 와 같은 생각).
 *
 * 이 파일은 DB 도 SDK 도 모른다 — 단위 시험(`mcp-work.unit.ts`)이 그대로 부른다.
 */

export interface DodItem {
  id: string
  text: string
  checked: boolean
}

export interface StatusRow {
  id: string
  name: string
  category: string
  order: number
}

/** 이슈의 `dod` 칸(JSON) → 항목들. 모양이 다른 줄은 버린다. */
export function dodOf(raw: unknown): DodItem[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((d): d is Record<string, unknown> => !!d && typeof d === 'object')
    .map((d) => ({ id: String(d.id ?? ''), text: String(d.text ?? '').trim(), checked: d.checked === true }))
    .filter((d) => d.id && d.text)
}

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, '')

/**
 * 바깥 AI 가 «끝냈다» 고 한 완료 조건을 고른다 — **번호**(`1` · `#1` · `1.`)이거나 **조건 글의 일부**.
 *
 * 글로 줬는데 둘 이상에 맞으면 고르지 않는다(어느 것인지 모르는 체크는 켜지 않는다). 이미 켜진 것은
 * `already` 로 가른다 — 다시 켜 달라는 말은 실패가 아니다.
 */
export function pickDod(dod: DodItem[], refs: string[]): { turn: DodItem[]; already: DodItem[]; unknown: string[] } {
  const turn: DodItem[] = []
  const already: DodItem[] = []
  const unknown: string[] = []
  for (const raw of refs) {
    const ref = String(raw ?? '').trim()
    if (!ref) continue
    const no = ref.match(/^#?(\d+)\.?$/)
    let hit: DodItem | null = null
    if (no) hit = dod[Number(no[1]) - 1] ?? null
    else {
      const want = squash(ref)
      const found = dod.filter((d) => squash(d.text).includes(want) || want.includes(squash(d.text)))
      hit = found.length === 1 ? found[0]! : null
    }
    if (!hit) unknown.push(ref)
    else if (hit.checked) { if (!already.includes(hit)) already.push(hit) }
    else if (!turn.includes(hit)) turn.push(hit)
  }
  return { turn, already, unknown }
}

/**
 * 일을 마쳤을 때 **옮겨 볼 상태의 차례.**
 *
 * 상태 이름은 프로젝트가 정한다(A-13) — 그래서 이름으로 고르지 않는다. 지금 상태보다 **뒤에 있는** 상태를
 * 워크플로 순서대로 내놓고(«할 일» 범주로는 되돌아가지 않는다), 부르는 쪽이 전이 규칙이 허락하는 첫 것으로 옮긴다:
 * 「진행 중 → 리뷰 → 완료」 면 리뷰로, 리뷰가 없으면 완료로 간다.
 * `to` 를 줬으면 그 이름 하나만 — 없는 이름이면 `unknown` 으로 돌려 고를 수 있는 이름을 말하게 한다.
 */
export function advanceTargets(statuses: StatusRow[], currentId: string | null, to?: string): { targets: StatusRow[]; unknown?: string } {
  const sorted = [...statuses].sort((a, b) => a.order - b.order)
  if (to?.trim()) {
    const want = squash(to)
    const named = sorted.find((s) => squash(s.name) === want) ?? sorted.find((s) => s.id === to.trim())
    return named ? { targets: named.id === currentId ? [] : [named] } : { targets: [], unknown: to.trim() }
  }
  const at = sorted.findIndex((s) => s.id === currentId)
  return { targets: sorted.slice(at + 1).filter((s) => s.category !== 'todo') }
}

export interface IssueView {
  key: string
  title: string
  type: string
  status: string | null
  epic: string | null
  sprint: string | null
  dod: DodItem[]
}

/** 완료 조건 — 번호를 붙여서. `update_work` · `finish_work` 의 `done` 에 이 번호를 준다. */
export function renderDod(dod: DodItem[]): string {
  if (dod.length === 0) return '완료 조건: 없음'
  return ['완료 조건:', ...dod.map((d, i) => `${i + 1}. [${d.checked ? 'x' : ' '}] ${d.text}`)].join('\n')
}

/** 이슈 한 건 — 키 · 제목 · 지금 어디 있나 · 완료 조건. */
export function renderIssue(v: IssueView): string {
  const where = [
    v.status ? `상태 «${v.status}»` : null,
    v.epic ? `에픽 ${v.epic}` : '에픽 없음',
    v.sprint ? `스프린트 «${v.sprint}»` : '스프린트 밖',
  ].filter(Boolean).join(' · ')
  return [`${v.key} ${v.title} (${v.type})`, where, renderDod(v.dod)].join('\n')
}

export interface StartedView {
  issue: IssueView
  /** 무엇을 새로 세웠나 — 조용히 묶지 않는다. */
  issueCreated: boolean
  epicCreated: boolean
  /** 이번에 저절로 옮긴 상태. 안 옮겼으면 null. */
  movedTo: string | null
  /** 이 일이 읽을 수 있는 팀 문서 — 이 에픽 + 전체 공통, 최근에 바뀐 것부터. */
  docs: Array<{ id: string; title: string; savedAt: Date | string | null }>
}

const day = (v: Date | string | null): string => (v ? new Date(v).toISOString().slice(0, 10) : '')

/** `start_work` 의 답 — 어디에 붙였고, 무엇이 움직였고, 읽을 문서가 무엇이고, 다음에 무엇을 부르나. */
export function renderStarted(v: StartedView): string {
  const did = [
    v.issueCreated ? `이슈 ${v.issue.key} 을 새로 만들었습니다.` : `하던 이슈 ${v.issue.key} 을 이어 갑니다.`,
    v.epicCreated && v.issue.epic ? `에픽 ${v.issue.epic} 도 새로 만들었습니다.` : null,
    v.movedTo ? `상태를 «${v.movedTo}» 로 옮겼습니다.` : null,
  ].filter(Boolean).join(' ')
  const docs = v.docs.length > 0
    ? ['이 일이 볼 수 있는 팀 문서(최근에 바뀐 것부터) — 관련 있어 보이면 read_doc 으로 읽고 시작하세요:',
        ...v.docs.map((d) => `- ${d.title}${d.savedAt ? ` · 저장 ${day(d.savedAt)}` : ''} (id: ${d.id})`)].join('\n')
    : '이 일이 볼 수 있는 팀 문서가 아직 없습니다.'
  return [
    did,
    '',
    renderIssue(v.issue),
    '',
    docs,
    '',
    `다음: 중간에 남길 것이 있으면 update_work(issue: "${v.issue.key}"), 다 끝났으면 finish_work(issue: "${v.issue.key}") 를 부르세요. ` +
      '다른 개발자가 맞춰야 하는 것(API · 데이터 모양 · 화면 규칙)을 정했으면 publish_doc 으로 팀 문서에 올리세요.',
  ].join('\n')
}

export interface MyWorkView {
  sprint: { name: string; endsOn: Date | string; issueCount: number; issueDone: number } | null
  /** 내가 맡은 끝나지 않은 이슈 — 진행 중인 것부터. */
  issues: Array<{ key: string; title: string; status: string | null; category: string | null; epic: string | null; inSprint: boolean; dodDone: number; dodTotal: number }>
}

/** `my_work` 의 답 — 이번 스프린트와 내 일. */
export function renderMyWork(v: MyWorkView, now: Date = new Date()): string {
  const head = v.sprint
    ? `이번 스프린트: «${v.sprint.name}» · ${day(v.sprint.endsOn)} 까지(${Math.max(0, Math.ceil((new Date(v.sprint.endsOn).getTime() - now.getTime()) / 86_400_000))}일 남음) · 이슈 ${v.sprint.issueCount}건 중 ${v.sprint.issueDone}건 끝남`
    : '진행 중인 스프린트가 없습니다 — start_work 로 일을 시작하면 저절로 열립니다.'
  const line = (i: MyWorkView['issues'][number]) =>
    `- ${i.key} ${i.title} — ${[
      i.status ? `«${i.status}»` : null,
      i.epic ? `에픽 ${i.epic}` : null,
      i.inSprint ? null : '스프린트 밖',
      i.dodTotal > 0 ? `완료 조건 ${i.dodDone}/${i.dodTotal}` : null,
    ].filter(Boolean).join(' · ')}`
  const doing = v.issues.filter((i) => i.category === 'doing')
  const todo = v.issues.filter((i) => i.category !== 'doing')
  return [
    head,
    '',
    doing.length > 0 ? ['하고 있는 일:', ...doing.map(line)].join('\n') : '하고 있는 일이 없습니다.',
    ...(todo.length > 0 ? ['', ['맡은 할 일:', ...todo.map(line)].join('\n')] : []),
  ].join('\n')
}
