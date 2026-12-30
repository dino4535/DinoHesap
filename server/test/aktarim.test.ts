import fs from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { VARSAYILAN_AYAR } from '../src/netsis.js'
import { dosya, fatura, tahsilat } from './ornek.js'
import { SIL } from './yerelDb.mjs'
import { sunucuAc } from './yerelSunucu.mjs'

let s: Awaited<ReturnType<typeof sunucuAc>>
const token: Record<string, string> = {}
const json = { 'Content-Type': 'application/json' }
const iste = async (yol: string, govde?: unknown, kim = 'muhasebe', method = govde ? 'POST' : 'GET') => {
  const r = await fetch(s.adres + yol, { method, headers: { ...json, Authorization: `Bearer ${token[kim]}` }, body: govde ? JSON.stringify(govde) : undefined })
  const metin = await r.text()
  return { durum: r.status, metin, veri: metin.startsWith('{') ? JSON.parse(metin) : undefined }
}
const ad = (gun: number) => `202612${gun}_DIST2K_SALES.json`
const yukle = async (gun: number, b: Buffer) => {
  const f = new FormData()
  f.append('files', new Blob([new Uint8Array(b)]), ad(gun))
  f.append('depotMap', JSON.stringify({ [ad(gun)]: 'DIST2K' }))
  const r = (await (await fetch(`${s.adres}/api/import`, { method: 'POST', headers: { Authorization: `Bearer ${token.yonetici}` }, body: f })).json()) as { statusUrl: string }
  for (;;) {
    const { veri } = await iste(r.statusUrl, undefined, 'yonetici')
    if (['completed', 'failed'].includes((veri.job ?? veri).status)) return (veri.job ?? veri).files[0]
    await new Promise((x) => setTimeout(x, 60))
  }
}
const kapat = async (gun: number, poz: string, torba: number, ek: unknown[] = [], sayilan = torba) => {
  const h = { sourceFileDate: `2026-12-${gun}`, depotCode: 'DIST2K', positionCode: poz }
  await iste('/api/mutabakat', { ...h, mode: 'NAKIT', torbaTutari: torba, enteredAmount: sayilan, adjustments: ek, cashJson: { banknoteCounts: {} } }, 'yonetici')
  const r = await iste('/api/mutabakat/complete', h, 'yonetici')
  expect(r.durum, r.metin).toBe(200)
}
const poz = async (gun: number, kod: string) => (await iste(`/api/netsis/durum?date=2026-12-${gun}&depot=DIST2K`)).veri.pozisyonlar.find((p: any) => p.kod === kod)
/** İş bitip arkasından gelen kontrol de tamamlanana kadar bekler. */
const bitsin = async (gun: number, kod: string) => {
  for (let i = 0; i < 200; i++) {
    const p = await poz(gun, kod)
    if (p.aktarim && !['SIRADA', 'SURUYOR'].includes(p.aktarim.durum)) return p
    await new Promise((r) => setTimeout(r, 80))
  }
  throw new Error('aktarım bitmedi')
}
const aktar = (gun: number, positions: string[], ek: object = {}, kim = 'muhasebe') => iste('/api/netsis/aktar', { date: `2026-12-${gun}`, depot: 'DIST2K', company: s.netsis.ad, positions, ...ek }, kim)
const netsis = async (sql: string) => Number(Object.values((await s.netsis.pool.request().query(sql)).recordset[0])[0])
const ayarla = (x: object = {}) => iste('/api/netsis/ayar', { ayar: { ...VARSAYILAN_AYAR, sirket: s.netsis.ad, ...x } }, 'yonetici', 'PUT')
const acik = { id: 'a', type: 'ACIK', amount: 10, cariKod: 'P002', cariAd: 'AYŞE DEMİR' }

beforeAll(async () => {
  s = await sunucuAc(3177)
  for (const [kim, rol] of [['yonetici', 'ADMIN'], ['muhasebe', 'PLAN_MUHASEBE'], ['sef', 'SHEF']]) {
    const kimlik = { userName: kim, password: 'deneme-1234' }
    await fetch(`${s.adres}/api/users`, { method: 'POST', headers: { ...json, 'x-admin-secret': s.adminSecret }, body: JSON.stringify({ ...kimlik, roleCode: rol }) })
    token[kim] = ((await (await fetch(`${s.adres}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify(kimlik) })).json()) as { token: string }).token
  }
  expect((await ayarla()).durum).toBe(200)
})
afterAll(() => s?.kapat())

it('kapanan pozisyon aktarılır, kilitlenir, yeniden aktarınca çoğalmaz, geri alınınca açılır', async () => {
  await yukle(21, dosya([fatura('A1'), fatura('A2', { odeme: [['HAVALE', 100]] }), fatura('A3', { pozisyon: 'D2KDR02' })], [tahsilat('T1')]))
  expect((await aktar(21, ['D2KDR02'], {}, 'sef')).durum).toBe(403)
  expect((await aktar(21, ['D2KDR02'])).veri.baslamayan).toEqual([{ kod: 'D2KDR02', neden: 'Hesabı kapanmadı' }])
  await kapat(21, 'D2KDR01', 150, [acik], 140)
  const [ilk, ikinci] = await Promise.all([aktar(21, ['D2KDR01']), aktar(21, ['D2KDR01'])])
  expect([...ilk.veri.baslamayan, ...ikinci.veri.baslamayan].map((x: any) => x.neden)).toEqual(['Aktarımı zaten sürüyor'])
  const p = await bitsin(21, 'D2KDR01')
  expect(p.aktarim).toMatchObject({ durum: 'TAMAM', yazilan: 4, toplam: 4, islenen: 4, kullanici: 'muhasebe' })
  expect(await netsis("SELECT SUM(CASE IO WHEN 'G' THEN TUTAR ELSE -TUTAR END) FROM TBLKASA")).toBe(140)

  // Kasa karşılaştırması gerçek servisle: 140 sayıldı, Netsis'e 150 girip 10 temsilci açığı çıktı
  const kasa = (await iste('/api/nakit/kasa?bas=2026-12-20&bit=2026-12-22&depot=DIST2K')).veri
  expect(kasa).toMatchObject({ kasa: 'GAZ01', sirket: s.netsis.ad, netsis: { durum: 'tamam', digerHareket: 0, devirTarihi: null, devirTutari: 0 } })
  expect(kasa.gunler.map((g: any) => [g.tarih, g.nakit, g.depodaki, g.aktarilmayan, g.netsisGiris, g.netsisCikis, g.netsisBakiye, g.fark])).toEqual([
    ['2026-12-20', 0, 0, 0, 0, 0, 0, 0], ['2026-12-21', 140, 140, 0, 150, 10, 140, 0], ['2026-12-22', 0, 140, 0, 0, 0, 140, 0],
  ])

  // Kilit: hesap açılamaz, gün ve dosya silinemez
  const h = { sourceFileDate: '2026-12-21', depotCode: 'DIST2K', positionCode: 'D2KDR01', gerekce: 'deneme açma' }
  expect(await iste('/api/mutabakat/reopen', h, 'yonetici')).toMatchObject({ durum: 409, metin: expect.stringContaining('geri alın') })
  const sil = (govde: object) => iste('/api/admin/veri', govde, 'yonetici', SIL)
  const g = { tarih: '2026-12-21', depo: 'DIST2K' }
  for (const x of [{ ...g, tur: 'gun' }, { ...g, tur: 'gun', butunDepolar: true }, { tur: 'dosya', dosya: ad(21) }, { ...g, tur: 'pozisyon', pozisyonlar: ['D2KDR01'] }, { ...g, tur: 'pozisyon', pozisyonlar: ['D2KDR02', 'D2KDR01'] }])
    expect((await sil(x)).durum, JSON.stringify(x)).toBe(409)
  expect((await iste('/api/admin/veri?date=2026-12-21', undefined, 'yonetici')).veri.pozisyonlar.map((x: any) => [x.kod, x.hesap, x.aktarilmis])).toEqual([['D2KDR01', 'kapali', true], ['D2KDR02', 'yok', false]])
  expect((await poz(21, 'D2KDR01')).faturaSayisi).toBe(2)

  // Yeniden aktarma yeni kayıt açmaz, belgeler bizim sayılmaya devam eder
  await aktar(21, ['D2KDR01'])
  expect((await bitsin(21, 'D2KDR01')).aktarim).toMatchObject({ durum: 'TAMAM', yazilan: 4, kayitli: 0 })
  expect(await netsis('SELECT COUNT(*) FROM TBLFATUIRS')).toBe(2)

  const geri = { date: '2026-12-21', depot: 'DIST2K', positions: ['D2KDR01'], reason: 'Yanlış cari', company: s.netsis.ad }
  expect((await iste('/api/netsis/gerial', geri)).durum).toBe(403)
  expect((await iste('/api/netsis/gerial', { ...geri, reason: 'x' }, 'yonetici')).durum).toBe(400)
  expect((await iste('/api/netsis/gerial', geri, 'yonetici')).durum).toBe(200)
  expect((await bitsin(21, 'D2KDR01')).aktarim).toMatchObject({ tur: 'GERIAL', durum: 'GERIALINDI', yazilan: 0 })
  expect(await netsis('SELECT (SELECT COUNT(*) FROM TBLFATUIRS) + (SELECT COUNT(*) FROM TBLKASA) + (SELECT COUNT(*) FROM TBLCAHAR) + (SELECT COUNT(*) FROM TBLMUHFIS)')).toBe(0)
  expect(fs.readdirSync(s.yedek, { recursive: true }).filter((x) => String(x).endsWith('.xml.gz'))).toHaveLength(4)
  expect((await iste('/api/mutabakat/reopen', h, 'yonetici')).durum).toBe(200)
})

it('cevabı kaybolan belge ikinci kez yazılmaz ve bizim yazdığımız olarak tanınır; başkasının belgesi geri alınmaz', async () => {
  await yukle(22, dosya([fatura('B1'), fatura('B2')]))
  await kapat(22, 'D2KDR01', 200)
  await aktar(22, ['D2KDR01'])
  await bitsin(22, 'D2KDR01')
  // B1'in cevabı kaybolmuş, B2 ise başka programla yazılmış olsun
  const b = (await s.db.pool.request().query("SELECT BelgeNo FROM dbo.NetsisAktarimBelge WHERE FileDate='2026-12-22' ORDER BY BelgeNo")).recordset
  await s.db.pool.request().query(`UPDATE dbo.NetsisAktarimBelge SET Durum='YAZILIYOR' WHERE BelgeNo='${b[0].BelgeNo}'; UPDATE dbo.NetsisAktarimBelge SET Durum='HATA' WHERE BelgeNo='${b[1].BelgeNo}'`)
  await s.netsis.pool.request().query(`UPDATE TBLFATUIRS SET EXTERNALAPPID='BASKA' WHERE FATIRS_NO='${b[1].BelgeNo}'`)
  await aktar(22, ['D2KDR01'])
  expect((await bitsin(22, 'D2KDR01')).aktarim).toMatchObject({ durum: 'TAMAM', yazilan: 1, kayitli: 1 })
  const once = await netsis("SELECT COUNT(*) FROM TBLFATUIRS")
  await iste('/api/netsis/gerial', { date: '2026-12-22', depot: 'DIST2K', positions: ['D2KDR01'], reason: 'deneme geri', company: s.netsis.ad }, 'yonetici')
  await bitsin(22, 'D2KDR01')
  expect(await netsis("SELECT COUNT(*) FROM TBLFATUIRS")).toBe(once - 1)
})

it('geri alma yalnızca seçilen şirkette çalışır; öteki şirketin belgeleri ayrıca görünür', async () => {
  await yukle(26, dosya([fatura('M1')]))
  await kapat(26, 'D2KDR01', 100)
  await aktar(26, ['D2KDR01'])
  await bitsin(26, 'D2KDR01')
  // Aynı pozisyon daha önce canlı şirkete de yazılmış olsun
  await s.db.pool.request().query(`INSERT dbo.NetsisAktarim (Tur, Sirket, FileDate, DepotCode, PositionCode, Durum, SubeJson, Kullanici) SELECT 'AKTAR', 'DINO2026', FileDate, DepotCode, PositionCode, 'TAMAM', SubeJson, 'x' FROM dbo.NetsisAktarim WHERE FileDate='2026-12-26';
INSERT dbo.NetsisAktarimBelge (Sirket, FileDate, DepotCode, PositionCode, Tur, BelgeNo, CariKod, Tutar, Kasa, Durum, AktarimId) SELECT 'DINO2026', FileDate, DepotCode, PositionCode, Tur, BelgeNo, CariKod, Tutar, Kasa, Durum, (SELECT MAX(Id) FROM dbo.NetsisAktarim) FROM dbo.NetsisAktarimBelge WHERE FileDate='2026-12-26'`)
  const geri = { date: '2026-12-26', depot: 'DIST2K', positions: ['D2KDR01'], reason: 'deneme geri' }
  expect((await iste('/api/netsis/gerial', geri, 'yonetici')).durum).toBe(400)
  expect(await iste('/api/netsis/gerial', { ...geri, company: 'DINO2026' }, 'yonetici')).toMatchObject({ durum: 400, metin: expect.stringContaining('DINO2026 yazın') })
  expect((await poz(26, 'D2KDR01')).digerSirketler).toEqual([{ sirket: 'DINO2026', canli: true, sayi: 1, suruyor: false }])
  expect((await iste('/api/netsis/gerial', { ...geri, company: s.netsis.ad }, 'yonetici')).durum).toBe(200)
  expect((await bitsin(26, 'D2KDR01')).aktarim).toMatchObject({ durum: 'GERIALINDI' })
  const kalan = (await s.db.pool.request().query("SELECT (SELECT COUNT(*) FROM dbo.NetsisAktarim WHERE Sirket='DINO2026' AND Tur='GERIAL') AS geri, (SELECT COUNT(*) FROM dbo.NetsisAktarimBelge WHERE Sirket='DINO2026' AND Durum='YAZILDI') AS belge")).recordset[0]
  expect(kalan).toEqual({ geri: 0, belge: 1 })
})

it('kuyrukta sahibi kalmayan iş kendiliğinden yarıda kaldı olur; yarıda kalan pozisyon kilitlidir', async () => {
  await yukle(27, dosya([fatura('N1')]))
  await kapat(27, 'D2KDR01', 100)
  await s.db.pool.request().query("INSERT dbo.NetsisAktarim (Tur, Sirket, FileDate, DepotCode, PositionCode, Durum, SubeJson, Kullanici, Baslangic) VALUES ('AKTAR', '" + s.netsis.ad + "', '2026-12-27', 'DIST2K', 'D2KDR01', 'SURUYOR', '{}', 'x', DATEADD(MINUTE, -5, SYSUTCDATETIME()))")
  expect((await poz(27, 'D2KDR01')).aktarim.durum).toBe('YARIDA')
  const ac = { sourceFileDate: '2026-12-27', depotCode: 'DIST2K', positionCode: 'D2KDR01', gerekce: 'deneme açma' }
  expect((await iste('/api/mutabakat/reopen', ac, 'yonetici')).durum).toBe(409)
  await aktar(27, ['D2KDR01'])
  expect((await bitsin(27, 'D2KDR01')).aktarim).toMatchObject({ durum: 'TAMAM', yazilan: 1 })
})

it('sunucunun haberi olmadan yazılmış belge yeniden denemede bizim sayılır', async () => {
  await yukle(28, dosya([fatura('O1')], [tahsilat('T8')]))
  await kapat(28, 'D2KDR01', 150)
  await aktar(28, ['D2KDR01'])
  await bitsin(28, 'D2KDR01')
  const gecmis = (await iste('/api/netsis/gecmis?date=2026-12-28&depot=DIST2K', undefined, 'yonetici')).veri.isler
  expect(gecmis).toEqual([expect.objectContaining({ tur: 'AKTAR', pozisyon: 'D2KDR01', durum: 'TAMAM', toplam: 2, kullanici: expect.any(String) })])
  const belgeler = (await iste('/api/netsis/gun-belgeleri?date=2026-12-28&depot=DIST2K', undefined, 'yonetici')).veri.belgeler
  expect(belgeler.map((b: any) => [b.pozisyon, b.durum])).toEqual([['D2KDR01', 'YAZILDI'], ['D2KDR01', 'YAZILDI']])
  await s.db.pool.request().query("UPDATE dbo.NetsisAktarimBelge SET Durum='HATA' WHERE FileDate='2026-12-28'")
  await aktar(28, ['D2KDR01'])
  expect((await bitsin(28, 'D2KDR01')).aktarim).toMatchObject({ durum: 'TAMAM', yazilan: 2, kayitli: 0 })
})

it('uyarılı ve hatalı belge diğerlerini durdurmaz; uyarılı yalnızca istenirse yazılır', async () => {
  const uyarili = { ...fatura('C2', { odeme: [], tur: 'VADELISATIS' }), TAXAMOUNT: 19.5 }
  await yukle(23, dosya([fatura('C1'), uyarili], [tahsilat('T5', { cari: 'YOK' })]))
  await kapat(23, 'D2KDR01', 150)
  await aktar(23, ['D2KDR01'])
  expect((await bitsin(23, 'D2KDR01')).aktarim).toMatchObject({ durum: 'EKSIK', yazilan: 1, atlanan: 1, basarisiz: 1 })
  await aktar(23, ['D2KDR01'], { includeWarnings: true })
  expect((await bitsin(23, 'D2KDR01')).aktarim).toMatchObject({ durum: 'EKSIK', yazilan: 2, atlanan: 0, basarisiz: 1 })
  const { satirlar, belgeler } = (await iste('/api/netsis/satirlar?date=2026-12-23&depot=DIST2K&position=D2KDR01')).veri
  expect(satirlar.length).toBe(3)
  expect(belgeler.find((x: any) => x.belgeNo === 'T5')).toMatchObject({ durum: 'HATA', mesaj: "Cari Netsis'te yok" })
})

it('sunucu kapanınca süren iş yarıda kaldı olur; kalan torba farkında hiç yazılmaz', async () => {
  await yukle(24, dosya([fatura('D1')]))
  await kapat(24, 'D2KDR01', 90)
  const once = await netsis('SELECT COUNT(*) FROM TBLFATUIRS')
  await aktar(24, ['D2KDR01'])
  expect((await bitsin(24, 'D2KDR01')).aktarim).toMatchObject({ durum: 'HATA', mesaj: expect.stringContaining('fark var') })
  expect(await netsis('SELECT COUNT(*) FROM TBLFATUIRS')).toBe(once)
  const { yaridaKalanlariIsaretle } = await import('../src/aktarim.js')
  await s.db.pool.request().query("UPDATE dbo.NetsisAktarim SET Durum='SURUYOR' WHERE FileDate='2026-12-24'")
  await yaridaKalanlariIsaretle(s.db.pool as never)
  expect((await poz(24, 'D2KDR01')).aktarim).toMatchObject({ durum: 'YARIDA', mesaj: 'Sunucu yeniden başladı' })
})

it('otomatik aktarım kapalıyken yazmaz; açıkken yalnızca temiz pozisyonu yazar', async () => {
  await yukle(25, dosya([fatura('E1'), { ...fatura('E2', { pozisyon: 'D2KDR02' }), TAXAMOUNT: 19.5 }, fatura('E3', { pozisyon: 'D2KDR03' })]))
  await kapat(25, 'D2KDR03', 100)
  await iste('/api/netsis/kontrol', { date: '2026-12-25', depot: 'DIST2K' })
  expect((await poz(25, 'D2KDR03')).aktarim).toBeNull()
  await ayarla({ otomatikAktar: true })
  await kapat(25, 'D2KDR01', 100)
  await kapat(25, 'D2KDR02', 100)
  expect((await bitsin(25, 'D2KDR01')).aktarim).toMatchObject({ durum: 'TAMAM', kullanici: 'otomatik (yonetici)' })
  await iste('/api/netsis/kontrol', { date: '2026-12-25', depot: 'DIST2K' })
  expect((await poz(25, 'D2KDR02')).aktarim).toBeNull()
  await ayarla()
})

it('ekrandaki şirket değişmişse aktarmaz; doğrulama raporu iz bırakmaz', async () => {
  expect(await iste('/api/netsis/aktar', { date: '2026-12-25', depot: 'DIST2K', company: 'TEST2026', positions: ['D2KDR03'] })).toMatchObject({ durum: 400, metin: expect.stringContaining('değişmiş') })
  const say = () => netsis('SELECT (SELECT COUNT(*) FROM TBLFATUIRS) + (SELECT COUNT(*) FROM TBLKASA) + (SELECT COUNT(*) FROM TBLMUHFIS)')
  const once = await say()
  const r = await iste('/api/netsis/dogrula', { date: '2026-12-25', depot: 'DIST2K' }, 'yonetici')
  expect(r.durum, r.metin).toBe(200)
  expect(r.veri.rapor.join('\n')).toContain('Kasa çıkışı')
  expect(await say()).toBe(once)
})

it('iskonto kendi hesabına borç yazılır; hesap yoksa iskontolu fatura beklemede kalır; gün topluca geri alınır', async () => {
  const fisSay = "SELECT COUNT(*) FROM TBLMUHFIS"
  const once = await netsis(fisSay)
  await yukle(30, dosya([fatura('K1', { tutar: 90, iskonto: 10 }), fatura('K2', { pozisyon: 'D2KDR02' })]))
  await kapat(30, 'D2KDR01', 90)
  await kapat(30, 'D2KDR02', 100)
  const gunu = { date: '2026-12-30', depot: 'DIST2K' }
  await iste('/api/netsis/kontrol', gunu)
  expect((await poz(30, 'D2KDR01')).kontrol.durumlar).toMatchObject({ Hata: 1 })

  const depolar = { DIST2K: { ...VARSAYILAN_AYAR.depolar.DIST2K, iskontoHesabi: '611-04-01-0001' } }
  expect((await ayarla({ depolar })).durum).toBe(200)
  await iste('/api/netsis/kontrol', gunu)
  expect((await aktar(30, ['D2KDR01', 'D2KDR02'])).veri.baslamayan).toEqual([])
  for (const k of ['D2KDR01', 'D2KDR02']) expect((await bitsin(30, k)).aktarim).toMatchObject({ durum: 'TAMAM', yazilan: 1 })
  expect(await netsis("SELECT SUM(TUTAR) FROM TBLMUHFIS WHERE HES_KOD = '611-04-01-0001' AND BA = '1'")).toBe(10)
  expect(await netsis("SELECT SUM(CASE BA WHEN '1' THEN TUTAR ELSE -TUTAR END) FROM TBLMUHFIS")).toBe(0)

  const geri = { ...gunu, company: s.netsis.ad, reason: 'iskonto hesabı' }
  expect((await iste('/api/netsis/gerial', { ...geri, positions: [] }, 'yonetici')).durum).toBe(400)
  expect(await iste('/api/netsis/gerial', { ...geri, positions: ['D2KDR01', 'D2KDR02'], company: 'DINO2026', confirm: 'DINO2026' }, 'yonetici')).toMatchObject({ durum: 400 })
  const r = await iste('/api/netsis/gerial', { ...geri, positions: ['D2KDR01', 'D2KDR02', 'D2KDR09'] }, 'yonetici')
  expect(r.veri.baslamayan.map((x: any) => x.kod)).toEqual(['D2KDR09'])
  for (const k of ['D2KDR01', 'D2KDR02']) expect((await bitsin(30, k)).aktarim).toMatchObject({ durum: 'GERIALINDI', yazilan: 0 })
  expect(await netsis(fisSay)).toBe(once)
  await ayarla()
})
