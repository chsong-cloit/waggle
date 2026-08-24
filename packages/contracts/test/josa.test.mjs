import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hasFinalConsonant, josa, withJosa } from '../dist/index.js'

test('받침 판정 — 한글', () => {
  assert.equal(hasFinalConsonant('에픽'), true)
  assert.equal(hasFinalConsonant('온보딩'), true)
  assert.equal(hasFinalConsonant('스프린트'), false)
  assert.equal(hasFinalConsonant('상태'), false)
  assert.equal(hasFinalConsonant('완료'), false)
})

test('받침 판정 — 숫자는 읽는 소리를 따른다', () => {
  assert.equal(hasFinalConsonant('WGL-1'), true)   // 일
  assert.equal(hasFinalConsonant('WGL-2'), false)  // 이
  assert.equal(hasFinalConsonant('WGL-3'), true)   // 삼
  assert.equal(hasFinalConsonant('WGL-4'), false)  // 사
  assert.equal(hasFinalConsonant('WGL-6'), true)   // 육
})

test('조사가 받침에 따라 갈린다', () => {
  assert.equal(josa('에픽', '이/가'), '이')
  assert.equal(josa('스프린트', '이/가'), '가')
  assert.equal(josa('에픽', '이라는/라는'), '이라는')
  assert.equal(josa('스프린트', '이라는/라는'), '라는')
  assert.equal(josa('완료', '을/를'), '를')
  assert.equal(josa('할 일', '을/를'), '을')
})

test('붙여 쓰기', () => {
  assert.equal(withJosa('온보딩 개선', '이라는'.length ? '이라는/라는' : '이/가'), '온보딩 개선이라는')
  assert.equal(withJosa('WGL-2', '이/가'), 'WGL-2가')
})

test('빈 문자열은 받침 없음으로 다룬다 (문장이 깨지지 않게)', () => {
  assert.equal(hasFinalConsonant(''), false)
  assert.equal(josa('', '이/가'), '가')
})

test('「으로/로」는 ㄹ받침에서 「로」다', () => {
  assert.equal(josa('완료', '으로/로'), '로')      // 받침 없음
  assert.equal(josa('할 일', '으로/로'), '로')     // ㄹ받침 — 예외
  assert.equal(josa('진행 중', '으로/로'), '으로') // 그 밖의 받침
  assert.equal(josa('검토 중', '으로/로'), '으로')
})
