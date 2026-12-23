// Ekranı yerel deneme sunucusuna (3101) bağlı açar.
import { fileURLToPath } from 'node:url'
const kok = fileURLToPath(new URL('../../', import.meta.url))
process.env.API_ADRESI = 'http://localhost:3101'
process.chdir(kok)
const { createServer } = await import(new URL('../../node_modules/vite/dist/node/index.js', import.meta.url).href)
await (await createServer({ root: kok, server: { port: 5180, strictPort: true } })).listen()
