/**
 * 승인 없이 도는 «확인» 목록 — **빠뜨려서 안전한 쪽**인가.
 *
 * 이 목록에 든 명령은 사람이 안 보고 돈다. 그래서 넓히는 건 위험하고,
 * 좁히는 건 불편할 뿐이다. `npx *` 를 통째로 열면 임의 코드 실행이 된다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { REVERSIBLE } from '../src/modules/code-session/verify.ts'

const allowed = (c: string) => REVERSIBLE.some((r) => r.test(c))

test('전역 설치 없이 도구를 부르는 흔한 형태를 받는다', () => {
  // `npx tsc --noEmit` 이 없어서 검증 루프가 승인 대기에 걸리던 자리
  for (const c of ['npx tsc --noEmit', 'pnpx tsc', 'bunx eslint .', 'pnpm exec tsc --noEmit', 'yarn dlx prettier --check .']) {
    assert.equal(allowed(c), true, c)
  }
})

test('맨 이름으로 부르는 것도 받는다', () => {
  for (const c of ['tsc --noEmit', 'vitest run', 'eslint src', 'jest', 'biome check .']) {
    assert.equal(allowed(c), true, c)
  }
})

test('모노레포 깃발이 앞에 붙어도 받는다', () => {
  for (const c of ['pnpm --filter web test', 'npm run test --workspace=api', 'pnpm -r typecheck']) {
    assert.equal(allowed(c), true, c)
  }
})

test('읽기 전용 git 과 파일 보기는 받는다', () => {
  for (const c of ['git status --short', 'git diff HEAD', 'cat package.json', 'rg TODO']) {
    assert.equal(allowed(c), true, c)
  }
})

test('**npx 를 통째로 열지 않는다** — 뒤에 아무 패키지나 올 수 있다', () => {
  for (const c of ['npx create-react-app x', 'npx rimraf dist', 'npx some-unknown-pkg', 'bunx malicious']) {
    assert.equal(allowed(c), false, c)
  }
})

test('바꾸는 스크립트는 승인을 받는다', () => {
  for (const c of ['npm run deploy', 'pnpm run publish', 'pnpm --filter web deploy', 'git push', 'rm -rf dist']) {
    assert.equal(allowed(c), false, c)
  }
})

test('이름이 비슷할 뿐인 것에 속지 않는다', () => {
  assert.equal(allowed('npm run test-and-deploy'), false, 'test 로 시작해도 다른 스크립트다')
  assert.equal(allowed('tscanner --wipe'), false, 'tsc 로 시작할 뿐이다')
  assert.equal(allowed('catapult --launch'), false, 'cat 으로 시작할 뿐이다')
})

test('이름이 «거기서 끝나야» 한다 — 하이픈으로 이어 붙인 스크립트에 안 속는다', () => {
  assert.equal(allowed('npm run test-and-deploy'), false, '배포 스크립트다')
  assert.equal(allowed('pnpm run build-and-push'), false)
  assert.equal(allowed('tsc-wrapper --write'), false)
  assert.equal(allowed('git status-and-push'), false)
  // 진짜 것들은 여전히 통과해야 한다
  assert.equal(allowed('npm run test'), true)
  assert.equal(allowed('npm run test -- --watch'), true)
  assert.equal(allowed('tsc'), true)
})
