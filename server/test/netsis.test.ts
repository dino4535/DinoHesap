import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { ayarDenetle, VARSAYILAN_AYAR } from '../src/netsis.js'
import { dosya, fatura, tahsilat } from './ornek.js'
import { yerelDb } from './yerelDb.mjs'
import { sunucuAc } from './yerelSunucu.mjs'

let s: Awaited<ReturnType<typeof sunucuAc>>
const token: Record<string, string> = {}
const json = { 'Content-Type': 'application/json' }
const iste = async (yol: string, govde?: unknown, kim = 'muhasebe', method = govde ? 'POST' : 'GET') => {
  const r = await fetch(s.adres + yol, { method, headers: { ...json, Authorization: `Bearer ${token[kim]}` }, body: govde ? JSON.stringify(govde) : undefined })
  const metin = await r.text()
  return { durum: r.status, metin, veri: metin.startsWith('{') ? JSON.parse(metin) : undefined }
}
const yukle = async (b: Buffer) => {
  const ad = '20261221_DIST2K_SALES.json'
  const f = new FormData()
  f.append('files', new Blob([new Uint8Array(b)]), ad)
  f.append('depotMap', JSON.stringify({ [ad]: 'DIST2K' }))
  const r = (await (await fetch(`${s.adres}/api/import`, { method: 'POST', headers: { Authorization: `Bearer ${token.yonetici}` }, body: f })).json()) as { statusUrl: string }
  for (;;) {
    const { veri } = await iste(r.statusUrl, undefined, 'yonetici')
    if (['completed', 'failed'].includes((veri.job ?? veri).status)) return
    await new Promise((x) => setTimeout(x, 80))
  }
}
const GUN = { date: '2026-12-21', depot: 'DIST2K' }
const Q = 'date=2026-12-21&depot=DIST2K'
const kontrol = async () => Object.fromEntries((await iste('/api/netsis/kontrol', GUN)).veri.pozisyonlar.map((p: any) => [p.kod, p]))
const hesap = { sourceFileDate: '2026-12-21', depotCode: 'DIST2K', positionCode: 'D2KDR01' }

beforeAll(async () => {
  s = await sunucuAc(3187)
  for (const [ad, rol] of [['yonetici', 'ADMIN'], ['muhasebe', 'PLAN_MUHASEBE'], ['sef', 'SHEF']]) {
    const kimlik = { userName: ad, password: 'deneme-1234' }
    await fetch(`${s.adres}/api/users`, { method: 'POST', headers: { ...json, 'x-admin-secret': s.adminSecret }, body: JSON.stringify({ ...kimlik, roleCode: rol }) })
    token[ad] = ((await (await fetch(`${s.adres}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify(kimlik) })).json()) as { token: string }).token
  }
  await yukle(dosya(
    [fatura('F1'), fatura('F2', { odeme: [['HAVALE', 100]] }), fatura('F3', { pozisyon: 'D2KDR02', cari: 'YENI1' }), fatura('F4', { pozisyon: 'D2KDR03', odeme: [], tur: 'VADELISATIS' })],
    [tahsilat('T1'), tahsilat('T2', { bicim: 'VADETAHHAV' }), tahsilat('T3', { pozisyon: 'D2KDR03', cari: 'YOK' })],
  ))
})
afterAll(() => s?.kapat())

it('yetki: şef göremez, ayarı yalnızca yönetici değiştirir, kapalı şirket seçilemez', async () => {
  expect((await iste(`/api/netsis/durum?${Q}`, undefined, 'sef')).durum).toBe(403)
  const ayar = { ...VARSAYILAN_AYAR, sirket: s.netsis.ad }
  expect((await iste('/api/netsis/ayar', { ayar }, 'muhasebe', 'PUT')).durum).toBe(403)
  expect((await iste('/api/netsis/veritabani?ad=x')).durum).toBe(403)
  // LocalDB, olmayan veritabanında bazen 4060 hatasını göndermeden bağlantıyı kapatır; yalnızca o durumda yeniden sorulur.
  const olmayan = () => iste('/api/netsis/ayar', { ayar: { ...ayar, sirket: 'YOK_BOYLE' } }, 'yonetici', 'PUT')
  let r = await olmayan()
  for (let i = 0; i < 5 && String(r.metin).includes('Named Pipes'); i++) r = await olmayan()
  expect(r).toMatchObject({ durum: 400, metin: expect.stringContaining('YOK_BOYLE veritabanı') })
  // Var olan ama Netsis'e ait olmayan veritabanı
  expect(await iste('/api/netsis/ayar', { ayar: { ...ayar, sirket: s.db.ad } }, 'yonetici', 'PUT')).toMatchObject({ durum: 400, metin: expect.stringContaining('Netsis tabloları yok') })
  // Varsayılan TEST2026 bu sunucuda yok
  expect(await iste('/api/netsis/kontrol', GUN)).toMatchObject({ durum: 502, metin: expect.stringContaining('TEST2026 veritabanı') })
  expect((await iste('/api/netsis/ayar', { ayar }, 'yonetici', 'PUT')).durum).toBe(200)
  expect((await iste(`/api/netsis/tanimlar?sirket=${s.netsis.ad}`, undefined, 'yonetici')).veri.kasalar[0]).toMatchObject({ kod: 'GAZ01', ad: 'GAZİEMİR KASA' })
})

it('elle yazılan veritabanı denenir; gerçek adıyla kaydedilir', async () => {
  const v = (await iste(`/api/netsis/veritabani?ad=${s.netsis.ad.toLowerCase()}`, undefined, 'yonetici')).veri
  expect(v).toMatchObject({ ad: s.netsis.ad, kasaSayisi: 1, yazmaAcik: true, eksikYetki: [] })
  expect((await iste('/api/netsis/veritabanlari', undefined, 'yonetici')).veri.adlar).toContain(s.netsis.ad)
  expect(await iste('/api/netsis/veritabani?ad=a%3Bb', undefined, 'yonetici')).toMatchObject({ durum: 400 })
  const ayar = { ...VARSAYILAN_AYAR, sirket: s.netsis.ad.toLowerCase() }
  expect((await iste('/api/netsis/ayar', { ayar }, 'yonetici', 'PUT')).veri.ayar.sirket).toBe(s.netsis.ad)
})

it('cari ve bakiye veritabanı ayrı seçilir, boşsa kurulumdaki kullanılır', async () => {
  const kaydet = (cariVeritabani: string) => iste('/api/netsis/ayar', { ayar: { ...VARSAYILAN_AYAR, sirket: s.netsis.ad, cariVeritabani } }, 'yonetici', 'PUT')
  const ara = async () => (await iste('/api/cari-ara?q=AHMET', undefined, 'yonetici')).veri?.cariler?.length
  expect(await ara()).toBe(1)
  expect(await kaydet(s.db.ad)).toMatchObject({ durum: 400, metin: expect.stringContaining(s.db.ad) })
  // Aynı sunucuda, içinde bu cari olmayan ikinci bir Netsis veritabanı
  const ikinci = await yerelDb('TEST_HesapNetsis')
  try {
    await ikinci.pool.request().batch(fs.readFileSync(path.resolve('../aktarim/tests/netsis-sema.sql'), 'utf8'))
    expect((await kaydet(ikinci.ad)).durum).toBe(200)
    expect(await ara()).toBe(0)
    expect((await iste('/api/netsis/ayar', undefined, 'yonetici')).veri).toMatchObject({ ayar: { cariVeritabani: ikinci.ad }, cariVarsayilan: s.netsis.ad })
    expect((await kaydet('')).durum).toBe(200)
    expect(await ara()).toBe(1)
  } finally {
    await ikinci.kapat()
  }
})

it('pozisyonları Netsis kartlarına göre kontrol eder, Netsis’e bir şey yazmaz', async () => {
  const say = async () => (await s.netsis.pool.request().query('SELECT (SELECT COUNT(*) FROM TBLFATUIRS) + (SELECT COUNT(*) FROM TBLKASA) + (SELECT COUNT(*) FROM TBLCAHAR) + (SELECT COUNT(*) FROM TBLCASABIT) AS n')).recordset[0].n
  const once = await say()
  const p = await kontrol()
  expect(p.D2KDR01.kontrol).toMatchObject({ guncel: true, kasayaYazilacak: 150, durumlar: { Hazir: 3, Haric: 1 } })
  expect(p.D2KDR03.kontrol.durumlar).toEqual({ Hazir: 1, Hata: 1 })
  // Ekrandaki döküm: tür ve duruma göre adet, tutar, kasa
  expect(p.D2KDR01.kontrol.turler).toEqual({
    fatura: { Hazir: { adet: 2, tutar: 200, kasa: 100 } },
    tahsilat: { Hazir: { adet: 1, tutar: 50, kasa: 50 }, Haric: { adet: 1, tutar: 50, kasa: 0 } },
  })
  const gun = (await iste(`/api/netsis/gun-belgeleri?${Q}`)).veri
  expect(gun.satirlar).toHaveLength(7)
  expect(gun.satirlar.filter((x: any) => x.pozisyon === 'D2KDR03').map((x: any) => x.durum).sort()).toEqual(['Hata', 'Hazir'])
  expect((await iste(`/api/netsis/gun-belgeleri?${Q}`, undefined, 'sef')).durum).toBe(403)
  const satir = (await iste(`/api/netsis/satirlar?${Q}&position=D2KDR02`)).veri.satirlar[0]
  expect(satir).toMatchObject({ cariAd: 'ŞİRİN BÜFE YENI1', durum: 'Hazir', mesaj: 'Yeni cari açılacak', odemeTipi: 'Nakit' })
  expect(await say()).toBe(once)
})

it('ödeme tipi değişince eski sonuç geçersiz olur, yeni kontrol yeni tipe göre çıkar', async () => {
  await iste('/api/allocations/invoice', { invoiceCode: 'F2', allocations: [{ type: 'NAKIT', amount: 100 }] }, 'yonetici')
  const d = (await iste(`/api/netsis/durum?${Q}`)).veri.pozisyonlar
  expect(d.map((x: any) => x.kontrol.guncel)).toEqual([false, true, true])
  expect((await kontrol()).D2KDR01.kontrol.kasayaYazilacak).toBe(250)
  const f2 = (await iste(`/api/netsis/satirlar?${Q}&position=D2KDR01`)).veri.satirlar.find((x: any) => x.degisiklik)
  expect(f2).toMatchObject({ islem: 'Kapalı (nakit)', kasa: 100, degisiklik: 'Ödeme tipi: Havale → Nakit' })
})

it('kapanan hesap arka planda kontrol edilir; düzeltmeler kasaya doğru yönde girer', async () => {
  const ek = [
    { id: 'a', type: 'GELMEYEN_HAVALE_NAKIT', amount: 40, cariKod: 'D2K0001', cariAd: 'ŞİRİN BÜFE' },
    { id: 'b', type: 'ACIK', amount: 10, cariKod: 'P002', cariAd: 'AYŞE DEMİR' },
  ]
  await iste('/api/mutabakat', { ...hesap, mode: 'NAKIT', torbaTutari: 290, enteredAmount: 280, adjustments: ek, cashJson: { banknoteCounts: {} } }, 'yonetici')
  expect((await iste('/api/mutabakat/complete', hesap, 'yonetici')).durum).toBe(200)
  let p: any
  for (let i = 0; i < 60 && !p?.kontrol?.guncel; i++) {
    await new Promise((r) => setTimeout(r, 200))
    p = (await iste(`/api/netsis/durum?${Q}`)).veri.pozisyonlar[0]
  }
  expect(p).toMatchObject({ hesap: 'COMPLETED', torba: 290, kontrol: { guncel: true, kasayaYazilacak: 290, kasaNet: 280, torbaTutuyor: true, sorunlar: [] } })
})

it('arka plan kontrolü yapılamazsa nedeni ekrana gelir, düzelince silinir', async () => {
  const ayarla = (odemeKodlari: object) => iste('/api/netsis/ayar', { ayar: { ...VARSAYILAN_AYAR, sirket: s.netsis.ad, odemeKodlari } }, 'yonetici', 'PUT')
  const bekle = async (oldu: (d: any) => boolean) => {
    for (let i = 0; i < 60; i++) {
      const d = (await iste(`/api/netsis/durum?${Q}`)).veri
      if (oldu(d)) return d
      await new Promise((r) => setTimeout(r, 200))
    }
    throw new Error('beklenen durum gelmedi')
  }
  const iki = { ...hesap, positionCode: 'D2KDR02' }
  expect((await ayarla({ Nakit: 'YOKKOD' })).durum).toBe(200)
  await iste('/api/mutabakat', { ...iki, mode: 'NAKIT', torbaTutari: 100, enteredAmount: 100, adjustments: [], cashJson: { banknoteCounts: {} } }, 'yonetici')
  expect((await iste('/api/mutabakat/complete', iki, 'yonetici')).durum).toBe(200)
  const d = await bekle((x) => !!x.kontrolDurumu.hata)
  expect(d.kontrolDurumu).toEqual({ suruyor: false, hata: expect.stringContaining('YOKKOD') })
  // Başka günün hatası bu güne karışmaz
  expect((await iste('/api/netsis/durum?date=2026-12-22&depot=DIST2K')).veri.kontrolDurumu).toEqual({ suruyor: false, hata: null })
  expect((await ayarla({})).durum).toBe(200)
  expect((await iste('/api/netsis/kontrol', GUN)).veri.kontrolDurumu).toEqual({ suruyor: false, hata: null })
})

it('eksik ayar anlaşılır hatayla reddedilir', () => {
  expect(() => ayarDenetle({ sirket: 'TEST2026', depolar: { DIST2K: { sube: 'x', kasa: '' } } })).toThrow('DIST2K: şube ve kasa kodu zorunlu')
  // Her şubenin kasası ayrıdır
  const { DIST2F, DIST2K } = VARSAYILAN_AYAR.depolar
  expect(() => ayarDenetle({ ...VARSAYILAN_AYAR, depolar: { DIST2F, DIST2K: { ...DIST2K, kasa: ' man01 ' } } })).toThrow('man01 kasası hem DIST2F hem DIST2K için seçilmiş')
  expect(ayarDenetle({ ...VARSAYILAN_AYAR, odemeKodlari: { Nakit: ' NKT ', Havale: '' } })).toMatchObject({ odemeKodlari: { Nakit: 'NKT' }, depolar: { DIST2K: { sube: 4, kasaSubesi: 0 } } })
})
