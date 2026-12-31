import crypto from 'node:crypto'
import { expect, it } from 'vitest'
import { YanlisVeritabani, veritabaniniBekle, veritabaniniHazirla } from '../src/ilkKurulum.js'
import { ensureSchema } from '../src/schema.js'
import { yerelDb } from './yerelDb.mjs'
import { sunucuAc } from './yerelSunucu.mjs'

it('veritabanı yoksa oluşturulur, bizimki korunur, başka uygulamanınki reddedilir', async () => {
  const db = await yerelDb('HesapTestUc')
  const yeni = `HesapTestUc_${crypto.randomBytes(6).toString('hex')}`
  try {
    expect(await veritabaniniHazirla(db.pool, yeni)).toBe('olusturuldu')
    expect((await db.pool.request().query(`SELECT CONVERT(NVARCHAR(60), DATABASEPROPERTYEX('${yeni}', 'Collation')) AS c`)).recordset[0].c).toBe('Turkish_CI_AS')
    expect(await veritabaniniHazirla(db.pool, yeni)).toBe('vardi')
    await ensureSchema(db.pool)
    expect(await veritabaniniHazirla(db.pool, db.ad)).toBe('vardi')
    await db.pool.request().query(`CREATE TABLE [${yeni}].dbo.Stok (a INT)`)
    await expect(veritabaniniHazirla(db.pool, yeni)).rejects.toThrow('başka bir uygulamanın')
    for (const ad of ['HesapKapatma', 'master', 'x] y', '']) await expect(veritabaniniHazirla(db.pool, ad)).rejects.toThrow(YanlisVeritabani)
  } finally {
    await db.pool.request().query(`IF DB_ID('${yeni}') IS NOT NULL DROP DATABASE [${yeni}]`)
    await db.kapat()
  }
})

it('SQL Server geç açılırsa beklenir, yanlış veritabanında beklenmez', async () => {
  const yazilan: string[] = []
  let deneme = 0
  const pool = { close: async () => undefined, request: () => ({ query: async () => ({ recordset: [{ id: null }] }), batch: async () => undefined }) }
  const ac = async () => {
    if (++deneme < 3) throw new Error('bağlanılamadı')
    return pool as never
  }
  await veritabaniniBekle({ ac, ad: 'DinoHesap', yaz: (x) => yazilan.push(x), araMs: 1 })
  expect(yazilan).toEqual([expect.stringContaining('yeniden denenecek'), expect.stringContaining('yeniden denenecek'), 'DinoHesap veritabanı oluşturuldu.'])
  await expect(veritabaniniBekle({ ac, ad: 'HesapKapatma', yaz: () => undefined, araMs: 1 })).rejects.toThrow(YanlisVeritabani)
})

it("ilk yönetici .env'den bir kez kurulur ve girebilir", async () => {
  const s = await sunucuAc(3261, { ILK_KURULUM: 'acik', YONETICI_ADI: 'ilk', YONETICI_SIFRE: 'deneme-1234' })
  try {
    const gir = () => fetch(`${s.adres}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userName: 'ilk', password: 'deneme-1234' }) })
    for (let i = 0; i < 50 && !s.cikti().includes('İlk yönetici oluşturuldu: ilk'); i++) await new Promise((r) => setTimeout(r, 100))
    expect((await gir()).status).toBe(200)
    expect(s.cikti()).not.toContain('deneme-1234')
  } finally {
    await s.kapat()
  }
})
