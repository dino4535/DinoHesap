import type mssql from 'mssql'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { ensureSchema } from '../src/schema.js'
import { silinecekler, veriSil } from '../src/veriSil.js'
import { importFile } from '../src/yukleme.js'
import { dosya, fatura, tahsilat } from './ornek.js'
import { yerelDb } from './yerelDb.mjs'

let db: Awaited<ReturnType<typeof yerelDb>>
let pool: mssql.ConnectionPool
beforeAll(async () => {
  db = await yerelDb()
  pool = db.pool as unknown as mssql.ConnectionPool
  await ensureSchema(pool)
})
afterAll(() => db?.kapat())

const say = async (tablo: string, sart = '1=1') => Number((await pool.request().query(`SELECT COUNT(*) AS n FROM ${tablo} WHERE ${sart}`)).recordset[0].n)
// Her test ayrı bir gün kullanır.
let gun = 0
beforeEach(() => void gun++)
const tarih = (g = gun) => `2026-02-${String(g).padStart(2, '0')}`
const dosyaAdi = (depo: string, g = gun) => `${tarih(g).replaceAll('-', '')}_${depo}_SALES.json`
const icerik = (depo: string, g = gun) => {
  const k = (x: string) => `${depo}${g}${x}`
  return dosya([fatura(k('A'), { pozisyon: 'P1' }), fatura(k('B'), { pozisyon: 'P1' }), fatura(k('C'), { pozisyon: 'P2' })], [tahsilat(k('T1'), { pozisyon: 'P1' }), tahsilat(k('T2'), { pozisyon: 'P2' })])
}
const yukle = async (depo: string, g = gun) => {
  const r = await importFile(pool, dosyaAdi(depo, g), icerik(depo, g), depo, 'deneme')
  return Object.fromEntries((r.positions ?? []).map((p) => [p.positionCode, p.status]))
}
const hesap = (depo: string, poz: string, durum: string) =>
  pool.request().query(`
INSERT dbo.Mutabakat (SourceFileDate, DepotCode, PositionCode, Mode, TorbaTutari, EnteredAmount, AdjustmentAmount, DiffAmount, Status) VALUES ('${tarih()}', '${depo}', '${poz}', 'NAKIT', 100, 100, 0, 0, '${durum}');
INSERT dbo.MutabakatCashReceiptUsageItems (SourceFileDate, DepotCode, PositionCode, DeviceIp, ReceiptId) VALUES ('${tarih()}', '${depo}', '${poz}', '10.0.0.1', '${depo}${gun}${poz}')`)
const kalan = async (depo: string) => (await silinecekler(pool, new Date(tarih()))).filter((x) => x.depo === depo).map((x) => [x.kod, x.fatura, x.tahsilat, x.hesap])

it('yalnızca seçilen pozisyonu, hesabıyla ve düzeltmeleriyle siler; aynı dosya yeniden yüklenince geri gelir', async () => {
  await yukle('DIST2K')
  await yukle('DIST2F')
  await hesap('DIST2K', 'P1', 'COMPLETED')
  await hesap('DIST2K', 'P2', 'DRAFT')
  await pool.request().query(`INSERT dbo.InvoiceAllocations (InvoiceCode, AllocationsJson, UpdatedBy) VALUES ('DIST2K${gun}A', '[]', 'd'), ('DIST2K${gun}C', '[]', 'd')`)

  expect(await veriSil(pool, { tur: 'pozisyon', tarih: new Date(tarih()), depo: 'DIST2K', pozisyonlar: ['P1'] })).toEqual({ durum: 'tamam', fatura: 2, tahsilat: 1, hesap: 1 })
  expect(await kalan('DIST2K')).toEqual([['P2', 1, 1, 'taslak']])
  expect(await kalan('DIST2F')).toEqual([['P1', 2, 1, 'yok'], ['P2', 1, 1, 'yok']])
  expect(await say('dbo.InvoiceAllocations', `InvoiceCode LIKE 'DIST2K${gun}%'`)).toBe(1)
  expect(await say('dist2k.FACT_INVOICE_LINE', `invoice_code LIKE 'DIST2K${gun}%'`)).toBe(1)
  expect(await say('dist2k.FACT_INVOICE_PAYMENT', `invoice_code LIKE 'DIST2K${gun}%'`)).toBe(1)
  // Silinen hesabın para sayma fişi yeniden seçilebilir
  expect(await say('dbo.MutabakatCashReceiptUsageItems', `SourceFileDate = '${tarih()}'`)).toBe(1)
  expect(await say('dbo.ImportFiles', `FileName = '${dosyaAdi('DIST2K')}'`)).toBe(1)
  expect(await yukle('DIST2K')).toEqual({ P1: 'imported', P2: 'same' })
})

it('son pozisyonu da silinen gün listeden kalkar', async () => {
  await yukle('DIST2K')
  await veriSil(pool, { tur: 'pozisyon', tarih: new Date(tarih()), depo: 'DIST2K', pozisyonlar: ['P1', 'P2'] })
  expect(await say('dbo.ImportFiles', `FileDate = '${tarih()}'`)).toBe(0)
})

it('gün silme tek depoyu ya da bütün depoları kapsar; başka güne dokunmaz', async () => {
  for (const g of [gun, gun + 10]) for (const depo of ['DIST2K', 'DIST2F']) await yukle(depo, g)
  await veriSil(pool, { tur: 'gun', tarih: new Date(tarih()), depo: 'DIST2F' })
  expect([(await kalan('DIST2F')).length, (await kalan('DIST2K')).length]).toEqual([0, 2])
  await yukle('DIST2F')
  expect(await veriSil(pool, { tur: 'gun', tarih: new Date(tarih()), depo: null })).toMatchObject({ fatura: 6, tahsilat: 4 })
  expect(await silinecekler(pool, new Date(tarih()))).toEqual([])
  expect(await silinecekler(pool, new Date(tarih(gun + 10)))).toHaveLength(4)
})

it('dosya silme yalnızca o dosyanın deposunu siler', async () => {
  await yukle('DIST2K')
  await yukle('DIST2F')
  await hesap('DIST2K', 'P1', 'DRAFT')
  expect(await veriSil(pool, { tur: 'dosya', dosya: dosyaAdi('DIST2K') })).toEqual({ durum: 'tamam', fatura: 3, tahsilat: 2, hesap: 1 })
  expect((await silinecekler(pool, new Date(tarih()))).map((x) => x.depo)).toEqual(['DIST2F', 'DIST2F'])
  expect(await say('dbo.ImportFiles', `FileDate = '${tarih()}'`)).toBe(1)
})
