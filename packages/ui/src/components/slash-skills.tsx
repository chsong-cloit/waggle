import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'

/**
 * `/` — **쓸 수 있는 스킬을 입력 칸에서 바로 꺼낸다.**
 *
 * 스킬은 지금까지 「스킬」 표면과 문서 세션 왼쪽 목록에만 있었다. 세션에 무엇을
 * 시킬지 치는 자리에서는 **무엇을 시킬 수 있는지 알 길이 없었다** — 있는 줄 모르는
 * 기능은 없는 기능이다.
 *
 * 첫 줄이 `/` 로 시작할 때만 연다. 본문 가운데 나오는 경로(`src/lib/api.ts`)나
 * 나눗셈은 명령이 아니다.
 */

export interface Skill {
  id: string
  name: string
  descript: string
  published: boolean
  ownerId: string
}

/** 한 번에 보여 주는 수. 더 있으면 더 치게 한다 — 스무 개를 스크롤하게 하지 않는다. */
const MAX = 8

export function useSlashSkills({ input, setInput }: { input: string; setInput: (v: string) => void }) {
  const [skills, setSkills] = useState<Skill[]>([])
  const [cursor, setCursor] = useState(0)
  /** Esc 로 닫았거나 하나 골랐다 — 다시 `/` 만 남기기 전까지는 열지 않는다. */
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    void api.get<Skill[]>('/api/skills').then(setSkills).catch(() => undefined)
  }, [])

  // 첫 줄이 통째로 `/…` 일 때만. 줄바꿈이 들어가면 그때부터는 글이지 명령이 아니다.
  const query = /^\/([^\n]*)$/.exec(input)?.[1] ?? null

  const matches = useMemo(() => {
    if (query === null) return []
    const q = query.trim().toLowerCase()
    const hit = skills.filter((s) =>
      !q || s.name.toLowerCase().includes(q) || (s.descript ?? '').toLowerCase().includes(q))
    // 이름이 그 글자로 시작하는 것이 먼저 — 찾던 것이 위에 있어야 한다
    return hit
      .sort((a, b) => Number(b.name.toLowerCase().startsWith(q)) - Number(a.name.toLowerCase().startsWith(q)))
      .slice(0, MAX)
  }, [skills, query])

  useEffect(() => { setCursor(0) }, [query])
  useEffect(() => {
    // `/` 만 남았거나 아예 명령이 아니게 되면 다시 열 수 있게 푼다
    if (!input.startsWith('/') || input === '/') setDismissed(false)
  }, [input])

  const open = query !== null && !dismissed && matches.length > 0

  const pick = (s: Skill) => {
    setInput(`/${s.name} `)
    setDismissed(true)
  }

  /** 키를 삼켰으면 `true` — 부르는 쪽은 그때 자기 엔터 처리를 건너뛴다. */
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open) return false
    if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => (c + 1) % matches.length); return true }
    if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => (c - 1 + matches.length) % matches.length); return true }
    if (e.key === 'Escape') { e.preventDefault(); setDismissed(true); return true }
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.nativeEvent.isComposing) {
      e.preventDefault()
      pick(matches[cursor])
      return true
    }
    return false
  }

  const menu: ReactNode = open
    ? (
      <ul
        id="wg-slash-menu"
        role="listbox"
        aria-label="쓸 수 있는 스킬"
        className="absolute bottom-full left-0 z-20 mb-2 max-h-72 w-full max-w-md list-none overflow-y-auto rounded-lg border border-line-strong bg-card p-1 shadow-lg"
      >
        {matches.map((s, i) => (
          <li key={s.id} role="option" aria-selected={i === cursor}>
            <button
              // 눌러서 고를 때 입력 칸이 포커스를 잃으면 안 된다 — 골라 놓고 다시 클릭하게 된다
              onMouseDown={(e) => { e.preventDefault(); pick(s) }}
              onMouseEnter={() => setCursor(i)}
              className={cn(
                'flex w-full items-baseline gap-2 rounded-md px-2 py-1.5 text-left',
                i === cursor ? 'bg-inset' : 'hover:bg-inset',
              )}
            >
              <span className="flex-none font-mono text-mono text-foreground">/{s.name}</span>
              <span className="min-w-0 flex-1 truncate text-label text-ink-secondary">
                {s.descript || '설명 없음'}
              </span>
              <span className="flex-none text-label text-ink-secondary">{s.published ? '공통' : '내 것'}</span>
            </button>
          </li>
        ))}
        <li className="border-t border-line px-2 py-1 text-label text-ink-secondary">
          ↑↓ 고르기 · Enter 넣기 · Esc 닫기
        </li>
      </ul>
    )
    : null

  // `skills` — 문서 세션 시작 화면의 바로가기가 같은 목록을 쓴다(한 번만 부른다).
  return { menu, onKeyDown, open, activeId: open ? `wg-slash-${matches[cursor]?.id}` : undefined, skills }
}
