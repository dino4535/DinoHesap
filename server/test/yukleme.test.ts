import type mssql from 'mssql'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { dagilimYaz, hesabiAc } from '../src/kilit.js'
import { dosyaOku, pozisyonOzetleri } from '../src/satisDosyasi.js'
import { ensureSchema } from '../src/schema.js'
import { importFile } from '../src/yukleme.js'
import { dosya, fatura, tahsilat } from './ornek.js'
import { yerelDb } from './yerelDb.mjs'

let db: Awaited<ReturnType<typeof yerelDb>>
let pool: mssql.ConnectionPool
beforeAll(async () => {
  db = await yerelDb()
  pool = db.pool as unknown as mssql.ConnectionPool
  await ensureSchema(pool)
  await ensureSchema(pool)
})
afterAll(() => db?.kapat())

const oku = async (sql: string) => (await pool.request().query(sql)).recordset as Array<Record<string, any>>
const sayi = async (sql: string) => Number(Object.values((await oku(sql))[0])[0])
// Her test ayrı bir gün kullanır; veriler birbirine karışmaz.
let gun = 0
beforeEach(() => void gun++)
const tarih = (g = gun) => `2026-01-${String(g).padStart(2, '0')}`
const yukle = (b: Buffer, g = gun) => importFile(pool, `${tarih(g).replaceAll('-', '')}_DIST2K_SALES.json`, b, 'DIST2K', 'deneme')
const durumlar = (r: Awaited<ReturnType<typeof yukle>>) => Object.fromEntries((r.positions ?? []).map((p) => [p.positionCode, p.status]))
const hesap = (poz: string, durum: string, g = gun) =>
  pool.request().query(`INSERT dbo.Mutabakat (SourceFileDate, DepotCode, PositionCode, Mode, TorbaTutari, EnteredAmount, AdjustmentAmount, DiffAmount, Status) VALUES ('${tarih(g)}', 'DIST2K', '${poz}', 'NAKIT', 100, 100, 0, 0, '${durum}')`)
const isaret = (poz = 'D2KDR01') => oku(`SELECT Status, YenidenKaydet FROM dbo.Mutabakat WHERE SourceFileDate='${tarih()}' AND PositionCode='${poz}'`).then((x) => x[0])
const kod = (x: string) => `G${gun}${x}`

describe('dosyanın aslı', () => {
  it('bayt bayt aynı okunur, aynı içerik ikinci kez yazılmaz', async () => {
    const b = dosya([fatura(kod('A'))])
    expect(durumlar(await yukle(b))).toEqual({ D2KDR01: 'imported' })
    expect(durumlar(await yukle(b))).toEqual({ D2KDR01: 'same' })
    const s = await oku(`SELECT Id FROM dbo.SatisDosyasi WHERE FileDate='${tarih()}'`)
    expect(s).toHaveLength(1)
    expect((await dosyaOku(pool, s[0].Id))!.equals(b)).toBe(true)
  })
  it('özet sıraya değil içeriğe bağlıdır', () => {
    const o = (...f: unknown[]) => pozisyonOzetleri(JSON.parse(dosya(f).toString())).get('D2KDR01')
    expect(o(fatura('1'), fatura('2'))).toBe(o(fatura('2'), fatura('1')))
    expect(o(fatura('1'))).not.toBe(o(fatura('1', { tutar: 101 })))
  })
  it('saat, sunucunun saat diliminden etkilenmez', async () => {
    await yukle(dosya([fatura(kod('A'))]))
    expect(await sayi(`SELECT COUNT(*) FROM dist2k.FACT_INVOICE WHERE invoice_code='${kod('A')}' AND issue_date='2026-12-21T11:13:00' AND due_date='2026-12-21'`)).toBe(1)
  })
  it('adı tarih içermeyen dosya reddedilir', async () => {
    await expect(importFile(pool, 'satis.json', dosya([fatura('X')]), 'DIST2K', 'd')).rejects.toThrow('biçiminde olmalı')
  })
})

describe('yeniden yükleme', () => {
  it('açık pozisyonu günceller, kapalıya dokunmaz, aynıyı atlar', async () => {
    const f = (a: number, b: number) => dosya([fatura(kod('A'), { pozisyon: 'P1', tutar: a }), fatura(kod('B'), { pozisyon: 'P2', tutar: b }), fatura(kod('C'), { pozisyon: 'P3' }), fatura(kod('D'), { pozisyon: 'P4' })])
    await yukle(f(100, 100))
    await hesap('P1', 'DRAFT')
    await hesap('P2', 'COMPLETED')
    await hesap('P4', 'COMPLETED')
    const r = await yukle(f(120, 120))
    expect(durumlar(r)).toEqual({ P1: 'updated', P2: 'locked', P3: 'same', P4: 'same' })
    expect(r.positions!.find((p) => p.positionCode === 'P2')!.message).toBe('Hesabı kapandığı için güncellenmedi')
    expect((await oku(`SELECT net_amount t FROM dist2k.FACT_INVOICE WHERE invoice_code IN ('${kod('A')}','${kod('B')}') ORDER BY invoice_code`)).map((x) => x.t)).toEqual([120, 100])
    expect(await isaret('P1')).toMatchObject({ Status: 'DRAFT', YenidenKaydet: true })
    // Pozisyonların verisi farklı dosyalardan geliyor
    expect(await sayi(`SELECT COUNT(DISTINCT DosyaId) FROM dbo.SatisPozisyon WHERE FileDate='${tarih()}' AND PositionCode IN ('P1','P2')`)).toBe(2)
  })
  it('dosyadan çıkan fatura kalkar; dosyada olmayan pozisyon korunur ve bildirilir', async () => {
    await yukle(dosya([fatura(kod('A')), fatura(kod('B')), fatura(kod('C'), { pozisyon: 'P9' })]))
    const r = await yukle(dosya([fatura(kod('A'))]))
    expect(r.missingPositions).toEqual(['P9'])
    expect((await oku(`SELECT invoice_code k FROM dist2k.FACT_INVOICE WHERE source_file_date='${tarih()}' ORDER BY 1`)).map((x) => x.k)).toEqual([kod('A'), kod('C')])
  })
  it('yarıda hata olursa eski veri durur, diğer pozisyon yüklenir', async () => {
    await yukle(dosya([fatura(kod('A')), fatura(kod('B'))]))
    const bozuk = { ...fatura(kod('B')), NETAMOUNT: 1e20 }
    const r = await yukle(dosya([fatura(kod('A'), { tutar: 150 }), bozuk, fatura(kod('C'), { pozisyon: 'P2' })]))
    expect(durumlar(r)).toEqual({ D2KDR01: 'failed', P2: 'imported' })
    expect(await sayi(`SELECT SUM(net_amount) FROM dist2k.FACT_INVOICE WHERE source_file_date='${tarih()}' AND position_code='D2KDR01'`)).toBe(200)
    expect(durumlar(await yukle(dosya([fatura(kod('A'), { tutar: 150 }), fatura(kod('B')), fatura(kod('C'), { pozisyon: 'P2' })])))).toEqual({ D2KDR01: 'updated', P2: 'same' })
  })
  it('başka günün kapanmış hesabındaki fatura ve tahsilat taşınmaz, açık olan taşınır', async () => {
    const eski = gun
    await yukle(dosya([fatura(kod('A')), fatura(kod('B'), { pozisyon: 'P2' })], [tahsilat(kod('T'))]))
    await hesap('D2KDR01', 'COMPLETED')
    await hesap('P2', 'DRAFT')
    const f = [fatura(kod('A')), fatura(kod('B')), fatura(kod('Z'))]
    const t = [tahsilat(kod('T'))]
    gun++
    const r = await yukle(dosya(f, t))
    expect(r.lockedRecordCount).toBe(2)
    expect(await sayi(`SELECT COUNT(*) FROM dist2k.FACT_INVOICE WHERE source_file_date='${tarih(eski)}'`)).toBe(1)
    expect(await sayi(`SELECT COUNT(*) FROM dist2k.FACT_INVOICE WHERE source_file_date='${tarih()}'`)).toBe(2)
    expect(await sayi(`SELECT COUNT(*) FROM dist2k.FACT_COLLECTION WHERE source_file_date='${tarih(eski)}'`)).toBe(1)
    expect(await sayi(`SELECT COUNT(*) FROM dbo.Mutabakat WHERE SourceFileDate='${tarih(eski)}' AND PositionCode='P2' AND YenidenKaydet=1`)).toBe(1)
  })
  it('değişmeyen kaydın ödeme tipi düzeltmesi korunur, değişeninki geçmişe yazılıp kalkar', async () => {
    const t = tahsilat(kod('T'))
    await yukle(dosya([fatura(kod('A')), fatura(kod('B'))], [t]))
    const tk = (await oku(`SELECT collection_code k FROM dist2k.FACT_COLLECTION WHERE source_file_date='${tarih()}'`))[0].k
    for (const k of [kod('A'), kod('B')]) await dagilimYaz(pool, { tur: 'invoice', kod: k, dagilim: [{ type: 'HAVALE', amount: 100 }], kullanici: 'u' })
    await dagilimYaz(pool, { tur: 'payment', kod: tk, dagilim: [{ type: 'NAKIT', amount: 50 }], kullanici: 'u' })
    await yukle(dosya([fatura(kod('A')), fatura(kod('B'), { tutar: 90 })], [t]))
    expect((await oku(`SELECT InvoiceCode k FROM dbo.InvoiceAllocations WHERE InvoiceCode LIKE 'G${gun}%'`)).map((x) => x.k)).toEqual([kod('A')])
    expect(await sayi(`SELECT COUNT(*) FROM dbo.PaymentAllocations WHERE PaymentKey='${tk}'`)).toBe(1)
    expect(await sayi(`SELECT COUNT(*) FROM dbo.AllocationEdits WHERE EntityKey='${kod('B')}' AND ToJson='[]' AND ChangedBy='deneme'`)).toBe(1)
  })
})

describe('kilit', () => {
  const yaz = (tur: 'invoice' | 'payment', k: string) => dagilimYaz(pool, { tur, kod: k, dagilim: [{ type: 'NAKIT', amount: 1 }], kullanici: 'u' })
  it('kapalı hesapta ödeme tipi değişmez, taslakta değişince yeniden kayıt ister', async () => {
    await yukle(dosya([fatura(kod('A')), fatura(kod('B'), { pozisyon: 'P2' })], [tahsilat(kod('T'))]))
    await hesap('D2KDR01', 'COMPLETED')
    await hesap('P2', 'DRAFT')
    const tk = (await oku(`SELECT collection_code k FROM dist2k.FACT_COLLECTION WHERE source_file_date='${tarih()}'`))[0].k
    expect(await yaz('invoice', kod('A'))).toBe('kapali')
    expect(await yaz('payment', tk)).toBe('kapali')
    expect(await yaz('invoice', 'YOK')).toBe('yok')
    expect(await sayi(`SELECT COUNT(*) FROM dbo.InvoiceAllocations WHERE InvoiceCode='${kod('A')}'`)).toBe(0)
    expect(await yaz('invoice', kod('B'))).toBe('tamam')
    expect(await isaret('P2')).toMatchObject({ YenidenKaydet: true })
  })
  it('yalnızca kapalı hesap yeniden açılır', async () => {
    await yukle(dosya([fatura(kod('A'))]))
    await hesap('D2KDR01', 'COMPLETED')
    const a = { tarih: new Date(tarih()), depo: 'DIST2K', pozisyon: 'D2KDR01' }
    expect(await hesabiAc(pool, a, 'yonetici')).toBe('tamam')
    expect(await isaret()).toMatchObject({ Status: 'DRAFT', YenidenKaydet: true })
    expect(await hesabiAc(pool, a, 'yonetici')).toBe('acik')
  })
})
