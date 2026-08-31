import { useEffect, useRef, useState } from 'react'
import { onStreamEvent, onStreamStatus, type StreamEvent, type StreamStatus } from '@/lib/stream'

/**
 * 화면이 스트림을 듣는 방법.
 *
 * 화면마다 연결을 열지 않는다 — 셸이 연 하나를 나눠 듣는다(`lib/stream.ts`).
 * 여기서는 **자기 주제만 골라** 듣고, 오면 자기 데이터를 다시 불러온다.
 */

/**
 * 관심 있는 이벤트가 오면 `onEvent` 를 부른다.
 *
 * `types` 가 비어 있으면 전부 듣는다. 목록은 **렌더마다 새 배열이어도** 되도록
 * ref 에 담아 둔다 — 그러지 않으면 배열이 매번 새로 만들어져 구독이 끊겼다 붙는다.
 */
export function useStream(types: readonly string[], onEvent: (e: StreamEvent) => void): void {
  const handler = useRef(onEvent)
  const wanted = useRef(types)
  handler.current = onEvent
  wanted.current = types

  useEffect(() => {
    return onStreamEvent((e) => {
      const list = wanted.current
      if (list.length > 0 && !list.includes(e.type)) return
      handler.current(e)
    })
  }, [])
}

/**
 * 「마지막으로 갱신된 시각」과 연결 상태.
 *
 * 실시간이 안 되는 구간이 남더라도 사람이 **지금 보는 게 언제 것인지** 알 수 있어야 한다.
 * 비어 있는 화면과 낡은 화면은 눈으로 구별되지 않기 때문이다.
 */
export function useStreamStatus(): StreamStatus {
  const [status, setStatus] = useState<StreamStatus>('idle')
  useEffect(() => onStreamStatus(setStatus), [])
  return status
}

/** 데이터를 다시 불러온 시각을 들고 있는다. 화면 아래에 「n분 전 기준」으로 쓴다. */
export function useFreshness(): [Date | null, () => void] {
  const [at, setAt] = useState<Date | null>(null)
  return [at, () => setAt(new Date())]
}

/** 「방금」 · 「3분 전」 — 초 단위 숫자는 사람에게 아무 말도 하지 않는다. */
export function agoText(at: Date | null): string {
  if (!at) return ''
  const sec = Math.max(0, Math.floor((Date.now() - at.getTime()) / 1000))
  if (sec < 45) return '방금'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}분 전`
  const hour = Math.floor(min / 60)
  if (hour < 24) return `${hour}시간 전`
  return `${Math.floor(hour / 24)}일 전`
}
