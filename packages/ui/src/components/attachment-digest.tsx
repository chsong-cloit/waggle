import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'

/**
 * 첨부 요약 — **AI 가 이 파일을 무엇으로 알고 있나**를 사람에게 그대로 보여 준다.
 *
 * 왜 화면에 내나
 * ──────────────
 * 요약은 프롬프트 안에서만 쓰이는 값이 아니다. 「이 기획서 보고 정리해 줘」라고 시켰을 때
 * AI 가 엉뚱한 답을 하면, 사람이 확인할 곳이 있어야 한다 — 파일을 못 읽었는지, 읽었는데
 * 잘못 읽었는지는 **고치는 방법이 다르다.** 보이지 않으면 둘 다 「AI 가 멍청하다」가 된다.
 *
 * 그래서 요약을 그 자리에 적고, 틀렸으면 **다시 읽기**를 누를 수 있게 한다.
 * 붙일 때 AI 가 꺼져 있었거나 그림을 못 읽는 모델이었으면 요약은 그대로 굳는다 —
 * 누를 자리가 없으면 첨부를 지웠다 다시 올리는 수밖에 없다.
 *
 * 세 화면(팀 문서 · 이슈 · 문서 세션)이 **같은 조각**을 쓴다. 각자 그리면 「문서에서는
 * 요약이 보이는데 이슈에서는 안 보이는」 차이가 생기고, 그 차이는 설명되지 않는다.
 */
export interface AttachmentDigestRow {
  id: string
  filename: string
  bytes: number
  mimeType?: string
  /** `summaryState` 가 `ready` 가 아니면 여기 적힌 것은 요약이 아니라 **사유**다. */
  summary?: string | null
  /** pending · ready · unsupported · failed · null(옛 첨부 — 붙을 때 읽는 길이 없던 시절) */
  summaryState?: string | null
  /** 무엇으로 읽었나 — 모델 이름 또는 `plain`(모델 없이 기계가 센 것만). */
  summaryBy?: string | null
}

const STATE_LABEL: Record<string, string> = {
  pending: '읽는 중',
  ready: 'AI 가 읽음',
  // 「형식을 못 읽음」과 「열었지만 글자가 없음」이 둘 다 여기로 온다 — 칩은 한 낱말이고,
  // 어느 쪽인지는 아래 사유가 말한다.
  unsupported: 'AI 가 못 읽음',
  failed: '읽다 실패',
}

/**
 * 아직 읽는 중인 첨부가 있으면 잠시 뒤 다시 물어본다.
 *
 * 요약은 올리기를 붙잡아 두지 않으려고 뒤에서 만들어진다. 그래서 화면이 한 번 더 묻지
 * 않으면 「읽는 중」이 영원히 남는다 — 새로고침해야 보이는 상태는 안 보이는 것과 같다.
 *
 * **횟수를 세어 멈춘다.** 서버가 요약 도중 죽으면 그 행은 영영 `pending` 이고, 멈추지
 * 않는 폴링은 조용히 도는 부하가 된다. 멈춘 뒤에는 사람이 «다시 읽기» 로 깨운다.
 */
export function usePendingDigests(rows: AttachmentDigestRow[], reload: () => void | Promise<void>): void {
  const [tries, setTries] = useState(0)
  const pending = rows.some((r) => r.summaryState === 'pending')

  /**
   * **부르는 함수를 의존성에 넣지 않는다.**
   *
   * 화면들은 `onChanged={() => void load()}` 처럼 매 렌더 새 함수를 넘긴다. 그것을
   * 의존성에 두면 화면이 4초보다 자주 다시 그려질 때마다 타이머가 초기화되고, **요약은
   * 영영 따라오지 않는다** — 코드는 있는데 도는 일이 없는 종류의 버그다.
   * 그래서 최신 함수는 ref 로 들고, 되묻는 박자는 `tries` 가 정한다.
   */
  const latest = useRef(reload)
  latest.current = reload

  useEffect(() => {
    if (!pending) {
      if (tries !== 0) setTries(0)
      return
    }
    if (tries >= 15) return // 1분쯤 기다렸다 — 그 뒤로는 사람이 «다시 읽기» 로 깨운다
    const t = setTimeout(() => { setTries((n) => n + 1); void latest.current() }, 4_000)
    return () => clearTimeout(t)
  }, [pending, tries])
}

/** 상태 한 줄 — 목록 안에 좁게 들어간다. */
export function DigestState({ row }: { row: AttachmentDigestRow }) {
  const state = row.summaryState ?? 'none'
  return (
    <span
      className={cn(
        'flex-none text-label',
        state === 'ready' ? 'text-ink-secondary' : state === 'pending' ? 'text-ink-secondary' : 'text-warning',
      )}
      title={row.summary ?? undefined}
    >
      {STATE_LABEL[state] ?? '요약 없음'}
    </span>
  )
}

/**
 * 요약 본문 + «다시 읽기».
 *
 * 요약이 없을 때도 **무언가를 적는다.** 빈 자리는 「내용이 없는 파일」로 읽히는데,
 * 아직 못 읽은 것과 읽을 수 없는 형식은 사람이 할 일이 다르다.
 */
export function AttachmentDigestBody({ row, onChanged }: { row: AttachmentDigestRow; onChanged: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const reread = useCallback(async () => {
    setBusy(true); setErr(null)
    try {
      await api.post(`/api/attachments/${row.id}/digest`, {})
      await onChanged()
    } catch (e) {
      setErr((e as ApiError).text)
    } finally {
      setBusy(false)
    }
  }, [row.id, onChanged])

  const ready = row.summaryState === 'ready' && row.summary
  /**
   * 긴 요약은 **접어 둔다.**
   *
   * 요약은 여섯 줄까지 나온다. 문서 상세의 오른쪽 패널처럼 좁은 자리에서는 그 여섯 줄이
   * 첨부 목록을 통째로 밀어낸다 — 첨부가 셋이면 패널이 요약 글로 덮인다.
   * 첫 세 줄이면 「이 파일이 무엇인가」는 보이고, 나머지는 눌러서 편다.
   *
   * **글자 수로 세지 않고 실제로 넘쳤는지 잰다.** 같은 요약이 문서 패널에서는 넘치고
   * 이슈 화면에서는 안 넘친다 — 글자 수로 재면 아무것도 안 감춘 채 「더 보기」만 뜬다.
   */
  const bodyRef = useRef<HTMLParagraphElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflow, setOverflow] = useState(false)
  useEffect(() => {
    if (expanded) return // 편 상태에서는 넘치지 않는다 — 여기서 재면 「접기」가 사라진다
    const el = bodyRef.current
    setOverflow(!!el && el.scrollHeight > el.clientHeight + 1)
  }, [row.summary, expanded])

  return (
    <div className="mt-0.5">
      {ready
        ? (
          <p ref={bodyRef} className={cn('m-0 whitespace-pre-wrap text-label text-ink-secondary', !expanded && 'line-clamp-3')}>
            {row.summary}
          </p>
        )
        : (
          <p className="m-0 text-label text-ink-secondary">
            {row.summaryState === 'pending'
              ? 'AI 가 읽는 중입니다.'
              : row.summary || 'AI 가 아직 읽지 않았습니다.'}
          </p>
        )}
      <div className="mt-0.5 flex items-center gap-2">
        {overflow && ready && (
          <button
            onClick={() => setExpanded(!expanded)}
            className="rounded px-1 text-label text-ink-secondary underline-offset-2 hover:text-foreground hover:underline"
          >
            {expanded ? '접기' : '더 보기'}
          </button>
        )}
        {row.summaryBy && row.summaryBy !== 'plain' && ready && (
          <span className="text-label text-ink-secondary">{row.summaryBy}</span>
        )}
        {row.summaryState !== 'pending' && (
          <button
            onClick={() => void reread()}
            disabled={busy}
            className="rounded px-1 text-label text-ink-secondary underline-offset-2 hover:text-foreground hover:underline disabled:opacity-60"
          >
            {busy ? '읽는 중' : '다시 읽기'}
          </button>
        )}
      </div>
      {err && <p className="m-0 mt-0.5 text-label text-danger">{err}</p>}
    </div>
  )
}
