import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { dosya, fatura } from './ornek.js'
import { sunucuAc } from './yerelSunucu.mjs'
import { gunlukGerekli, type Yedek } from '../src/yedek.js'

// Bütün yedek ve geri dönme işlemleri LocalDB'deki geçici veritabanında yapılır.
let s: Awaited<ReturnType<typeof sunucuAc>>
let klasor = ''
const token: Record<string, string> = {}
const json = { 'Content-Type': 'application/json' }
const iste = async (yol: string, kim = 'yonetici', yontem = 'GET', govde?: object) => {
  const r = await fetch(s.adres + yol, { method: yontem, headers: { ...json, Authorization: `Bearer ${token[kim]}` }, body: govde && JSON.stringify(govde) })
  const metin = await r.text()
  return { durum: r.status, metin, veri: (metin.startsWith('{') ? JSON.parse(metin) : null) as any }
}
const giris = async (userName: string, password = 'deneme-1234') => {
  const r = await fetch(`${s.adres}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ userName, password }) })
  if (r.ok) token[userName] = ((await r.json()) as { token: string }).token
  return r.status
}
const kullanici = (userName: string, roleCode: string) =>
  fetch(`${s.adres}/api/users`, { method: 'POST', headers: { ...json, 'x-admin-secret': s.adminSecret }, body: JSON.stringify({ userName, password: 'deneme-1234', roleCode }) })
const liste = async () => (await iste('/api/admin/yedekler')).veri.yedekler as Yedek[]
const geriDon = (ad: string, onay = 'GERİ DÖN', kim = 'yonetici') => iste('/api/admin/yedekler/geri-don', kim, 'POST', { ad, onay })
/** Uygulamanın gördüğü fatura sayısı; test bağlantısı geri dönerken koptuğu için sunucudan sorulur. */
const gunler = async () => ((await iste('/api/import-files')).veri.files as Array<{ fileDate: string }>).map((x) => x.fileDate).sort()
async function yukle(ad: string) {
  const f = new FormData()
  f.append('files', new Blob([new Uint8Array(dosya([fatura(`F-${ad}`, { tutar: 100 })]))]), ad)
  f.append('depotMap', JSON.stringify({ [ad]: 'DIST2K' }))
  const r = (await (await fetch(`${s.adres}/api/import`, { method: 'POST', headers: { Authorization: `Bearer ${token.yonetici}` }, body: f })).json()) as { statusUrl: string }
  for (;;) {
    const v = (await iste(r.statusUrl)).veri
    const is = v.job ?? v
    if (is.status === 'completed') return
    if (is.status === 'failed') throw new Error(JSON.stringify(is))
    await new Promise((x) => setTimeout(x, 80))
  }
}

beforeAll(async () => {
  klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'dinohesap yedek ı-'))
  s = await sunucuAc(3231, { YEDEK_DIZINI: klasor, ELOGO_OTOMATIK: 'false' })
  await kullanici('yonetici', 'ADMIN')
  await kullanici('sef', 'SHEF')
  await giris('yonetici')
  await giris('sef')
})
afterAll(async () => {
  await s?.kapat()
  if (klasor) fs.rmSync(klasor, { recursive: true, force: true })
})

it('yalnızca Admin görür, alır ve geri döner', async () => {
  for (const [yol, yontem] of [['/api/admin/yedekler', 'GET'], ['/api/admin/yedekler', 'POST'], ['/api/admin/yedekler/etki?ad=x', 'GET'], ['/api/admin/yedekler/geri-don', 'POST']])
    expect((await iste(yol, 'sef', yontem, yontem === 'POST' ? {} : undefined)).durum, yol).toBe(403)
  expect(fs.readdirSync(klasor)).toEqual([])
})

it('yedek alınır, sonra yapılanlar geri dönünce gider; önceki hâl ayrıca saklanır', async () => {
  await yukle('20261221_DIST2K_SALES.json')
  // Yedeğin saati saniyeye yuvarlanır; aynı saniyedeki yükleme yedekten sonra sayılır.
  await new Promise((r) => setTimeout(r, 1100))
  const { durum, veri } = await iste('/api/admin/yedekler', 'yonetici', 'POST', {})
  expect(durum).toBe(200)
  const [y] = await liste()
  expect(y).toMatchObject({ ad: veri.ad, tur: 'ELLE', alan: 'yonetici' })
  expect(y.boyut).toBeGreaterThan(100_000)
  expect(Math.abs(new Date(y.zaman).getTime() - Date.now())).toBeLessThan(120_000)
  expect((await iste(`/api/admin/yedekler/etki?ad=${y.ad}`)).veri).toMatchObject({ dosya: 0, hesap: 0, netsis: 0 })

  await new Promise((r) => setTimeout(r, 1500))
  await yukle('20261222_DIST2K_SALES.json')
  await kullanici('sonradan', 'SHEF')
  expect(await gunler()).toEqual(['2026-12-21', '2026-12-22'])
  expect((await iste(`/api/admin/yedekler/etki?ad=${y.ad}`)).veri).toMatchObject({ dosya: 1 })

  const r = await geriDon(y.ad)
  expect(r.metin).toContain('geri-donus-oncesi')
  expect(await gunler()).toEqual(['2026-12-21'])
  expect(await giris('sonradan')).toBe(401)

  // Güvenlik yedeğinden dönmeden önceki hâle de gelinir
  const guvenlik = (await liste()).find((x) => x.tur === 'GERI_DONUS_ONCESI')!
  expect(guvenlik.ad).toBe(r.veri.guvenlikYedegi)
  expect((await geriDon(guvenlik.ad)).durum).toBe(200)
  expect(await gunler()).toEqual(['2026-12-21', '2026-12-22'])
  expect(await giris('sonradan')).toBe(200)
})

it('eski yedekte olmayan alanlar geri dönünce eklenir', async () => {
  const pool = () => import('./yerelMssql.mjs').then((m) => new (m.default as any).ConnectionPool({ database: s.db.ad }).connect())
  let p = await pool()
  await p.request().query('ALTER TABLE dbo.IptalFaturaElogo DROP COLUMN Bulundu, Yanit, BelgeKodu, BelgeAciklama')
  await p.close()
  // Alan eksikken yedeği doğrudan SQL Server alır: sunucunun her isteği eksiği tamamlar.
  p = await pool()
  const ad = `${s.db.ad}_2020-01-01_000000.bak`
  await p.request().query(`BACKUP DATABASE [${s.db.ad}] TO DISK = N'${path.join(klasor, ad)}' WITH COPY_ONLY, CHECKSUM`)
  await p.close()
  expect((await liste()).find((x) => x.ad === ad)).toMatchObject({ tur: 'DIGER', alan: '' })
  expect((await geriDon(ad)).durum).toBe(200)
  p = await pool()
  expect((await p.request().query("SELECT COL_LENGTH('dbo.IptalFaturaElogo', 'Yanit') AS v")).recordset[0].v).toBe(1)
  await p.close()
})

it('onaysız, listede olmayan ya da bozuk yedekle hiçbir şey değişmez', async () => {
  const once = await gunler()
  const [y] = await liste()
  const sayi = fs.readdirSync(klasor).length
  expect((await geriDon(y.ad, 'geri dön')).durum).toBe(400)
  for (const ad of ['yok.bak', `..\\${y.ad}`, path.join(klasor, y.ad), '']) expect((await geriDon(ad)).durum, ad).toBe(404)
  // Başlığı sağlam, içi bozuk dosya
  const b = fs.readFileSync(path.join(klasor, y.ad))
  b.fill(0x5a, Math.floor(b.length / 2), Math.floor(b.length / 2) + 65536)
  const bozuk = `${s.db.ad}_2021-01-01_000000.bak`
  fs.writeFileSync(path.join(klasor, bozuk), b)
  fs.writeFileSync(path.join(klasor, `${s.db.ad}_2022-01-01_000000.bak`), 'yedek değil')
  expect((await liste()).map((x) => x.ad)).not.toContain(`${s.db.ad}_2022-01-01_000000.bak`)
  const r = await geriDon(bozuk)
  expect([r.durum, r.metin]).toEqual([409, expect.stringContaining('Hiçbir şey değiştirilmedi')])
  expect(fs.readdirSync(klasor).length).toBe(sayi + 2)
  expect(await gunler()).toEqual(once)
})

it('kullanılamayan yedeğe dönülürse önceki hâl geri gelir', async () => {
  const once = await gunler()
  // Açık Admin'i olmayan yedek: dönülseydi kimse giremezdi
  const m = (await import('./yerelMssql.mjs')).default as any
  const p = await new m.ConnectionPool({ database: s.db.ad }).connect()
  const ad = `${s.db.ad}_2023-01-01_000000.bak`
  await p.request().query('UPDATE dbo.Users SET IsActive = 0')
  await p.request().query(`BACKUP DATABASE [${s.db.ad}] TO DISK = N'${path.join(klasor, ad)}' WITH COPY_ONLY, CHECKSUM`)
  await p.request().query('UPDATE dbo.Users SET IsActive = 1')
  await p.close()
  const r = await geriDon(ad)
  expect(r.durum).toBe(500)
  expect(r.metin).toMatch(/Admin kullanıcısı yok.*önceki hâline getirildi/)
  expect(await gunler()).toEqual(once)
  expect(await giris('sef')).toBe(200)
})

it('Netsis aktarımı sürerken geri dönülmez', async () => {
  const m = (await import('./yerelMssql.mjs')).default as any
  const p = await new m.ConnectionPool({ database: s.db.ad }).connect()
  await p.request().query("INSERT dbo.NetsisAktarim (Tur, Sirket, FileDate, DepotCode, PositionCode, Durum, SubeJson, Kullanici) VALUES ('AKTAR', 'TEST', '2026-12-21', 'DIST2K', 'P', 'SURUYOR', '{}', 'd')")
  const sayi = fs.readdirSync(klasor).length
  const r = await geriDon((await liste())[0].ad)
  expect([r.durum, r.metin]).toEqual([409, expect.stringContaining('aktarımı sürüyor')])
  expect(fs.readdirSync(klasor).length).toBe(sayi)
  await p.request().query('DELETE dbo.NetsisAktarim')
  await p.close()
  // Bakım durumu kalkmış olmalı
  expect((await iste('/api/import-files')).durum).toBe(200)
})

it('günlük yedek yalnızca son yedek eskiyince gerekir', () => {
  const simdi = '2026-12-31T09:00:00'
  expect(gunlukGerekli([], simdi)).toBe(true)
  expect(gunlukGerekli(['2026-12-30T12:59:00', '2026-12-20T09:00:00'], simdi)).toBe(true)
  expect(gunlukGerekli(['2026-12-20T09:00:00', '2026-12-30T13:30:00'], simdi)).toBe(false)
  // Saati ileri görünen yedek yedeklemeyi durdurmasın
  expect(gunlukGerekli(['2027-05-01T00:00:00'], simdi)).toBe(true)
  expect(gunlukGerekli(['2027-05-01T00:00:00', '2026-12-31T08:00:00'], simdi)).toBe(false)
})

it('uygulama açılınca günün yedeği kendiliğinden alınır; alınamazsa Admin nedenini görür', async () => {
  const yer = fs.mkdtempSync(path.join(os.tmpdir(), 'dinohesap-gunluk-'))
  const ac = async (port: number, dizin: string) => {
    const x = await sunucuAc(port, { YEDEK_DIZINI: dizin, ELOGO_OTOMATIK: 'false', OTOMATIK_YEDEK: 'true', OTOMATIK_YEDEK_ILK_MS: '300' })
    await fetch(`${x.adres}/api/users`, { method: 'POST', headers: { ...json, 'x-admin-secret': x.adminSecret }, body: JSON.stringify({ userName: 'a', password: 'deneme-1234', roleCode: 'ADMIN' }) })
    const { token: t } = (await (await fetch(`${x.adres}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ userName: 'a', password: 'deneme-1234' }) })).json()) as { token: string }
    const oku = async () => (await (await fetch(`${x.adres}/api/admin/yedekler`, { headers: { Authorization: `Bearer ${t}` } })).json()) as { yedekler?: Yedek[]; otomatik?: { acik: boolean; hata: string } }
    return { x, oku }
  }
  const bekle = async <T>(is: () => Promise<T | false | undefined>) => {
    for (let i = 0; i < 100; i++) {
      const v = await is()
      if (v) return v
      await new Promise((r) => setTimeout(r, 150))
    }
    throw new Error('beklenen olmadı')
  }
  const [iyi, kotu] = await Promise.all([ac(3241, yer), ac(3251, path.join(yer, 'olmayan'))])
  try {
    const v = await bekle(async () => { const r = await iyi.oku(); return r.yedekler?.length ? r : false })
    expect(v.yedekler).toEqual([expect.objectContaining({ tur: 'OTOMATIK', ad: expect.stringMatching(/_otomatik\.bak$/) })])
    expect(v.otomatik).toEqual({ acik: true, hata: '' })
    await bekle(async () => kotu.x.cikti().includes('Yedek alınamadı'))
    const h = await bekle(async () => { const r = await kotu.oku(); return r.otomatik?.hata ? r : false })
    expect(h.otomatik!.hata).toContain('yazabildiğini')
  } finally {
    await Promise.all([iyi.x.kapat(), kotu.x.kapat()])
    fs.rmSync(yer, { recursive: true, force: true })
  }
})

it('veritabanı sağlığı girişsiz okunur; ayrıntı vermez', async () => {
  const r = await fetch(`${s.adres}/api/health/veritabani`)
  expect([r.status, await r.json()]).toEqual([200, { ok: true }])
})
