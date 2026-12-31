import type mssql from 'mssql'
import { expect, it } from 'vitest'
import { ensureSchema } from '../src/schema.js'

const havuz = (hata = false) => {
  const d = { calisan: 0, enCok: 0, toplam: 0 }
  const batch = async () => {
    d.toplam++
    d.enCok = Math.max(d.enCok, ++d.calisan)
    await new Promise((r) => setTimeout(r, 10))
    d.calisan--
    if (hata) throw new Error('bağlantı koptu')
    return { recordset: [{ satirKurulacak: 0 }] }
  }
  return { d, pool: { request: () => ({ batch }) } as unknown as mssql.ConnectionPool }
}

it('aynı anda gelen istekler tabloları tek seferde kurar, sonraki istek yeniden bakar', async () => {
  const { d, pool } = havuz()
  await Promise.all([ensureSchema(pool), ensureSchema(pool), ensureSchema(pool)])
  expect(d).toEqual({ calisan: 0, enCok: 1, toplam: 1 })
  await ensureSchema(pool)
  expect(d.toplam).toBe(2)
})

it('kurulum hatası bekleyen herkese döner, sonraki istek yeniden dener', async () => {
  const { d, pool } = havuz(true)
  const s = await Promise.allSettled([ensureSchema(pool), ensureSchema(pool)])
  expect(s.map((x) => x.status)).toEqual(['rejected', 'rejected'])
  await expect(ensureSchema(pool)).rejects.toThrow('bağlantı koptu')
  expect(d.toplam).toBe(2)
})
