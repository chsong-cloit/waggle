/**
 * 승인 없이 돌아도 되는 «확인» 명령.
 *
 * 확인은 바꾸는 일이 아니다 — 타입 검사·테스트·린트·읽기 전용 git. 이걸 매번
 * 사람에게 물으면 **아무도 확인을 안 시키게 된다.** 그래서 목록을 둔다.
 *
 * 목록에 없으면 실행하지 않고 승인 경로로 돌린다. **빠뜨려서 안전한 쪽**으로
 * 기울여 둔 것이다 — 새 도구가 늘 때 여기 안 적으면 승인을 받게 되지,
 * 몰래 돌지 않는다.
 */

/**
 * 도구를 «전역 설치 없이» 부르는 흔한 앞머리들.
 *
 * `npx tsc --noEmit` 은 저장소에서 tsc 를 부르는 가장 흔한 방법인데, 이게 목록에
 * 없어서 **검증 루프가 그걸 못 돌렸다.** 승인 경로로 밀려 사람을 기다렸다 —
 * 확인 한 번 하자고.
 *
 * 다만 `npx *` 를 통째로 열지는 않는다. `npx` 뒤에는 **아무 패키지나** 올 수 있고
 * 그건 임의 코드 실행이다. 아래 «확인 도구»가 뒤따를 때만 앞머리를 인정한다.
 */
export const RUNNER = String.raw`(?:(?:npx|pnpx|bunx|(?:pnpm|npm|yarn|bun)\s+(?:exec|dlx)|yarn\s+dlx)\s+(?:--?[\w-]+\s+)*)?`
/** 되돌릴 수 있는 «확인» 명령 — 승인 없이 돈다. 바꾸는 일은 여기 없다. */
export const REVERSIBLE = [
  // 모노레포에서는 `pnpm --filter web test` 처럼 깃발이 앞에 붙는다.
  // 깃발은 스크립트 이름을 바꾸지 않으므로, 뒤에 오는 스크립트만 보면 된다.
  // **이름이 «거기서 끝나야» 한다.** `\\b` 로 두면 `-` 에서도 걸려서
  // `npm run test-and-deploy` 가 통과한다 — 이름만 test 로 시작하는 배포 스크립트다.
  new RegExp(`^${RUNNER}(pnpm|npm|yarn|bun)\\s+(?:--?[\\w-]+(?:[= ][^\\s]+)?\\s+)*(run\\s+)?(test|lint|typecheck|build|check)(?=\\s|$)`),
  new RegExp(`^${RUNNER}(tsc|eslint|prettier|vitest|jest|biome|oxlint)(?=\\s|$)`),
  /^git\s+(status|diff|log|show|branch)(?=\s|$)/,
  /^(ls|cat|grep|rg|find|head|tail|wc)(?=\s|$)/,
]

/* ═══ 목록에 든 도구도 «바꾸는 인자» 를 받으면 확인이 아니다 ══════════
 *
 * 목록은 **도구 이름**만 본다. 그래서 `find . -delete` · `eslint --fix` · `prettier --write` ·
 * `git branch -D main` · `vitest -u` 가 «확인» 으로 승인 없이 돌았다. 이름은 같아도 하는 일이
 * 다르다. 그리고 `cat /etc/passwd` · `rg 키 ../../` 처럼 **작업 폴더 밖**을 겨누는 것은 폴더
 * 승인이 준 권한이 아니다 — 브로커는 «어디서 도는가» 만 묶고 «무엇을 읽는가» 는 모른다.
 *
 * 걸리면 실행하지 않고 승인 경로로 돌린다. 이것도 **빠뜨려서 안전한 쪽**이다.
 */

/** 셸 연산자 — 브로커는 셸 없이 띄우지만, `npm run` 은 스크립트를 셸로 돌린다. 글자 하나만 걸려도 넘긴다. */
const SHELL_SYNTAX = /[;|&<>`]|\$\(/

/** 어느 도구든 이 인자가 붙으면 파일을 고친다. */
const WRITES_ANYWHERE = [/^--fix(?:=|$)/, /^--fix-type(?:=|$)/, /^--write(?:=|$)/, /^--apply(?:-unsafe)?(?:=|$)/, /^--unsafe$/]

/** 도구마다 따로 있는 «고치기» 인자. */
const WRITES_BY_TOOL: Array<{ tool: RegExp; args: RegExp[] }> = [
  { tool: /^find$/, args: [/^-delete$/, /^-exec(dir)?$/, /^-ok(dir)?$/, /^-fprint0?$/, /^-fprintf$/, /^-fls$/] },
  { tool: /^prettier$/, args: [/^-w$/] },
  // 스냅숏을 갈아 끼운다 — 테스트를 «통과시키는» 쪽으로 파일이 바뀐다
  { tool: /^(vitest|jest|pnpm|npm|yarn|bun)$/, args: [/^-u$/, /^--update(?:Snapshot|-snapshot)?(?:=|$)/] },
  { tool: /^(eslint|oxlint)$/, args: [/^-o$/, /^--output-file(?:=|$)/] },
  { tool: /^(vitest|jest)$/, args: [/^--outputFile(?:=|$)/] },
  { tool: /^git$/, args: [/^--output(?:=|$)/] },
  // 고치는 게 아니라 **돌리는** 인자다 — 검색 앞에 아무 명령이나 끼운다
  { tool: /^rg$/, args: [/^--pre(?:=|$)/] },
]

/** `git branch` 에서 «목록 보기» 로 남는 인자. 이 밖의 것은 만들고·지우고·옮긴다. */
const GIT_BRANCH_LIST = /^(-a|--all|-r|--remotes|-v|-vv|--verbose|-l|--list|--show-current|--contains|--no-contains|--merged|--no-merged|--points-at|--sort(=.*)?|--format(=.*)?|--column(=.*)?|--no-column|--color(=.*)?|--no-color|--abbrev(=.*)?|--no-abbrev|-i|--ignore-case)$/
/** 뒤에 값이 오는 목록 인자 — 그 값은 가지 이름이지 «만들 가지» 가 아니다. */
const GIT_BRANCH_TAKES = /^(--contains|--no-contains|--merged|--no-merged|--points-at|--sort|--format)$/

const RUNNERS = /^(npx|pnpx|bunx)$/

/** 따옴표를 벗긴 낱말 — 판정에만 쓴다(실행은 `normalizeCommand` 가 따로 가른다). */
function words(line: string): string[] {
  return line.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/^['"]+|['"]+$/g, ''))
}

/** 작업 폴더 밖을 겨누는 낱말인가 — 절대 경로 · 홈 · 위로 빠져나가는 `..`. */
function outside(word: string): boolean {
  const value = word.startsWith('-') && word.includes('=') ? word.slice(word.indexOf('=') + 1) : word
  if (!value || value.startsWith('-')) return false
  if (value.startsWith('/') || value.startsWith('~')) return true
  let depth = 0
  for (const seg of value.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue
    depth += seg === '..' ? -1 : 1
    if (depth < 0) return true
  }
  return false
}

/**
 * 승인 없이 돌려도 되는 확인인가.
 *
 * 세 가지를 다 봐야 «예» 다 — 목록에 든 도구인가 · 고치는 인자가 없는가 · 폴더 안만 보는가.
 */
export function verifyCheck(line: string): { ok: true } | { ok: false; reason: string } {
  const full = String(line ?? '').trim()
  if (!full) return { ok: false, reason: '명령이 비어 있습니다.' }
  if (SHELL_SYNTAX.test(full)) {
    return { ok: false, reason: '셸 연산자(&&, |, ;, > …)가 들어 있습니다 — 확인 명령은 하나만 돌립니다.' }
  }
  if (!REVERSIBLE.some((re) => re.test(full))) {
    return { ok: false, reason: '확인 명령으로 분류되지 않았습니다.' }
  }

  const w = words(full)
  // `npx eslint --fix` 의 도구는 `eslint` 다 — 앞머리를 걷고 본다
  let at = 0
  while (at < w.length - 1 && (RUNNERS.test(w[at]) || (/^(pnpm|npm|yarn|bun)$/.test(w[at]) && /^(exec|dlx)$/.test(w[at + 1] ?? '')))) {
    at += RUNNERS.test(w[at]) ? 1 : 2
    while (at < w.length - 1 && w[at].startsWith('-')) at++
  }
  const tool = w[at] ?? ''
  const rest = w.slice(at + 1)

  const writes = rest.find((a) =>
    WRITES_ANYWHERE.some((re) => re.test(a)) ||
    WRITES_BY_TOOL.some((t) => t.tool.test(tool) && t.args.some((re) => re.test(a))))
  if (writes) return { ok: false, reason: `«${writes}» 는 파일을 바꾸는 인자입니다 — 확인이 아닙니다.` }

  if (tool === 'git' && rest[0] === 'branch') {
    const args = rest.slice(1)
    const listing = args.some((a) => a === '-l' || a === '--list' || GIT_BRANCH_TAKES.test(a))
    for (let i = 0; i < args.length; i++) {
      const a = args[i]
      if (GIT_BRANCH_TAKES.test(a)) { i++; continue }
      if (a.startsWith('-') ? !GIT_BRANCH_LIST.test(a) : !listing) {
        return { ok: false, reason: `«git branch ${a}» 는 가지를 만들거나 바꿉니다 — 확인이 아닙니다.` }
      }
    }
  }

  const far = rest.find(outside)
  if (far) return { ok: false, reason: `«${far}» 는 작업 폴더 밖을 겨눕니다.` }

  return { ok: true }
}
