/**
 * 문서가 가리키는 코드(`knowledge/doc-code-refs.ts`) — 본문의 경로를 찾고 바뀐 파일과 견준다.
 *
 * 지키는 것: **덜 잡는 쪽으로 틀린다.** 멀쩡한 문서에 «낡았을 수 있습니다» 가 자주 서면 그 표시는 아무도 읽지 않는다.
 * 그래서 경로처럼 생긴 것만 잡고(확장자 · 끝의 `/`), 주소의 꼬리·API 길·날짜는 잡지 않는다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { codeRefsIn, staleHits } from '../src/modules/knowledge/doc-code-refs.ts'

test('본문의 파일 경로를 잡는다 — 백틱 안이든 문장 속이든, 문장 부호는 뗀다', () => {
  const body = [
    '규칙은 `apps/server/src/modules/work/transition.service.ts` 에 있다.',
    '화면은 packages/ui/src/screens/issue.tsx.',
    '(판정은 modules/repo/moves.ts)',
    '상대 경로 ./scripts/check-wiring.mjs 도 같다.',
  ].join('\n')
  assert.deepEqual(codeRefsIn(body), [
    'apps/server/src/modules/work/transition.service.ts',
    'packages/ui/src/screens/issue.tsx',
    'modules/repo/moves.ts',
    'scripts/check-wiring.mjs',
  ])
})

test('폴더는 끝의 `/` 로 밝힌 것만 잡는다', () => {
  assert.deepEqual(codeRefsIn('어댑터는 `apps/server/src/modules/repo/` 아래에 둔다'), ['apps/server/src/modules/repo/'])
  // 끝 `/` 도 확장자도 없으면 경로인지 알 수 없다
  assert.deepEqual(codeRefsIn('apps/server/src/modules/repo 아래'), [])
})

test('경로가 아닌 것은 잡지 않는다 — 주소 · API 길 · 날짜 · 이것/저것 · 판 번호', () => {
  assert.deepEqual(codeRefsIn('https://github.com/acme/app/blob/main/src/a.ts 를 보라'), [])
  assert.deepEqual(codeRefsIn('github.com/acme/app/src/a.ts'), [])
  assert.deepEqual(codeRefsIn('`POST /api/docs/:id/file` 로 바꾼다'), [])
  assert.deepEqual(codeRefsIn('2026/11/11 에 정했다. 입력/출력 과 and/or 는 경로가 아니다'), [])
  assert.deepEqual(codeRefsIn('docs/v1.2 를 따른다'), [])
  // 마디가 하나뿐인 파일 이름은 어느 파일인지 알 수 없다
  assert.deepEqual(codeRefsIn('host.ts 와 README.md 를 고친다'), [])
})

test('같은 경로는 한 번만, 빈 본문은 빈 목록', () => {
  assert.deepEqual(codeRefsIn('src/a.ts 그리고 또 src/a.ts'), ['src/a.ts'])
  assert.deepEqual(codeRefsIn(''), [])
  assert.deepEqual(codeRefsIn(null), [])
})

test('바뀐 파일과 견준다 — 끝까지 적은 경로 · 뒤쪽만 적은 경로 · 폴더', () => {
  const refs = ['apps/server/src/modules/work/transition.service.ts', 'modules/repo/moves.ts', 'packages/ui/src/screens/']
  const changed = [
    'apps/server/src/modules/work/transition.service.ts',
    'apps/server/src/modules/repo/moves.ts',
    'packages/ui/src/screens/issue.tsx',
    'README.md',
    'apps/server/src/modules/repo/keys.ts',
  ]
  assert.deepEqual(staleHits(refs, changed), [
    'apps/server/src/modules/work/transition.service.ts',
    'apps/server/src/modules/repo/moves.ts',
    'packages/ui/src/screens/issue.tsx',
  ])
})

test('마디 경계에서만 맞는다 — 이름이 뒤로 겹치는 다른 파일은 아니다', () => {
  // `xmodules/repo/moves.ts` 는 `modules/repo/moves.ts` 가 아니다
  assert.deepEqual(staleHits(['modules/repo/moves.ts'], ['src/xmodules/repo/moves.ts']), [])
  assert.deepEqual(staleHits(['repo/moves.ts'], ['src/repo/moves.tsx']), [])
  // 폴더도 같다
  assert.deepEqual(staleHits(['repo/'], ['src/monorepo/a.ts']), [])
  assert.deepEqual(staleHits(['repo/'], ['src/repo/a.ts', 'repo/b.ts']), ['src/repo/a.ts', 'repo/b.ts'])
})

test('가리키는 것이 없거나 바뀐 것이 없으면 아무것도 아니다', () => {
  assert.deepEqual(staleHits([], ['src/a.ts']), [])
  assert.deepEqual(staleHits(['src/a.ts'], []), [])
})
