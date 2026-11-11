/**
 * **스탠드업 초안** — 어제 한 일 · 오늘 할 일 · 막힌 것을 기록에서 짓는다(DB·모델 없음).
 *
 * 스탠드업 직전에 사람은 «어제 뭐 했더라» 를 떠올리려고 보드와 PR 목록을 뒤진다. 그 답은 이미 기록에 있다 —
 * 어느 이슈를 옮겼고, 어느 이슈로 코딩했고, 무엇이 머지됐고, 무엇이 기한을 넘겼는지. 여기서 그걸 세 묶음으로 줄 세운다(R-147).
 *
 * **모델이 요약하지 않는다.** 한 일을 지어내거나 부풀리면 안 된다 — 줄마다 그 근거가 되는 이슈가 있고, 없는 줄은 없다.
 * 왜 막혔는지 · 오늘 실제로 무엇을 할지는 기록에 없다 — 사람이 고쳐서 말한다(화면이 고칠 칸을 준다).
 *
 * ⚠ 런타임 import 가 없다 — 단위 시험(`standup.unit.ts`)이 이 파일을 바로 읽는다.
 */

export interface IssueRef {
  key: string
  title: string
}

/** 기록에서 읽은 것 — 서비스가 DB 에서 읽어 이 모양으로 준다. */
export interface StandupFacts {
  /** «완료» 범주로 옮긴 이슈 */
  finished: IssueRef[]
  /** «진행 중» 범주로 옮긴 이슈 */
  started: IssueRef[]
  /** 만든 이슈 */
  created: IssueRef[]
  /** 코딩 세션으로 요청을 보낸 이슈와 그 수 */
  coded: Array<IssueRef & { turns: number }>
  /** 머지된 PR(MR) — 내가 맡은 이슈에 붙은 것 */
  merged: Array<{ label: string; issue: IssueRef }>
  /** 지금 «진행 중» 범주인 내 이슈 */
  doing: Array<IssueRef & { status: string }>
  /** 이번 스프린트의 «할 일» 범주인 내 이슈 — 순위대로 */
  next: Array<IssueRef & { status: string }>
  /** 기한이 지난 내 이슈(끝나지 않은 것)와 지난 날수 */
  overdue: Array<IssueRef & { days: number }>
  /** «진행 중» 인데 며칠째 움직임이 없는 내 이슈 */
  stale: Array<IssueRef & { days: number }>
  /** 검사가 실패한 열린 PR — 내가 맡은 이슈에 붙은 것 */
  failing: Array<{ label: string; issue: IssueRef }>
}

export type DidTag = 'done' | 'progress' | 'created' | 'merged'
/** 꼬리표의 화면 말 — 보낼 글에도 이 말이 들어간다. */
export const DID_LABEL: Record<DidTag, string> = { done: '끝냄', progress: '진행', created: '만듦', merged: '머지' }

export interface StandupLine {
  /** 어제 한 일에만 붙는다 */
  tag?: DidTag
  issueKey: string
  title: string
  /** 덧붙임 — 「요청 4번」「진행 중」「기한이 3일 지났습니다」 */
  note: string
}

export interface Standup {
  did: StandupLine[]
  today: StandupLine[]
  blocked: StandupLine[]
}

/** 한 묶음에 보이는 줄 수 — 스탠드업은 한 사람에 한 분이다. */
export const MAX_LINES = 8
/** «진행 중» 인 이슈가 이만큼(근무일) 조용하면 막힌 것으로 본다. */
export const STALE_WORKDAYS = 3
/** 오늘 할 일에 «다음 것» 을 채우는 수 — 진행 중인 것이 없을 때만 넉넉히. */
const NEXT_WHEN_BUSY = 2

/**
 * 세 묶음으로 줄 세운다.
 *
 * - 어제 한 일: 한 이슈는 **한 줄**이다 — 끝낸 이슈를 «진행» 으로 또 적지 않는다. 차례는 끝냄 → 진행 → 머지 → 만듦.
 * - 오늘 할 일: 지금 진행 중인 것이 먼저, 그 뒤에 스프린트의 다음 것 조금.
 * - 막힌 것: 기한 지남 → 검사 실패 → 며칠째 조용함. 한 이슈는 가장 급한 사유 하나만.
 */
export function buildStandup(f: StandupFacts): Standup {
  const seen = new Set<string>()
  const did: StandupLine[] = []
  const push = (tag: DidTag, i: IssueRef, note = '') => {
    if (seen.has(i.key)) return
    seen.add(i.key)
    did.push({ tag, issueKey: i.key, title: i.title, note })
  }
  for (const i of f.finished) push('done', i)
  for (const i of f.coded) push('progress', i, `코딩 세션 요청 ${i.turns}번`)
  for (const i of f.started) push('progress', i, '시작')
  // 머지는 이슈가 이미 «끝냄» 으로 적혔어도 따로 적는다 — 무엇이 나갔는지는 다른 사실이다
  for (const m of f.merged) did.push({ tag: 'merged', issueKey: m.issue.key, title: m.issue.title, note: m.label })
  for (const i of f.created) push('created', i)

  const today: StandupLine[] = f.doing.map((i) => ({ issueKey: i.key, title: i.title, note: i.status }))
  const doingKeys = new Set(f.doing.map((i) => i.key))
  const room = f.doing.length > 0 ? NEXT_WHEN_BUSY : MAX_LINES
  for (const i of f.next.filter((n) => !doingKeys.has(n.key)).slice(0, room)) {
    today.push({ issueKey: i.key, title: i.title, note: i.status })
  }

  const blockedKeys = new Set<string>()
  const blocked: StandupLine[] = []
  const block = (i: IssueRef, note: string) => {
    if (blockedKeys.has(i.key)) return
    blockedKeys.add(i.key)
    blocked.push({ issueKey: i.key, title: i.title, note })
  }
  for (const i of f.overdue) block(i, `기한이 ${i.days}일 지났습니다`)
  for (const p of f.failing) block(p.issue, `${p.label} 검사 실패`)
  for (const i of f.stale) block(i, `${i.days}일째 움직임이 없습니다`)

  return { did: did.slice(0, MAX_LINES), today: today.slice(0, MAX_LINES), blocked: blocked.slice(0, MAX_LINES) }
}

const line = (l: StandupLine): string => `- ${l.tag ? `${DID_LABEL[l.tag]} ` : ''}${l.issueKey} ${l.title}${l.note ? ` (${l.note})` : ''}`

/** 복사하거나 채팅방에 보낼 글. 빈 묶음은 «없음» 이라고 적는다 — 빠뜨린 것과 없는 것을 가른다. */
export function standupText(s: Standup, sinceLabel: string): string {
  const part = (head: string, lines: StandupLine[]) => [head, ...(lines.length > 0 ? lines.map(line) : ['- 없음'])]
  return [
    ...part(`${sinceLabel} 한 일`, s.did), '',
    ...part('오늘 할 일', s.today), '',
    ...part('막힌 것', s.blocked),
  ].join('\n')
}

/** `YYYY-MM-DD` 의 요일 — 0 일요일 … 6 토요일. 날짜끼리의 셈이라 시간대와 무관하다. */
const weekday = (ymd: string): number => new Date(`${ymd}T00:00:00.000Z`).getUTCDay()
const shift = (ymd: string, days: number): string => {
  const d = new Date(`${ymd}T00:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * «어제» — **앞선 근무일**이다. 월요일의 어제는 금요일이고, 그 사이 주말에 한 일도 «어제 한 일» 에 든다.
 * 공휴일은 모른다(달력이 없다) — 쉬는 날 다음 날에는 «어제» 가 비어 보일 수 있다.
 */
export function previousWorkday(today: string): string {
  let d = shift(today, -1)
  while (weekday(d) === 0 || weekday(d) === 6) d = shift(d, -1)
  return d
}

/** `from` 다음 날부터 `to` 까지의 근무일 수 — 주말은 세지 않는다. */
export function workdaysBetween(from: string, to: string): number {
  let n = 0
  for (let d = shift(from, 1); d <= to; d = shift(d, 1)) if (weekday(d) !== 0 && weekday(d) !== 6) n += 1
  return n
}

/** 묶음의 머리말 — 어제가 바로 앞 날이면 «어제», 주말을 건넜으면 그 요일. */
export function sinceLabel(today: string, since: string): string {
  if (shift(today, -1) === since) return '어제'
  return `지난 ${['일', '월', '화', '수', '목', '금', '토'][weekday(since)]}요일부터`
}
