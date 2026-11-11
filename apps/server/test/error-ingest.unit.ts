/**
 * 오류 추적 도구가 보낸 것 읽기 — 서명 · 모양 · 수준(DB 없음). 실행: pnpm test:unit
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { atLeast, issueDraft, levelOf, parse, verify } from '../src/modules/error-source/ingest.ts'

const sign = (secret: string, raw: string) => createHmac('sha256', secret).update(raw).digest('hex')

test('서명 — Sentry 는 16진수 그대로, 직접 보내기는 sha256= 을 앞에 붙인다. 받은 바이트 그대로에 대해 본다', () => {
  const raw = '{"a": 1}'
  assert.equal(verify('sentry', { 'sentry-hook-signature': sign('s3', raw) }, Buffer.from(raw), 's3'), true)
  assert.equal(verify('sentry', { 'sentry-hook-signature': sign('s3', raw) }, Buffer.from('{"a":1}'), 's3'), false, '빈칸 하나만 달라도 틀리다')
  assert.equal(verify('sentry', { 'sentry-hook-signature': sign('다른 값', raw) }, Buffer.from(raw), 's3'), false)
  assert.equal(verify('sentry', {}, Buffer.from(raw), 's3'), false)
  assert.equal(verify('generic', { 'x-waggle-signature': `sha256=${sign('s3', raw)}` }, Buffer.from(raw), 's3'), true)
  assert.equal(verify('generic', { 'x-waggle-signature': sign('s3', raw) }, Buffer.from(raw), 's3'), false, '앞머리가 없으면 틀리다')
})

test('수준 — 도구가 부르는 말을 세 단계로. 알림·디버그는 오류가 아니다', () => {
  assert.equal(levelOf('fatal'), 'fatal')
  assert.equal(levelOf('CRITICAL'), 'fatal')
  assert.equal(levelOf('warn'), 'warning')
  assert.equal(levelOf(undefined), 'error')
  assert.equal(levelOf('info'), null)
  assert.equal(atLeast('error', 'error'), true)
  assert.equal(atLeast('warning', 'error'), false)
  assert.equal(atLeast('fatal', 'warning'), true)
})

test('Sentry — 새 오류 묶음(issue · created)을 읽는다', () => {
  const e = parse('sentry', { 'sentry-hook-resource': 'issue' }, {
    action: 'created',
    data: { issue: { id: '4501', title: 'TypeError: x is undefined', culprit: 'app/login in submit', level: 'error', web_url: 'https://sentry.example/issues/4501/', metadata: { value: 'x is undefined' } } },
  })
  assert.deepEqual(e, {
    externalId: '4501', title: 'TypeError: x is undefined', level: 'error', culprit: 'app/login in submit',
    environment: null, url: 'https://sentry.example/issues/4501/', message: 'x is undefined',
  })
})

test('Sentry — 알림 규칙(event_alert)과 오류 한 건(error)은 묶음 id 로 읽는다', () => {
  const alert = parse('sentry', { 'sentry-hook-resource': 'event_alert' }, {
    action: 'triggered',
    data: { event: { event_id: 'ev1', issue_id: '4501', title: 'DB timeout', level: 'fatal', environment: 'production', web_url: 'https://sentry.example/e/ev1', message: 'timeout after 30s' } },
  })
  assert.equal(alert?.externalId, '4501')
  assert.equal(alert?.level, 'fatal')
  assert.equal(alert?.environment, 'production')
  const one = parse('sentry', { 'sentry-hook-resource': 'error' }, { action: 'created', data: { error: { issue_id: 77, title: 'Oops', level: 'error' } } })
  assert.equal(one?.externalId, '77')
  // 묶음 id 가 없으면 받지 않는다 — 올 때마다 새 이슈가 서게 된다
  assert.equal(parse('sentry', { 'sentry-hook-resource': 'error' }, { action: 'created', data: { error: { event_id: 'ev2', title: 'Oops' } } }), null)
})

test('Sentry — 이슈로 세울 일이 아닌 소식은 버린다', () => {
  const issue = { id: '1', title: 't', level: 'error' }
  assert.equal(parse('sentry', { 'sentry-hook-resource': 'issue' }, { action: 'resolved', data: { issue } }), null)
  assert.equal(parse('sentry', { 'sentry-hook-resource': 'issue' }, { action: 'assigned', data: { issue } }), null)
  assert.notEqual(parse('sentry', { 'sentry-hook-resource': 'issue' }, { action: 'unresolved', data: { issue } }), null)
  assert.equal(parse('sentry', { 'sentry-hook-resource': 'installation' }, { action: 'created', data: {} }), null)
  assert.equal(parse('sentry', { 'sentry-hook-resource': 'issue' }, { action: 'created', data: { issue: { ...issue, level: 'info' } } }), null)
  assert.equal(parse('sentry', { 'sentry-hook-resource': 'issue' }, '본문이 아님'), null)
})

test('직접 보내기 — fingerprint 와 title 이 있어야 한다. 주소는 http(s) 만 받는다', () => {
  const e = parse('generic', {}, { fingerprint: 'pay-timeout', title: '결제 시간 초과', level: 'warning', url: 'javascript:alert(1)', environment: 'staging' })
  assert.deepEqual(e, { externalId: 'pay-timeout', title: '결제 시간 초과', level: 'warning', culprit: null, environment: 'staging', url: null, message: null })
  assert.equal(parse('generic', {}, { title: '묶음 없음' }), null)
  assert.equal(parse('generic', {}, { fingerprint: 'x' }), null)
  // 제목이 없으면 메시지가 제목이 된다
  assert.equal(parse('generic', {}, { fingerprint: 'x', message: '메시지만' })?.title, '메시지만')
})

test('세울 이슈 — 첫 줄이 어디서 왔는지 말하고, 메시지는 코드 블록에 넣는다', () => {
  const d = issueDraft({
    externalId: '1', title: `TypeError: ${'x'.repeat(300)}`, level: 'fatal', culprit: 'a `b` c', environment: 'production',
    url: 'https://sentry.example/1', message: 'line1\n```\nline2',
  }, '운영 Sentry')
  assert.ok(d.title.length <= 180 && d.title.endsWith('…'))
  const lines = d.description.split('\n')
  assert.equal(lines[0], '운영 Sentry 이(가) 알린 오류로 만든 이슈입니다.')
  assert.ok(d.description.includes("- 위치: `a 'b' c`"))
  assert.ok(d.description.includes('- 환경: production'))
  assert.ok(d.description.includes('- 원문: https://sentry.example/1'))
  assert.ok(d.description.includes("line1\n'''\nline2"), '메시지 안의 코드 울타리가 블록을 닫지 못한다')
  // 메시지가 제목과 같으면 두 번 적지 않는다
  assert.ok(!issueDraft({ externalId: '1', title: '같은 말', level: 'error', culprit: null, environment: null, url: null, message: '같은 말' }, 'S').description.includes('```'))
})
