import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'
import { apiPort } from './api-port.mjs'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: Number(process.env.UI_PORT ?? 5273),
    // **주소를 못 박는다.** 기본값(`localhost`)은 이름이라 시스템이 푸는데, macOS 는
    // `::1` 을 먼저 준다 — 그러면 개발 서버가 IPv6 에만 붙고 `http://127.0.0.1:5273`
    // 은 연결 거부가 된다. 사람 브라우저는 두 쪽을 다 시도해 눈치채지 못하지만,
    // IPv4 로만 붙는 도구(자동화·스크립트)는 「서버가 안 떴다」로 읽는다.
    host: '127.0.0.1',
    proxy: {
      // 포트는 compose 와 **같은 곳**에서 읽는다 — `infra/compose/.env`.
      // 여기 박아 두면 어긋나고, 어긋나면 증상이 「로그인 실패」로 나온다.
      //
      // 주소도 이름 대신 숫자로 준다 — 서버는 도커가 IPv4 로 내보내는데(`0.0.0.0:포트`)
      // 이름이 `::1` 로 풀리면 프록시가 자기 혼자 연결에 실패한다.
      '/api': `http://127.0.0.1:${apiPort()}`,
    },
  },
})
