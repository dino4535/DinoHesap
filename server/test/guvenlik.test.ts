import fs from 'node:fs'
import net from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { EKRAN_IZINLERI, ekranEngeli, izinleriCoz, type EkranIzinleri } from '../src/ekranIzni.js'
import { sunucuAc } from './yerelSunucu.mjs'

const hepsi = (acik: boolean) => Object.fromEntries(EKRAN_IZINLERI.map((x) => [x, acik])) as EkranIzinleri
const KAPALI = hepsi(false)
const HEPSI = hepsi(true)

/** Kaynak koddaki bütün uçlar; :id gibi parçalar örnek değerle doldurulur. */
const src = new URL('../src/', import.meta.url)
const UCLAR = fs
  .readdirSync(src)
  .filter((f) => f.endsWith('.ts'))
  .flatMap((f) => [
    ...fs.readFileSync(new URL(f, src), 'utf8').matchAll(/app\.(get|post|put|delete)\(\s*['`]\/api(\/[^'`]+)['`]/g),
  ])
  .map((m) => [m[1].toUpperCase(), m[2].replace('${tur}', 'invoice').replace(/:\w+/g, '1')] as const)
  .filter(([, y]) => !['/health', '/health/veritabani', '/auth/login'].includes(y))

describe('ekran izni kuralları', () => {
  it('bütün uçlar listededir: her ekranı açık kullanıcı hiçbirinde takılmaz', () => {
    expect(UCLAR.length).toBeGreaterThan(55)
    expect(UCLAR.filter(([m, y]) => ekranEngeli(HEPSI, m, y))).toEqual([])
  })
  it('bilinmeyen uç kapalıdır', () => {
    expect(ekranEngeli(HEPSI, 'POST', '/yeni-uc')).not.toBe('')
    expect(ekranEngeli(HEPSI, 'DELETE', '/import')).not.toBe('')
  })
  it('her ekran yalnızca kendi işini açar; adresin yazılışı kuralı aşmaz', () => {
    const acik = (e: Partial<EkranIzinleri>, m: string, y: string) => ekranEngeli({ ...KAPALI, ...e }, m, y) === ''
    expect(acik({ canPositionRepresentative: true }, 'POST', '/position-representatives')).toBe(true)
    expect(
      acik({ canMain: true, canMutabakat: true, canBayiHavaleMatch: true }, 'POST', '/position-representatives'),
    ).toBe(false)
    expect(acik({ canMutabakat: true }, 'POST', '/import')).toBe(false)
    expect(acik({ canMain: true }, 'POST', '/mutabakat/complete')).toBe(false)
    expect(acik({ canBayiHavaleMatch: true }, 'POST', '/cari-balances')).toBe(true)
    expect(acik({ canMain: true }, 'POST', '/cari-balances')).toBe(false)
    for (const y of ['/IMPORT', '/import/', '/Import//']) expect(acik({}, 'POST', y), y).toBe(false)
    expect(acik({}, 'HEAD', '/reports/end-of-day')).toBe(false)
  })
  it('rapor ekranlarının her biri ayrı açılır; Mutabakat izni onları açmaz', () => {
    const uclar: Array<[keyof EkranIzinleri, string, string]> = [
      ['canGunSonu', 'GET', '/reports/end-of-day'],
      ['canFaturaKontrol', 'GET', '/fatura-kontrol'],
      ['canFaturaKontrol', 'POST', '/fatura-kontrol/tara'],
      ['canFaturaEslestirme', 'GET', '/fatura-eslestirme/excel'],
      ['canIptal', 'POST', '/iptal-faturalar/durum'],
      ['canNakit', 'GET', '/nakit'],
      ['canNakit', 'POST', '/nakit/loomis/1/geri-al'],
    ]
    for (const [izin, m, y] of uclar) {
      expect(ekranEngeli({ ...KAPALI, [izin]: true }, m, y), y).toBe('')
      expect(ekranEngeli({ ...HEPSI, [izin]: false }, m, y), y).not.toBe('')
    }
  })
})

describe('izin çözme', () => {
  const acik = (rol: string, k?: object) => {
    const x = izinleriCoz(rol, k)
    return EKRAN_IZINLERI.filter((e) => x[e])
  }
  it('eski kayıtta kimse ekran kaybetmez ya da yeni ekran kazanmaz', () => {
    // Yeni sütunlar boş: Gün Sonu, Fatura Kontrol, İptal Mutabakat iznine; Nakit ve Eşleştirme role uyar.
    const eski = { canMain: true, canMutabakat: true, canBayiHavaleMatch: false, canPositionRepresentative: false, canNetsisAktarim: null, canNakit: null, canIptal: null }
    expect(acik('SHEF', eski)).toEqual(['canMain', 'canMutabakat', 'canGunSonu', 'canFaturaKontrol', 'canIptal'])
    expect(acik('SHEF', { ...eski, canMutabakat: false })).toEqual(['canMain'])
    expect(acik('PLAN_MUHASEBE', { ...eski, canMutabakat: false })).toEqual(['canMain', 'canFaturaEslestirme', 'canNakit', 'canNetsisAktarim'])
  })
  it('belirtilen izin her zaman geçerlidir; Yönetim ve temsilcinin ekranları istekle açılamaz', () => {
    expect(acik('SHEF', { ...KAPALI, canNakit: true })).toEqual(['canNakit'])
    expect(izinleriCoz('SHEF', { canUserAdmin: true }).canUserAdmin).toBe(false)
    expect(acik('TEMSILCI', HEPSI)).toEqual(['canMain', 'canMutabakat'])
    expect(acik('ADMIN')).toEqual([...EKRAN_IZINLERI])
  })
})

describe('sunucu', () => {
  let s: Awaited<ReturnType<typeof sunucuAc>>
  const token: Record<string, string> = {}
  const json = { 'Content-Type': 'application/json' }
  const iste = async (kim: string, yol: string, method = 'GET', govde?: unknown) => {
    const r = await fetch(`${s.adres}/api${yol}`, {
      method,
      headers: { ...json, ...(token[kim] ? { Authorization: `Bearer ${token[kim]}` } : {}), 'x-user': 'yonetici' },
      body: govde === undefined ? undefined : JSON.stringify(govde),
    })
    return { durum: r.status, metin: await r.text(), basliklar: r.headers }
  }
  const izinVer = (kim: string, permissions: object) =>
    iste('yonetici', `/users/${kim}`, 'PUT', { roleCode: 'SHEF', isActive: true, permissions })
  const cihaz = (kim: string, devicePassword: string, deviceIp = '127.0.0.1') =>
    iste(kim, '/settings/cash-devices/test', 'POST', { deviceIp, deviceUser: 'a', devicePassword })

  beforeAll(async () => {
    s = await sunucuAc(3227, { ELOGO_OTOMATIK: 'false' })
    for (const [kim, rol, permissions] of [
      ['yonetici', 'ADMIN'],
      ['sef', 'SHEF'],
      ['muhasebe', 'PLAN_MUHASEBE'],
      ['kisitli', 'SHEF', KAPALI],
    ] as const) {
      const kimlik = { userName: kim, password: 'deneme-1234' }
      await fetch(`${s.adres}/api/users`, {
        method: 'POST',
        headers: { ...json, 'x-admin-secret': s.adminSecret },
        body: JSON.stringify({ ...kimlik, roleCode: rol, permissions }),
      })
      token[kim] = (
        (await (
          await fetch(`${s.adres}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify(kimlik) })
        ).json()) as { token: string }
      ).token
    }
  })
  afterAll(() => s?.kapat())

  it('oturumsuz istek hiçbir uca ulaşmaz; x-user başlığı işe yaramaz', async () => {
    const acik = []
    for (const [m, y] of UCLAR)
      if ((await iste('', y, m, m === 'GET' ? undefined : {})).durum !== 401) acik.push([m, y])
    expect(acik).toEqual([])
  })
  it('ekranları kapalı kullanıcı o ekranın işini sunucuda da yapamaz; izin verilince hemen açılır', async () => {
    const temsilci = { positionCode: 'P1', representativeName: 'Ayşe Demir', phoneNumber: '1' }
    const istekler: Array<[string, string, unknown?]> = [
      ['POST', '/position-representatives', temsilci],
      ['POST', '/cari-balances', { asOfDate: '2026-12-01', codes: ['C1'] }],
      ['GET', '/reports/end-of-day?date=2026-12-01&depot=DIST2K'],
      ['GET', '/positions?date=2026-12-01&depot=DIST2K'],
      ['POST', '/import', {}],
      ['POST', '/mutabakat/complete', {}],
    ]
    for (const [m, y, g] of istekler) {
      const r = await iste('kisitli', y, m, g)
      expect([y, r.durum, r.metin]).toEqual([y, 403, 'Bu ekran size kapalı. Yöneticinizden izin isteyin.'])
      expect((await iste('sef', y, m, g)).durum, y).not.toBe(403)
    }
    // Girişte her ekranın okuduğu uçlar açık kalır
    for (const y of ['/import-files', '/settings/mutabakat', '/position-representatives'])
      expect((await iste('kisitli', y)).durum, y).toBe(200)
    expect((await izinVer('kisitli', { ...KAPALI, canPositionRepresentative: true })).durum).toBe(200)
    expect((await iste('kisitli', '/position-representatives', 'POST', temsilci)).durum).toBe(200)
    expect((await iste('kisitli', '/cari-balances', 'POST', {})).durum).toBe(403)
  })
  it('Şefe açılan Nakit ve Eşleştirme görünür ama değişiklik yaptırmaz; seçilen izinler kayıtta kalır', async () => {
    const Q = '?bas=2026-12-01&bit=2026-12-01'
    expect((await iste('sef', `/nakit${Q}`)).durum).toBe(403)
    const izinler = { ...KAPALI, canNakit: true, canFaturaEslestirme: true }
    await izinVer('kisitli', izinler)
    expect((await iste('kisitli', `/nakit${Q}`)).durum).toBe(200)
    expect((await iste('kisitli', '/nakit/loomis', 'POST', {})).metin).toContain('yalnızca Admin ya da Planlama/Muhasebe')
    expect((await iste('kisitli', '/fatura-eslestirme/tarama')).durum).toBe(200)
    expect((await iste('kisitli', '/fatura-eslestirme/tara', 'POST', {})).durum).toBe(403)
    expect((await iste('kisitli', '/reports/end-of-day?date=2026-12-01&depot=DIST2K')).durum).toBe(403)
    const { users } = JSON.parse((await iste('yonetici', '/users')).metin) as { users: Array<{ userName: string; permissions: object }> }
    expect(users.find((u) => u.userName === 'kisitli')!.permissions).toEqual({ ...izinler, canUserAdmin: false })
  })
  it('yönetici, ekran izinleri kapatılmış olsa da kilitlenmez', async () => {
    await iste('yonetici', '/users/yonetici', 'PUT', { roleCode: 'ADMIN', isActive: true, permissions: KAPALI })
    expect((await iste('yonetici', '/users')).durum).toBe(200)
    expect((await iste('yonetici', '/positions?date=2026-12-01&depot=DIST2K')).durum).toBe(200)
  })
  it('cihaz testini yalnızca yönetici yapar', async () => {
    for (const kim of ['sef', 'muhasebe', 'kisitli']) expect((await cihaz(kim, 'b')).durum, kim).toBe(403)
  })
  it('cihaz bilgisindeki satır sonu ve geçersiz adres reddedilir, sunucu ayakta kalır', async () => {
    let baglanti = 0
    const ftp = net.createServer((c) => {
      baglanti++
      c.on('error', () => undefined)
      c.end('220 hazir\r\n')
    })
    const dinliyor = await new Promise<boolean>((r) =>
      ftp.once('error', () => r(false)).listen(21, '127.0.0.1', () => r(true)),
    )
    for (const sifre of ['b\r\nDELE x', 'b\nx', 'b\u0000x'])
      expect(await cihaz('yonetici', sifre)).toMatchObject({ durum: 400, metin: expect.stringContaining('geçersiz') })
    for (const ip of ['127.0.0.1:22', 'a b', '../x']) expect((await cihaz('yonetici', 'b', ip)).durum, ip).toBe(400)
    const kayit = await iste('yonetici', '/settings/cash-devices', 'PUT', {
      depotCode: 'DIST2K',
      deviceIp: '10.0.0.5',
      deviceUser: 'a',
      devicePassword: 'b\r\nx',
    })
    expect(kayit.durum).toBe(400)
    expect(baglanti).toBe(0)
    expect((await iste('', '/health')).durum).toBe(200)
    if (dinliyor) await new Promise((r) => ftp.close(r))
  })
  it('veritabanı hatasının teknik ayrıntısı kullanıcıya gösterilmez; sunucu türü başlıkta yazmaz', async () => {
    await s.db.pool.request().query("EXEC sp_rename 'dbo.AllocationEdits', 'AllocationEdits_'")
    const r = await iste('sef', '/edits')
    await s.db.pool.request().query("EXEC sp_rename 'dbo.AllocationEdits_', 'AllocationEdits'")
    expect(r).toMatchObject({
      durum: 500,
      metin: 'Beklenmeyen bir veritabanı hatası oldu. Yeniden deneyin; sürerse yöneticinize haber verin.',
    })
    expect(r.basliklar.get('x-powered-by')).toBeNull()
  })
})
