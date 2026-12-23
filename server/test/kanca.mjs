// Sunucuyu LocalDB ile açmak için: node --import tsx --import ./test/kanca.mjs src/index.ts
import { registerHooks } from 'node:module'

const yerel = new URL('./yerelMssql.mjs', import.meta.url).href
registerHooks({
  resolve(ad, baglam, sonraki) {
    return ad === 'mssql' && baglam.parentURL !== yerel ? { url: yerel, shortCircuit: true } : sonraki(ad, baglam)
  },
})
