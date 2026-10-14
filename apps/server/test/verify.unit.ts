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

/* ── 목록에 든 도구라도 «바꾸는 인자» 가 붙으면 확인이 아니다 ── */
import { verifyCheck } from '../src/modules/code-session/verify.ts'

const ok = (c: string) => verifyCheck(c).ok

test('고치는 인자가 붙으면 승인 경로로 간다', () => {
  for (const c of [
    'find . -name "*.tmp" -delete', 'find . -exec rm {} ;', 'eslint --fix src', 'npx eslint src --fix',
    'prettier --write .', 'prettier -w src', 'biome check --write .', 'biome lint --apply',
    'vitest -u', 'jest --updateSnapshot', 'pnpm test -u', 'npm run lint -- --fix',
    'eslint -o report.txt src', 'git diff --output=out.patch', 'rg --pre=sh TODO',
  ]) {
    assert.equal(ok(c), false, c)
  }
})

test('git branch 는 목록 보기만 확인이다', () => {
  for (const c of ['git branch', 'git branch -a', 'git branch -vv', 'git branch --show-current', 'git branch --list "feat/*"', 'git branch --contains HEAD~1']) {
    assert.equal(ok(c), true, c)
  }
  for (const c of ['git branch -D main', 'git branch -d old', 'git branch -m new', 'git branch new-branch', 'git branch -f main HEAD~3', 'git branch --set-upstream-to=origin/x']) {
    assert.equal(ok(c), false, c)
  }
})

test('작업 폴더 밖을 겨누면 확인이 아니다', () => {
  for (const c of ['cat /etc/passwd', 'cat ../../.ssh/id_rsa', 'rg token ~/', 'find / -name id_rsa', 'tsc -p ../other/tsconfig.json', 'head --lines=5 /etc/hosts']) {
    assert.equal(ok(c), false, c)
  }
  for (const c of ['cat src/a.ts', 'cat src/../package.json', 'git diff HEAD~1', 'git log -5 --format=%h/%s']) {
    assert.equal(ok(c), true, c)
  }
})

test('셸 연산자가 있으면 확인이 아니다 — 리다이렉트로 파일을 쓸 수 있다', () => {
  for (const c of ['cat a.ts > b.ts', 'pnpm test && rm -rf dist', 'git status; git push', 'cat a | sh', 'echo $(id)']) {
    assert.equal(ok(c), false, c)
  }
})

test('보통의 확인은 그대로 지나간다', () => {
  for (const c of ['pnpm typecheck', 'npx tsc --noEmit', 'pnpm --filter web test', 'vitest run', 'eslint src', 'prettier --check .', 'git status --short', 'grep -rn TODO src']) {
    assert.equal(ok(c), true, c)
  }
})
