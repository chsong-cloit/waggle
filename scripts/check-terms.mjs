#!/usr/bin/env node
/**
 * 용어 검사 — **화면에 찍히는 말과 문서가 갈라지지 않게.**
 *
 * 왜 있나
 * ───────
 * v2 용어집의 원칙(「팀이 실제로 쓰는 말을 화면에 올린다」)은 맞았다. 갈라진 건 원칙이
 * 아니라 **동기화**다. 화면 이름이 바뀌는 동안 용어집이 따라가지 않아서, 여섯 자리가
 * 서로 다른 말을 하게 됐다 — 판/보드, 목록/백로그, 흐름/리포트, 내보내기/릴리스, 오늘/홈,
 * 그리고 세션 하나에 이름이 셋(`craft` · `general` · 「일반 세션」).
 *
 * 사람의 기억으로 유지하면 또 갈라진다. 여기서 기계가 본다.
 *
 * 무엇을 보나
 *  ① `screens.ts` 의 라벨이 아래 표와 같은가 — **정본은 코드다.** 문서가 코드를 기술한다
 *  ② 버린 말이 화면·새 문서에 다시 나타나지 않는가
 *  ③ 일괄 치환이 문장을 망가뜨린 흔적이 남아 있지 않은가
 *
 * 실행: node scripts/check-terms.mjs
 */

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const SCREENS_TS = join(ROOT, 'packages', 'ui', 'src', 'lib', 'screens.ts')
const UI_SRC = join(ROOT, 'packages', 'ui', 'src')
const DOCS_V3 = join(ROOT, 'docs-v3')

/**
 * 화면에 찍히는 이름 — **이 표가 정본이다.**
 * 라벨을 바꾸려면 여기도 같은 커밋에서 고친다. 그래야 문서가 따라온다.
 */
const LABELS = {
  today: '홈',
  epics: '에픽',
  issues: '이슈',
  board: '보드',
  backlog: '백로그',
  flow: '리포트',
  releases: '릴리스',
  knowledge: '팀 문서',
  skills: '스킬',
  'code-session': '코딩 세션',
  'doc-session': '문서 세션',
  trace: '실행 이력',
  calendar: '캘린더',
  'my-settings': '내 설정',
  'project-settings': '프로젝트 설정',
  admin: '조직 설정',
}

/**
 * 버린 말 — 화면과 새 문서(`docs-v3/`)에 나오면 안 된다.
 *
 * 옛 문서(`docs/` · `docs-v2/`)는 보지 않는다. 그것들은 그 시절의 기록이고,
 * 여기서 잡으면 과거를 고치라는 말이 된다.
 */
const RETIRED = [
  { word: '워크 아이템', instead: '이슈' },
  { word: '컨텍스트 번들', instead: '컨텍스트' },
  { word: '스윔레인', instead: '분류' },
  { word: '일반 세션', instead: '문서 세션' },
  { word: '하위태스크', instead: '하위 이슈' },
  { word: '그때 것 보기', instead: '승인 당시 원문' },
]

/**
 * 치환 사고의 흔적 — 「자리」를 「세션」으로 바꾸면서 조사까지 함께 바뀐 자리들.
 * 이 모양이 새 파일에 다시 생기지 않게 한다.
 */
const MANGLED = ['세션는', '세션가 ', '세션를 ', '이슈은 ', '보드는 판']

const problems = []
const fail = (m) => problems.push(m)

function walk(dir, test, out = []) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === '_canvas' || name === '_shots') continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, test, out)
    else if (test(name)) out.push(full)
  }
  return out
}

/* ── ① 라벨이 표와 같은가 ─────────────────────────────────────────────── */

const screensSrc = readFileSync(SCREENS_TS, 'utf8')
const railBlock = screensSrc.match(/export const SCREENS[\s\S]*?\n\]/)
const rail = railBlock
  ? [...railBlock[0].matchAll(/\{\s*id:\s*'([^']+)'[^}]*?label:\s*'([^']*)'/g)].map((m) => ({ id: m[1], label: m[2] }))
  : []

for (const { id, label } of rail) {
  const expected = LABELS[id]
  if (expected === undefined) {
    fail(`레일에 «${id}»(${label}) 가 있는데 용어표에 없습니다 — scripts/check-terms.mjs 의 LABELS 와 docs-v3/TERMS.md 를 같이 고치세요.`)
  } else if (expected !== label) {
    fail(`«${id}» 의 이름이 표와 다릅니다 — 화면 「${label}」 · 표 「${expected}」. 둘 중 하나를 고치세요(코드가 정본).`)
  }
}
for (const id of Object.keys(LABELS)) {
  if (!rail.some((r) => r.id === id)) fail(`용어표에 «${id}» 가 있는데 레일에 없습니다 — 표에서 지우거나 레일에 넣으세요.`)
}

/* ── ② 버린 말이 화면·새 문서에 나오는가 ─────────────────────────────── */

const targets = [
  ...walk(UI_SRC, (n) => /\.(ts|tsx)$/.test(n)),
  ...walk(DOCS_V3, (n) => n.endsWith('.md')),
]

/**
 * 버린 말을 **일부러 적는 문서**가 있다 — 용어표 자체와 그 변경을 기록한 문서.
 * 거기서 옛말을 못 쓰게 하면 「무엇을 버렸는지」를 적을 수 없다.
 * 머리에 `terms:allow` 와 **사유**를 적으면 넘어간다. 사유 없는 면제는 없다.
 */
const ALLOW_MARK = /terms:allow\s*—\s*\S/

for (const file of targets) {
  const rel = relative(ROOT, file).split(sep).join('/')
  const src = readFileSync(file, 'utf8')
  const lines = src.split('\n')

  if (lines.slice(0, 25).some((l) => ALLOW_MARK.test(l))) continue

  lines.forEach((line, i) => {
    // 이 검사 자체가 버린 말을 적어 두는 자리라 스스로를 잡지 않게 한다.
    if (/check-terms|RETIRED|버린 말|안 쓰는 말|→/.test(line)) return

    for (const { word, instead } of RETIRED) {
      if (line.includes(word)) fail(`${rel}:${i + 1} 버린 말 「${word}」 — 「${instead}」 를 쓰세요.`)
    }
    for (const bad of MANGLED) {
      if (line.includes(bad)) fail(`${rel}:${i + 1} 조사가 어긋납니다 「${bad.trim()}」 — 일괄 치환 사고의 모양입니다.`)
    }
  })
}

/* ── 결과 ─────────────────────────────────────────────────────────────── */

console.log(`용어표 ${Object.keys(LABELS).length}종 · 레일 ${rail.length}개 · 검사한 파일 ${targets.length}개`)
if (problems.length === 0) {
  console.log('화면 이름과 용어표가 같습니다.')
} else {
  console.log(`\n❌ ${problems.length}건:\n`)
  for (const p of problems) console.log(`  ${p}`)
  process.exitCode = 1
}
