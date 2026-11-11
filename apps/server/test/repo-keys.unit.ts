/**
 * 이슈 키 찾기(`repo/keys.ts`) — 브랜치 이름 · PR 제목과 본문 · 커밋 메시지에서.
 *
 * 지키는 것: 사람이 적는 꼴을 다 잡되(소문자 · 괄호 · 붙여 쓴 이름), **다른 키·다른 번호를 잡지 않는다.**
 * 잘못 붙는 것은 «연결 끊기» 로 떼면 되지만, 남의 프로젝트 키나 `WGL-1420` 을 `WGL-142` 로 읽으면
 * 엉뚱한 이슈가 머지 한 번에 «완료» 로 간다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { commitTitle, issueKeysIn, keysOfChange } from '../src/modules/repo/keys.ts'

test('사람이 적는 꼴을 잡는다 — 대문자 · 소문자 · 괄호 · 브랜치 이름', () => {
  assert.deepEqual(issueKeysIn('WGL-142 로그인 폼', 'WGL'), ['WGL-142'])
  assert.deepEqual(issueKeysIn('feature/wgl-142-login', 'WGL'), ['WGL-142'])
  assert.deepEqual(issueKeysIn('[wgl-142] 문구 고침', 'WGL'), ['WGL-142'])
  assert.deepEqual(issueKeysIn('fix(WGL-142): 검증', 'WGL'), ['WGL-142'])
  assert.deepEqual(issueKeysIn('wgl-142_login', 'WGL'), ['WGL-142'])
})

test('여럿이면 나온 차례대로, 겹치지 않게', () => {
  assert.deepEqual(issueKeysIn('WGL-7 과 wgl-12 를 같이 — WGL-7 은 앞부분', 'WGL'), ['WGL-7', 'WGL-12'])
})

test('다른 키·다른 번호는 잡지 않는다', () => {
  // 앞이 글자·숫자면 다른 키다
  assert.deepEqual(issueKeysIn('XWGL-142', 'WGL'), [])
  assert.deepEqual(issueKeysIn('2WGL-142', 'WGL'), [])
  // 뒤가 숫자면 다른 번호다 — 142 가 아니라 1420
  assert.deepEqual(issueKeysIn('WGL-1420', 'WGL'), ['WGL-1420'])
  // 남의 프로젝트
  assert.deepEqual(issueKeysIn('OPS-142 배포', 'WGL'), [])
  // 0 번 이슈는 없다
  assert.deepEqual(issueKeysIn('WGL-0', 'WGL'), [])
  assert.deepEqual(issueKeysIn('WGL-', 'WGL'), [])
})

test('앞의 0 은 뗀다 — 키는 한 가지 꼴로만 적힌다', () => {
  assert.deepEqual(issueKeysIn('WGL-0142', 'WGL'), ['WGL-142'])
})

test('빈 글 · 빈 키는 아무것도 찾지 않는다', () => {
  assert.deepEqual(issueKeysIn('', 'WGL'), [])
  assert.deepEqual(issueKeysIn(null, 'WGL'), [])
  assert.deepEqual(issueKeysIn('WGL-1', ''), [])
})

test('키에 정규식 글자가 있어도 글자 그대로 본다', () => {
  assert.deepEqual(issueKeysIn('A.B-3 과 AXB-3', 'A.B'), ['A.B-3'])
})

test('PR 하나의 키 — 브랜치 · 제목 · 본문 차례로, 처음 찾은 자리를 적는다', () => {
  const keys = keysOfChange({
    branch: 'feature/wgl-142-login',
    title: 'WGL-142 로그인 폼 (WGL-150 과 함께)',
    body: 'WGL-90 과 비슷한 문제. wgl-150 도 닫는다.',
  }, 'WGL')
  assert.deepEqual([...keys], [['WGL-142', 'branch'], ['WGL-150', 'title'], ['WGL-90', 'body']])
})

test('커밋 제목은 메시지의 첫 줄이다 — 길면 자른다', () => {
  assert.equal(commitTitle('WGL-142 검증 규칙\n\n본문'), 'WGL-142 검증 규칙')
  assert.equal(commitTitle('가'.repeat(300)).length, 200)
  assert.equal(commitTitle(''), '')
})
