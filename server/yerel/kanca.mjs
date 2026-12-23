import { registerHooks } from 'node:module'

const surucu = new URL('./surucu.mjs', import.meta.url).href
registerHooks({
  resolve(ad, baglam, sonraki) {
    return ad === 'mssql' && baglam.parentURL !== surucu ? { url: surucu, shortCircuit: true } : sonraki(ad, baglam)
  },
})
