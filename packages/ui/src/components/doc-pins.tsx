import { useCallback, useEffect, useState } from 'react'
import { api, type ApiError } from '@/lib/api'

/**
 * 참조 문서 고정 — **꼭 볼 팀 문서를 사람이 고른다.**
 *
 * AI 는 팀 문서를 전부 싣지 않는다. 이 에픽과 전체 공통의 승인본 가운데 요청과 맞는 것만
 * 본문을 싣고, 나머지는 한 줄 목록으로 둔다(서버 `doc-context.ts`). 대부분은 그걸로 되지만,
 * 요청에 그 말이 안 들어 있어도 늘 봐야 하는 문서(팀 컨벤션 같은 것)가 있다 — 그걸 여기서 고정한다.
 *
 * 문서 세션과 코딩 세션이 **같은 조각**을 쓴다. 둘 다 같은 행(`doc`)·같은 규칙이다.
 * 생김새는 문서 세션의 「참조 이슈」와 맞춘다 — 같은 자리에서 같은 조작을 두 번 배우지 않게.
 */
interface Candidate { id: string; title: string; epicId: string | null; summary: string | null; keywords: string[] }

export function DocPins({ session, onError, className }: {
  /** 문서 세션(`doc`)인가 코딩 세션(`code`)인가 — 같은 행을 쓰지만 주소가 다르다. */
  session: { kind: 'doc' | 'code'; id: string }
  onError: (m: string) => void
  className?: string
}) {
  const [data, setData] = useState<{ candidates: Candidate[]; picked: string[] } | null>(null)
  const [open, setOpen] = useState(false)
  // 주소는 통째로 적는다 — 배선 검사(`check-wiring`)가 화면이 부르는 경로를 글자로 찾는다.
  const url = session.kind === 'doc' ? `/api/doc-sessions/${session.id}/docs` : `/api/sessions/${session.id}/docs`

  const load = useCallback(async () => {
    try { setData(await api.get(url)) } catch { /* 문서가 없으면 없는 대로 */ }
  }, [url])
  useEffect(() => { void load() }, [load])

  if (!data || data.candidates.length === 0) return null

  const save = async (next: string[]) => {
    try { await api.put(url, { docIds: next }); await load() }
    catch (e) { onError((e as ApiError).message) }
  }
  const toggle = (id: string) =>
    void save(data.picked.includes(id) ? data.picked.filter((x) => x !== id) : [...data.picked, id])

  return (
    <div className={className}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-label uppercase tracking-[0.06em] text-ink-secondary">참조 문서</span>
        <span className="text-label text-ink-secondary">
          {data.picked.length === 0
            ? `${data.candidates.length}건 중 요청에 맞는 것`
            : `고정 ${data.picked.length}건 · 나머지는 요청에 맞는 것`}
        </span>
        <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground">
          {open ? '닫기' : '고정'}
        </button>
        {data.picked.length > 0 && (
          <button
            onClick={() => void save([])}
            className="rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
          >
            고정 해제
          </button>
        )}
      </div>
      {open && (
        <ul className="m-0 mt-1.5 max-h-48 list-none overflow-auto">
          {data.candidates.map((c) => (
            <li key={c.id} className="py-0.5">
              <label className="flex items-start gap-2 text-label text-foreground">
                <input type="checkbox" className="mt-0.5" checked={data.picked.includes(c.id)} onChange={() => toggle(c.id)} />
                <span className="min-w-0">
                  <span className="block truncate">{c.title}</span>
                  {c.summary && <span className="block truncate text-ink-secondary">{c.summary}</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
