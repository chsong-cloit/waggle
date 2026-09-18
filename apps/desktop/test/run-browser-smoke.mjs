#!/usr/bin/env node
/**
 * 공유 브라우저 연기 시험 러너.
 *
 *  ① `browser-view.ts` 를 CJS 한 덩이로 만다 (`test/bundle.config.mjs`)
 *  ② 탐침 preload 가 있는지 확인한다 — 없으면 앱 빌드를 먼저 돌리라고 말한다
 *  ③ 시험 본체를 `out/test/` 로 옮기고 Electron 으로 돌린다
 *
 * ③에서 옮기는 이유: `browser-view` 가 탐침을 `__dirname/../preload/` 에서 찾는다.
 * `out/test/` 에 있어야 그 상대 경로가 실제 산출물(`out/preload/`)을 가리킨다.
 *
 * 실행: pnpm --filter @waggle/desktop test:browser
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const OUT = join(ROOT, 'out', 'test')

const run = (cmd, args) => spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' })

const bundled = run('npx', ['vite', 'build', '--config', 'test/bundle.config.mjs'])
if (bundled.status !== 0) process.exit(bundled.status ?? 1)

if (!existsSync(join(ROOT, 'out', 'preload', 'browser-probe.js'))) {
  console.error('탐침 preload 가 없습니다. 먼저 `pnpm build:desktop` 을 돌리세요.')
  process.exit(1)
}

copyFileSync(join(HERE, 'browser-smoke.cjs'), join(OUT, 'smoke.cjs'))

const electron = run('npx', ['electron', join(OUT, 'smoke.cjs')])
process.exit(electron.status ?? 1)
