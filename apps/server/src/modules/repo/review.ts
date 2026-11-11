import type { HostDiffFile } from './host.js'

/**
 * **PR 을 팀 문서에 비춰 보기** — 변경 내용을 모델에 실을 모양으로 줄이고, 모델의 답을 다듬는다(DB·호스트·모델 없음).
 *
 * 일반 리뷰 봇과 다른 것은 하나다: **팀 문서가 근거다.** 「이 줄은 팀 문서의 이 절과 어긋난다」 만 말하고,
 * 근거를 못 댄 지적은 버린다(A-12) — 모델의 취향은 팀의 규칙이 아니다.
 *
 * ⚠ 런타임 import 가 없다 — 단위 시험(`repo-review.unit.ts`)이 이 파일을 바로 읽는다.
 */

/** 파일 하나에서 싣는 변경의 글자 수 상한. 넘으면 앞부분만 싣고 잘랐다고 적는다. */
export const DIFF_FILE_CHARS = 6_000
/** 변경 전체에서 싣는 글자 수 상한 — 팀 문서가 실릴 자리를 남긴다. */
export const DIFF_TOTAL_CHARS = 24_000

export interface ClippedDiff {
  /** 프롬프트에 실리는 글 */
  text: string
  /** 실린 파일 */
  shown: string[]
  /** 자리가 모자라 못 실은 파일 · 조각이 없는 파일(이진 등) */
  skipped: string[]
  /** 앞부분만 실린 파일이 있다 */
  clipped: boolean
}

/**
 * 변경 내용을 예산 안으로. **조용히 자르지 않는다** — 무엇을 못 봤는지를 돌려주고, 화면이 «일부만 봤습니다» 를 말한다.
 * 큰 파일 하나가 자리를 다 먹지 않게 파일마다 상한을 둔다.
 */
export function clipDiff(files: readonly HostDiffFile[], total = DIFF_TOTAL_CHARS, perFile = DIFF_FILE_CHARS): ClippedDiff {
  const parts: string[] = []
  const shown: string[] = []
  const skipped: string[] = []
  let used = 0
  let clipped = false
  for (const f of files) {
    const patch = f.patch.trim()
    if (!patch) {
      skipped.push(f.path)
      continue
    }
    const room = total - used
    // 머리 줄과 몇 줄도 못 실을 만큼 남았으면 그 뒤는 전부 못 본 것이다
    if (room < 200) {
      skipped.push(f.path)
      continue
    }
    const limit = Math.min(perFile, room)
    const body = patch.length > limit ? `${patch.slice(0, limit)}\n… (이 파일의 나머지 ${patch.length - limit}자는 싣지 못했습니다)` : patch
    if (patch.length > limit) clipped = true
    parts.push(`### ${f.path} (${f.status})\n${body}`)
    shown.push(f.path)
    used += body.length
  }
  return { text: parts.join('\n\n'), shown, skipped, clipped }
}

export type ReviewSeverity = 'must' | 'should'

export interface ReviewFinding {
  path: string
  /** 새 파일 기준 줄 번호. 모델이 못 짚었으면 `null` — 지어내지 않는다 */
  line: number | null
  severity: ReviewSeverity
  comment: string
}

/**
 * 모델이 낸 지적 하나를 다듬는다. 쓸 수 없으면 `null`.
 *
 * - **실린 파일의 것만** 받는다 — 보지도 않은 파일을 지적하면 그건 지어낸 것이다.
 * - 줄 번호는 양의 정수만. 아니면 비운다.
 * - 무게는 둘뿐이다: `must`(문서가 «해야 한다» 고 한 것을 어겼다) · `should`(살펴볼 것). 모르는 값은 `should`.
 */
export function normalizeFinding(raw: unknown, shown: readonly string[]): ReviewFinding | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const comment = typeof r.comment === 'string' ? r.comment.trim().slice(0, 1_000) : ''
  if (!comment) return null
  const given = typeof r.path === 'string' ? r.path.trim().replace(/^[ab]\//, '') : ''
  const path = shown.find((p) => p === given) ?? shown.find((p) => given !== '' && (p.endsWith(`/${given}`) || given.endsWith(`/${p}`)))
  if (!path) return null
  const line = typeof r.line === 'number' && Number.isInteger(r.line) && r.line > 0 ? r.line : null
  return { path, line, severity: r.severity === 'must' ? 'must' : 'should', comment }
}

/** 변경에서 뽑은 «무슨 일인가» 의 글 — 팀 문서를 고르는 기준이 된다(경로의 마디와 PR 제목). */
export function reviewQuery(title: string, paths: readonly string[]): string {
  const words = new Set<string>()
  for (const p of paths) for (const part of p.split(/[/._-]+/)) if (part.length >= 3) words.add(part)
  return [title, [...words].slice(0, 60).join(' ')].join('\n')
}
