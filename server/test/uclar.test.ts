import { afterAll, beforeAll, expect, it } from 'vitest'
import { dosya, fatura, tahsilat } from './ornek.js'
import { sunucuAc } from './yerelSunucu.mjs'

let s: Awaited<ReturnType<typeof sunucuAc>>
const token: Record<string, string> = {}
const json = { 'Content-Type': 'application/json' }
const iste = async (yol: string, govde?: unknown, kim = 'yonetici') => {
  const r = await fetch(s.adres + yol, { method: govde ? 'POST' : 'GET', headers: { ...json, Authorization: `Bearer ${token[kim]}` }, body: govde ? JSON.stringify(govde) : undefined })
  const metin = await r.text()
  return { durum: r.status, metin, veri: metin.startsWith('{') ? JSON.parse(metin) : undefined }
}
const yukle = async (b: Buffer) => {
  const f = new FormData()
  f.append('files', new Blob([new Uint8Array(b)]), '20261221_DIST2K_SALES.json')
  f.append('depotMap', JSON.stringify({ '20261221_DIST2K_SALES.json': 'DIST2K' }))
  const r = (await (await fetch(`${s.adres}/api/import`, { method: 'POST', headers: { Authorization: `Bearer ${token.yonetici}` }, body: f })).json()) as { statusUrl: string }
  for (;;) {
    const { veri } = await iste(r.statusUrl)
    const is = veri.job ?? veri
    if (is.status === 'completed' || is.status === 'failed') return is
    await new Promise((x) => setTimeout(x, 100))
  }
}
const hesap = { sourceFileDate: '2026-12-21', depotCode: 'DIST2K', positionCode: 'D2KDR01' }
const kaydet = (duzeltmeler: unknown[], tutar: number, sayilan = tutar) => iste('/api/mutabakat', { ...hesap, mode: 'NAKIT', torbaTutari: tutar, enteredAmount: sayilan, adjustments: duzeltmeler, cashJson: { banknoteCounts: {} } })
const kapat = () => iste('/api/mutabakat/complete', hesap)

beforeAll(async () => {
  s = await sunucuAc(3197)
  for (const [ad, rol] of [['yonetici', 'ADMIN'], ['sef', 'SHEF']]) {
    const kimlik = { userName: ad, password: 'deneme-1234' }
    await fetch(`${s.adres}/api/users`, { method: 'POST', headers: { ...json, 'x-admin-secret': s.adminSecret }, body: JSON.stringify({ ...kimlik, roleCode: rol }) })
    token[ad] = ((await (await fetch(`${s.adres}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify(kimlik) })).json()) as { token: string }).token
  }
})
afterAll(() => s?.kapat())

it('yükleme, düzeltme, kapatma, kilit ve yeniden açma birlikte çalışır', async () => {
  const f = (tutar: number) => dosya([fatura('F1', { tutar }), fatura('F2', { odeme: [['HAVALE', 100]] }), fatura('F3', { pozisyon: 'D2KDR02' }), fatura('FX', { durum: 'X', tutar: 500 })], [tahsilat('T1')])
  expect((await yukle(f(100))).status).toBe('completed')
  // İptal faturanın 500 TL nakdi torbaya girmez: F1 100 + T1 50
  const p = (await iste('/api/positions?date=2026-12-21&depot=DIST2K')).veri.positions
  expect(p.map((x: any) => [x.code, x.torbaTutari])).toEqual([['D2KDR01', 150], ['D2KDR02', 100]])

  const acik = { id: '1', type: 'ACIK', description: 'açık', amount: 10 }
  expect((await kaydet([acik], 150, 140)).durum).toBe(200)
  expect(await kapat()).toMatchObject({ durum: 400, metin: 'Temsilci açığı için personel carisi seçin' })
  expect((await iste(`/api/cari-ara?q=${encodeURIComponent('ayşe')}`)).veri.cariler).toEqual([{ kod: 'P002', ad: 'AYŞE DEMİR' }])

  // Taslaktan sonra ödeme tipi değişti: eski torbayla kapanmaz
  const nakit = [{ type: 'NAKIT', amount: 100 }]
  await kaydet([{ ...acik, cariKod: 'P002', cariAd: 'AYŞE DEMİR' }], 150, 140)
  expect((await iste('/api/allocations/invoice', { invoiceCode: 'F2', allocations: nakit })).durum).toBe(200)
  expect(await kapat()).toMatchObject({ durum: 409, metin: 'Veriler değişti, mutabakatı yeniden kaydedin' })
  await kaydet([{ ...acik, cariKod: 'P002', cariAd: 'AYŞE DEMİR' }], 250, 240)
  const son = await kapat()
  expect(son.durum).toBe(200)
  expect(son.veri.record.adjustments[0]).toMatchObject({ cariKod: 'P002' })

  // Gün sonu raporunun satış verisi: iptal ayrı işaretli, değişen ödeme tipi ve kapanan hesap içinde
  const satis = (await iste('/api/reports/end-of-day?date=2026-12-21&depot=DIST2K')).veri.report.satis
  expect(satis.pozisyonlar).toEqual([
    expect.objectContaining({ kod: 'D2KDR01', miktar: 2, hesap: { torba: 250, girilen: 240, banka: 0, duzeltme: 10, fark: 0 } }),
    expect.objectContaining({ kod: 'D2KDR02', miktar: 1, hesap: null }),
  ])
  expect(satis.faturalar.find((x: any) => x.kod === 'F2')).toMatchObject({ net: 100, iptal: false, odemeler: [{ kod: 'HAVALE', tutar: 100 }], dagilim: nakit })
  expect(satis.faturalar.find((x: any) => x.kod === 'FX')).toMatchObject({ iptal: true, net: 500 })
  expect(satis.urunler).toEqual([{ kod: 'URUN1', ad: 'Ürün 1', sira: 1, miktar: 3, tutar: 300 }])
  expect(satis.tahsilatlar).toEqual([expect.objectContaining({ kod: 'VADETAH', tutar: 50 })])

  // Kapalı: ne ödeme tipi ne dosya değiştirir, ne de yeniden kaydedilir
  expect(await iste('/api/allocations/invoice', { invoiceCode: 'F1', allocations: nakit })).toMatchObject({ durum: 409, metin: 'Hesap kapandı, ödeme tipi değiştirilemez' })
  expect((await kaydet([], 1)).durum).toBe(409)
  const is = await yukle(f(120))
  expect(is.files[0].positions.map((x: any) => [x.positionCode, x.status])).toEqual([['D2KDR01', 'locked'], ['D2KDR02', 'same']])

  // Yeniden açma
  const ac = { ...hesap, gerekce: 'Yanlış cari seçildi' }
  expect((await iste('/api/mutabakat/reopen', ac, 'sef')).durum).toBe(403)
  expect((await iste('/api/mutabakat/reopen', { ...ac, gerekce: 'x' })).durum).toBe(400)
  expect((await iste('/api/mutabakat/reopen', ac)).durum).toBe(200)
  expect((await kapat()).durum).toBe(409)
  const arsiv = (await s.db.pool.request().query("SELECT SnapshotJson j FROM dbo.MutabakatArchive WHERE Action='REOPEN'")).recordset
  expect(JSON.parse(arsiv[0].j).meta).toMatchObject({ gerekce: 'Yanlış cari seçildi', userName: 'yonetici' })
  expect((await yukle(f(120))).files[0].positions[0].status).toBe('updated')
})

it('temsilcinin carisi saklanır', async () => {
  const r = await iste('/api/position-representatives', { positionCode: 'D2KDR01', representativeName: 'Ayşe', phoneNumber: '5', cariKod: 'P002', cariAd: 'AYŞE DEMİR' })
  expect(r.veri.mapping).toMatchObject({ cariKod: 'P002', cariAd: 'AYŞE DEMİR' })
  expect((await iste('/api/position-representatives')).veri.mappings[0]).toMatchObject({ cariKod: 'P002' })
})

it('bir pozisyona birden çok dekont kaydedilir; gün sonu raporu bankalara ayırır', async () => {
  const poz2 = { ...hesap, positionCode: 'D2KDR02' }
  const d = (banka: string, tutar: number, dekontNo: string) => ({ banka, tutar, dekontNo, tarih: '2026-12-21T14:00:00.000Z', aciklama: 'ayşe demir' })
  const kaydet2 = (dekontlar: unknown[], tutar = 100) => iste('/api/mutabakat', { ...poz2, mode: 'BANKA', torbaTutari: 100, enteredAmount: tutar, adjustments: [], dekontlar })
  expect(await kaydet2([d('Garanti', 60, 'A1'), d('Garanti', 40, 'A1')])).toMatchObject({ durum: 400, metin: 'A1 numaralı dekont iki kez eklenmiş' })
  expect(await kaydet2([d('', 100, 'A1')])).toMatchObject({ durum: 400, metin: 'Her dekont için banka seçin' })
  const r = await kaydet2([d('Garanti', 50.25, 'A1'), d('Garanti', 9.75, 'A2'), d('Ziraat', 40, 'B1')])
  expect(r.veri.record).toMatchObject({ bankName: 'Garanti + Ziraat', bankDepositAmount: 100, dekontNo: 'A1 (+2)' })
  expect(r.veri.record.dekontlar).toHaveLength(3)
  const okunan = (await iste('/api/mutabakat?date=2026-12-21&depot=DIST2K&position=D2KDR02')).veri.record
  expect(okunan.dekontlar[2]).toEqual(d('Ziraat', 40, 'B1'))
  expect((await iste('/api/mutabakat/complete', poz2)).durum).toBe(200)
  const rapor = (await iste('/api/reports/end-of-day?date=2026-12-21&depot=DIST2K')).veri.report
  expect(rapor.bankTotals).toEqual([{ bankName: 'Garanti', totalAmount: 60, recordCount: 1 }, { bankName: 'Ziraat', totalAmount: 40, recordCount: 1 }])
  // Tek dekontlu eski kayıt da aynı biçimde okunur
  await s.db.pool.request().query("UPDATE dbo.Mutabakat SET DekontlarJson = NULL, BankName = 'Akbank', DekontNo = 'E1' WHERE PositionCode = 'D2KDR02'")
  expect((await iste('/api/mutabakat?date=2026-12-21&depot=DIST2K&position=D2KDR02')).veri.record.dekontlar).toEqual([expect.objectContaining({ banka: 'Akbank', tutar: 100, dekontNo: 'E1' })])
  // Bozulmuş ayrıntı sessizce sıfır sayılmaz; rapor hangi hesabın eksik olduğunu söyler
  expect(rapor.okunamayan).toEqual([])
  await s.db.pool.request().query("UPDATE dbo.Mutabakat SET CashJson = N'{bozuk', AdjustmentsJson = N'{}' WHERE PositionCode = 'D2KDR02'")
  expect((await iste('/api/reports/end-of-day?date=2026-12-21&depot=DIST2K')).veri.report.okunamayan).toEqual(['D2KDR02'])
  await s.db.pool.request().query("UPDATE dbo.Mutabakat SET CashJson = NULL, AdjustmentsJson = NULL WHERE PositionCode = 'D2KDR02'")
})
