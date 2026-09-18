import { ipcRenderer } from 'electron'

/**
 * 공유 브라우저의 **탐침** — 열어 본 페이지 안에서 도는 유일한 우리 코드.
 *
 * 세 가지를 한다:
 *  ① 사람이 무엇을 눌렀는지 잡아 main 으로 보낸다(이벤트 추적).
 *  ② 요소에 `ref` 를 붙여 스냅샷을 만든다 — 모델이 좌표 대신 참조로 말하게.
 *  ③ main 이 시키는 자잘한 것(글 긁기·스토리지 읽기·포커스)을 대신한다.
 *
 * ## 왜 preload 인가 — 페이지 안에 직접 넣지 않는 이유
 *
 * `executeJavaScript` 로 같은 일을 할 수 있다. 하지만 그건 **페이지의 세상**에서
 * 돈다. 그러면 우리가 만든 `ref` 표를 페이지 스크립트가 읽고 바꿀 수 있고, 광고
 * 스크립트 하나가 `Array.prototype.push` 를 덮어 둔 사이트에서는 스냅샷이 조용히
 * 망가진다. 격리 세상(isolated world)은 DOM 은 같이 보되 realm 이 달라서, 우리
 * 표와 우리 빌트인은 페이지가 닿지 못한다.
 *
 * ## 무엇을 «절대» 하지 않나
 *
 * `contextBridge` 로 페이지에 아무것도 내주지 않는다. 이 파일은 페이지에게
 * 보이지 않아야 한다 — 보이면 웹사이트가 Waggle 앱에 말을 걸 수 있는 구멍이다.
 */

/* ── main 과의 전선 ─────────────────────────────────────── */

const REQ = 'waggle-browser:req'
const RES = 'waggle-browser:res'
const EVENT = 'waggle-browser:event'

/**
 * AI 가 지금 손을 대고 있나.
 *
 * AI 의 클릭도 진짜 입력 사건으로 나가므로(신뢰받는 이벤트여야 사이트가 반응한다)
 * 아래 리스너에 **사람 것과 똑같이** 잡힌다. 표시를 안 해 두면 타임라인이
 * 「사람이 눌렀다」로 거짓말을 한다 — 이 기능의 요점이 그 타임라인인데.
 */
/**
 * AI 가 손대는 **구간**. 켜짐/꺼짐이 아니라 시각이다.
 *
 * 두 번 틀렸던 자리다.
 *  ① 단방향 통보(`send`)로 켰더니 **클릭이 통보를 앞질렀다** — 왕복으로 바꿔 고쳤다.
 *  ② 그런데 끄는 쪽도 같은 경합이었다. 입력 사건은 입력 파이프라인으로 가고 IPC 는
 *    IPC 로 가서, 「껐다」는 말이 클릭보다 먼저 도착했다. 증상은 똑같았다 —
 *    AI 가 누른 것이 「사람이 눌렀다」로 남는다.
 *
 * 그래서 main 은 조작이 **가라앉은 뒤에** 끄고, 그 말이 영영 안 와도(페이지가 갈렸다)
 * 구간은 스스로 만료된다. 만료가 없으면 표가 켜진 채 남아, 그 뒤 사람의 조작이
 * 전부 AI 것으로 기록된다.
 */
let actingUntil = 0
const ACTING_MAX_MS = 15_000
const acting = (): boolean => Date.now() < actingUntil

/* ── ① 사람 조작 추적 ───────────────────────────────────── */

/** 비밀번호 칸은 **길이도 보내지 않는다.** 나머지는 길이만 남긴다. */
const SECRET_TYPES = new Set(['password'])
const MASK = '•'

function maskValue(el: Element): string | undefined {
  const input = el as HTMLInputElement
  const type = (input.type || '').toLowerCase()
  if (SECRET_TYPES.has(type)) return undefined
  const raw = typeof input.value === 'string' ? input.value : ''
  if (!raw) return ''
  // 무엇을 쳤는지가 아니라 **쳤다는 사실과 분량**이 필요한 것이다.
  return `${MASK.repeat(Math.min(raw.length, 8))}(${raw.length}자)`
}

/** 사람이 보는 이름을 그대로 — 없으면 선택자로 물러선다. */
function label(el: Element | null): string {
  if (!el) return ''
  const e = el as HTMLElement
  const aria = e.getAttribute?.('aria-label')
  if (aria) return aria.slice(0, 80)
  const alt = e.getAttribute?.('alt')
  if (alt) return alt.slice(0, 80)
  const placeholder = e.getAttribute?.('placeholder')
  if (placeholder) return placeholder.slice(0, 80)
  const text = (e.innerText || e.textContent || '').trim().replace(/\s+/g, ' ')
  if (text) return text.slice(0, 80)
  return selectorOf(e)
}

function selectorOf(el: Element): string {
  const parts: string[] = []
  let cur: Element | null = el
  for (let i = 0; cur && i < 4; i++) {
    let part = cur.tagName.toLowerCase()
    if (cur.id) { parts.unshift(`${part}#${cur.id}`); break }
    const cls = (cur.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean)[0]
    if (cls) part += `.${cls}`
    parts.unshift(part)
    cur = cur.parentElement
  }
  return parts.join(' > ').slice(0, 160)
}

function emit(kind: string, target?: string, value?: string): void {
  try {
    ipcRenderer.send(EVENT, {
      at: Date.now(),
      kind,
      by: acting() ? 'ai' : 'user',
      target,
      value,
      url: location.href,
    })
  } catch {
    // 창이 닫히는 중이면 전선이 없다. 추적 실패가 페이지를 망가뜨리면 안 된다.
  }
}

/**
 * **capture 단계**로 잡는다.
 *
 * 버블 단계에서 잡으면 `stopPropagation()` 한 사이트에서 아무것도 안 잡힌다 —
 * 그리고 그런 사이트가 드물지 않다(모달·드롭다운은 대개 그렇게 만든다).
 */
function track(): void {
  addEventListener('click', (e) => {
    const t = e.target as Element | null
    emit('click', label(t))
  }, true)

  // 글자마다 보내면 타임라인이 타자 기록이 된다. 칸을 떠날 때 한 번이면 충분하다.
  addEventListener('change', (e) => {
    const t = e.target as Element | null
    if (!t) return
    emit('change', label(t), maskValue(t))
  }, true)

  addEventListener('submit', (e) => {
    const t = e.target as Element | null
    emit('submit', label(t))
  }, true)

  // 모든 키를 남기면 그건 키로거다. **뜻이 있는 키만** 남긴다.
  const KEYS = new Set(['Enter', 'Escape', 'Tab', 'Backspace', 'Delete'])
  addEventListener('keydown', (e) => {
    const ev = e as KeyboardEvent
    if (!KEYS.has(ev.key) && !(ev.metaKey || ev.ctrlKey)) return
    const combo = `${ev.metaKey ? 'Cmd+' : ''}${ev.ctrlKey ? 'Ctrl+' : ''}${ev.key}`
    emit('key', combo)
  }, true)

  addEventListener('error', (e) => {
    const ev = e as ErrorEvent
    emit('error', ev.message?.slice(0, 200))
  }, true)
}

/* ── ② 스냅샷 · ref 표 ──────────────────────────────────── */

/**
 * `ref_N` → 실제 요소.
 *
 * 페이지가 바뀌면 이 파일 자체가 새로 뜨므로 표는 저절로 비워진다. 살아 있는
 * 동안 요소가 사라졌으면 `resolve` 가 **실패로 말한다** — 사라진 줄 모르고
 * 좌표만 들고 누르는 것이 제일 나쁘다.
 */
let refs: Element[] = []

const INTERACTIVE = 'a[href],button,input,select,textarea,summary,[role],[contenteditable],[onclick],[tabindex]'

function roleOf(el: Element): string {
  const explicit = el.getAttribute('role')
  if (explicit) return explicit
  const tag = el.tagName.toLowerCase()
  if (tag === 'a') return 'link'
  if (tag === 'input') {
    const t = ((el as HTMLInputElement).type || 'text').toLowerCase()
    return t === 'submit' || t === 'button' ? 'button' : t
  }
  if (/^h[1-6]$/.test(tag)) return 'heading'
  return tag
}

function visible(el: Element): boolean {
  const style = getComputedStyle(el)
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false
  if (el.getAttribute('aria-hidden') === 'true') return false
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0
}

/** 직접 가진 글 — 자식의 글까지 세면 `body` 가 온 페이지를 가진 것으로 나온다. */
function ownText(el: Element): string {
  let out = ''
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === 3) out += node.nodeValue ?? ''
  }
  return out.trim().replace(/\s+/g, ' ')
}

interface SnapNode {
  ref: string
  role: string
  name?: string
  value?: string
  disabled?: boolean
  checked?: boolean
  offscreen?: boolean
  depth: number
}

function snapshot(maxNodes: number, rootRef?: string): { url: string; title: string; nodes: SnapNode[]; truncated: boolean } {
  // **표를 비우기 «전»에** 뿌리를 집는다 — 비운 뒤에 찾으면 `ref` 로 준 구역이
  // 언제나 `body` 로 떨어져, 「한 구역만 보기」가 조용히 온 페이지 보기가 된다.
  const root = rootRef ? refs[refIndex(rootRef)] : document.body
  refs = []
  const nodes: SnapNode[] = []
  let truncated = false

  const walk = (el: Element, depth: number): void => {
    if (nodes.length >= maxNodes) { truncated = true; return }
    const tag = el.tagName.toLowerCase()
    if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'svg') return
    if (!visible(el)) return

    const interactive = el.matches(INTERACTIVE)
    const text = ownText(el)
    if (interactive || text) {
      const rect = el.getBoundingClientRect()
      const ref = `ref_${refs.length}`
      refs.push(el)
      const input = el as HTMLInputElement
      const node: SnapNode = { ref, role: roleOf(el), depth }
      const name = label(el) || text
      if (name) node.name = name.slice(0, 120)
      if (interactive && typeof input.value === 'string' && input.value) {
        node.value = (input.type || '').toLowerCase() === 'password'
          ? `${MASK.repeat(8)}(가려짐)`
          : input.value.slice(0, 120)
      }
      if (input.disabled) node.disabled = true
      if (typeof input.checked === 'boolean' && (input.type === 'checkbox' || input.type === 'radio')) {
        node.checked = input.checked
      }
      if (rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) {
        node.offscreen = true
      }
      nodes.push(node)
    }
    for (const child of Array.from(el.children)) walk(child, depth + 1)
  }

  walk(root instanceof Element && root.isConnected ? root : document.body, 0)
  return { url: location.href, title: document.title, nodes, truncated }
}

function refIndex(ref: string): number {
  const n = Number(ref.replace('ref_', ''))
  return Number.isInteger(n) ? n : -1
}

/** 참조를 실제 자리로. **화면 밖이면 먼저 끌어온다** — 안 보이는 것은 누를 수 없다. */
function resolve(ref: string): { x: number; y: number; tag: string; type: string; ok: true } | { ok: false; error: string } {
  const el = refs[refIndex(ref)]
  if (!el || !el.isConnected) {
    return { ok: false, error: `${ref} 는 더 이상 화면에 없습니다. 스냅샷을 다시 뜨세요.` }
  }
  if (!visible(el)) return { ok: false, error: `${ref} 는 지금 보이지 않습니다(숨겨졌거나 가려졌습니다).` }
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' as ScrollBehavior })
  const r = el.getBoundingClientRect()
  const input = el as HTMLInputElement
  return {
    ok: true,
    x: Math.round(r.left + r.width / 2),
    y: Math.round(r.top + r.height / 2),
    tag: el.tagName.toLowerCase(),
    type: (input.type || '').toLowerCase(),
  }
}

/* ── ③ main 이 시키는 것들 ──────────────────────────────── */

function storage(kind: 'local' | 'session'): Array<{ name: string; size: number; value?: string }> {
  const store = kind === 'local' ? localStorage : sessionStorage
  const out: Array<{ name: string; size: number; value?: string }> = []
  for (let i = 0; i < store.length; i++) {
    const name = store.key(i)
    if (name == null) continue
    const value = store.getItem(name) ?? ''
    out.push({ name, size: value.length })
  }
  return out
}

function storageReveal(kind: 'local' | 'session'): Array<{ name: string; size: number; value?: string }> {
  const store = kind === 'local' ? localStorage : sessionStorage
  const out: Array<{ name: string; size: number; value?: string }> = []
  for (let i = 0; i < store.length; i++) {
    const name = store.key(i)
    if (name == null) continue
    const value = store.getItem(name) ?? ''
    out.push({ name, size: value.length, value: value.slice(0, 2_000) })
  }
  return out
}

/**
 * 값 채우기 — **React 가 알아듣는 길로.**
 *
 * `el.value = x` 만 하면 화면은 바뀌는데 React 의 상태는 그대로다. 그러면 「입력은
 * 됐는데 버튼이 계속 비활성」 같은 증상이 나고, 모델은 자기가 뭘 잘못했는지 모른다.
 * 프로토타입의 setter 를 직접 불러야 React 의 값 추적기가 변화를 본다.
 */
function setValue(ref: string, value: string): { ok: boolean; error?: string } {
  const el = refs[refIndex(ref)] as HTMLInputElement | HTMLSelectElement | undefined
  if (!el || !el.isConnected) return { ok: false, error: `${ref} 를 찾을 수 없습니다.` }
  const proto = el instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  if (setter) setter.call(el, value)
  else (el as HTMLInputElement).value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
  return { ok: true }
}

function focus(ref: string): { ok: boolean; error?: string } {
  const el = refs[refIndex(ref)] as HTMLElement | undefined
  if (!el || !el.isConnected) return { ok: false, error: `${ref} 를 찾을 수 없습니다.` }
  el.focus()
  return { ok: true }
}

function scroll(direction: string, amount: number, ref?: string): { ok: boolean; error?: string } {
  if (ref) {
    const el = refs[refIndex(ref)] as HTMLElement | undefined
    if (!el || !el.isConnected) return { ok: false, error: `${ref} 를 찾을 수 없습니다.` }
    el.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior })
    return { ok: true }
  }
  if (direction === 'top') scrollTo({ top: 0 })
  else if (direction === 'bottom') scrollTo({ top: document.body.scrollHeight })
  else scrollBy({ top: (direction === 'up' ? -1 : 1) * innerHeight * 0.8 * amount })
  return { ok: true }
}

const HANDLERS: Record<string, (args: any) => unknown> = {
  snapshot: (a) => snapshot(a.maxNodes ?? 400, a.ref),
  resolve: (a) => resolve(a.ref),
  focus: (a) => focus(a.ref),
  setValue: (a) => setValue(a.ref, a.value),
  scroll: (a) => scroll(a.direction ?? 'down', a.amount ?? 3, a.ref),
  text: (a) => ({
    url: location.href,
    title: document.title,
    text: (document.body?.innerText ?? '').slice(0, a.maxChars ?? 20_000),
  }),
  storage: (a) => ({ entries: a.reveal ? storageReveal(a.kind) : storage(a.kind) }),
  acting: (a) => {
    actingUntil = a.on === true ? Date.now() + ACTING_MAX_MS : 0
    return { ok: true }
  },
}

ipcRenderer.on(REQ, (_e, req: { id: string; fn: string; args: unknown }) => {
  const handler = HANDLERS[req.fn]
  if (!handler) {
    ipcRenderer.send(RES, { id: req.id, ok: false, error: `알 수 없는 요청: ${req.fn}` })
    return
  }
  try {
    ipcRenderer.send(RES, { id: req.id, ok: true, data: handler(req.args ?? {}) })
  } catch (e) {
    // 페이지 쪽 예외가 브로커 호출을 영영 붙잡아 두지 않게 — 실패도 결과다.
    ipcRenderer.send(RES, { id: req.id, ok: false, error: String(e instanceof Error ? e.message : e) })
  }
})

track()
emit('navigate')
