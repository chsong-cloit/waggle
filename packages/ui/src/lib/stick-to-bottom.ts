import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * 바닥에 붙어 따라 내려가되, **사람이 위로 올리면 놓아준다.**
 *
 * 자동 스크롤만 있으면 지난 답을 읽는 중에 새 줄이 붙을 때마다 화면이 아래로
 * 끌려간다 — 읽던 자리를 뺏기는 것이라 자동 스크롤이 없는 것보다 나쁘다.
 * 그래서 두 가지가 한 쌍이다: 바닥에 있으면 따라가고, 위로 올리면 멈춘다.
 * 다시 바닥까지 내리면 알아서 다시 붙는다 — 「따라가기 재개」 같은 걸 누르게 하지 않는다.
 *
 * 내용이 자라는 길이 여럿이라 `turns` 같은 상태만 보면 놓친다 — 도는 턴 안에서
 * 단계가 늘고, 산출물이 붙고, 접힌 것을 펴기도 한다. 그래서 상태가 아니라
 * **내용의 높이 자체**를 `ResizeObserver` 로 지켜본다.
 */

/** 바닥에서 이 안쪽이면 «바닥에 있다»로 본다. 0 으로 재면 소수점 오차로 자꾸 어긋난다. */
const NEAR_BOTTOM = 32

export function useStickToBottom<S extends HTMLElement, C extends HTMLElement>() {
  const scrollEl = useRef<S | null>(null)
  const contentEl = useRef<C | null>(null)
  const observer = useRef<ResizeObserver | null>(null)
  /** 옵저버 콜백에서 읽어야 해서 ref 다 — 상태만 두면 만들어질 때 값에 갇힌다. */
  const stick = useRef(true)
  const [stuck, setStuck] = useState(true)

  const set = useCallback((on: boolean) => {
    if (stick.current === on) return
    stick.current = on
    setStuck(on)
  }, [])

  /**
   * **콜백 ref 로 단다.** `useEffect(..., [])` 로 달면 늦다 — 세션이 오기 전 렌더에서
   * 한 번 돌고 마는데, 그때는 「불러오는 중입니다」라 이 칸이 아직 없다. 실제로 그래서
   * 옵저버가 영영 안 붙었고 처음 열 때 맨 위에 서 있었다.
   */
  const attach = useCallback(() => {
    observer.current?.disconnect()
    observer.current = null
    const box = contentEl.current
    const el = scrollEl.current
    if (!box || !el) return
    const o = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight
    })
    o.observe(box)
    observer.current = o
    // 처음 열었을 때 맨 아래 — 지난 대화 한가운데서 시작하지 않게
    if (stick.current) el.scrollTop = el.scrollHeight
  }, [])

  const scrollRef = useCallback((node: S | null) => { scrollEl.current = node; attach() }, [attach])
  const contentRef = useCallback((node: C | null) => { contentEl.current = node; attach() }, [attach])

  useEffect(() => () => observer.current?.disconnect(), [])

  /**
   * 맨 아래로. **부드럽게 굴리지 않는다.**
   *
   * `behavior: 'smooth'` 를 쓰다가 걸렸다 — 부드러운 스크롤이 꺼져 있는 자리(감속 모션을
   * 끈 설정, 자동화 환경)에서는 호출이 **조용히 아무 일도 안 한다.** 그런데 「따라가는 중」
   * 표시는 켜져서, 화면은 맨 위에 서 있는데 스스로는 바닥에 붙었다고 믿었다.
   * 따라 내려가는 쪽도 어차피 즉시 움직인다 — 돌아가는 길만 다르게 굴 이유가 없다.
   */
  const toBottom = useCallback(() => {
    const el = scrollEl.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    set(true)
  }, [set])

  const onScroll = useCallback(() => {
    const el = scrollEl.current
    if (!el) return
    set(el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM)
  }, [set])

  return { scrollRef, contentRef, stuck, toBottom, onScroll }
}
