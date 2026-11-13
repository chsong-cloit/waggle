/**
 * 서버 작업 공간의 경로(`workspace/paths.ts`) — 코딩 세션의 작업 폴더가 이 머리말이면 앱이 아니라 작업 공간으로 간다 (T-20).
 *
 * 지키는 것: 사람이 건 폴더가 작업 공간을 **가리키려는 모양이기만 해도** 거절한다. 남의 작업 공간 경로를 자기 세션에
 * 붙이면 그 프로젝트의 코드가 읽힌다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { looksLikeWorkspace, workspaceIdOf, workspacePathOf } from '../src/modules/workspace/paths.ts'

const ID = '01JCABCDEFGHJKMNPQRS9K2M4X'

test('경로와 id 를 오간다', () => {
  assert.equal(workspacePathOf(ID), `/waggle-workspace/${ID}`)
  assert.equal(workspaceIdOf(`/waggle-workspace/${ID}`), ID)
  assert.equal(workspaceIdOf(`/waggle-workspace/${ID}/`), ID)
})

test('작업 공간이 아닌 경로는 id 가 없다 — 그 세션은 사람의 앱으로 간다', () => {
  assert.equal(workspaceIdOf(null), null)
  assert.equal(workspaceIdOf(''), null)
  assert.equal(workspaceIdOf('/Users/me/app'), null)
  assert.equal(workspaceIdOf('/workspaces/app'), null)
  // 밑의 폴더 · 모양이 틀린 id 는 작업 공간으로 치지 않는다
  assert.equal(workspaceIdOf(`/waggle-workspace/${ID}/src`), null)
  assert.equal(workspaceIdOf('/waggle-workspace/../etc'), null)
  assert.equal(workspaceIdOf('/waggle-workspace/short'), null)
})

test('사람이 건 폴더 — 머리말이 같으면 모양이 어떻든 받지 않는다', () => {
  assert.equal(looksLikeWorkspace(`/waggle-workspace/${ID}`), true)
  assert.equal(looksLikeWorkspace(`/waggle-workspace/${ID}/src`), true)
  assert.equal(looksLikeWorkspace('/waggle-workspace'), true)
  assert.equal(looksLikeWorkspace('/waggle-workspace/'), true)
  assert.equal(looksLikeWorkspace('//waggle-workspace//x'), true)
  assert.equal(looksLikeWorkspace('  /waggle-workspace/x '), true)
  assert.equal(looksLikeWorkspace('/Users/me/waggle-workspace/x'), false)
  assert.equal(looksLikeWorkspace('/waggle-workspaces/x'), false)
})
