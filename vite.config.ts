import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// Tarayıcı yalnızca uygulamanın kendi kodunu çalıştırır; sayfa başka sitenin içine gömülemez. nginx.conf'takiyle aynıdır.
const KORUMA = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
}

export default defineConfig({
  plugins: [react()],
  preview: { headers: KORUMA },
  // Sunucu testleri server/ klasöründe ayrı çalışır.
  test: { include: ['src/**/*.test.ts'] },
  server: {
    watch: { ignored: ['**/aktarim/**', '**/server/**'] },
    proxy: {
      '/api': process.env.API_ADRESI ?? 'http://localhost:3001',
    },
  },
})
