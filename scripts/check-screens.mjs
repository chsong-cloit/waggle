#!/usr/bin/env node
/**
 * 화면 검사 — **화면은 있는데 가는 길이 없는 것**을 잡는다.
 *
 * 왜 있나
 * ───────
 * v1 의 증상 2번이 「로드맵 화면이 내비게이션에 없었다 — 단축키로만 도달」이었다.
 * 화면을 만든 것은 요구사항이었지만 **거기 가는 길은 아무의 책임도 아니었다.**
 * 그래서 R-82 가 「16개 화면 전부 마우스만으로 도달」을 계약으로 올렸는데,
 * 계약은 사람이 지키는 것이라 또 갈라질 수 있다. 여기서 기계가 본다.
 *
 * 무엇을 보나
 * ───────────
 *  ① 표면 목록(`screens.ts`)의 모든 id 가 셸(`App.tsx`)에 컴포넌트로 등록되어 있다
 *  ② 모든 id 가 아이콘을 갖는다 — 없으면 레일에서 전부 같은 모양이 되어 구분이 안 된다
 *  ③ 레일에 없는 표면은 이름이라도 있다(`OFF_RAIL_LABEL`) — 상단이 「팀이름 / 」로 끝나지 않게
 *  ④ 레일 항목은 **마우스로 도달**한다(레일에 있음) + 단축키가 겹치지 않는다
 *
 * 렌더 중 터지는 것은 여기서 안 본다 — `pnpm build` 와 `pnpm typecheck` 가 잡는다.
 * 실제로 눌러 보는 「UI-실주행」은 사람이 스택을 띄워야 하고, 이 검사가 그걸 대신하지 않는다.
 *
 * 실행: node scripts/check-screens.mjs
 */

import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const SCREENS_TS = join(ROOT, 'packages', 'ui', 'src', 'lib', 'screens.ts')
const APP_TSX = join(ROOT, 'packages', 'ui', 'src', 'App.tsx')
const ICON_TSX = join(ROOT, 'packages', 'ui', 'src', 'components', 'icon.tsx')

const problems = []
const fail = (msg) => problems.push(msg)

for (const f of [SCREENS_TS, APP_TSX, ICON_TSX]) {
  if (!existsSync(f)) {
    console.error(`파일이 없습니다: ${f}`)
    process.exit(1)
  }
}

const screensSrc = readFileSync(SCREENS_TS, 'utf8')
const appSrc = readFileSync(APP_TSX, 'utf8')
const iconSrc = readFileSync(ICON_TSX, 'utf8')

/* ── ① 표면 id 목록 — `export type ScreenId = | 'a' | 'b' …` ─────────── */

const typeBlock = screensSrc.match(/export type ScreenId =([\s\S]*?)\n\n/)
if (!typeBlock) {
  console.error('screens.ts 에서 ScreenId 형을 찾지 못했습니다.')
  process.exit(1)
}
const ids = [...typeBlock[1].matchAll(/'([^']+)'/g)].map((m) => m[1])

/* ── 레일 목록 — `export const SCREENS = [ { id: 'x', label: '…', kbd: 'y' } ]` ── */

const railBlock = screensSrc.match(/export const SCREENS[\s\S]*?\n\]/)
const rail = railBlock
  ? [...railBlock[0].matchAll(/\{\s*id:\s*'([^']+)'[^}]*?label:\s*'([^']*)'[^}]*?\}/g)].map((m) => ({
      id: m[1],
      label: m[2],
      kbd: (m[0].match(/kbd:\s*'([^']+)'/) ?? [])[1] ?? null,
    }))
  : []

const offRail = [...(screensSrc.match(/OFF_RAIL_LABEL[\s\S]*?\n\}/) ?? [''])[0].matchAll(/(\w[\w-]*|'[^']+'):\s*'([^']*)'/g)]
  .map((m) => m[1].replace(/'/g, ''))

/* ── ② 셸 등록 — `const SCREEN_COMPONENTS = { … }` ───────────────────── */

const compBlock = appSrc.match(/const SCREEN_COMPONENTS[\s\S]*?\n\}/)
const registered = compBlock
  ? new Set([...compBlock[0].matchAll(/^\s{2}(?:'([^']+)'|([A-Za-z][\w-]*)):/gm)].map((m) => m[1] ?? m[2]))
  : new Set()

/* ── ③ 아이콘 키 ─────────────────────────────────────────────────────── */

const iconKeys = new Set([...iconSrc.matchAll(/^\s{2}(?:'([^']+)'|([A-Za-z][\w-]*)):\s*\[/gm)].map((m) => m[1] ?? m[2]))

/* ── 검사 ────────────────────────────────────────────────────────────── */

for (const id of ids) {
  if (!registered.has(id)) fail(`«${id}» 이 셸(App.tsx SCREEN_COMPONENTS)에 등록되어 있지 않습니다 — 주소로도 못 갑니다.`)
}
for (const id of registered) {
  if (!ids.includes(id)) fail(`셸에 «${id}» 가 등록되어 있는데 ScreenId 에는 없습니다 — 목록과 셸이 갈라져 있습니다.`)
}

const railIds = new Set(rail.map((r) => r.id))
for (const id of ids) {
  if (railIds.has(id)) continue
  if (offRail.includes(id)) continue
  fail(`«${id}» 는 레일에도 없고 OFF_RAIL_LABEL 에도 없습니다 — 가는 길도 이름도 없습니다(R-82).`)
}

for (const r of rail) {
  if (!iconKeys.has(r.id)) {
    fail(`레일 항목 «${r.id}»(${r.label}) 에 아이콘이 없습니다 — 접힌 레일에서 다른 항목과 구별되지 않습니다.`)
  }
  if (!r.label || r.label.trim() === '') fail(`레일 항목 «${r.id}» 에 이름이 없습니다.`)
}

const seenKbd = new Map()
for (const r of rail) {
  if (!r.kbd) continue
  if (seenKbd.has(r.kbd)) fail(`단축키 «g ${r.kbd}» 가 «${seenKbd.get(r.kbd)}» 와 «${r.id}» 에 겹칩니다 — 뒤엣것으로만 갑니다.`)
  seenKbd.set(r.kbd, r.id)
}

/* ── 결과 ────────────────────────────────────────────────────────────── */

console.log(`표면 ${ids.length}종 · 레일 ${rail.length}개 · 아이콘 ${iconKeys.size}종`)
if (problems.length === 0) {
  console.log('모든 표면이 셸에 등록되어 있고 도달 경로가 있습니다.')
} else {
  console.log(`\n❌ ${problems.length}건:\n`)
  for (const p of problems) console.log(`  ${p}`)
  process.exitCode = 1
}
