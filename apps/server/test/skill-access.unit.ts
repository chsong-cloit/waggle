/**
 * 스킬 접근 통제 — **남의 개인 스킬은 없는 것이다.**
 *
 * 실제로 있었던 일: 목록과 상세는 이 규칙을 지켰는데 나중에 붙은 «검사»·«시험»·
 * «지난 판» 세 길은 사용자를 아예 받지 않아서, id 만 알면 남의 개인 스킬이 열렸다.
 * 그중 지난 판은 판 행을 통째로 내줘서 단계·프롬프트·본문·딸린 파일까지 새어 나갔다.
 *
 * 원인은 규칙이 **손으로 여러 벌 적혀 있었다**는 것이다. 그래서 규칙을 `canSee` 한
 * 곳으로 모았고, 여기서 그 한 곳을 지킨다. 스킬 여는 길이 늘 때 `canSee` 를 안
 * 지나면 서버 E2E(`epic-skill`)의 접근 통제 단언이 잡는다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { canSee } from '../src/modules/skill/skill-access.ts'

test('개인 스킬은 주인만 본다', () => {
  const mine = { ownerId: '주인', published: false }
  assert.equal(canSee(mine, '주인'), true)
  assert.equal(canSee(mine, '남'), false, 'id 만 알면 열리면 안 된다. 단계, 프롬프트, 본문, 딸린 파일이 새어 나간다')
})

test('공통 스킬은 누구나 본다', () => {
  assert.equal(canSee({ ownerId: null, published: true }, '남'), true, '함께 실려 오는 스킬은 주인이 없다')
  assert.equal(canSee({ ownerId: '주인', published: true }, '남'), true, '사람이 만들어 배포한 것도 공통이다')
})

test('없는 스킬은 못 본다 — 판정이 예외로 새지 않는다', () => {
  assert.equal(canSee(null, '주인'), false)
  assert.equal(canSee(undefined, '주인'), false)
})

test('주인 없는 비공개 스킬은 아무도 못 본다', () => {
  // 함께 실려 오는 스킬을 내린 상태. 「주인이 없으니 누구나」로 읽으면
  // **내리는 행위가 오히려 문을 여는** 셈이 된다.
  assert.equal(canSee({ ownerId: null, published: false }, '남'), false)
  assert.equal(canSee({ ownerId: null, published: false }, '주인'), false)
})

test('빈 사용자 id 가 주인 없는 스킬의 열쇠가 되지 않는다', () => {
  // `ownerId === userId` 만 보면 둘 다 빈 값일 때 참이 된다 — 로그인 전 호출이
  // 주인 없는 스킬을 여는 길이었다.
  assert.equal(canSee({ ownerId: null, published: false }, ''), false)
})
