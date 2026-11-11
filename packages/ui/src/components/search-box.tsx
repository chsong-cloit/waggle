import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { Icon, icons } from '@/components/icon'

/**
 * 상단 통합 검색 — R-7 접점 「셸 상단 · 검색」 · R-8.
 *
 * **서버는 처음부터 있었고 화면이 부르지 않았다.** v1 의 실패가 「API 는 있고 버튼이
 * 없었다」였는데 v2 에서 같은 모양으로 재발한 자리다. 그래서 이 컴포넌트는 셸에
 * 상주한다 — 어느 화면에 있든 같은 자리에서 같게 동작해야 하기 때문이다.
 *
 * 세 가지를 지킨다.
 *  · **이슈 키는 직행한다.** `WGL-142` 를 넣으면 고르는 단계 없이 그 이슈로 간다.
 *  · **0건에도 말을 한다.** 무엇을 뒤졌는지 알려 준다 — 빈 화면은 「고장」으로 읽힌다.
 *  · **키보드로 완주된다.** `/` 로 들어와 ↑↓ 로 고르고 Enter 로 간다(X-5).
 */

interface SearchItem {
  id: string
  key?: string
  title?: string
  name?: string
  state?: string
  published?: boolean
  typeKey?: string
  /** 어디서 맞았나 — 제목 말고 다른 자리(설명 · 본문 · 요약 …)에서 찾아진 것은 그 자리를 보여 준다. */
  match?: { field: 'title' | 'summary' | 'keywords' | 'heading' | 'body' | 'description'; text: string } | null
}
interface SearchGroup {
  type: 'epic' | 'issue' | 'doc' | 'skill'
  items: SearchItem[]
  /** 낱말이 전부 맞은 것이 없어 일부만 맞은 것을 냈다. */
  partial?: boolean
}
interface SearchResponse {
  redirect: { type: string; id: string } | null
  groups: SearchGroup[]
}
interface RecentEntry {
  id: string
  query: string
}

const MATCH_LABEL: Record<NonNullable<SearchItem['match']>['field'], string> = {
  title: '제목', summary: '요약', keywords: '핵심어', heading: '절 제목', body: '본문', description: '설명',
}

const GROUP_LABEL: Record<SearchGroup['type'], string> = {
  epic: '에픽',
  issue: '이슈',
  doc: '팀 문서',
  skill: '스킬',
}

/** 이슈 키 — 서버의 판정과 같은 모양이어야 「직행」이 어긋나지 않는다. */
const ISSUE_KEY = /^[A-Z]+-\d+$/

/** 한 글자마다 서버를 찌르지 않는다. 사람이 타이핑을 멈춘 뒤에 한 번 간다. */
const DEBOUNCE_MS = 200

/** 검색 결과에서 그 항목이 사는 화면으로. 목록에 떨궈 놓고 찾게 하지 않는다. */
function hashFor(type: SearchGroup['type'], item: SearchItem): string {
  switch (type) {
    case 'issue':
      return `/issue?key=${encodeURIComponent(item.key ?? '')}`
    case 'epic':
      return `/epics?epic=${encodeURIComponent(item.id)}`
    case 'doc':
      return `/knowledge?doc=${encodeURIComponent(item.id)}`
    case 'skill':
      return `/skills?skill=${encodeURIComponent(item.id)}`
  }
}

function labelFor(item: SearchItem): string {
  return item.title ?? item.name ?? item.key ?? item.id
}

export function SearchBox() {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [groups, setGroups] = useState<SearchGroup[] | null>(null)
  const [recent, setRecent] = useState<RecentEntry[]>([])
  const [busy, setBusy] = useState(false)
  const [offline, setOffline] = useState(false)
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  // 결과를 한 줄로 편 것. ↑↓ 는 그룹 경계를 모른 채 위아래로만 움직이면 된다.
  const flat = (groups ?? []).flatMap((g) => g.items.map((item) => ({ type: g.type, item })))

  /* ── `/` 로 들어온다. 입력 중일 때는 가로채지 않는다 — 본문에 «/» 를 못 치면 안 된다. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/') return
      const t = e.target
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return
      if (t instanceof HTMLElement && t.isContentEditable) return
      e.preventDefault()
      inputRef.current?.focus()
      setOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /* ── 바깥을 누르면 닫는다. */
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open])

  /* ── 최근 검색은 열 때 한 번만 받아 온다. */
  useEffect(() => {
    if (!open) return
    let alive = true
    api
      .get<RecentEntry[]>('/api/search/recent')
      .then((r) => { if (alive) setRecent(r.slice(0, 6)) })
      .catch(() => { /* 최근 검색이 없다고 검색을 막지 않는다 */ })
    return () => { alive = false }
  }, [open])

  const go = useCallback((hash: string) => {
    setOpen(false)
    setQ('')
    setGroups(null)
    window.location.hash = hash
  }, [])

  /* ── 질의. */
  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) { setGroups(null); setBusy(false); return }
    setBusy(true)
    const timer = window.setTimeout(() => {
      let alive = true
      api
        .get<SearchResponse>(`/api/search?q=${encodeURIComponent(term)}`)
        .then((res) => {
          if (!alive) return
          setOffline(false)
          setActive(0)
          // 서버가 「이 이슈다」라고 답하면 고르는 단계를 만들지 않는다.
          if (res.redirect?.type === 'issue' && ISSUE_KEY.test(term)) {
            go(`/issue?key=${encodeURIComponent(term)}`)
            return
          }
          setGroups(res.groups ?? [])
        })
        .catch((e: unknown) => {
          if (!alive) return
          setGroups([])
          setOffline(e instanceof ApiError && e.isOffline)
        })
        .finally(() => { if (alive) setBusy(false) })
      return () => { alive = false }
    }, DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [q, go])

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') { setOpen(false); inputRef.current?.blur(); return }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, flat.length - 1)); return }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); return }
    if (e.key !== 'Enter') return
    e.preventDefault()
    const term = q.trim()
    // 키를 쳤으면 결과를 기다리지 않는다 — 사람은 이미 어디로 갈지 알고 있다.
    if (ISSUE_KEY.test(term)) { go(`/issue?key=${encodeURIComponent(term)}`); return }
    const picked = flat[active]
    if (picked) go(hashFor(picked.type, picked.item))
  }

  let cursor = -1

  /*
    **포커스가 상자 밖으로 나가면 닫는다.** 예전에는 바깥 «마우스 누름»에만 닫혀서, Tab 으로
    지나가면 목록이 열린 채 아래 화면(리포트의 탭 줄 등)을 덮었다. 목록 안 단추로 옮겨 가는 것은
    안이다(`relatedTarget` 이 상자 안).
  */
  const onBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget as Node | null
    if (!next || !boxRef.current?.contains(next)) setOpen(false)
  }

  return (
    <div ref={boxRef} onBlur={onBlur} className="no-drag relative w-64 max-w-[40vw]">
      <div className="flex items-center gap-2 rounded-md border border-border bg-inset px-2 py-1">
        <Icon paths={icons.search} className="size-4 flex-none text-ink-secondary" />
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true) }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder="검색"
          aria-label="에픽·이슈·팀 문서·스킬 검색"
          className="min-w-0 flex-1 bg-transparent text-body-sm text-foreground outline-none placeholder:text-ink-secondary"
        />
        {q === '' && (
          <kbd className="flex-none rounded-sm border border-border px-1 text-[0.625rem] text-ink-secondary" aria-hidden="true">/</kbd>
        )}
      </div>

      {open && (
        <div className="absolute left-0 top-full z-50 mt-1 max-h-[70vh] w-[26rem] max-w-[80vw] overflow-y-auto rounded-md border border-border bg-panel p-1 shadow-lg">
          {q.trim().length < 2 ? (
            recent.length > 0 ? (
              <>
                <p className="m-0 px-2 py-1 text-label uppercase tracking-[0.06em] text-ink-secondary">최근 검색</p>
                {recent.map((r) => (
                  <button
                    key={r.id}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => { setQ(r.query); inputRef.current?.focus() }}
                    className="block w-full rounded-sm px-2 py-1 text-left text-body-sm text-foreground hover:bg-inset"
                  >
                    {r.query}
                  </button>
                ))}
              </>
            ) : (
              <p className="m-0 px-2 py-2 text-body-sm text-ink-secondary">
                이슈 키(<span className="font-mono">WGL-142</span>)를 넣으면 바로 갑니다.
              </p>
            )
          ) : busy && groups === null ? (
            <p className="m-0 px-2 py-2 text-body-sm text-ink-secondary">찾는 중입니다.</p>
          ) : offline ? (
            <p className="m-0 px-2 py-2 text-body-sm text-ink-secondary">
              서버에 연결할 수 없어 찾지 못했습니다. 연결되면 다시 시도하세요.
            </p>
          ) : flat.length === 0 ? (
            // 「없습니다」만 두면 어디를 뒤졌는지 몰라 사람이 다시 물어본다.
            <p className="m-0 px-2 py-2 text-body-sm text-ink-secondary">
              «{q.trim()}» 을 찾지 못했습니다.
            </p>
          ) : (
            (groups ?? []).map((g) =>
              g.items.length === 0 ? null : (
                <div key={g.type} className="py-1">
                  <p className="m-0 px-2 py-1 text-label uppercase tracking-[0.06em] text-ink-secondary">
                    {GROUP_LABEL[g.type]} · {g.items.length}
                    {/* 낱말이 전부 맞은 것이 없을 때만 — 무엇을 보고 있는지 말한다 */}
                    {g.partial && <span className="normal-case tracking-normal"> · 낱말 일부만 맞은 것</span>}
                  </p>
                  {g.items.map((item) => {
                    cursor += 1
                    const mine = cursor
                    return (
                      <button
                        key={`${g.type}:${item.id}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setActive(mine)}
                        onClick={() => go(hashFor(g.type, item))}
                        className={cn(
                          'flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left',
                          active === mine ? 'bg-inset' : 'hover:bg-inset',
                        )}
                      >
                        {item.key && (
                          <span className="flex-none font-mono text-label text-ink-secondary">{item.key}</span>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-body-sm text-foreground">{labelFor(item)}</span>
                          {item.match && item.match.field !== 'title' && (
                            <span className="block truncate text-label text-ink-secondary">
                              {MATCH_LABEL[item.match.field]} · {item.match.text}
                            </span>
                          )}
                        </span>
                        {g.type === 'doc' && item.state && (
                          <span className="flex-none text-label text-ink-secondary">
                            {item.state === 'team' ? '팀 문서' : item.state === 'review' ? '검토 중' : '개인 문서'}
                          </span>
                        )}
                        {g.type === 'skill' && (
                          <span className="flex-none text-label text-ink-secondary">
                            {item.published ? '공통' : '내 것'}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              ),
            )
          )}
        </div>
      )}
    </div>
  )
}
