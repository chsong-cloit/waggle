import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SkillFilePath, SkillImportRequest, skillRootOf, skillRoots } from '../dist/index.js'

test('묶음 밖을 가리키는 경로는 받지 않는다', () => {
  for (const bad of ['../x.md', '/etc/passwd', 'a/../../b', 'a\\b.md', 'a//b.md', './a.md']) {
    assert.equal(SkillFilePath.safeParse(bad).success, false, bad)
  }
  for (const good of ['SKILL.md', 'steps/step-01.md', 'bmad-prd/assets/prd-template.md']) {
    assert.equal(SkillFilePath.safeParse(good).success, true, good)
  }
})

test('파일은 가장 바깥 SKILL.md 의 스킬에 속한다 — 안쪽 SKILL.md 는 템플릿이다', () => {
  const paths = ['a/SKILL.md', 'a/steps/one.md', 'a/assets/template/skill.md', 'a/assets/template/x.md', 'b/SKILL.md', 'loose.md']
  const roots = skillRoots(paths)
  assert.deepEqual([...roots].sort(), ['a', 'b'])
  assert.equal(skillRootOf('a/steps/one.md', roots), 'a')
  assert.equal(skillRootOf('a/assets/template/x.md', roots), 'a')
  assert.equal(skillRootOf('a/assets/template/skill.md', roots), 'a')
  assert.equal(skillRootOf('loose.md', roots), null)
})

test('폴더 하나만 올리면 맨 위 SKILL.md 가 스킬이고, 스킬 폴더가 여럿이면 맨 위는 안내문이다', () => {
  assert.deepEqual([...skillRoots(['SKILL.md', 'steps/one.md'])], [''])
  assert.deepEqual([...skillRoots(['SKILL.md', 'a/SKILL.md', 'b/SKILL.md'])].sort(), ['a', 'b'])
})

test('가져오기 요청은 기본값이 안전한 쪽이다', () => {
  const r = SkillImportRequest.parse({ files: [{ path: 'SKILL.md', content: '---\nname: x\n---\n' }] })
  assert.equal(r.scope, 'mine')
  assert.equal(r.onConflict, 'skip')
  assert.equal(r.dryRun, false)
  assert.equal(SkillImportRequest.safeParse({ files: [], extra: 1 }).success, false)
})
