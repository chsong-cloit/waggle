import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseQuery, formatQuery, condLabel, findField } from '../dist/index.js'

const ok = (src) => {
  const r = parseQuery(src)
  assert.deepEqual(r.errors, [], `«${src}» 에서 오류가 났다: ${JSON.stringify(r.errors)}`)
  return r.node
}

test('단일 조건', () => {
  assert.deepEqual(ok('status = 완료'), {
    kind: 'group', join: 'and',
    nodes: [{ kind: 'cond', field: 'status', op: '=', values: ['완료'] }],
  })
})

test('한국어 필드 이름도 같은 조건으로 읽힌다', () => {
  assert.deepEqual(ok('상태 = 완료'), ok('status = 완료'))
})

test('시안 Issues2 의 질의식이 그대로 읽힌다', () => {
  const node = ok('epic = "온보딩 개선" AND (status != 완료 OR priority in (최고, 높음))')
  assert.equal(node.join, 'and')
  assert.equal(node.nodes.length, 2)
  assert.deepEqual(node.nodes[0], { kind: 'cond', field: 'epic', op: '=', values: ['온보딩 개선'] })
  assert.equal(node.nodes[1].join, 'or')
  assert.deepEqual(node.nodes[1].nodes[1], { kind: 'cond', field: 'priority', op: 'in', values: ['최고', '높음'] })
})

test('AND 가 OR 보다 강하게 묶인다', () => {
  const node = ok('type = 버그 OR type = 태스크 AND priority = 최고')
  assert.equal(node.join, 'or')
  assert.equal(node.nodes.length, 2)
  assert.equal(node.nodes[1].join, 'and')
})

test('왕복 — 포맷한 것을 다시 읽으면 같은 트리다', () => {
  for (const src of [
    'status = 완료',
    'epic = "온보딩 개선" AND (status != 완료 OR priority in (최고, 높음))',
    'assignee = 나 AND due <= 2026-09-01',
    'due is empty',
    'text ~ "로그인 착지"',
    'label = 회귀 AND size >= 3',
  ]) {
    const a = ok(src)
    const b = ok(formatQuery(a))
    assert.deepEqual(b, a, `왕복이 깨졌다: ${src} → ${formatQuery(a)}`)
  }
})

test('공백이 든 값은 따옴표로 되돌아온다', () => {
  assert.equal(formatQuery(ok('epic = "온보딩 개선"')), 'epic = "온보딩 개선"')
})

test('오타 난 필드는 그 토큰을 지목한다 (시안 Issues2)', () => {
  const r = parseQuery('상테 = 완료')
  assert.equal(r.errors.length, 1)
  assert.equal(r.errors[0].message, '«상테»는 알 수 없는 필드입니다.')
  assert.deepEqual([r.errors[0].from, r.errors[0].to], [0, 2])
})

test('오류 위치가 문장 중간에서도 정확하다', () => {
  const src = 'status = 완료 AND 상테 = 3'
  const r = parseQuery(src)
  const e = r.errors.find((x) => x.message.includes('상테'))
  assert.ok(e)
  assert.equal(src.slice(e.from, e.to), '상테')
})

test('한 조건이 틀려도 나머지는 살아남는다', () => {
  const r = parseQuery('status = 완료 AND 상테 = 3')
  assert.equal(r.node.nodes.length, 1)
  assert.deepEqual(r.node.nodes[0], { kind: 'cond', field: 'status', op: '=', values: ['완료'] })
})

test('열거형에 없는 값은 쓸 수 있는 값을 알려준다', () => {
  const r = parseQuery('priority = 아주높음')
  assert.equal(r.errors.length, 1)
  assert.match(r.errors[0].message, /쓸 수 있는 값: 최고 · 높음 · 보통 · 낮음 · 최저/)
})

test('허용하지 않는 연산자는 필드 이름으로 거절한다', () => {
  const r = parseQuery('epic > 3')
  assert.equal(r.errors.length, 1)
  assert.equal(r.errors[0].message, '«에픽»에는 «>»를 쓸 수 없습니다.')
})

test('값이 빠지면 무엇의 값인지 말한다', () => {
  const r = parseQuery('status =')
  assert.equal(r.errors[0].message, '«status»의 값이 없습니다.')
})

test('닫히지 않은 괄호·따옴표를 잡는다', () => {
  assert.match(parseQuery('(status = 완료').errors[0].message, /괄호가 닫히지 않았습니다/)
  assert.match(parseQuery('epic = "온보딩').errors[0].message, /따옴표가 닫히지 않았습니다/)
})

test('빈 문자열은 오류가 아니라 빈 조건이다', () => {
  const r = parseQuery('   ')
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.node, { kind: 'group', join: 'and', nodes: [] })
})

test('값 없는 연산자는 값 칸을 만들지 않는다', () => {
  assert.deepEqual(ok('due is empty').nodes[0], { kind: 'cond', field: 'due', op: 'is empty', values: [] })
  assert.deepEqual(ok('due 비어 있음').nodes[0], { kind: 'cond', field: 'due', op: 'is empty', values: [] })
})

test('칩 라벨은 사람 말로 쓴다', () => {
  assert.equal(condLabel({ kind: 'cond', field: 'status', op: '!=', values: ['완료'] }), '상태 ≠ 완료')
  assert.equal(condLabel({ kind: 'cond', field: 'due', op: 'is empty', values: [] }), '마감 비어 있음')
})

test('점 있는 필드 이름도 하나의 필드다 (자연어 초안이 뱉는 형태)', () => {
  assert.equal(findField('status.category')?.name, 'status.category')
  assert.deepEqual(ok('status.category != 완료').nodes[0], {
    kind: 'cond', field: 'status.category', op: '!=', values: ['완료'],
  })
})
