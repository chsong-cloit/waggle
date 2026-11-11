/**
 * 승인한 폴더와 실제로 열린 폴더가 같은가.
 *
 * 글자로만 견주면 macOS 에서 `/tmp` 와 `/private/tmp` 가 다른 폴더로 보인다.
 * 그러면 멀쩡한 승인이 «다른 폴더»로 거절당한다 — 반대로 느슨하면 엉뚱한
 * 폴더의 내용을 설명받는다. 양쪽 다 나쁘다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { samePath } from '../src/modules/code-session/paths.ts'

test('같은 경로', () => {
  assert.equal(samePath('/a/b', '/a/b'), true)
})

test('끝의 빗금은 무시한다', () => {
  assert.equal(samePath('/a/b/', '/a/b'), true)
  assert.equal(samePath('/a/b', '/a/b//'), true)
})

test('macOS 심링크 — /tmp 와 /private/tmp 는 같은 곳', () => {
  assert.equal(samePath('/private/tmp/x', '/tmp/x'), true)
  assert.equal(samePath('/private/var/y', '/var/y'), true)
})

test('~ 는 홈으로 편다', () => {
  const home = process.env.HOME ?? '~'
  assert.equal(samePath('~/work', `${home}/work`), true)
})

test('진짜 다른 폴더는 다르다고 한다', () => {
  assert.equal(samePath('/a/b', '/a/c'), false)
  assert.equal(samePath('/a/b', '/a/b/c'), false, '상위, 하위는 같은 곳이 아니다')
  assert.equal(samePath('/private/tmp/x', '/tmp/y'), false)
})

test('이름이 비슷할 뿐인 것에 속지 않는다', () => {
  assert.equal(samePath('/tmpfoo/x', '/private/tmpfoo/x'), false, 'tmpfoo 는 tmp 가 아니다')
  assert.equal(samePath('~work', `${process.env.HOME}work`), false, '~work 는 홈이 아니다')
})
