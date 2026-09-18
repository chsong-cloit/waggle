import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BROWSER_ACTION_TIMEOUT_MS, BROWSER_ALWAYS_ASK, BROWSER_LOG_CAP, BROWSER_SNAPSHOT_NODE_CAP,
  BROKER_EXEC_TIMEOUT_MS, BrokerOp, BrowserAction, BrowserArgs, BrowserRef, BROWSER_WRITE_ACTIONS,
} from '../dist/index.js'

test('브라우저는 브로커 op 다 — 새 통로를 열지 않는다', () => {
  assert.equal(BrokerOp.safeParse('browser').success, true)
})

test('행위 한 건은 브로커의 실행 예산 안에 있어야 한다', () => {
  // 앱이 30초를 붙잡는 동안 브로커가 그 명령을 포기하면, 사람은 「아무 일도 안 난다」만 본다.
  assert.ok(BROWSER_ACTION_TIMEOUT_MS < BROKER_EXEC_TIMEOUT_MS)
})

test('ref 는 스냅샷이 발급한 모양만 받는다', () => {
  for (const bad of ['ref', 'ref_', '12', 'ref_abc', '#login', 'ref_123456']) {
    assert.equal(BrowserRef.safeParse(bad).success, false, bad)
  }
  assert.equal(BrowserRef.safeParse('ref_0').success, true)
  assert.equal(BrowserRef.safeParse('ref_312').success, true)
})

test('조작은 가리킬 것이 있어야 선다', () => {
  assert.equal(BrowserArgs.safeParse({ action: 'click' }).success, false, 'ref 없는 클릭')
  assert.equal(BrowserArgs.safeParse({ action: 'click', ref: 'ref_3' }).success, true)
  assert.equal(BrowserArgs.safeParse({ action: 'type', ref: 'ref_3' }).success, false, 'text 없는 입력')
  assert.equal(BrowserArgs.safeParse({ action: 'navigate' }).success, false, 'url 없는 이동')
  assert.equal(BrowserArgs.safeParse({ action: 'navigate', url: 'back' }).success, true)
  assert.equal(BrowserArgs.safeParse({ action: 'eval' }).success, false, 'script 없는 실행')
})

test('닫힌 DSL — 모르는 행위도, 모르는 칸도 통과하지 못한다', () => {
  assert.equal(BrowserArgs.safeParse({ action: 'download', url: 'https://x' }).success, false)
  assert.equal(BrowserArgs.safeParse({ action: 'snapshot', selector: 'body' }).success, false, 'strict')
  assert.equal(BrowserArgs.safeParse({ action: 'click', ref: 'ref_1', x: 10 }).success, false, 'strict')
})

test('값을 보는 것은 **켜야** 보인다 — 기본이 안전한 쪽', () => {
  assert.equal(BrowserArgs.parse({ action: 'storage', kind: 'cookie' }).reveal, false)
  assert.equal(BrowserArgs.parse({ action: 'type', ref: 'ref_1', text: 'x' }).submit, false)
  assert.equal(BrowserArgs.parse({ action: 'screenshot' }).fullPage, false)
})

test('상한은 규약이 갖는다 — 넘겨 달라고 해도 안 준다', () => {
  assert.equal(BrowserArgs.safeParse({ action: 'snapshot', maxNodes: BROWSER_SNAPSHOT_NODE_CAP + 1 }).success, false)
  assert.equal(BrowserArgs.safeParse({ action: 'console', limit: BROWSER_LOG_CAP + 1 }).success, false)
  assert.equal(BrowserArgs.parse({ action: 'snapshot' }).maxNodes, BROWSER_SNAPSHOT_NODE_CAP)
})

test('조작 목록과 행위 목록이 갈라지지 않는다', () => {
  for (const a of BROWSER_WRITE_ACTIONS) assert.equal(BrowserAction.safeParse(a).success, true, a)
  // 읽기가 조작 목록에 섞이면 권한 규칙이 엉뚱한 것을 막는다.
  for (const read of ['state', 'snapshot', 'text', 'screenshot', 'console', 'network', 'storage', 'events']) {
    assert.equal(BROWSER_WRITE_ACTIONS.includes(read), false, read)
  }
})

test('사람이 반드시 누르는 자리 넷', () => {
  assert.deepEqual([...BROWSER_ALWAYS_ASK], ['eval', 'reveal', 'cross-origin', 'file'])
})
