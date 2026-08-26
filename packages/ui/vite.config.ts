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
    proxy: {
      // 포트는 compose 와 **같은 곳**에서 읽는다 — `infra/compose/.env`.
      // 여기 박아 두면 어긋나고, 어긋나면 증상이 「로그인 실패」로 나온다.
      '/api': `http://localhost:${apiPort()}`,
    },
  },
})
