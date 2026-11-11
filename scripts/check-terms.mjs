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
  // 아래 넷은 화면 문구를 한 바퀴 정리하면서 걷어낸 말이다. 전부 **같은 것을
  // 두 이름으로 부르던** 자리라, 한쪽만 고치면 며칠 뒤 다시 갈라진다.
  { word: '판으로', instead: '보드로' },
  { word: '줄기', instead: '에픽' },
  { word: '워처', instead: '지켜보는 사람' },
  { word: '블로킹', instead: '막힘' },
]

/**
 * 화면 문구의 **결** — 주석이 아니라 사람이 읽는 말에만 건다.
 *
 * 왜 따로 있나
 * ───────────
 * 1,900줄짜리 문구를 한 판에 늘어놓고 나서야 보인 것들이다. 화면을 하나씩 보면
 * 전부 말이 되는데, 전부 모아 놓으면 **같은 일을 다섯 가지 말로 부르고 있었다** —
 * 지우기·삭제·지웁니다·빼기·제거. 인용부호도 «» 28곳에 「」 3곳, 「…」은 붙었다
 * 말았다 했다. 사람 눈으로는 한 화면 안에서만 보이므로 영영 안 걸린다.
 *
 * 2026-11-11 — 줄표 · 가운데점 · 겹화살괄호를 화면에서 걷어냈다(사용자 결정 · docs-v3/TERMS.md §4.16).
 * 이 셋은 한 번 걷어내도 새 화면을 만들 때마다 다시 들어온다 — 그래서 여기서 막는다.
 *
 * 주석은 보지 않는다. 「무엇을 버렸는지」는 주석에 적을 수 있어야 한다.
 */
const COPY_RULES = [
  { bad: /…/, why: '말줄임표는 쓰지 않습니다 — 「만드는 중…」과 「만드는 중」이 섞였습니다.' },
  { bad: /[「」]/, why: "인용부호는 작은따옴표('…') 하나만 씁니다." },
  { bad: /지우기|지웁니다|지우는 중/, why: '없애는 것은 「삭제」입니다.' },
  { bad: /해 주세요|적어 주세요|정해 주세요/, why: '「…하세요」로 씁니다.' },
  { bad: /로컬 브로커/, why: '사람이 켜는 것은 「데스크탑 앱」입니다.' },
  { bad: /전이 후처리/, why: '「자동 처리」로 씁니다.' },
]

/**
 * 화면 문구에 쓰지 않는 기호 — 2026-11-11 사용자 결정(docs-v3/TERMS.md §4.16 · T-19).
 * 기계가 쓴 글처럼 보이는 셋을 화면에서 걷어냈고, 새 화면을 만들 때 다시 들어오지 않게 여기서 막는다.
 * 주석과 문서에는 걸지 않는다.
 */
const SYMBOL_RULES = [
  { bad: /—/, why: '화면 문구에 줄표(—)를 쓰지 않습니다. 문장을 나누거나 쌍점(:)을 씁니다.' },
  { bad: /·/, why: '화면 문구에 가운데점(·)을 쓰지 않습니다. 쉼표로 나열합니다.' },
  { bad: /[«»]/, why: "화면 문구에 겹화살괄호(«»)를 쓰지 않습니다. 작은따옴표('…')로 인용합니다." },
]

/**
 * 줄 단위로 주석을 가린다 — 주석 줄 · 블록 주석 · 줄 끝 주석 · 줄 안의 `{/* … *\/}`.
 *
 * `stripComments` 를 쓰지 않는 이유: 그쪽은 따옴표 상태를 파일 끝까지 끌고 가서, 정규식 안의 백틱 하나
 * (`/[*_\`]/`) 뒤로는 주석이 전부 «글» 로 읽힌다. 기호 규칙은 주석에 흔한 글자를 잡으므로 그 틈이 곧 오탐이다.
 * 줄마다 새로 보면 틈이 다음 줄로 번지지 않는다.
 */
function codeLines(src) {
  const out = []
  let block = false
  for (const raw of src.split('\n')) {
    const t = raw.trim()
    if (block) {
      if (t.includes('*/')) block = false
      out.push(''); continue
    }
    if (t.startsWith('/*') || t.startsWith('{/*')) {
      if (!t.includes('*/')) block = true
      out.push(''); continue
    }
    if (t.startsWith('//') || t.startsWith('*')) { out.push(''); continue }
    out.push(raw.replace(/\{?\/\*.*?\*\/\}?/g, '').replace(/(^|[^:])\s\/\/\s.*$/, '$1'))
  }
  return out
}

/** 주석을 지운다 — 문자열 안의 `//` 를 오해하지 않게 상태를 따라 읽는다. */
function stripComments(src) {
  let out = ''
  let i = 0
  let quote = null
  while (i < src.length) {
    const c = src[i]
    const d = src[i + 1]
    if (quote) {
      if (c === '\\') { out += '  '; i += 2; continue }
      // 따옴표 문자열은 줄을 넘지 못한다(백틱만 넘는다) — 줄 끝에서 놓는다. 화면 글에 작은따옴표를 쓰게 되면서
      // (T-19) JSX 글의 따옴표 하나가 그 아래를 전부 «문자열» 로 만들 수 있다.
      if (c === quote || (c === '\n' && quote !== '`')) quote = null
      out += c; i++; continue
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; out += c; i++; continue }
    if (c === '{' && d === '/' && src[i + 2] === '*') {
      i += 3; out += '   '
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/' && src[i + 2] === '}')) { out += src[i] === '\n' ? '\n' : ' '; i++ }
      i += 3; out += '   '; continue
    }
    if (c === '/' && d === '/') { while (i < src.length && src[i] !== '\n') { out += ' '; i++ } continue }
    if (c === '/' && d === '*') {
      i += 2; out += '  '
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i++ }
      i += 2; out += '  '; continue
    }
    out += c; i++
  }
  return out
}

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

/* ── ④ 화면 문구의 결 (주석 제외) ───────────────────────────────────── */

for (const file of walk(UI_SRC, (n) => /\.tsx?$/.test(n))) {
  const rel = relative(ROOT, file).split(sep).join('/')
  // 붙여넣기 예시가 마크다운 말줄임표를 쓴다 — 그건 사람이 칠 글의 본보기다.
  if (rel.endsWith('skill-import.tsx')) continue
  stripComments(readFileSync(file, 'utf8')).split('\n').forEach((line, i) => {
    if (!/[가-힣]/.test(line)) return
    for (const { bad, why } of COPY_RULES) {
      if (bad.test(line)) fail(`${rel}:${i + 1} ${why}`)
    }
  })
}

/* ── ⑤ 화면 문구에 쓰지 않는 기호 (주석 제외 · 줄 단위) ──────────────── */

for (const file of walk(UI_SRC, (n) => /\.tsx?$/.test(n))) {
  const rel = relative(ROOT, file).split(sep).join('/')
  codeLines(readFileSync(file, 'utf8')).forEach((line, i) => {
    // 정규식의 글자 묶음 안에 든 것은 글이 아니라 판정이다(사람이 친 «·» 를 쉼표로 읽어 주는 자리)
    if (!line || /\/\[[^\]]*[—·«»][^\]]*\]/.test(line)) return
    for (const { bad, why } of SYMBOL_RULES) {
      if (bad.test(line)) fail(`${rel}:${i + 1} ${why}`)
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
