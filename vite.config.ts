import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // Sunucu testleri server/ klasöründe ayrı çalışır.
  test: { include: ['src/**/*.test.ts'] },
  server: {
    watch: { ignored: ['**/aktarim/**', '**/server/**'] },
    proxy: {
      '/api': process.env.API_ADRESI ?? 'http://localhost:3001',
    },
  },
})
