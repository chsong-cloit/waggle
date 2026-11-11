#!/usr/bin/env node
/**
 * 배선 검사 — **서버에만 있고 화면이 안 부르는 API**를 찾는다.
 *
 * 왜 있나
 * ───────
 * v1 의 실패는 「API 는 있고 버튼이 없었다」였고, 그래서 금지 규칙이 생겼다:
 *   G-1 접점 표 없는 요구사항 금지 · G-3 서버 E2E 단독 완료 선언 금지.
 * 그런데 v2 에서 같은 실패가 같은 모양으로 재발했다 — 통합 검색·SSE·받은 목록이
 * 서버에 다 있는데 화면이 한 번도 부르지 않았다.
 *
 * 규칙을 사람이 지키게 두면 또 갈라진다. 그래서 **기계가 본다.**
 *
 * 무엇을 하나
 * ───────────
 *  ① NestJS 컨트롤러의 데코레이터에서 라우트를 뽑는다
 *  ② 화면(`packages/ui`)과 데스크탑 메인(`apps/desktop`)의 호출 경로를 뽑는다
 *  ③ 둘을 맞춰 보고, 아무도 안 부르는 라우트를 목록으로 낸다
 *
 * 의도적으로 화면이 안 부르는 라우트(외부 도구용·헬스체크 등)는
 * `scripts/wiring-allowlist.json` 에 **사유와 함께** 적는다. 사유 없는 면제는 없다.
 *
 * 실행: node scripts/check-wiring.mjs [--json]
 * 나감값: 배선 안 된 라우트가 있으면 1
 */

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const SERVER_SRC = join(ROOT, 'apps', 'server', 'src')
const CLIENT_DIRS = [join(ROOT, 'packages', 'ui', 'src'), join(ROOT, 'apps', 'desktop', 'src')]
const ALLOWLIST = join(ROOT, 'scripts', 'wiring-allowlist.json')
const BASELINE = join(ROOT, 'scripts', 'wiring-baseline.json')

/* ── 파일 훑기 ───────────────────────────────────────── */

function walk(dir, test, out = []) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === '.git') continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, test, out)
    else if (test(name)) out.push(full)
  }
  return out
}

/* ── ① 서버 라우트 ───────────────────────────────────── */

const METHOD_DECORATOR = /@(Get|Post|Put|Patch|Delete|Head|Options)\s*\(\s*(?:'([^']*)'|"([^"]*)"|`([^`]*)`)?\s*\)/g
const CONTROLLER_DECORATOR = /@Controller\s*\(\s*(?:'([^']*)'|"([^"]*)"|`([^`]*)`)?\s*\)/

function collectRoutes() {
  const files = walk(SERVER_SRC, (n) => n.endsWith('.controller.ts'))
  const routes = []

  for (const file of files) {
    const src = readFileSync(file, 'utf8')
    const lines = src.split('\n')
    // 한 파일에 컨트롤러가 여럿일 수 있다(예: AuthController + MeController).
    // 줄을 따라 내려가며 «지금 유효한 base» 를 갈아 끼운다.
    let base = ''
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      const ctrl = line.match(CONTROLLER_DECORATOR)
      if (ctrl) {
        base = (ctrl[1] ?? ctrl[2] ?? ctrl[3] ?? '').trim()
        continue
      }
      METHOD_DECORATOR.lastIndex = 0
      const m = METHOD_DECORATOR.exec(line)
      if (!m) continue
      const method = m[1].toUpperCase()
      const sub = (m[2] ?? m[3] ?? m[4] ?? '').trim()
      routes.push({
        method,
        path: joinPath(base, sub),
        file: relative(ROOT, file).split(sep).join('/'),
        line: i + 1,
      })
    }
  }
  return routes
}

function joinPath(base, sub) {
  const parts = [base, sub].filter(Boolean).join('/')
  return '/' + parts.replace(/^\/+/, '').replace(/\/+/g, '/')
}

/* ── ② 화면 호출 ─────────────────────────────────────── */

/**
 * 경로 리터럴을 전부 줍는다 — `'/api/…'` · `"/api/…"` · `` `/api/…${x}` ``.
 *
 * **동사로 좁히지 않는다.** 이 저장소의 화면은 `api.post(…)` 를 직접 부르기도 하지만
 * `call(\`/api/turns/${id}/plan/approve\`)` 처럼 지역 헬퍼로 감싸는 자리가 더 많다.
 * 호출부만 보고 동사를 알아내려 들면 그 자리들이 전부 «안 부름» 으로 잡힌다 —
 * 검사가 거짓말을 하면 사람이 검사를 끈다.
 *
 * 그래서 **경로 단위로** 본다. 잡으려는 것이 「기능이 통째로 안 불린다」이지
 * 「PATCH 만 빠졌다」가 아니기 때문에 이 굵기로 충분하다.
 */
const PATH_LITERAL = /(?:'(\/api[^']*)'|"(\/api[^"]*)"|`(\/api[^`]*)`)/g

/**
 * 주소가 `` `${API_BASE}/api/stream` `` 처럼 **앞에 서버 주소를 달고** 시작하는 자리도 있다.
 * 「`/api` 로 시작하는 리터럴」만 보면 이런 호출이 통째로 안 잡히고, 검사는
 * 「화면이 안 부른다」고 거짓말을 한다 — 실제로 SSE 구독이 그 모양이었다.
 */
const PATH_IN_TEMPLATE = /`([^`]*\/api\/[^`]*)`/g

function collectCalls() {
  const calls = []
  for (const dir of CLIENT_DIRS) {
    for (const file of walk(dir, (n) => /\.(ts|tsx)$/.test(n))) {
      const rel = relative(ROOT, file).split(sep).join('/')
      // 미리보기용 가짜 서버는 «화면이 부른다» 의 근거가 아니다.
      if (rel.includes('/preview/')) continue
      // 스토리도 같다 — 가짜 서버의 답을 갈아 끼우려고 경로를 적을 뿐, 화면이 부르는 것이 아니다.
      if (/\.stories\.tsx?$/.test(rel) || rel.includes('/.storybook/')) continue
      const src = readFileSync(file, 'utf8')

      PATH_LITERAL.lastIndex = 0
      let m
      while ((m = PATH_LITERAL.exec(src))) {
        const raw = m[1] ?? m[2] ?? m[3]
        if (raw) calls.push({ method: null, path: raw, file: rel })
      }

      PATH_IN_TEMPLATE.lastIndex = 0
      while ((m = PATH_IN_TEMPLATE.exec(src))) {
        const at = m[1].indexOf('/api/')
        if (at > 0) calls.push({ method: null, path: m[1].slice(at), file: rel })
      }
    }
  }
  return calls
}

/* ── ③ 맞춰 보기 ─────────────────────────────────────── */

/**
 * 경로를 비교 가능한 모양으로 만든다.
 *
 * 서버의 `:id` 와 화면의 `${sessionId}` 는 같은 자리다. 둘 다 `*` 로 눕힌다.
 * 질의 문자열은 라우트를 가르지 않으므로 잘라 낸다.
 */
function normalize(path) {
  let p = path.replace(/\$\{[^}]*\}/g, '*')
  /*
   * **닫히지 않은 `${` 에서 자른다.**
   *
   * 중첩 템플릿(`` `/api/runs${q ? `?${q}` : ''}` ``)은 바깥 백틱을 찾기 전에 안쪽
   * 백틱에서 끊긴다. 그러면 조각에 `${q ? ` 같은 반쪽이 남고, 위의 치환이 안 먹어
   * 경로가 `/api/runs${q ? ` 가 된다 — 서버의 `/api/runs` 와 안 맞는다.
   *
   * 실제로 실행 이력이 그 모양이었고, 검사는 **화면이 부르는 라우트를 «안 부른다»고**
   * 말했다. 검사가 거짓말을 하면 사람이 검사를 끈다.
   */
  const stray = p.indexOf('${')
  if (stray >= 0) p = `${p.slice(0, stray)}*`
  return p
    .split('?')[0]
    .replace(/:[A-Za-z0-9_]+/g, '*')
    // 끝의 별은 **경로 조각이 아닐 때만** 턴다. `/api/runs*`(질의 문자열 자리)는 털고,
    // `/api/skills/*/versions/*`(마지막 조각이 값)는 그대로 둔다 — 털면 조각 수가 달라진다.
    .replace(/([^/])\*+$/, '$1')
    .replace(/\/+$/, '')
    .toLowerCase() || '/'
}

/** 화면이 `${...}` 로 만든 경로는 조각이 여러 자리를 덮을 수 있다 — 별은 별과만 맞춘다. */
function matches(routePath, callPath) {
  if (routePath === callPath) return true
  const a = routePath.split('/')
  const b = callPath.split('/')
  if (a.length !== b.length) return false
  return a.every((seg, i) => seg === b[i] || seg === '*' || b[i] === '*')
}

function loadAllowlist() {
  if (!existsSync(ALLOWLIST)) return []
  const parsed = JSON.parse(readFileSync(ALLOWLIST, 'utf8'))
  const entries = Array.isArray(parsed) ? parsed : (parsed.allow ?? [])
  return entries.filter((e) => {
    if (!e.route || !e.reason) {
      console.error(`허용 목록 항목에 route 나 reason 이 없습니다: ${JSON.stringify(e)}`)
      process.exitCode = 1
      return false
    }
    return true
  })
}

/**
 * 기준선 — **지금 안 붙어 있는 것들의 사진.**
 *
 * 한 번에 42개를 붙일 수는 없다. 그렇다고 검사를 「경고만」으로 두면 아무도 안 본다.
 * 그래서 래칫으로 만든다:
 *   · 기준선에 없는 새 라우트가 안 붙어 있으면 → **실패.** 새 구멍은 그 자리에서 막힌다
 *   · 기준선에 있는데 이제 붙었으면 → **실패.** 기준선에서 지우라고 말한다(되돌아가기 방지)
 * 조이기만 되고 풀리지 않는다.
 */
function loadBaseline() {
  if (!existsSync(BASELINE)) return []
  const parsed = JSON.parse(readFileSync(BASELINE, 'utf8'))
  return Array.isArray(parsed) ? parsed : (parsed.routes ?? [])
}

function main() {
  const asJson = process.argv.includes('--json')
  const routes = collectRoutes()
  const calls = collectCalls().map((c) => ({ ...c, norm: normalize(c.path) }))
  const allow = loadAllowlist()
  const baseline = loadBaseline()

  const unwired = []
  const wired = new Set()
  for (const route of routes) {
    const norm = normalize(route.path)
    const key = `${route.method} ${route.path}`
    const called = calls.some((c) => (c.method === null || c.method === route.method) && matches(norm, c.norm))
    if (called) { wired.add(key); continue }
    if (allow.some((a) => a.route === key || a.route === route.path)) continue
    unwired.push({ ...route, key })
  }

  const fresh = unwired.filter((u) => !baseline.includes(u.key))
  const fixed = baseline.filter((b) => wired.has(b))

  if (asJson) {
    console.log(JSON.stringify({ routes: routes.length, calls: calls.length, unwired, fresh, fixed }, null, 2))
  } else {
    console.log(
      `서버 라우트 ${routes.length}개 · 화면 호출 ${calls.length}곳 · ` +
        `면제 ${allow.length}건 · 기준선 ${baseline.length}건 · 안 붙은 것 ${unwired.length}건`,
    )
    if (fresh.length > 0) {
      console.log(`\n❌ 새로 생긴 «서버에만 있는» 라우트 ${fresh.length}개:\n`)
      for (const u of fresh) console.log(`  ${u.key}\n      ${u.file}:${u.line}`)
      console.log(
        '\n둘 중 하나를 하세요.\n' +
          '  ① 화면에서 부르게 만든다 — 요구사항의 접점이 있는 라우트라면 이쪽입니다.\n' +
          '  ② scripts/wiring-allowlist.json 에 사유와 함께 적는다 — 헬스체크처럼\n' +
          '     화면이 부를 이유가 **없는** 것만. 「나중에 붙일 것」은 사유가 아닙니다.',
      )
    }
    if (fixed.length > 0) {
      console.log(`\n✅ 이제 붙은 라우트 ${fixed.length}개 — scripts/wiring-baseline.json 에서 지우세요:\n`)
      for (const k of fixed) console.log(`  ${k}`)
      console.log('\n  (지워야 다시 떨어졌을 때 검사가 잡습니다.)')
    }
    if (fresh.length === 0 && fixed.length === 0) {
      console.log(unwired.length === 0 ? '\n배선 안 된 라우트 없음.' : '\n기준선 그대로. 새 구멍 없음.')
    }
  }

  if (fresh.length > 0 || fixed.length > 0) process.exitCode = 1
}

main()
