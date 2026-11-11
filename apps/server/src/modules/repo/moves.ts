import { josa, type CodeChangeState, type RepoMove, type RepoProvider } from '@waggle/contracts'

/**
 * **PR 사건이 이슈를 옮길 것인가** — 판정만 한다(DB·호스트 없음, 단위 시험 `repo-moves.unit.ts`).
 *
 * 실제로 옮기는 것은 `work` 의 전이 서비스다(`repo-sync.service.ts` 가 부른다). 여기서 정하는 것은 셋이다:
 *  ① 이 사건이 «열림» 인가 «머지» 인가, 아니면 아무 일도 아닌가(`changeEvent`)
 *  ② 옮긴다면 **어느 상태들을 차례로 시도할 것인가**(`planMove`)
 *  ③ 못 옮겼을 때 사람에게 뭐라고 말할 것인가(`blockedNote`)
 *
 * 상태 이름은 프로젝트가 정한다(A-13) — 여기서는 범주(`todo` · `doing` · `done`)와 id 만 본다.
 *
 * ⚠ 런타임 import 는 계약 패키지뿐이다(조사 고르기) — 단위 시험이 이 파일을 바로 읽는다.
 */

export type ChangeEvent = 'opened' | 'merged'

/**
 * 앞서 본 모습(`prev`)과 지금 온 모습으로 사건을 정한다.
 *
 * - **상태가 바뀐 때만** 사건이다. 같은 PR 이 웹훅으로도 주기 동기화로도 오고, 제목만 고쳐도 온다 —
 *   그때마다 옮기면 사람이 일부러 되돌려 놓은 이슈를 5분마다 다시 끌고 간다.
 * - 닫았다가 다시 연 것도 «열림» 이다.
 * - **연결하기 전의 일은 사건이 아니다.** 처음 맞출 때 지난 PR 백 개가 한꺼번에 들어온다 — 그것들이
 *   이슈를 옮기면 연결하는 순간 보드가 뒤집힌다. 처음 보는 PR 은 «연결한 뒤에 일어난 일» 일 때만 센다.
 */
export function changeEvent(
  prev: { state: string | null } | null,
  next: { state: CodeChangeState; updatedAt: string; mergedAt: string | null },
  connectedAt: Date,
): ChangeEvent | null {
  if (next.state === 'closed') return null
  if (prev?.state === next.state) return null
  if (!prev) {
    const at = new Date(next.state === 'merged' ? (next.mergedAt ?? next.updatedAt) : next.updatedAt)
    if (Number.isNaN(at.getTime()) || at < connectedAt) return null
  }
  return next.state === 'merged' ? 'merged' : 'opened'
}

export interface StatusLite {
  id: string
  name: string
  category: string
}

export type MovePlan =
  /** 옮길 일이 없다 — 이미 거기 있거나, 설정이 «옮기지 않음» 이거나, 되돌리는 방향이다. 사유를 남기지 않는다 */
  | { kind: 'skip' }
  /** 옮겨야 하는데 시도할 길조차 없다 — 사유를 «개발» 절에 남긴다 */
  | { kind: 'blocked'; to: string; reason: string }
  /** 이 상태들을 차례로 시도한다 — 전이 규칙이 허락하는 첫 것으로 간다 */
  | { kind: 'try'; candidates: StatusLite[] }

/** 화면은 호스트의 말을 쓴다 — GitHub 은 PR, GitLab 은 MR. */
export function changeWord(provider: RepoProvider): 'PR' | 'MR' {
  return provider === 'gitlab' ? 'MR' : 'PR'
}

/** 짧은 이름표 — `PR #128` · `MR !128`. 활동 이력과 «개발» 절이 같은 것을 쓴다. */
export function changeLabel(provider: RepoProvider, number: number | string): string {
  return provider === 'gitlab' ? `MR !${number}` : `PR #${number}`
}

/**
 * 어느 상태로 갈 것인가.
 *
 * `statuses` 는 프로젝트의 상태를 **보드 차례대로** 준다 — `auto` 는 그 차례의 첫 것부터 시도한다.
 *
 * 지키는 것:
 *  · **끝난 이슈를 되돌리지 않는다.** «완료» 범주의 이슈에 뒤늦게 PR 이 열려도 그대로 둔다 — 후속 수정은
 *    대개 새 이슈의 일이고, 아니라면 사람이 다시 연다.
 *  · `auto` 로 열렸을 때는 **«할 일» 범주에서만** 옮긴다. 이미 «진행 중» 범주 안에 있으면 그 안의 어느
 *    단계인지는 사람이 정한 것이다(«리뷰 중» 을 «진행 중» 으로 되돌리지 않는다).
 *  · 머지됐는데 **같은 이슈의 다른 PR 이 아직 열려 있으면** 기다린다 — 일이 덜 끝났다.
 */
export function planMove(
  event: ChangeEvent,
  target: RepoMove,
  now: StatusLite | null,
  statuses: StatusLite[],
  opts: { otherOpen: boolean; word: 'PR' | 'MR' },
): MovePlan {
  if (target.kind === 'off' || !now) return { kind: 'skip' }
  if (event === 'opened' && now.category === 'done') return { kind: 'skip' }

  if (target.kind === 'status') {
    const chosen = statuses.find((s) => s.id === target.statusId)
    if (!chosen) return { kind: 'blocked', to: '고른 상태', reason: '설정에서 고른 상태가 없어졌습니다.' }
    if (chosen.id === now.id) return { kind: 'skip' }
    if (event === 'merged' && opts.otherOpen) return { kind: 'blocked', to: chosen.name, reason: otherOpenReason(opts.word) }
    return { kind: 'try', candidates: [chosen] }
  }

  if (event === 'opened') {
    if (now.category !== 'todo') return { kind: 'skip' }
    const doing = statuses.filter((s) => s.category === 'doing')
    return doing.length > 0 ? { kind: 'try', candidates: doing } : { kind: 'skip' }
  }

  if (now.category === 'done') return { kind: 'skip' }
  const done = statuses.filter((s) => s.category === 'done')
  if (done.length === 0) return { kind: 'skip' }
  if (opts.otherOpen) return { kind: 'blocked', to: done[0]!.name, reason: otherOpenReason(opts.word) }
  return { kind: 'try', candidates: done }
}

function otherOpenReason(word: 'PR' | 'MR'): string {
  return `같은 이슈의 다른 ${word} 이 아직 열려 있습니다.`
}

/** 시도한 길이 전부 막혔을 때의 사유 — 규칙이 말한 것이 있으면 그것을, 없으면 «길이 없다» 를. */
export const NO_ROUTE = '이 상태에서 갈 수 있는 길이 워크플로에 없습니다.'

/** «개발» 절에 뜨는 한 줄. */
export function blockedNote(to: string, reason: string): string {
  return `«${to}» ${josa(to, '으로/로')} 옮기지 못했습니다 — ${reason}`
}
