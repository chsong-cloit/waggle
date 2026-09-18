import { resolve } from 'node:path'

/**
 * 연기 시험용 묶음 — `browser-view.ts` 하나만 CJS 로 말아 낸다.
 *
 * 제품 빌드(`electron.vite.config.ts`)를 건드리지 않는 이유: 시험을 위해 산출물
 * 배치를 바꾸면, 다음에 깨지는 것은 시험이 아니라 패키징이다.
 */
export default {
  configFile: false,
  logLevel: 'error',
  resolve: { conditions: ['node', 'import'] },
  build: {
    ssr: true,
    outDir: 'out/test',
    emptyOutDir: true,
    minify: false,
    rollupOptions: {
      input: resolve(import.meta.dirname, '../src/main/browser-view.ts'),
      // electron 과 node 내장만 밖에 둔다. 규약(ESM)은 **말아 넣어야** CJS 에서 require 된다.
      external: ['electron', /^node:/],
      output: { format: 'cjs', entryFileNames: 'browser-view.cjs' },
    },
  },
}
