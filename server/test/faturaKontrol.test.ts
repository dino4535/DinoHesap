import type mssql from 'mssql'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  kontrolKitabi,
  sorunlariBul,
  taranacakGunler,
  type FaturaKontrolu,
  type KontrolFaturasi,
} from '../src/faturaKontrol.js'
import { VARSAYILAN_AYAR, ayarYaz } from '../src/netsis.js'
import { gibHatasi } from '../src/iptalFatura.js'
import { ornekElogo } from './ornekElogo.mjs'
import { sunucuAc } from './yerelSunucu.mjs'

const no = (seri: string, n: number) => `${seri}2026${String(n).padStart(9, '0')}`
const elogo = (varlik: 'VAR' | 'YOK' | 'BILINMIYOR', kod: number | null = 1300, iptal = false) => ({
  varlik,
  kod,
  aciklama: '',
  iptal,
})

describe('sorunlar', () => {
  const s = (iptal: boolean, e: KontrolFaturasi['elogo'], netsis: KontrolFaturasi['netsis']) =>
    sorunlariBul({ iptal, elogo: e, netsis })
  it('geçerli fatura iki yerde de olmalı', () => {
    expect(s(false, elogo('VAR'), 'VAR')).toEqual([])
    expect(s(false, elogo('YOK', null), 'YOK')).toEqual(['ELOGO_YOK', 'NETSIS_YOK'])
    expect(s(false, elogo('VAR', 1160), 'VAR')).toEqual(['ELOGO_HATA'])
    expect(s(false, elogo('VAR', 1300, true), 'VAR')).toEqual(['ELOGO_IPTAL'])
  })
  it('bakılmamış ya da okunamamış yer "yok" sayılmaz; yoldaki belge hata değildir', () => {
    expect(s(false, elogo('BILINMIYOR', null), 'BILINMIYOR')).toEqual([])
    expect(s(false, elogo('VAR', 50), 'VAR')).toEqual([])
    expect([null, 40, 50, 1100, 1200, 1220, 1300].some(gibHatasi)).toBe(false)
    expect([1110, 1195, 1210, 1215, 1230].every(gibHatasi)).toBe(true)
  })
  it("dosyada iptal fatura Netsis'te olmamalı, e-Logo'da geçerli kalmamalı", () => {
    expect(s(true, elogo('YOK', null), 'YOK')).toEqual([])
    expect(s(true, elogo('VAR', 1300, true), 'YOK')).toEqual([])
    expect(s(true, elogo('VAR'), 'VAR')).toEqual(['IPTAL_GECERLI', 'NETSIS_FAZLA'])
  })
})

it('Excel: özet, sorunlular ve bütün faturalar', () => {
  const f = (x: Partial<KontrolFaturasi>): KontrolFaturasi => ({
    faturaNo: no('D36', 1),
    kod: 'F1',
    tur: 'E_FATURA',
    iptal: false,
    kesim: '2026-12-28T10:00:00',
    pozisyon: 'P1',
    temsilci: '',
    cariKod: 'C1',
    unvan: 'ŞİRİN',
    tutar: 0.1,
    elogo: elogo('VAR'),
    netsis: 'VAR',
    sorunlar: [],
    ...x,
  })
  const k: FaturaKontrolu = {
    satirlar: [f({}), f({ tutar: 0.2, netsis: 'YOK', sorunlar: ['NETSIS_YOK'] })],
    netsis: { sirket: 'TEST', hata: '' },
    taramaZamani: null,
  }
  const [ozet, sorunlu, hepsi] = kontrolKitabi(k, '2026-12-28', 'DIST2K')
  expect(ozet.ust).toEqual([
    ['Gün', '28.12.2026'],
    ['Depo', 'İzmir'],
    ['Netsis şirketi', 'TEST'],
    ['e-Logo', 'Taranmadı ya da eksik'],
  ])
  expect(ozet.satirlar.at(-1)).toEqual({ h: ['Dosyadaki bütün faturalar', 2, 0.3], kalin: true })
  expect(ozet.satirlar.find((x) => x.h[0] === "Netsis'te yok")!.h).toEqual(["Netsis'te yok", 1, 0.2])
  expect([sorunlu.satirlar.length, hepsi.satirlar.length]).toEqual([1, 2])
  expect(hepsi.satirlar.map((x) => x.h[0])).toEqual(['Tamam', "Netsis'te yok"])
})

describe('uçlar', () => {
  let s: Awaited<ReturnType<typeof sunucuAc>>
  let e: Awaited<ReturnType<typeof ornekElogo>>
  let pool: mssql.ConnectionPool
  const token: Record<string, string> = {}
  const json = { 'Content-Type': 'application/json' }
  const GUN = '2026-12-28'
  const Q = `gun=${GUN}&depot=DIST2K`
  const cek = (yol: string, kim = 'sef') =>
    fetch(s.adres + yol, { headers: token[kim] ? { Authorization: `Bearer ${token[kim]}` } : {} })
  const tara = (kim: string) =>
    fetch(`${s.adres}/api/fatura-kontrol/tara`, {
      method: 'POST',
      headers: { ...json, Authorization: `Bearer ${token[kim]}` },
      body: JSON.stringify({ gun: GUN, depot: 'DIST2K' }),
    })
  type Cevap = FaturaKontrolu & { tarama: { suruyor: boolean; yapilan: number; toplam: number; hata: string } }
  const oku = async () => (await (await cek(`/api/fatura-kontrol?${Q}`)).json()) as Cevap
  const ozet = (k: Cevap) =>
    Object.fromEntries(k.satirlar.map((x) => [x.kod, [x.elogo.varlik, x.netsis, ...x.sorunlar]]))
  const bitsin = async () => {
    for (let i = 0; i < 100; i++) {
      const k = await oku()
      if (!k.tarama.suruyor) return k
      await new Promise((r) => setTimeout(r, 50))
    }
    throw new Error('tarama bitmedi')
  }

  beforeAll(async () => {
    e = await ornekElogo(
      [],
      [
        { ettn: 'E-1', no: no('D36', 1), gun: GUN, kod: 1300, aciklama: 'Başarıyla tamamlandı' },
        { ettn: 'E-2', no: no('D36', 2), gun: GUN, kod: 1160, aciklama: 'Şema hatası' },
        { ettn: 'E-3', no: no('I03', 3), gun: GUN, kod: 1300, aciklama: 'Başarılı', tur: 'EARCHIVE' },
        { ettn: 'E-5', no: no('D36', 5), gun: GUN, kod: 1300, aciklama: 'Başarıyla tamamlandı' },
      ],
    )
    s = await sunucuAc(3219, { ...e.ortam, ELOGO_OTOMATIK: 'false' })
    pool = s.db.pool as unknown as mssql.ConnectionPool
    for (const [kim, rol] of [
      ['yonetici', 'ADMIN'],
      ['sef', 'SHEF'],
      ['temsilci', 'TEMSILCI'],
    ]) {
      const kimlik = { userName: kim, password: 'deneme-1234' }
      await fetch(`${s.adres}/api/users`, {
        method: 'POST',
        headers: { ...json, 'x-admin-secret': s.adminSecret },
        body: JSON.stringify({ ...kimlik, roleCode: rol, pozisyonlar: rol === 'TEMSILCI' ? ['P1'] : undefined }),
      })
      token[kim] = (
        (await (
          await fetch(`${s.adres}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify(kimlik) })
        ).json()) as { token: string }
      ).token
    }
    await ayarYaz(pool, { ...VARSAYILAN_AYAR, sirket: s.netsis.ad }, 'd')
    await pool
      .request()
      .query(
        `INSERT dist2k.DIM_CUSTOMER (customer_code, registered_name) VALUES ('D2K0001', N'ŞİRİN BÜFE'); INSERT dist2k.DIM_POSITION (position_code, description) VALUES ('P1', 'x')`,
      )
    for (const [kod, nosu, durum] of [
      ['F1', no('D36', 1), 'I'],
      ['F2', no('D36', 2), 'I'],
      ['F3', no('I03', 3), 'I'],
      ['F4', no('D36', 4), 'I'],
      ['F5', no('D36', 5), 'X'],
    ])
      await pool
        .request()
        .query(
          `INSERT dist2k.FACT_INVOICE (invoice_code, legal_number, status, sales_type, issue_date, net_amount, customer_code, position_code, source_file_date, source_depot_code) VALUES ('${kod}', '${nosu}', '${durum}', 'HHSATIS', '${GUN}T10:00:00', 100, 'D2K0001', 'P1', '${GUN}', 'DIST2K')`,
        )
    // Netsis'te numara 8. hanesi atılarak durur; F3 başka cariye kesilmiş, F5 iptal olduğu halde duruyor
    const kisa = (x: string) => x.slice(0, 7) + x.slice(8)
    for (const [nosu, cari] of [
      [no('D36', 1), 'D2K0001'],
      [no('D36', 2), 'D2K0001'],
      [no('I03', 3), 'D2K0002'],
      [no('D36', 5), 'D2K0001'],
    ])
      await s.netsis.pool
        .request()
        .query(
          `INSERT TBLFATUIRS (SUBE_KODU, ISLETME_KODU, FTIRSIP, FATIRS_NO, CARI_KODU, TARIH) VALUES (4, 1, '1', '${kisa(nosu)}', '${cari}', '${GUN}')`,
        )
  })
  afterAll(async () => {
    await s?.kapat()
    await e?.kapat()
  })

  it('yetki ve geçersiz istek', async () => {
    expect((await cek(`/api/fatura-kontrol?${Q}`, 'yok')).status).toBe(401)
    expect((await cek(`/api/fatura-kontrol?${Q}`, 'temsilci')).status).toBe(403)
    expect((await tara('sef')).status).toBe(403)
    expect((await cek('/api/fatura-kontrol?gun=2026-02-30&depot=DIST2K')).status).toBe(400)
    expect((await cek(`/api/fatura-kontrol?gun=${GUN}`)).status).toBe(400)
  })
  it('tarama yapılmadan e-Logo bilinmez, Netsis görünür', async () => {
    const k = await oku()
    expect(k).toMatchObject({ netsis: { sirket: s.netsis.ad, hata: '' }, taramaZamani: null })
    expect(ozet(k)).toEqual({
      F1: ['BILINMIYOR', 'VAR'],
      F2: ['BILINMIYOR', 'VAR'],
      F3: ['BILINMIYOR', 'YOK', 'NETSIS_YOK'],
      F4: ['BILINMIYOR', 'YOK', 'NETSIS_YOK'],
      F5: ['BILINMIYOR', 'VAR', 'NETSIS_FAZLA'],
    })
  })
  it('taramadan sonra nerede ne yok görünür; ikinci tarama yalnızca kesinleşmeyeni sorar', async () => {
    expect((await tara('yonetici')).status).toBe(200)
    const k = await bitsin()
    expect(k.tarama).toMatchObject({ yapilan: 4, toplam: 4, hata: '' })
    expect(k.taramaZamani).toMatch(/Z$/)
    expect(ozet(k)).toEqual({
      F1: ['VAR', 'VAR'],
      F2: ['VAR', 'VAR', 'ELOGO_HATA'],
      F3: ['VAR', 'YOK', 'NETSIS_YOK'],
      F4: ['YOK', 'YOK', 'ELOGO_YOK', 'NETSIS_YOK'],
      F5: ['VAR', 'VAR', 'IPTAL_GECERLI', 'NETSIS_FAZLA'],
    })
    expect(k.satirlar.find((x) => x.kod === 'F2')!.elogo).toEqual({
      varlik: 'VAR',
      kod: 1160,
      aciklama: 'Şema hatası',
      iptal: false,
    })
    const once = e.istekler.length
    await tara('yonetici')
    await bitsin()
    expect(e.istekler.slice(once)).toEqual([
      'Login',
      'GetDocumentList',
      'GetDocumentList',
      'GetDocumentStatus',
      'Logout',
    ])

    // İptal E-Faturalar'da durumu eklenen fatura artık alıcıda geçerli sayılmaz; durum kaldırılınca yeniden görünür
    const durum = (d: string | null) =>
      fetch(`${s.adres}/api/iptal-faturalar/durum`, {
        method: 'POST',
        headers: { ...json, Authorization: `Bearer ${token.yonetici}` },
        body: JSON.stringify({ faturaNo: no('D36', 5), durum: d }),
      })
    expect((await durum('IADE_KESILDI')).status).toBe(200)
    expect(ozet(await oku()).F5).toEqual(['VAR', 'VAR', 'NETSIS_FAZLA'])
    await durum(null)
    expect(ozet(await oku()).F5).toEqual(['VAR', 'VAR', 'IPTAL_GECERLI', 'NETSIS_FAZLA'])

    const x = await cek(`/api/fatura-kontrol/excel?${Q}`)
    expect([x.status, x.headers.get('content-disposition')]).toEqual([
      200,
      `attachment; filename="fatura-kontrol_${GUN}_DIST2K.xlsx"`,
    ])
  })
  it("Netsis'e hiçbir şey yazılmaz: tablolar kontrol ve taramadan önce neyse sonra da odur", async () => {
    const parmakIzi = async () => {
      const n = s.netsis.pool
      const tablolar = (
        await n.request().query("SELECT name FROM sys.tables WHERE name LIKE 'TBL%' ORDER BY name")
      ).recordset.map((x: { name: string }) => x.name)
      const l: string[] = []
      for (const t of tablolar)
        l.push(
          `${t}:${JSON.stringify((await n.request().query(`SELECT COUNT(*) AS n, CHECKSUM_AGG(BINARY_CHECKSUM(*)) AS k FROM ${t}`)).recordset[0])}`,
        )
      return l
    }
    const once = await parmakIzi()
    expect(once.length).toBeGreaterThan(10)
    await oku()
    await tara('yonetici')
    await bitsin()
    await cek(`/api/fatura-kontrol/excel?${Q}`)
    expect(await parmakIzi()).toEqual(once)
  })
  it('gün bittikten sonra bir kez kendiliğinden taranır', async () => {
    await pool.request().query(`UPDATE dbo.ElogoTarama SET Zaman = '${GUN}T15:00:00'`)
    // Ertesi gün 06.00 İstanbul = 03.00 UTC
    expect(await taranacakGunler(pool, new Date('2026-12-29T02:59:00Z'))).toEqual([])
    expect(await taranacakGunler(pool, new Date('2026-12-29T03:01:00Z'))).toEqual([GUN])
    await pool.request().query(`UPDATE dbo.ElogoTarama SET Zaman = '2026-12-29T03:05:00'`)
    expect(await taranacakGunler(pool, new Date('2026-12-29T09:00:00Z'))).toEqual([])
  })
})
