import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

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
      // 서버 포트는 compose 의 `API_PORT` 로 바꿀 수 있다. 여기 박아 두면 둘이
      // 어긋나서, 포트를 옮긴 순간 화면이 통째로 안 뜬다 — 실제로 3000 을 다른
      // 프로젝트가 쓰고 있어 그렇게 됐다. 같은 이름을 보게 한다.
      '/api': `http://localhost:${process.env.API_PORT ?? 3000}`,
    },
  },
})
