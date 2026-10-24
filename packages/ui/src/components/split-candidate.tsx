import { useState } from 'react'
import { SIZES } from '@waggle/contracts'
import { cn } from '@/lib/cn'
import { Icon, icons } from '@/components/icon'

/**
 * AI 쪼개기 후보 한 장 — 에픽 → 이슈, 이슈 → 하위 이슈가 **같은 카드**를 쓴다.
 *
 * 한때 후보는 제목 한 줄이었다. 제목만 보고 고르면 무엇이 만들어지는지 모른 채
 * 고르는 것이고, 만들고 나서 설명과 완료 조건을 사람이 처음부터 적어야 했다 —
 * 그럴 거면 쪼개기는 이슈 껍데기를 N개 찍어 준 것뿐이다.
 *
 * 그래서 **읽고 고른다**: 설명·완료 조건·크기가 카드 안에 있고, 마음에 안 드는
 * 문장은 만들기 전에 여기서 고친다. 근거 칩은 그 문장이 어디서 왔는지 말한다.
 */
export interface SplitCandidate {
  title: string
  description: string
  dod: Array<{ id: string; text: string; checked: boolean }>
  size: number | null
  /** 에픽 → 이슈에만 있다. 하위 이슈는 타입을 고르지 않는다(R-38). */
  type?: string
  grounds: Array<{ id: string; kind: string; refId: string; quote: string; label?: string }>
  /** 이미 같은 제목이 있다. 고를 수 없게 잠근다 — 켜 두면 «만들기»가 중복을 만든다. */
  duplicateOf?: string
}

const TYPE_OPTIONS: Array<[string, string]> = [['story', '스토리'], ['task', '태스크'], ['bug', '버그']]

export function CandidateCard({
  index, candidate, picked, onToggle, onPatch,
}: {
  index: number
  candidate: SplitCandidate
  picked: boolean
  onToggle: (on: boolean) => void
  onPatch: (patch: Partial<SplitCandidate>) => void
}) {
  const [openGround, setOpenGround] = useState<string | null>(null)
  const dup = candidate.duplicateOf

  return (
    <div className={cn('rounded-md border border-border bg-card px-3 py-2', dup && 'opacity-70')}>
      <div className="flex items-center gap-2">
        <input
          type="checkbox" checked={picked} disabled={!!dup}
          aria-label={`${candidate.title} 선택`}
          onChange={(e) => onToggle(e.target.checked)}
          className="size-4 flex-none accent-[var(--w-accent)]"
        />
        <input
          value={candidate.title}
          onChange={(e) => onPatch({ title: e.target.value })}
          aria-label={`후보 ${index + 1} 제목`}
          className="min-w-0 flex-1 rounded-md border border-border bg-inset px-2 py-1 text-body-sm text-foreground focus:border-accent focus:outline-none"
        />
        {candidate.type !== undefined && (
          <select
            value={candidate.type}
            onChange={(e) => onPatch({ type: e.target.value })}
            aria-label={`후보 ${index + 1} 타입`}
            className="flex-none rounded-md border border-border bg-inset px-1.5 py-1 text-label text-foreground"
          >
            {TYPE_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        )}
        <select
          value={candidate.size ?? ''}
          onChange={(e) => onPatch({ size: e.target.value ? Number(e.target.value) : null })}
          aria-label={`후보 ${index + 1} 크기`}
          className="flex-none rounded-md border border-border bg-inset px-1.5 py-1 text-label text-foreground"
        >
          <option value="">크기 —</option>
          {SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </div>

      {dup && (
        <p className="m-0 mt-1.5 flex items-center gap-1 text-label text-warning">
          <Icon paths={icons.warning} size={12} /><span>이미 있음</span><span aria-hidden="true">·</span>
          <a href={`#/issue?key=${encodeURIComponent(dup)}`} className="font-mono text-mono-sm underline">{dup}</a>
        </p>
      )}

      <textarea
        value={candidate.description}
        onChange={(e) => onPatch({ description: e.target.value })}
        rows={3}
        placeholder="설명"
        aria-label={`후보 ${index + 1} 설명`}
        className="mt-1.5 w-full resize-y rounded-md border border-border bg-inset px-2 py-1 text-body-sm text-foreground focus:border-accent focus:outline-none"
      />

      {candidate.dod.length > 0 && (
        <ul className="m-0 mt-1.5 list-none">
          {candidate.dod.map((d) => (
            <li key={d.id} className="flex items-start gap-1.5 py-0.5 text-body-sm text-ink-secondary">
              <span className="mt-1.5 size-1.5 flex-none rounded-full bg-border-strong" aria-hidden="true" />
              <span className="min-w-0 flex-1">{d.text}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        {candidate.dod.length > 0 && <span className="text-label text-ink-secondary">완료 조건 {candidate.dod.length}개</span>}
        {candidate.grounds.map((g) => (
          <button
            key={g.id}
            type="button"
            onClick={() => setOpenGround(openGround === g.id ? null : g.id)}
            className="rounded-sm border border-line bg-panel px-1.5 py-0.5 font-mono text-mono-sm text-ink-secondary hover:text-foreground"
          >
            {/* 서버가 사람 말로 된 이름을 같이 준다. ULID 는 마지막 수단이다 — 읽을 수 없다. */}
            근거 · {g.label ?? (g.kind === 'user_input' ? '내가 적은 내용' : g.kind === 'issue' ? '이 이슈' : g.refId)}
          </button>
        ))}
      </div>
      {candidate.grounds.filter((g) => g.id === openGround).map((g) => (
        <p key={g.id} className="m-0 mt-1.5 whitespace-pre-wrap rounded-md bg-panel px-2 py-1 text-body-sm text-ink-secondary">{g.quote}</p>
      ))}
    </div>
  )
}
