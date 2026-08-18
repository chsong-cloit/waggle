import { useEffect, useRef, useState } from 'react'
import { getAccessToken } from '@/lib/api'
import { WaggleStream } from '@/lib/stream'

/**
 * 앱 전체에서 **스트림 하나**를 공유한다(AD-11).
 *
 * 화면마다 연결을 만들면 사용자당 스트림 하나라는 계약이 클라이언트에서 깨지고,
 * 서버는 같은 사용자에게 같은 이벤트를 N번 밀어 넣는다.
 */
let shared: WaggleStream | null = null
let refCount = 0

function acquire(): WaggleStream {
  if (!shared) {
    shared = new WaggleStream(getAccessToken)
    shared.start()
  }
  refCount += 1
  return shared
}

function release(): void {
  refCount -= 1
  if (refCount <= 0 && shared) {
    shared.close()
    shared = null
    refCount = 0
  }
}

/** 지정한 이벤트가 오면 `onEvent` 를 부른다. 연결 상태도 함께 돌려준다. */
export function useStream(
  types: readonly string[],
  onEvent: (payload: unknown) => void,
): { connected: boolean } {
  const [connected, setConnected] = useState(false)
  // 핸들러가 매 렌더 새로 만들어져도 구독을 다시 걸지 않는다 — 재구독은 이벤트 유실을 만든다.
  const handler = useRef(onEvent)
  handler.current = onEvent
  const key = types.join(',')

  useEffect(() => {
    const stream = acquire()
    const offs = key
      .split(',')
      .filter(Boolean)
      .map((t) => stream.on(t, (payload) => handler.current(payload)))
    offs.push(stream.onStatus(setConnected))
    return () => {
      for (const off of offs) off()
      release()
    }
  }, [key])

  return { connected }
}
