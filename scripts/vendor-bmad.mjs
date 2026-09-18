#!/usr/bin/env node
/**
 * BMAD 스킬을 **함께 실려 오는 스킬**로 옮겨 온다.
 *
 *   node scripts/vendor-bmad.mjs \
 *     --install ~/proj-a:core,bmm \
 *     --install ~/proj-b:bmb,cis \
 *     --license <bmad-method 패키지>/LICENSE
 *
 * `--install` 은 BMAD 를 설치한 프로젝트 폴더다(`_bmad/_config/` 와 `.claude/skills/` 가 있는 곳).
 * 콜론 뒤에 그 설치에서 가져올 모듈을 적는다 — 모듈마다 제일 새 설치가 다를 수 있다.
 *
 * ## 무엇을 옮기나
 *
 * - 스킬 폴더의 **글 자료만** — `SKILL.md`·단계 파일·템플릿·체크리스트·`customize.toml`·CSV.
 * - **스크립트는 옮기지 않는다.** Waggle 에는 `uv run` 할 BMAD 설치가 없고, 본문은
 *   스크립트가 실패하면 파일을 직접 읽으라고 이미 적어 두었다(`bmad/WAGGLE.md` 가 그쪽으로 보낸다).
 * - 원문은 **고치지 않는다.** Waggle 에서 돌리기 위한 번역은 `bmad/WAGGLE.md` 한 장에 있고,
 *   시드 로더가 각 본문 앞에 붙인다. 그래야 다음 판을 다시 옮길 때 손으로 고친 것이 사라지지 않는다.
 *
 * 출력: `apps/server/src/seed-skills/bmad/<모듈>/<스킬>/…` — 매번 **통째로 갈아 끼운다**
 * (업스트림에서 지워진 스킬이 남지 않게). `WAGGLE.md` 는 건드리지 않는다.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'

const ROOT = resolve(new URL('..', import.meta.url).pathname)
const OUT = join(ROOT, 'apps/server/src/seed-skills/bmad')

/** 옮기는 확장자. 여기 없는 것은 글 자료가 아니다. */
const TEXT = new Set(['.md', '.toml', '.yaml', '.yml', '.csv', '.tsv', '.json', '.html', '.txt', '.xml'])
/** 옮기지 않는 폴더. */
const SKIP_DIR = new Set(['scripts', '__pycache__', 'tests', 'node_modules', '.pytest_cache'])
/** `SKILL_FILE_BYTES` 와 같게 — 넘으면 시드 로더가 어차피 버린다. */
const FILE_CAP = 256_000

/** 모듈 → 사람이 읽는 설명. 없는 모듈은 이름 그대로. */
const MODULE_LABEL = {
  core: 'BMad Core',
  bmm: 'BMad Method',
  bmb: 'BMad Builder',
  cis: 'Creative Intelligence Suite',
}

function args() {
  const installs = []
  let license = null
  const argv = process.argv.slice(2)
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--install') {
      const [dir, mods] = argv[++i].split(':')
      installs.push({ dir: resolve(dir.replace(/^~/, homedir())), modules: (mods ?? '').split(',').filter(Boolean) })
    } else if (argv[i] === '--license') {
      license = resolve(argv[++i].replace(/^~/, homedir()))
    } else {
      throw new Error(`모르는 인자: ${argv[i]}`)
    }
  }
  if (installs.length === 0) throw new Error('--install 이 하나는 있어야 합니다.')
  return { installs, license }
}

/** 따옴표 안의 쉼표를 견디는 CSV 한 줄 읽기 — skill-manifest.csv 의 설명에 쉼표가 있다. */
function csvRows(text) {
  const rows = []
  let row = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
    else if (c !== '\r') cell += c
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  const [head, ...body] = rows
  return body.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])))
}

/** manifest.yaml 에서 모듈의 판과 저장소 주소 — 들여쓰기 두 칸짜리 목록만 읽으면 된다. */
function moduleMeta(installDir) {
  const text = readFileSync(join(installDir, '_bmad/_config/manifest.yaml'), 'utf8')
  const out = {}
  let cur = null
  for (const line of text.split('\n')) {
    const name = /^\s+- name:\s*(\S+)/.exec(line)
    if (name) { cur = out[name[1]] = {}; continue }
    const kv = /^\s{4}(version|repoUrl|npmPackage):\s*(.*)$/.exec(line)
    if (cur && kv) cur[kv[1]] = kv[2].trim() === 'null' ? null : kv[2].trim()
  }
  return out
}

function walk(dir, acc = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue
    const abs = join(dir, e.name)
    if (e.isDirectory()) {
      if (!SKIP_DIR.has(e.name)) walk(abs, acc)
    } else acc.push(abs)
  }
  return acc
}

function main() {
  const { installs, license } = args()

  // WAGGLE.md 는 사람이 쓴 번역이다 — 갈아 끼우는 대상이 아니다.
  const keep = existsSync(join(OUT, 'WAGGLE.md')) ? readFileSync(join(OUT, 'WAGGLE.md'), 'utf8') : null
  rmSync(OUT, { recursive: true, force: true })
  mkdirSync(OUT, { recursive: true })
  if (keep !== null) writeFileSync(join(OUT, 'WAGGLE.md'), keep)

  const summary = []
  const dropped = []
  const taken = new Set()

  for (const inst of installs) {
    const manifest = csvRows(readFileSync(join(inst.dir, '_bmad/_config/skill-manifest.csv'), 'utf8'))
    const meta = moduleMeta(inst.dir)

    for (const mod of inst.modules) {
      if (taken.has(mod)) throw new Error(`모듈 ${mod} 를 두 설치에서 가져오려 합니다.`)
      taken.add(mod)
      const m = meta[mod]
      if (!m) throw new Error(`${inst.dir} 에 모듈 ${mod} 가 설치돼 있지 않습니다.`)

      const skills = manifest.filter((r) => r.module === mod).map((r) => r.name).sort()
      let files = 0
      for (const name of skills) {
        const src = join(inst.dir, '.claude/skills', name)
        if (!existsSync(join(src, 'SKILL.md'))) throw new Error(`${src}/SKILL.md 가 없습니다.`)
        for (const abs of walk(src)) {
          const rel = relative(src, abs).split(sep).join('/')
          const ext = rel.slice(rel.lastIndexOf('.')).toLowerCase()
          if (!TEXT.has(ext)) { dropped.push(`${name}/${rel}`); continue }
          if (statSync(abs).size > FILE_CAP) { dropped.push(`${name}/${rel} (크기)`); continue }
          const dest = join(OUT, mod, name, rel)
          mkdirSync(join(dest, '..'), { recursive: true })
          copyFileSync(abs, dest)
          files += 1
        }
      }

      const version = String(m.version ?? '').replace(/^v/, '')
      writeFileSync(join(OUT, mod, 'PACK.yaml'), [
        `# ${MODULE_LABEL[mod] ?? mod} — scripts/vendor-bmad.mjs 가 만든다. 손으로 고치지 않는다.`,
        `origin: bmad/${mod}`,
        `version: "${version}"`,
        'license: MIT',
        `source: ${m.repoUrl ?? 'https://github.com/bmad-code-org/BMAD-METHOD'}`,
        'preamble: bmad/WAGGLE.md',
        '',
      ].join('\n'))
      summary.push({ mod, version, skills: skills.length, files, source: m.repoUrl ?? 'https://github.com/bmad-code-org/BMAD-METHOD' })
    }
  }

  if (license) copyFileSync(license, join(OUT, 'LICENSE'))

  writeFileSync(join(OUT, 'NOTICE.md'), [
    '# BMAD 스킬 — 출처와 라이선스',
    '',
    '이 폴더의 스킬은 BMad Code, LLC 의 오픈소스 모듈을 **원문 그대로** 옮긴 것이다. 모두 MIT 라이선스다.',
    'BMad™ 는 BMad Code, LLC 의 상표이며, 여기서는 출처를 밝히는 데만 쓴다 (`LICENSE` 의 TRADEMARK NOTICE).',
    '',
    '| 모듈 | 판 | 스킬 | 파일 | 저장소 |',
    '|------|----|------|------|--------|',
    ...summary.map((s) => `| ${MODULE_LABEL[s.mod] ?? s.mod} (\`${s.mod}\`) | ${s.version} | ${s.skills} | ${s.files} | ${s.source} |`),
    '',
    '- `LICENSE` — BMAD-METHOD 의 라이선스 원문. 다른 모듈의 저장소도 같은 저작권자(BMad Code, LLC)의 MIT 라이선스다.',
    '- `WAGGLE.md` — Waggle 에서 돌리기 위한 번역. 시드 로더가 각 스킬 본문 앞에 붙인다.',
    '- 다시 옮기기: `scripts/vendor-bmad.mjs` 머리말 참고.',
    '',
  ].join('\n'))

  for (const s of summary) console.log(`${s.mod}@${s.version} — 스킬 ${s.skills} · 파일 ${s.files}`)
  console.log(`옮기지 않은 파일 ${dropped.length}개 (스크립트·캐시·크기)`)
}

main()
