import { BrowserArgs } from '@waggle/contracts'

/**
 * 브라우저 도구 넷 → 브로커가 아는 한 가지 모양(`BrowserArgs`).
 *
 * 모델이 보는 이름(`browser_act` + `action`)과 전선의 모양(`BrowserArgs`)을 일부러
 * 나눠 두었다. 모델 쪽은 **설명이 실리는 값이 비싸서** 묶여 있고, 전선 쪽은
 * **판별자로 닫혀 있어야** 앱이 모르는 것을 시킬 수 없다.
 *
 * 여기서 한 번 더 파싱하는 이유는 경계 때문이 아니라 **말 때문이다.** 진짜 경계는
 * 앱이고(`browser-view.ts`), 여기서 막는 건 「ref 없이 click」 같은 모델의 실수다.
 * 그걸 앱까지 보내면 사람 컴퓨터를 한 번 왕복하고 「인자가 틀렸다」가 돌아온다 —
 * 모델은 같은 실수를 한 번 더 한다.
 */

export interface BrowserCall {
  args: BrowserArgs
  /** 세션 타임라인에 남을 한 줄. 사람이 읽고 무슨 일이 있었는지 알 수 있어야 한다. */
  label: string
}

const ACT_LABEL: Record<string, string> = {
  navigate: '이동', click: '클릭', type: '입력', press: '키', scroll: '스크롤', select: '선택',
}

const WHAT_LABEL: Record<string, string> = {
  state: '상태', text: '본문', screenshot: '화면', console: '콘솔',
  network: '요청', storage: '저장소', events: '사람 조작',
}

/** 있는 것만 싣는다 — 규약이 `.strict()` 라 `undefined` 키 하나도 파싱을 깬다. */
function pick<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v
  return out as Partial<T>
}

const str = (v: unknown): string | undefined => {
  const s = typeof v === 'string' ? v.trim() : ''
  return s ? s : undefined
}
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined)

export function browserCall(tool: string, args: Record<string, unknown>): BrowserCall | { error: string } {
  let raw: Record<string, unknown>
  let label: string

  if (tool === 'browser_snapshot') {
    raw = pick({ action: 'snapshot', ref: str(args.ref), maxNodes: num(args.maxNodes) })
    label = '브라우저 — 구조 보기'
  } else if (tool === 'browser_eval') {
    const script = str(args.script)
    if (!script) return { error: '돌릴 스크립트가 없습니다.' }
    raw = { action: 'eval', script }
    label = `브라우저 — 스크립트 ${script.slice(0, 40)}`
  } else if (tool === 'browser_act') {
    const action = str(args.action)
    if (!action) return { error: '무엇을 할지(action) 가 없습니다.' }
    if (action === 'navigate') {
      const url = str(args.url)
      if (!url) return { error: 'navigate 에는 url 이 필요합니다(back · forward · reload 도 됩니다).' }
      raw = { action, url }
    } else if (action === 'click') {
      const ref = str(args.ref)
      if (!ref) return { error: 'click 에는 ref 가 필요합니다. browser_snapshot 을 먼저 뜨세요.' }
      raw = pick({ action, ref, button: str(args.button), clickCount: num(args.clickCount) })
    } else if (action === 'type') {
      const ref = str(args.ref)
      if (!ref) return { error: 'type 에는 ref 가 필요합니다. browser_snapshot 을 먼저 뜨세요.' }
      if (typeof args.text !== 'string') return { error: 'type 에는 text 가 필요합니다.' }
      raw = pick({ action, ref, text: args.text, submit: bool(args.submit) })
    } else if (action === 'press') {
      const key = str(args.key)
      if (!key) return { error: 'press 에는 key 가 필요합니다.' }
      raw = { action, key }
    } else if (action === 'scroll') {
      raw = pick({ action, ref: str(args.ref), direction: str(args.direction), amount: num(args.amount) })
    } else if (action === 'select') {
      const ref = str(args.ref)
      if (!ref) return { error: 'select 에는 ref 가 필요합니다.' }
      if (typeof args.value !== 'string') return { error: 'select 에는 value 가 필요합니다.' }
      raw = { action, ref, value: args.value }
    } else {
      return { error: `browser_act 이 모르는 action 입니다: ${action}` }
    }
    label = `브라우저 — ${ACT_LABEL[action] ?? action}${str(args.url) ? ` ${str(args.url)}` : str(args.ref) ? ` ${str(args.ref)}` : ''}`
  } else if (tool === 'browser_inspect') {
    const what = str(args.what)
    if (!what) return { error: '무엇을 볼지(what) 가 없습니다.' }
    if (what === 'storage') {
      const kind = str(args.kind)
      if (kind !== 'cookie' && kind !== 'local' && kind !== 'session') {
        return { error: 'storage 에는 kind 가 필요합니다 — cookie · local · session.' }
      }
      raw = pick({ action: 'storage', kind, reveal: bool(args.reveal) })
    } else if (what === 'console') {
      raw = pick({ action: 'console', level: str(args.level), limit: num(args.limit) })
    } else if (what === 'network') {
      raw = pick({ action: 'network', urlLike: str(args.urlLike), requestId: str(args.requestId), limit: num(args.limit) })
    } else if (what === 'events') {
      raw = pick({ action: 'events', since: num(args.since), limit: num(args.limit) })
    } else if (what === 'text') {
      raw = pick({ action: 'text', maxChars: num(args.maxChars) })
    } else if (what === 'screenshot') {
      raw = pick({ action: 'screenshot', fullPage: bool(args.fullPage) })
    } else if (what === 'state') {
      raw = { action: 'state' }
    } else {
      return { error: `browser_inspect 이 모르는 what 입니다: ${what}` }
    }
    label = `브라우저 — ${WHAT_LABEL[what] ?? what}`
  } else {
    return { error: `알 수 없는 브라우저 도구: ${tool}` }
  }

  const parsed = BrowserArgs.safeParse(raw)
  if (!parsed.success) {
    return { error: `인자가 규약에 맞지 않습니다 — ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', ')}` }
  }
  return { args: parsed.data, label }
}
