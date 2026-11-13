/**
 * 맡긴 일의 글과 이름(`delegation/brief.ts`) — 가지 이름 · 첫 말 · 커밋 메시지 · PR 의 제목과 본문 (T-20).
 *
 * 지키는 것:
 * - 가지 이름에 **이슈 키가 들어간다** — 앞서 만든 연동이 그 키로 가지와 PR 을 이슈에 붙인다.
 * - 쓰는 길은 `waggle/` 가지에만 열린다 — 기본 브랜치와 머리말 없는 가지는 거절한다.
 * - 호스트에 올라가는 글(커밋 · PR)에 줄표 · 가운데점 · 겹화살괄호가 없다(T-19).
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  branchName, changeBody, changeTitle, commitMessage, firstPrompt, skippedNote, toHostFiles, writableBranch,
} from '../src/modules/delegation/brief.ts'
import { issueKeysIn } from '../src/modules/repo/keys.ts'

const ISSUE = { key: 'WGL-142', title: '로그인 실패 문구를 고친다' }

test('가지 이름 — 머리말 · 이슈 키 · 맡김 id 의 끝', () => {
  const name = branchName('WGL-142', '01JCABCDEFGHJKMNPQRS9K2M4X')
  assert.equal(name, 'waggle/WGL-142-9k2m4x')
  // 연동이 이 이름에서 키를 읽는다 — 끝의 글자가 숫자로 시작해도 다른 키로 읽지 않는다
  assert.deepEqual(issueKeysIn(name, 'WGL'), ['WGL-142'])
  assert.deepEqual(issueKeysIn(branchName('WGL-142', '01JCABCDEFGHJKMNPQRS123456'), 'WGL'), ['WGL-142'])
})

test('쓰는 길은 맡김의 가지에만 열린다', () => {
  assert.equal(writableBranch('waggle/WGL-142-9k2m4x', 'main'), true)
  assert.equal(writableBranch('main', 'main'), false)
  assert.equal(writableBranch('feature/x', 'main'), false)
  // 기본 브랜치가 하필 그 머리말이어도 기본 브랜치에는 쓰지 않는다
  assert.equal(writableBranch('waggle/main', 'waggle/main'), false)
  // 주소에 그대로 들어간다 — 다른 길을 가리키는 글자는 받지 않는다
  assert.equal(writableBranch('waggle/../main', 'main'), false)
  assert.equal(writableBranch('waggle/a/b', 'main'), false)
  assert.equal(writableBranch('waggle/a?x=1', 'main'), false)
  assert.equal(writableBranch('waggle/', 'main'), false)
})

test('첫 말 — 이슈와 완료 조건을 싣고, 사람이 없다는 것과 올리는 길을 말한다', () => {
  const prompt = firstPrompt(
    { ...ISSUE, description: '틀린 비밀번호일 때 문구가 영어로 나온다.', dod: ['문구가 한국어다', '시험이 있다'] },
    'waggle/WGL-142-9k2m4x', 'main',
  )
  assert.match(prompt, /## WGL-142 로그인 실패 문구를 고친다/)
  assert.match(prompt, /틀린 비밀번호일 때/)
  assert.match(prompt, /완료 조건:\n- 문구가 한국어다\n- 시험이 있다/)
  assert.match(prompt, /앞에 사람이 없습니다/)
  assert.match(prompt, /waggle\/WGL-142-9k2m4x/)
  assert.match(prompt, /main 브랜치/)
  assert.match(prompt, /git push 는 여기서 되지 않습니다/)
})

test('첫 말 — 설명이 없으면 없다고, 길면 앞부분만', () => {
  assert.match(firstPrompt({ ...ISSUE, description: '  ', dod: [] }, 'waggle/x', 'main'), /\(설명 없음\)/)
  assert.doesNotMatch(firstPrompt({ ...ISSUE, description: '', dod: [] }, 'waggle/x', 'main'), /완료 조건/)
  const long = firstPrompt({ ...ISSUE, description: '가'.repeat(7_000), dod: [] }, 'waggle/x', 'main')
  assert.match(long, /앞부분만 실었습니다/)
  assert.ok(long.length < 7_000)
})

test('PR 제목과 커밋 메시지 — 이슈 키가 앞에 온다', () => {
  assert.equal(changeTitle(ISSUE), 'WGL-142 로그인 실패 문구를 고친다')
  assert.equal(changeTitle({ key: 'WGL-1', title: '  줄이\n바뀐   제목 ' }), 'WGL-1 줄이 바뀐 제목')
  assert.ok(changeTitle({ key: 'WGL-1', title: '가'.repeat(400) }).length <= 190)
  assert.equal(commitMessage(ISSUE, 1), 'WGL-142 로그인 실패 문구를 고친다')
  assert.equal(commitMessage(ISSUE, 3), 'WGL-142 로그인 실패 문구를 고친다 (이어서 고침 3)')
})

test('PR 본문 — 누가 맡겼는지와 사람이 확인하지 않았다는 것. 세션의 내용은 없다', () => {
  const body = changeBody({ issueKey: 'WGL-142', by: '김민지', issueUrl: 'https://waggle.사내/#/issue?key=WGL-142', skipped: ['link'] })
  assert.match(body, /김민지 님이 이슈 WGL-142 를 AI에게 맡겨/)
  assert.match(body, /이슈: https:\/\/waggle\.사내/)
  assert.match(body, /사람이 확인한 변경이 아닙니다/)
  assert.match(body, /올리지 못한 파일:\n- link/)
  const bare = changeBody({ issueKey: 'WGL-142', by: '김민지', issueUrl: null, skipped: [] })
  assert.doesNotMatch(bare, /이슈:/)
  assert.doesNotMatch(bare, /올리지 못한/)
})

test('호스트에 올라가는 글에 줄표 · 가운데점 · 겹화살괄호가 없다', () => {
  const texts = [
    changeTitle(ISSUE), commitMessage(ISSUE, 2),
    changeBody({ issueKey: 'WGL-142', by: '김민지', issueUrl: 'https://x', skipped: ['a'] }),
    skippedNote([{ path: 'a', reason: '심볼릭 링크는 올리지 않습니다.' }]) ?? '',
  ]
  for (const t of texts) assert.doesNotMatch(t, /[—·«»]/)
})

test('바뀐 파일을 호스트의 말로 — 새 파일 · 있던 파일 · 지운 파일', () => {
  assert.deepEqual(toHostFiles([
    { path: 'a.ts', status: 'A', contentBase64: 'YQ==' },
    { path: 'run.sh', status: 'M', contentBase64: 'Yg==', executable: true },
    { path: 'old.ts', status: 'D' },
  ]), [
    { path: 'a.ts', action: 'create', contentBase64: 'YQ==', executable: false },
    { path: 'run.sh', action: 'update', contentBase64: 'Yg==', executable: true },
    { path: 'old.ts', action: 'delete' },
  ])
})

test('올리지 못한 파일 — 다섯 개까지 이름을 적고 나머지는 수로', () => {
  assert.equal(skippedNote([]), null)
  assert.equal(
    skippedNote([{ path: 'link', reason: '심볼릭 링크는 올리지 않습니다.' }]),
    '올리지 못한 파일 1개: link. 심볼릭 링크는 올리지 않습니다.',
  )
  const many = skippedNote(Array.from({ length: 7 }, (_, i) => ({ path: `f${i}`, reason: '심볼릭 링크는 올리지 않습니다.' })))
  assert.match(many ?? '', /^올리지 못한 파일 7개: f0, f1, f2, f3, f4 외\./)
})
