/**
 * **문서가 가리키는 코드** — 본문에 적힌 파일·폴더 경로를 찾고, 바뀐 파일과 견준다(DB·호스트 없음).
 *
 * 팀 문서는 코드를 말한다: 「규칙은 `apps/server/src/modules/work/transition.service.ts` 에 있다」.
 * 그 파일이 바뀌면 문서는 **낡았을 수 있다** — 틀렸다는 것이 아니라 «다시 봐야 한다» 는 것이다.
 * AI 가 낡은 문서를 근거로 자신 있게 답하는 것이 맥락이 없는 것보다 나쁘다(F-11).
 *
 * 잡는 것은 좁다 — **경로처럼 생긴 글자만.** API 길(`/api/docs/:id`)이나 함수 이름은 어느 파일인지 알 수 없어
 * 잡지 않는다. 덜 잡는 쪽으로 틀린다: 잘못 잡으면 멀쩡한 문서에 «낡았을 수 있습니다» 가 서고, 그런 표시는
 * 곧 아무도 읽지 않는다.
 *
 * ⚠ 런타임 import 가 없다 — 단위 시험(`doc-code-refs.unit.ts`)이 이 파일을 바로 읽는다.
 */

/** 본문 하나에서 보는 경로 수 상한 — 파일 목록을 통째로 붙여 넣은 문서가 견주기를 느리게 하지 않게. */
const MAX_REFS = 200

/**
 * 경로 후보 — 마디가 둘 이상(`a/b`)이고, 앞이 글자·`/`·`:`·`.` 이 아닌 것.
 * 앞을 보는 이유: `https://host/a/b.ts` 의 꼬리와 `/api/docs/x` 같은 API 길을 경로로 읽지 않으려는 것이다.
 */
const CANDIDATE = /(?<![\w/:.@-])(?:\.\/)?[A-Za-z_@][\w.@-]*(?:\/[\w.@[\]()-]+)+\/?/g

/** 마지막 마디가 파일 이름인가 — 글자가 든 확장자가 있다(`v1.2` 의 `2` 는 확장자가 아니다). */
const FILE_TAIL = /\.[A-Za-z][A-Za-z0-9]{0,7}$/

/**
 * 본문에 적힌 코드 경로. 파일(`…/x.ts`)과 폴더(`…/dir/` — 끝의 `/` 로 폴더라고 밝힌 것)만 돌려준다.
 *
 * `and/or` · `2026/11/11` · `입력/출력` 처럼 확장자도 끝 `/` 도 없는 것은 경로가 아니다.
 */
export function codeRefsIn(body: string | null | undefined): string[] {
  if (!body) return []
  const out: string[] = []
  for (const m of body.matchAll(CANDIDATE)) {
    let ref = m[0].replace(/^\.\//, '')
    const dir = ref.endsWith('/')
    // 문장 끝의 마침표·괄호가 붙어 왔으면 뗀다(`…/x.ts.` · `…/x.ts)`)
    if (!dir) ref = ref.replace(/[.)\]]+$/, '')
    const last = ref.replace(/\/$/, '').split('/').pop() ?? ''
    if (!dir && !FILE_TAIL.test(last)) continue
    // 주소의 호스트가 첫 마디로 온 것(`github.com/acme/app/x.ts`)은 저장소 안의 경로가 아니다
    if (/^[\w-]+(\.[\w-]+)+$/.test(ref.split('/')[0] ?? '') && !ref.startsWith('.')) continue
    if (!out.includes(ref)) out.push(ref)
    if (out.length >= MAX_REFS) break
  }
  return out
}

/**
 * 바뀐 파일 가운데 **이 문서가 가리키는 것**.
 *
 * 문서는 경로를 끝까지 적지 않는다 — `modules/repo/host.ts` 처럼 뒤쪽만 적는 일이 흔하다. 그래서 마디 경계에서
 * **끝이 같으면** 같은 파일로 본다. 폴더(`modules/repo/`)는 그 아래의 파일 전부를 가리킨다.
 * 마디가 하나뿐인 것(`host.ts`)은 애초에 후보가 아니다 — 어느 `host.ts` 인지 알 수 없다.
 */
export function staleHits(refs: readonly string[], changed: readonly string[]): string[] {
  if (refs.length === 0 || changed.length === 0) return []
  const hits: string[] = []
  for (const path of changed) {
    const p = path.replace(/^\/+/, '')
    const hit = refs.some((ref) => (
      ref.endsWith('/')
        ? p.startsWith(ref) || p.includes(`/${ref}`)
        : p === ref || p.endsWith(`/${ref}`)
    ))
    if (hit && !hits.includes(p)) hits.push(p)
  }
  return hits
}
