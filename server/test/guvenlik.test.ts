import fs from 'node:fs'
import net from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ekranEngeli, type EkranIzinleri } from '../src/ekranIzni.js'
import { sunucuAc } from './yerelSunucu.mjs'

const KAPALI: EkranIzinleri = {
  canMain: false,
  canMutabakat: false,
  canBayiHavaleMatch: false,
  canPositionRepresentative: false,
  canNetsisAktarim: false,
}
const HEPSI: EkranIzinleri = {
  canMain: true,
  canMutabakat: true,
  canBayiHavaleMatch: true,
  canPositionRepresentative: true,
  canNetsisAktarim: true,
}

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
