import { afterAll, beforeAll, expect, it } from 'vitest'
import { adGeciyor } from '../src/temsilci.js'
import { ornekBanka } from './ornekBanka.mjs'
import { dosya, fatura, tahsilat } from './ornek.js'
import { sunucuAc } from './yerelSunucu.mjs'

let s: Awaited<ReturnType<typeof sunucuAc>>
const token: Record<string, string> = {}
const json = { 'Content-Type': 'application/json' }
const iste = async (yol: string, govde?: unknown, kim = 'temsilci', method = govde ? 'POST' : 'GET') => {
  const r = await fetch(s.adres + yol, { method, headers: { ...json, Authorization: `Bearer ${token[kim]}` }, body: govde ? JSON.stringify(govde) : undefined })
  const metin = await r.text()
  return { durum: r.status, metin, veri: metin.startsWith('{') ? JSON.parse(metin) : undefined }
}
const giris = async (userName: string) => {
  token[userName] = ((await (await fetch(`${s.adres}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ userName, password: 'deneme-1234' }) })).json()) as { token: string }).token
}
const Q = 'date=2026-12-21&depot=DIST2K'
const KENDI = { sourceFileDate: '2026-12-21', depotCode: 'DIST2K', positionCode: 'D2KDR01' }
const BASKA = { ...KENDI, positionCode: 'D2KDR02' }
const kayit = (hesap: object, torba = 150) => ({ ...hesap, mode: 'NAKIT', torbaTutari: torba, enteredAmount: torba, adjustments: [], dekontlar: [], cashJson: { banknoteCounts: {} } })

beforeAll(async () => {
  s = await sunucuAc(3217, await ornekBanka())
  await fetch(`${s.adres}/api/users`, { method: 'POST', headers: { ...json, 'x-admin-secret': s.adminSecret }, body: JSON.stringify({ userName: 'yonetici', password: 'deneme-1234', roleCode: 'ADMIN' }) })
  await giris('yonetici')
  for (const [userName, roleCode] of [['muhasebe', 'PLAN_MUHASEBE'], ['sef', 'SHEF']]) {
    await iste('/api/users', { userName, password: 'deneme-1234', roleCode }, 'yonetici')
    await giris(userName)
  }
  const f = new FormData()
  const ad = '20261221_DIST2K_SALES.json'
  f.append('files', new Blob([new Uint8Array(dosya([fatura('F1'), fatura('F2', { odeme: [['HAVALE', 100]] }), fatura('F3', { pozisyon: 'D2KDR02', cari: 'YABANCI' })], [tahsilat('T1')]))]), ad)
  f.append('depotMap', JSON.stringify({ [ad]: 'DIST2K' }))
  const r = (await (await fetch(`${s.adres}/api/import`, { method: 'POST', headers: { Authorization: `Bearer ${token.yonetici}` }, body: f })).json()) as { statusUrl: string }
  for (;;) {
    const { veri } = await iste(r.statusUrl, undefined, 'yonetici')
    if (['completed', 'failed'].includes((veri.job ?? veri).status)) break
    await new Promise((x) => setTimeout(x, 80))
  }
  await iste('/api/position-representatives', { positionCode: 'D2KDR01', representativeName: 'Ayşe Demir', phoneNumber: '1', cariKod: 'P002', cariAd: 'AYŞE DEMİR' }, 'yonetici')
  await iste('/api/position-representatives', { positionCode: 'D2KDR02', representativeName: 'Mehmet Kaya', phoneNumber: '1' }, 'yonetici')
})
afterAll(() => s?.kapat())

it('temsilci kullanıcısı pozisyonla açılır, ekran izinleri istekle genişletilemez', async () => {
  const yeni = { userName: 'temsilci', password: 'deneme-1234', roleCode: 'TEMSILCI', permissions: { canMain: true, canNetsisAktarim: true, canUserAdmin: true } }
  expect(await iste('/api/users', yeni, 'yonetici')).toMatchObject({ durum: 400, metin: 'Temsilci için en az bir pozisyon seçin' })
  expect((await iste('/api/users', { ...yeni, pozisyonlar: ['D2KDR01'] }, 'yonetici')).durum).toBe(200)
  await giris('temsilci')
  const u = (await iste('/api/users', undefined, 'yonetici')).veri.users.find((x: any) => x.userName === 'temsilci')
  expect(u).toMatchObject({ roleCode: 'TEMSILCI', isAdmin: false, pozisyonlar: ['D2KDR01'], permissions: { canMain: true, canMutabakat: true, canNetsisAktarim: false, canUserAdmin: false, canBayiHavaleMatch: false } })
})

it('yalnızca kendi pozisyonunu, gününü ve banka hareketini görür', async () => {
  expect((await iste(`/api/positions?${Q}`)).veri.positions.map((p: any) => p.code)).toEqual(['D2KDR01'])
  expect((await iste(`/api/positions?${Q}`, undefined, 'muhasebe')).veri.positions).toHaveLength(2)
  expect((await iste(`/api/positions/D2KDR01?${Q}`)).veri.invoices).toHaveLength(2)
  expect((await iste('/api/import-files')).veri.files).toHaveLength(1)
  expect((await iste('/api/position-representatives')).veri.mappings.map((m: any) => m.representativeName)).toEqual(['Ayşe Demir'])
  const hareket = (await iste('/api/manim/receipts?date=2026-12-21&allBanks=1&limit=5000')).veri.receipts
  expect(hareket.map((r: any) => r.receiptNo).sort()).toEqual(['GR1001', 'ZR2001'])
  expect((await iste('/api/manim/receipts?date=2026-12-21&bankName=Akbank')).veri.receipts).toEqual([])
  expect((await iste('/api/cari-ara?q=b%C3%BCfe')).veri.cariler.map((c: any) => c.kod).sort()).toEqual(['D2K0001', 'D2K0002'])
  expect((await iste('/api/cari-ara?q=ay%C5%9Fe')).veri.cariler).toEqual([{ kod: 'P002', ad: 'AYŞE DEMİR' }])
})

it('başka pozisyona ve izin verilmeyen her uca kapalıdır', async () => {
  const kapali: Array<[string, unknown?, string?]> = [
    [`/api/positions/D2KDR02?${Q}`], [`/API/Positions/D2KDR02/?${Q}`], [`/api/positions/D2KDR0%32?${Q}`],
    [`/api/mutabakat?${Q}&position=D2KDR02`], [`/api/mutabakat?${Q}&position=D2KDR01&position=D2KDR02`], ['/api/mutabakat', kayit(BASKA)],
    ['/api/mutabakat/onaya-gonder', BASKA], ['/api/mutabakat/geri-cek', BASKA],
    ['/api/mutabakat/complete', KENDI], ['/api/mutabakat/geri-gonder', { ...KENDI, neden: 'deneme neden' }], ['/api/mutabakat/reopen', { ...KENDI, gerekce: 'deneme' }],
    ['/api/allocations/invoice', { invoiceCode: 'F3', allocations: [{ type: 'VADELI', amount: 100 }] }],
    ['/api/users'], ['/api/users', { userName: 'x', password: 'deneme-1234', roleCode: 'ADMIN' }], ['/api/users/temsilci', { roleCode: 'ADMIN' }, 'PUT'],
    ['/api/netsis/durum?' + Q], ['/api/netsis/ayar'], ['/api/netsis/aktar', { date: '2026-12-21' }], [`/api/reports/end-of-day?${Q}`],
    ['/api/mutabakat-archive?' + Q], ['/api/edits'], ['/api/settings/cash-devices'], ['/api/cash-counts/receipts?' + Q], ['/api/baglantilar'],
    ['/api/bayi-live-balances', {}], ['/api/isms-balances', {}], ['/api/cari-balances', {}], ['/api/import', {}], ['/api/admin/veri', { tur: 'gun', tarih: '2026-12-21', depo: 'DIST2K' }, 'DELETE'], ['/api/admin/veri?date=2026-12-21'], ['/api/manim/dekont?bankName=Akbank&date=2026-12-21&amount=75'],
  ]
  const sonuc = await Promise.all(kapali.map(async ([yol, govde, yontem]) => [yol, (await iste(yol, govde, 'temsilci', yontem)).durum]))
  expect(sonuc.filter(([, d]) => d !== 403)).toEqual([])
})

it('hesabını girip onaya gönderir; muhasebe onaylamadan kapanmaz ve aktarılmaz', async () => {
  // Kendi pozisyonunda ödeme tipini değiştirebilir: havale nakde döner, torba 250 olur
  expect((await iste('/api/allocations/invoice', { invoiceCode: 'F2', allocations: [{ type: 'NAKIT', amount: 100 }] })).durum).toBe(200)
  // Muhasebe dışındaki biri, temsilcinin dokunduğu hesabı kendisi kaydetse de kapatamaz
  await iste('/api/mutabakat', kayit(KENDI, 250), 'sef')
  expect(await iste('/api/mutabakat/complete', KENDI, 'sef')).toMatchObject({ durum: 403, metin: expect.stringContaining('Planlama/Muhasebe') })

  expect(await iste('/api/mutabakat/onaya-gonder', KENDI)).toMatchObject({ durum: 200 })
  await iste('/api/mutabakat/geri-cek', KENDI)
  expect((await iste('/api/mutabakat', { ...kayit(KENDI, 250), enteredAmount: 200 })).durum).toBe(200)
  expect(await iste('/api/mutabakat/onaya-gonder', KENDI)).toMatchObject({ durum: 400, metin: expect.stringContaining('Fark') })
  await iste('/api/mutabakat', kayit(KENDI, 250))
  expect((await iste('/api/mutabakat/onaya-gonder', KENDI)).durum).toBe(200)

  const okunan = (await iste(`/api/mutabakat?${Q}&position=D2KDR01`, undefined, 'muhasebe')).veri.record
  expect(okunan).toMatchObject({ status: 'DRAFT', onay: { isteyen: 'temsilci' } })
  expect((await iste(`/api/positions?${Q}`, undefined, 'muhasebe')).veri.positions[0]).toMatchObject({ code: 'D2KDR01', mutabakatStatus: 'DRAFT', onayBekliyor: true })
  // Onaydayken temsilci hiçbir şeyi değiştiremez
  expect((await iste('/api/mutabakat', kayit(KENDI, 250))).durum).toBe(409)
  expect((await iste('/api/allocations/invoice', { invoiceCode: 'F2', allocations: [{ type: 'VADELI', amount: 100 }] })).durum).toBe(409)
  expect((await iste('/api/mutabakat/complete', KENDI, 'sef')).durum).toBe(403)
  expect((await iste('/api/mutabakat/geri-gonder', { ...KENDI, neden: 'yanlış banknot' }, 'sef')).durum).toBe(403)

  expect((await iste('/api/mutabakat/geri-gonder', { ...KENDI, neden: 'yok' }, 'muhasebe')).durum).toBe(400)
  expect((await iste('/api/mutabakat/geri-gonder', { ...KENDI, neden: 'Banknotları yeniden sayın' }, 'muhasebe')).durum).toBe(200)
  expect((await iste(`/api/mutabakat?${Q}&position=D2KDR01`)).veri.record).toMatchObject({ geri: { neden: 'Banknotları yeniden sayın', kim: 'muhasebe' } })
  await iste('/api/mutabakat', kayit(KENDI, 250))
  await iste('/api/mutabakat/onaya-gonder', KENDI)
  expect((await iste('/api/mutabakat/complete', KENDI, 'muhasebe')).veri.record).toMatchObject({ status: 'COMPLETED', completedBy: 'muhasebe', onay: { isteyen: 'temsilci' } })
  expect((await iste('/api/mutabakat/geri-cek', KENDI)).durum).toBe(409)
  expect((await iste('/api/allocations/invoice', { invoiceCode: 'F2', allocations: [{ type: 'VADELI', amount: 100 }] })).durum).toBe(409)
})

it('pozisyonu alınan ya da pasifleştirilen temsilci hemen göremez olur', async () => {
  await iste('/api/users/temsilci', { roleCode: 'TEMSILCI', isActive: true, pozisyonlar: ['D2KDR02'] }, 'yonetici', 'PUT')
  expect((await iste(`/api/positions/D2KDR01?${Q}`)).durum).toBe(403)
  expect((await iste(`/api/positions/D2KDR02?${Q}`)).durum).toBe(200)
  await iste('/api/users/temsilci', { roleCode: 'TEMSILCI', isActive: false, pozisyonlar: ['D2KDR02'] }, 'yonetici', 'PUT')
  expect((await iste(`/api/positions?${Q}`)).durum).toBe(401)
  // Muhasebenin girdiği hesap onay istemez, önceki gibi doğrudan kapanır
  await iste('/api/mutabakat', kayit(BASKA, 100), 'sef')
  expect((await iste('/api/mutabakat/complete', BASKA, 'sef')).durum).toBe(200)
})

it('ad eşleştirme ekrandaki kuralla aynıdır', () => {
  const evet = ['AYŞE DEMİR HESABA YATAN', 'demir, ayse - ATM', 'AYSEDEMIR 21.12', 'ATM YATAN AYŞE DEMİ']
  const hayir = ['AYŞE YILMAZ', 'DEMİR ÇELİK LTD', '', 'FAYŞE DEMİRCİ']
  expect([...evet, ...hayir].map((m) => adGeciyor(m, 'Ayşe Demir'))).toEqual([true, true, true, true, false, false, false, false])
})

it('birden çok pozisyon verilen temsilci hepsini görür, başkasını göremez', async () => {
  const yeni = { userName: 'ikili', password: 'deneme-1234', roleCode: 'TEMSILCI', pozisyonlar: ['D2KDR01', 'D2KDR02', 'D2KDR99'] }
  expect(await iste('/api/users', yeni, 'yonetici')).toMatchObject({ durum: 200 })
  await giris('ikili')
  expect((await iste(`/api/positions?${Q}`, undefined, 'ikili')).veri.positions.map((p: any) => p.code)).toEqual(['D2KDR01', 'D2KDR02'])
  for (const yol of ['/api/import-files', '/api/position-representatives', '/api/cari-ara?q=ay%C5%9Fe', '/api/manim/receipts?date=2026-12-21&allBanks=1&limit=5000'])
    expect((await iste(yol, undefined, 'ikili')).durum, yol).toBe(200)
  expect((await iste('/api/users/ikili', { roleCode: 'TEMSILCI', isActive: true, pozisyonlar: ['D2KDR01', 'D2KDR99'] }, 'yonetici', 'PUT')).durum).toBe(200)
  expect((await iste(`/api/positions/D2KDR02?${Q}`, undefined, 'ikili')).durum).toBe(403)
})
