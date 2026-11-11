/**
 * **이슈 키 찾기** — 브랜치 이름 · PR 제목과 본문 · 커밋 메시지에서.
 *
 * 사람은 키를 제각각 적는다: `WGL-142 로그인`, `feature/wgl-142-login`, `[wgl-142]`, `fix(WGL-142):`.
 * 그래서 **대소문자를 가리지 않는다.** 대신 경계는 엄격하게 본다 —
 *  · 앞이 글자·숫자면 다른 키다(`XWGL-142` 는 `WGL-142` 가 아니다)
 *  · 뒤가 숫자면 다른 번호다(`WGL-1420` 은 `WGL-142` 가 아니다)
 * 뒤의 글자는 막지 않는다 — `wgl-142-login` · `WGL-142a` 처럼 붙여 쓰는 브랜치 이름이 흔하다.
 *
 * ⚠ 런타임 import 가 없다 — 단위 시험(`repo-keys.unit.ts`)이 노드 타입 지우기로 바로 읽는다.
 */

/** 글에서 이 프로젝트의 이슈 키를 찾는다. 대문자 · 앞의 0 없이 · 나온 차례대로 · 겹치지 않게. */
export function issueKeysIn(text: string | null | undefined, projectKey: string): string[] {
  if (!text || !projectKey) return []
  const prefix = projectKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(?<![A-Za-z0-9])${prefix}-(\\d{1,9})(?!\\d)`, 'gi')
  const found: string[] = []
  for (const m of text.matchAll(re)) {
    const n = Number(m[1])
    // 0 번 이슈는 없다 — `WGL-0` 같은 글자는 키가 아니다
    if (!Number.isSafeInteger(n) || n <= 0) continue
    const key = `${projectKey.toUpperCase()}-${n}`
    if (!found.includes(key)) found.push(key)
  }
  return found
}

/** 어디에 적힌 키인가 — `CodeRefVia` 와 같은 이름. */
export type KeySource = 'branch' | 'title' | 'body' | 'commit'

/**
 * PR 하나가 가리키는 이슈들 — 키마다 **처음 찾은 자리**를 적는다(브랜치 → 제목 → 본문 차례).
 *
 * 차례가 그런 이유: 브랜치 이름의 키가 가장 의도적이다(그 일을 하려고 판 가지다). 본문의 키는
 * «WGL-90 과 비슷한 문제» 처럼 지나가는 말일 수 있어 맨 뒤다 — 그래도 붙인다. 붙지 않는 것보다
 * 잘못 붙은 것을 떼는 편이 싸다(«연결 끊기»).
 */
export function keysOfChange(
  change: { branch: string; title: string; body: string },
  projectKey: string,
): Map<string, KeySource> {
  const out = new Map<string, KeySource>()
  const sources: Array<[KeySource, string]> = [['branch', change.branch], ['title', change.title], ['body', change.body]]
  for (const [source, text] of sources) {
    for (const key of issueKeysIn(text, projectKey)) {
      if (!out.has(key)) out.set(key, source)
    }
  }
  return out
}

/** 커밋 메시지의 첫 줄 — 제목으로 쓴다. 길면 자른다. */
export function commitTitle(message: string): string {
  const first = (message.split('\n')[0] ?? '').trim()
  return first.length > 200 ? `${first.slice(0, 199)}…` : first
}
