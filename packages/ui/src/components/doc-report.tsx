/**
 * 이번 호출에 **팀 문서를 무엇을 실었나** — 실행 단계 아래 한 줄씩.
 *
 * 서버는 단계 이름에 개수를 적는다(「팀 문서 12건 중 실린 3건 · 목록만 9건」). 여기서는 그
 * 3건이 **무엇이고 왜 실렸는지**만 보여 준다 — 고정했는지, 어떤 말이 맞았는지, 펼쳤는지.
 * 「그 문서를 왜 안 봤지」를 사람이 그 자리에서 확인하고, 필요하면 고정하러 간다.
 *
 * 받은 것을 통째로 그리지 않는다 — 토큰 수·예산 같은 값은 사람이 찾는 것이 아니다.
 */
interface Loaded {
  docId: string
  title: string
  reason: 'pinned' | 'match' | 'expand'
  sections: string[]
  matched: string[]
  cut: boolean
}

function isReport(detail: unknown): detail is { loaded: Loaded[] } {
  return !!detail && typeof detail === 'object' && Array.isArray((detail as { loaded?: unknown }).loaded)
}

export function DocReport({ detail }: { detail: unknown }) {
  if (!isReport(detail) || detail.loaded.length === 0) return null
  return (
    <ul className="m-0 mt-1 list-none pl-6">
      {detail.loaded.map((l) => (
        <li key={`${l.reason}:${l.docId}`} className="flex min-w-0 items-baseline gap-1.5 text-label text-ink-secondary">
          <a href={`#/knowledge?doc=${l.docId}`} className="min-w-0 truncate text-foreground no-underline hover:underline">
            {l.title}
          </a>
          {l.sections.length > 0 && <span className="min-w-0 truncate">§ {l.sections.join(' · ')}</span>}
          <span className="flex-none">
            {l.reason === 'pinned' ? '고정' : l.reason === 'expand' ? '펼침' : l.matched.length > 0 ? `«${l.matched.slice(0, 3).join('» «')}»` : ''}
            {l.cut ? ' · 일부' : ''}
          </span>
        </li>
      ))}
    </ul>
  )
}
