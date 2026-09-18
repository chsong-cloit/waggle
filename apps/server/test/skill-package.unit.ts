/**
 * 스킬 묶음 읽기 — **시드와 가져오기가 같은 해석기를 쓴다.**
 *
 * 여기 있는 것은 전부 실제로 있었던 일에서 나왔다:
 *  - 단계 선언이 없는 스킬은 **본문을 통째로 버렸다** (`story-estimate` 가 단계 0개로 들어감).
 *  - 밖에서 온 스킬(BMAD)은 본문이 가리키는 파일이 옆에 있어야 돈다 — 단계 칸만 옮기면 빈 껍데기다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { contentDigest, fileIndex, parseSkillMarkdown, readSkillPackages, seedCandidates } from '../src/modules/skill/skill-package.ts'

const SEED = join(import.meta.dirname, '..', 'src', 'seed-skills')

function walk(dir: string, acc: Array<{ path: string; content: string }> = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue
    const abs = join(dir, e.name)
    if (e.isDirectory()) walk(abs, acc)
    else acc.push({ path: relative(SEED, abs).split(sep).join('/'), content: readFileSync(abs, 'utf8') })
  }
  return acc
}

/* ── 함께 실려 오는 스킬 ─────────────────────────────── */

/** 시드 폴더는 한 번만 읽는다 — 파일이 삼백 장이 넘는다. */
const seeded = readSkillPackages(seedCandidates(walk(SEED)))

test('시드 폴더의 스킬은 한 장도 빠짐없이 읽힌다', () => {
  const { skills, problems } = seeded
  assert.deepEqual(problems, [])
  const names = skills.map((s) => s.name)
  assert.equal(new Set(names).size, names.length, '이름이 겹치면 `/이름` 이 어느 쪽을 부를지 정할 수 없다')
  assert.ok(names.includes('story-estimate'))
  assert.ok(names.includes('epic-decompose'))
})

test('BMAD 네 모듈이 전부 실려 있고, 본문과 딸린 파일이 함께 온다', () => {
  const { skills } = seeded
  const bmad = skills.filter((s) => s.root.startsWith('bmad/'))
  const byModule = new Map<string, number>()
  for (const s of bmad) byModule.set(s.root.split('/')[1], (byModule.get(s.root.split('/')[1]) ?? 0) + 1)
  assert.deepEqual(Object.fromEntries(byModule), { bmb: 5, bmm: 35, cis: 10, core: 14 })

  for (const s of bmad) {
    assert.ok(s.name.startsWith('bmad-'), s.name)
    assert.ok(s.descript.length > 0, `${s.name} — 설명이 없으면 목록에서 무엇인지 모른다`)
    assert.ok(s.body.length > 200, `${s.name} — 본문이 비었다`)
  }

  // 본문이 부르는 파일이 실제로 딸려 있는가 — 한 장씩 짚어 본다
  const story = bmad.find((s) => s.name === 'bmad-create-story')!
  for (const f of ['template.md', 'checklist.md', 'discover-inputs.md', 'customize.toml']) {
    assert.ok(f in story.files, `bmad-create-story 에 ${f} 가 없다`)
  }
  const review = bmad.find((s) => s.name === 'bmad-code-review')!
  assert.ok('steps/step-01-gather-context.md' in review.files)
  // 스킬을 만드는 스킬의 템플릿은 스킬이 아니라 그 스킬의 파일이다
  const builder = bmad.find((s) => s.name === 'bmad-module-builder')!
  assert.ok('assets/setup-skill-template/SKILL.md' in builder.files)
})

test('단계 선언이 없는 스킬도 본문을 버리지 않는다', () => {
  const raw = readFileSync(join(SEED, 'story-estimate.md'), 'utf8')
  const s = parseSkillMarkdown(raw, 'story-estimate.md')
  assert.ok(!('message' in s))
  if ('message' in s) return
  assert.equal(s.steps.length, 0)
  assert.match(s.body, /search_similar_stories/)
})

test('단계 선언이 있으면 단계 절은 단계로 가고 본문에서는 빠진다', () => {
  const raw = [
    '---', 'name: 둘', 'description: 두 단계', 'steps:', '  - id: gather', '  - id: write', '---',
    '# 머리', '공통 지시', '', '## step:gather', '모은다', '', '## step:write', '쓴다', '', '## 끝', '마무리',
  ].join('\n')
  const s = parseSkillMarkdown(raw, 'x')
  assert.ok(!('message' in s))
  if ('message' in s) return
  assert.deepEqual(s.steps.map((x) => [x.title, x.note]), [['gather', '모은다'], ['write', '쓴다']])
  assert.match(s.body, /공통 지시/)
  assert.match(s.body, /## 끝\n마무리/)
  assert.doesNotMatch(s.body, /모은다|쓴다/)
})

/* ── 가져오기 ───────────────────────────────────────── */

test('SKILL.md 가 있는 폴더 하나가 스킬 하나다 — 안쪽 SKILL.md 는 바깥 스킬의 템플릿이다', () => {
  const md = (name: string) => `---\nname: ${name}\ndescription: ${name} 설명\n---\n# ${name}\n본문`
  const { skills, problems } = readSkillPackages([
    { path: 'pack/a/SKILL.md', content: md('a') },
    { path: 'pack/a/steps/one.md', content: '하나' },
    { path: 'pack/a/assets/template/SKILL.md', content: md('{template}') },
    { path: 'pack/b/SKILL.md', content: md('b') },
    { path: 'loose.md', content: md('loose') },
    { path: 'pack/README.txt', content: '안내' },
  ])
  const byName = Object.fromEntries(skills.map((s) => [s.name, s]))
  assert.deepEqual(Object.keys(byName).sort(), ['a', 'b', 'loose'])
  assert.deepEqual(Object.keys(byName.a.files).sort(), ['assets/template/SKILL.md', 'steps/one.md'])
  assert.deepEqual(byName.loose.files, {})
  assert.deepEqual(problems.map((p) => p.path), ['pack/README.txt'])
})

test('폴더 하나를 통째로 고르면 맨 위 SKILL.md 가 그 스킬이다', () => {
  const { skills } = readSkillPackages([
    { path: 'SKILL.md', content: '---\nname: solo\ndescription: 혼자\n---\n본문' },
    { path: 'steps/one.md', content: '하나' },
  ])
  assert.deepEqual(skills.map((s) => [s.name, Object.keys(s.files)]), [['solo', ['steps/one.md']]])
})

test('머리말이 깨졌거나 이름을 부를 수 없으면 이유를 말한다', () => {
  const bad = (content: string) => readSkillPackages([{ path: 's/SKILL.md', content }]).problems[0]?.message ?? ''
  assert.match(bad('# 머리말 없음'), /머리말/)
  assert.match(bad('---\ndescription: 이름 없음\n---\n'), /name/)
  assert.match(bad('---\nname: a/b\n---\n'), /빗금/)
  // 모르는 키(Claude 스킬의 license·allowed-tools)는 거부 사유가 아니다
  assert.equal(bad('---\nname: ok\nlicense: MIT\nallowed-tools: Read\n---\n본문'), '')
})

test('같은 내용이면 지문이 같다 — 파일 순서와 무관하게', () => {
  const a = contentDigest({ descript: 'd', body: 'b', steps: [], files: { 'x.md': '1', 'y.md': '2' } })
  const b = contentDigest({ descript: 'd', body: 'b', steps: [], files: { 'y.md': '2', 'x.md': '1' } })
  const c = contentDigest({ descript: 'd', body: 'b', steps: [], files: { 'x.md': '1', 'y.md': '3' } })
  assert.equal(a, b)
  assert.notEqual(a, c)
  assert.deepEqual(fileIndex({ 'b.md': '가', 'a.md': 'ab' }), [{ path: 'a.md', bytes: 2 }, { path: 'b.md', bytes: 3 }])
})

test('지문은 키 순서에 흔들리지 않는다 — jsonb 는 순서를 제 방식대로 다시 매긴다', () => {
  const asSaved = [{ title: 'gather', note: '모은다', grounds: ['a'] }]
  const asRead = [{ note: '모은다', grounds: ['a'], title: 'gather' }]
  assert.equal(
    contentDigest({ descript: 'd', body: 'b', steps: asSaved, files: {} }),
    contentDigest({ descript: 'd', body: 'b', steps: asRead, files: {} }),
  )
  // 배열 순서는 뜻이 있다 — 단계가 뒤바뀐 것은 다른 내용이다
  assert.notEqual(
    contentDigest({ descript: 'd', body: 'b', steps: [{ title: 'a' }, { title: 'b' }], files: {} }),
    contentDigest({ descript: 'd', body: 'b', steps: [{ title: 'b' }, { title: 'a' }], files: {} }),
  )
})
