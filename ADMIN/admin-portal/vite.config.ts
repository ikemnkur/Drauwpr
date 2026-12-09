import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// In dev the admin API is proxied, so no CORS setup is needed. Set VITE_API_URL for production builds
// that are hosted separately from the admin server.
const apiTarget = process.env.ADMIN_API_TARGET || 'http://127.0.0.1:4100'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5178,
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true },
    },
  },
})
