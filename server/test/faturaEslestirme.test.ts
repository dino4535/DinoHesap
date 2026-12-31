import type mssql from 'mssql'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eslestir, netsisYazilislari, numaraAnahtari, suz, varsayilanSirket, type ElogoKaydi, type EslesmeSatiri, type NetsisFaturasi } from '../src/faturaEslestirme.js'
import { VARSAYILAN_AYAR, ayarYaz } from '../src/netsis.js'
import { ornekElogo } from './ornekElogo.mjs'
import { sunucuAc } from './yerelSunucu.mjs'

const no = (seri: string, n: number) => `${seri}2026${String(n).padStart(9, '0')}`
const kisa = (x: string) => x.slice(0, 7) + x.slice(8)
const BAS = '2026-12-10'
const BIT = '2026-12-12'

describe('numara', () => {
  it('16 hane ile Netsis\'teki iki 15 haneli yazılış aynı faturadır', () => {
    const a = numaraAnahtari('D112026000011859')
    expect(a).toBe('D11|2026|00011859')
    for (const x of netsisYazilislari('D112026000011859')) {
      expect(numaraAnahtari(x), x).toBe(a)
    }
    expect(netsisYazilislari('D112026000003515')).toContain('D11026000003515')
    expect(numaraAnahtari(' d112026000011859 ')).toBe(a)
  })
  it('başka seri, yıl ya da sıra karışmaz; e-belge numarası olmayanın anahtarı yoktur', () => {
    const l = ['D112026000011859', 'D122026000011859', 'D112025000011859', 'D112026000011858']
    expect(new Set(l.map(numaraAnahtari)).size).toBe(4)
    for (const x of ['', '000000901618991', '00000A186281732', '000000A186281732', '201437116151226', 'ABC', 'A-1202600000001']) expect(numaraAnahtari(x), x).toBeNull()
    // Düzene uymayan resmî numara yalnızca kendisiyle eşleşir
    expect(numaraAnahtari('AA20210000541512')).toBe('AA20210000541512')
  })
})

const n = (x: Partial<NetsisFaturasi>): NetsisFaturasi => ({ sube: 4, yon: '1', no: kisa(no('D36', 1)), gibNo: '', cariKod: 'C1', cariAd: 'ŞİRİN', vergiNo: '', tarih: BAS, tipi: 2, tutar: 100, ...x })
const e = (x: Partial<ElogoKaydi>): ElogoKaydi => ({ ettn: x.no ?? 'E', no: no('D36', 1), gun: BAS, tur: 'E_FATURA', kod: 1300, aciklama: '', iptal: false, yanit: 0, vergiNo: '', unvan: '', tutar: null, paraBirimi: '', senaryo: '', ...x })
const esle = (yon: 'GIDEN' | 'GELEN', netsis: NetsisFaturasi[], elogo: ElogoKaydi[], bakildi = true) =>
  eslestir({ yon, bas: BAS, bit: BIT, netsis, elogo, bakildi: () => bakildi, satis: new Map() })
const kisaca = (l: EslesmeSatiri[]) => l.map((x) => [x.netsisNo || x.resmiNo, x.sonuc])

describe('giden', () => {
  it('iki yönlü eksik, red, iptal ve hatalı zarf ayrılır', () => {
    const N = (i: number) => n({ no: kisa(no('D36', i)) })
    const l = esle('GIDEN', [1, 2, 3, 4, 5].map(N), [
      e({}),
      e({ no: no('D36', 2), yanit: 2 }),
      e({ no: no('D36', 3), iptal: true }),
      e({ no: no('D36', 4), kod: 1160 }),
      e({ no: no('D36', 6) }),
      e({ no: no('D36', 7), yanit: 2 }),
      e({ no: no('X99', 8) }),
    ])
    expect(Object.fromEntries(kisaca(l))).toEqual({
      [kisa(no('D36', 1))]: 'TAMAM',
      [kisa(no('D36', 2))]: 'RED',
      [kisa(no('D36', 3))]: 'IPTAL',
      [kisa(no('D36', 4))]: 'HATALI',
      [kisa(no('D36', 5))]: 'ELOGO_YOK',
      [no('D36', 6)]: 'NETSIS_YOK',
      [no('D36', 7)]: 'GECERSIZ',
      [no('X99', 8)]: 'NETSIS_YOK',
    })
    // Netsis'te olmayanın şubesi serisinden bulunur; hiç görülmemiş seri belirsizdir
    expect(l.find((x) => x.resmiNo === no('D36', 6))!.sube).toBe(4)
    expect(l.find((x) => x.resmiNo === no('X99', 8))!.sube).toBeNull()
    expect(l[0].sonuc).toBe('NETSIS_YOK')
  })
  it('hata alıp yeniden gönderilen faturada geçerli belge esas alınır, eskisi ayrıca listelenmez', () => {
    expect(kisaca(esle('GIDEN', [n({})], [e({ ettn: 'a', kod: 1160 }), e({ ettn: 'b' })]))).toEqual([[kisa(no('D36', 1)), 'TAMAM']])
  })
  it('taranmamış gün "yok" sayılmaz; kâğıt fatura aranmaz', () => {
    expect(kisaca(esle('GIDEN', [n({}), n({ no: '000000901618991' })], [], false)).map((x) => x[1])).toEqual(['KAGIT', 'BAKILMADI'])
  })
  it('aralığın kenarı: öteki tarafta başka günde duran fatura eksik sayılmaz, tamamen dışarıdaki görünmez', () => {
    const l = esle('GIDEN', [n({ tarih: '2026-12-09' }), n({ no: kisa(no('D36', 2)), tarih: BIT }), n({ no: kisa(no('D36', 3)), tarih: '2026-12-09' })], [
      e({ gun: BAS }),
      e({ no: no('D36', 2), gun: '2026-12-13' }),
      e({ no: no('D36', 4), gun: '2026-12-13' }),
    ])
    expect(l.map((x) => [x.sonuc, x.tarih, x.elogoTarihi])).toEqual([['TAMAM', BIT, '2026-12-13'], ['TAMAM', '2026-12-09', BAS]])
  })
})

describe('gelen', () => {
  const G = no('GIB', 1)
  const g = (x: Partial<NetsisFaturasi>) => n({ yon: '2', no: kisa(G), gibNo: G, ...x })
  const d = (ettn: string, vergiNo: string, tutar: number, x: Partial<ElogoKaydi> = {}) => e({ ettn, no: G, vergiNo, tutar, paraBirimi: 'TRY', kod: null, ...x })
  it('aynı numaralı faturalar satıcısına göre ayrılır', () => {
    const l = esle('GELEN', [g({ cariKod: 'A', vergiNo: '1111111111' }), g({ cariKod: 'B', vergiNo: '2222222222', tutar: 50 })], [d('b', '2222222222', 50), d('a', '1111111111', 100), d('c', '3333333333', 100)])
    expect(l.map((x) => [x.id, x.cariKod, x.sonuc])).toEqual([['c', '', 'NETSIS_YOK'], ['a', 'A', 'TAMAM'], ['b', 'B', 'TAMAM']])
  })
  it('vergi numarası boşsa tutar ayırır; tek aday varsa tutar farkı gösterilir', () => {
    const l = esle('GELEN', [g({ cariKod: 'A' }), g({ cariKod: 'B', tutar: 50 })], [d('b', '2222222222', 50), d('a', '1111111111', 100)])
    expect(l.map((x) => [x.id, x.cariKod, x.sonuc])).toEqual([['a', 'A', 'TAMAM'], ['b', 'B', 'TAMAM']])
    expect(esle('GELEN', [g({})], [d('a', '1111111111', 80)])[0]).toMatchObject({ sonuc: 'TUTAR_FARKLI', tutar: 100, elogoTutar: 80 })
    // Günü de tutmayan, başka satıcının aynı numaralı faturasıdır
    expect(esle('GELEN', [g({ tarih: BIT })], [d('a', '1111111111', 80)]).map((x) => x.sonuc)).toEqual(['NETSIS_YOK', 'ELOGO_YOK'])
    // Kuruş yuvarlaması ve döviz fark sayılmaz
    expect(esle('GELEN', [g({})], [d('a', '1111111111', 100.4)])[0].sonuc).toBe('TAMAM')
    expect(esle('GELEN', [g({})], [d('a', '1111111111', 3, { paraBirimi: 'USD' })])[0].sonuc).toBe('TAMAM')
  })
  it("Netsis'teki 15 haneli yazılış bozuksa yanındaki 16 haneli resmî numara kullanılır", () => {
    const R = '0012026280107065'
    expect(esle('GELEN', [g({ no: '012026280107065', gibNo: R })], [d('a', '1111111111', 100, { no: R })])[0].sonuc).toBe('TAMAM')
  })
  it('başka satıcının faturası bağlanmaz', () => {
    expect(esle('GELEN', [g({ vergiNo: '1111111111' })], [d('x', '9999999999', 100)]).map((x) => x.sonuc)).toEqual(['NETSIS_YOK', 'ELOGO_YOK'])
  })
})

it('varsayılan şirket aralığın yılının canlı veritabanıdır', () => {
  const adlar = ['TEST2026', 'DINO2025', 'DINO2026', 'NETSIS']
  expect(varsayilanSirket(adlar, { sirket: 'TEST2026' }, '2026')).toBe('DINO2026')
  expect(varsayilanSirket(adlar, { sirket: 'TEST2026', cariVeritabani: 'DINO2026' }, '2025')).toBe('DINO2025')
  expect(varsayilanSirket(adlar, { sirket: 'TEST2026' }, '2024')).toBe('TEST2026')
})
it('arama 15 ve 16 haneli numarayı, unvanı ve cariyi bulur', () => {
  const l = esle('GIDEN', [n({}), n({ no: kisa(no('D36', 2)), cariAd: 'IŞIK' })], [])
  const ara = (x: string) => suz(l, { sonuc: 'HEPSI', sube: null, ara: x }).length
  expect([no('D36', 1), kisa(no('D36', 1)), 'şirin', 'ışık', 'c1', 'yok'].map(ara)).toEqual([1, 1, 1, 1, 2, 0])
})

describe('uçlar', () => {
  let s: Awaited<ReturnType<typeof sunucuAc>>
  let logo: Awaited<ReturnType<typeof ornekElogo>>
  const token: Record<string, string> = {}
  const belgeler: Array<Record<string, unknown>> = []
  const json = { 'Content-Type': 'application/json' }
  const cek = (ek = '', kim = 'muhasebe', yol = '') =>
    fetch(`${s.adres}/api/fatura-eslestirme${yol}?${new URLSearchParams({ bas: BAS, bit: BIT, sirket: s.netsis.ad, sonuc: 'HEPSI' })}${ek}`, { headers: token[kim] ? { Authorization: `Bearer ${token[kim]}` } : {} })
  const tara = (kim: string) => fetch(`${s.adres}/api/fatura-eslestirme/tara`, { method: 'POST', headers: { ...json, Authorization: `Bearer ${token[kim]}` }, body: JSON.stringify({ bas: BAS, bit: BIT }) })
  type Tarama = { suruyor: boolean; hata: string; uyarilar: string[] }
  type Cevap = { satirlar: EslesmeSatiri[]; ozet: Array<{ sube: number | null; ad: string; toplam: number; sayilar: Record<string, number> }>; bulunan: number; bakilmayanGun: number; sirket: string; tarama: Tarama }
  const oku = async (ek = '') => {
    const r = await cek(ek)
    expect(r.status).toBe(200)
    return (await r.json()) as Cevap
  }
  const bitsin = async () => {
    for (let i = 0; i < 200; i++) {
      const { tarama } = (await (await cek('', 'muhasebe', '/tarama')).json()) as { tarama: Tarama }
      if (!tarama.suruyor) return tarama
      await new Promise((r) => setTimeout(r, 50))
    }
    throw new Error('tarama bitmedi')
  }
  const sonuclar = (c: Cevap) => Object.fromEntries(c.satirlar.map((x) => [x.resmiNo || x.netsisNo, x.sonuc]))
  const netsisSayisi = async () => (await s.netsis.pool.request().query("SELECT COUNT(*) AS n, CHECKSUM_AGG(CHECKSUM(*)) AS c FROM TBLFATUIRS")).recordset[0]

  beforeAll(async () => {
    const gelen = (ettn: string, x: object) => ({ ettn, yon: 'GELEN', gun: BAS, no: no('GIB', 1), vergiNo: '1111111111', unvan: 'SATICI & OĞLU'.replace('&', '&amp;'), tutar: 100, yanit: 3, ...x })
    belgeler.push(
      { ettn: 'G-1', no: no('D36', 1), gun: BAS, yanit: 3 },
      { ettn: 'G-2', no: no('D36', 2), gun: BAS, yanit: 2 },
      { ettn: 'G-3', no: no('D36', 3), gun: BAS },
      { ettn: 'G-4', no: no('D36', 4), gun: BIT },
      { ettn: 'G-5', no: no('I03', 5), gun: BIT, tur: 'EARCHIVE' },
      { ettn: 'G-7', no: no('D36', 7), gun: BAS },
      gelen('A-1', {}),
      gelen('A-2', { vergiNo: '22222222222', kisi: ['Ayşe', 'Işık'], tutar: 50 }),
      gelen('A-3', { no: no('FTR', 3) }),
      gelen('A-4', { no: no('FTR', 4), yanit: 2 }),
      gelen('A-5', { no: no('FTR', 5), gun: '2026-11-28' }),
      gelen('A-6', { no: no('FTR', 6), bozuk: true }),
    )
    logo = await ornekElogo(
      [
        { ettn: 'G-3', no: no('D36', 3), neden: 3, gun: '2026-12-20' },
        { ettn: 'A-3', no: no('FTR', 3), neden: 3, gun: '2026-12-20', yon: 'GELEN' },
      ],
      belgeler,
    )
    s = await sunucuAc(3271, { ...logo.ortam, ELOGO_OTOMATIK: 'false' })
    const pool = s.db.pool as unknown as mssql.ConnectionPool
    for (const [kim, rol] of [['muhasebe', 'PLAN_MUHASEBE'], ['sef', 'SHEF']]) {
      const kimlik = { userName: kim, password: 'deneme-1234' }
      await fetch(`${s.adres}/api/users`, { method: 'POST', headers: { ...json, 'x-admin-secret': s.adminSecret }, body: JSON.stringify({ ...kimlik, roleCode: rol }) })
      token[kim] = ((await (await fetch(`${s.adres}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify(kimlik) })).json()) as { token: string }).token
    }
    await ayarYaz(pool, { ...VARSAYILAN_AYAR, sirket: s.netsis.ad }, 'd')
    await pool.request().query(`INSERT dist2k.DIM_CUSTOMER (customer_code, registered_name) VALUES ('D2K0001', N'ŞİRİN BÜFE'); INSERT dist2k.DIM_POSITION (position_code, description) VALUES ('P1', 'x');
INSERT dist2k.FACT_INVOICE (invoice_code, legal_number, status, sales_type, issue_date, net_amount, customer_code, position_code, source_file_date, source_depot_code) VALUES ('F4', '${no('D36', 4)}', 'I', 'HHSATIS', '${BIT}T10:00:00', 321.5, 'D2K0001', 'P1', '${BIT}', 'DIST2K')`)
    const satir = (sube: number, yon: number, nosu: string, cari: string, tarih: string, tutar: number, gib = '') =>
      s.netsis.pool.request().query(`INSERT TBLFATUIRS (SUBE_KODU, ISLETME_KODU, FTIRSIP, FATIRS_NO, CARI_KODU, TARIH, TIPI, GENELTOPLAM, GIB_FATIRS_NO) VALUES (${sube}, 1, '${yon}', '${nosu}', '${cari}', '${tarih}', 2, ${tutar}, ${gib ? `'${gib}'` : 'NULL'})`)
    await satir(4, 1, kisa(no('D36', 1)), 'D2K0001', BAS, 100, 'ED22026000000999')
    await satir(4, 1, kisa(no('D36', 2)), 'D2K0001', BAS, 100)
    await satir(4, 1, no('D36', 3).replace('2026', '026'), 'D2K0002', BAS, 100)
    await satir(2, 1, kisa(no('D11', 6)), 'D2K0002', BIT, 100)
    // Aralık dışında bir tarihle girilmiş
    await satir(4, 1, kisa(no('D36', 7)), 'D2K0002', '2026-06-01', 100)
    await satir(6, 2, kisa(no('GIB', 1)), 'D2K0001', BAS, 100, no('GIB', 1))
    await satir(2, 2, kisa(no('GIB', 1)), 'P001', BAS, 50, no('GIB', 1))
    await satir(4, 2, kisa(no('FTR', 3)), 'D2K0001', BAS, 100, no('FTR', 3))
    await satir(4, 2, kisa(no('FTR', 5)), 'D2K0001', BAS, 100, no('FTR', 5))
    await satir(4, 2, '000000901618991', 'D2K0001', BAS, 10)
  })
  afterAll(async () => {
    await s?.kapat()
    await logo?.kapat()
  })

  it('yalnızca Admin ve Planlama/Muhasebe; geçersiz aralık reddedilir', async () => {
    expect((await cek('', 'yok')).status).toBe(401)
    expect((await cek('', 'sef')).status).toBe(403)
    expect((await tara('sef')).status).toBe(403)
    const q = (bas: string, bit: string) => fetch(`${s.adres}/api/fatura-eslestirme?bas=${bas}&bit=${bit}`, { headers: { Authorization: `Bearer ${token.muhasebe}` } }).then(async (r) => [r.status, await r.text()])
    expect((await q('2026-12-02', '2026-12-01'))[0]).toBe(400)
    expect((await q('2026-10-01', '2026-12-01'))[0]).toBe(400)
    expect(await q('2025-12-20', '2026-01-05')).toEqual([400, 'Aralık tek bir yılın içinde olmalı'])
  })
  it('taramadan önce hiçbir fatura "yok" sayılmaz; bütün şubeler görünür', async () => {
    const c = await oku()
    expect(c).toMatchObject({ sirket: s.netsis.ad, bakilmayanGun: 3 })
    expect(new Set(c.satirlar.map((x) => x.sonuc))).toEqual(new Set(['BAKILMADI']))
    expect(c.ozet.map((x) => [x.ad, x.toplam])).toEqual([['2 Manisa', 1], ['4 İzmir', 3]])
  })
  it('taramadan sonra giden ve gelen iki yönlü karşılaştırılır; Netsis değişmez, e-Logo yalnızca okunur', async () => {
    const once = await netsisSayisi()
    expect((await tara('muhasebe')).status).toBe(200)
    const t = await bitsin()
    expect(t).toMatchObject({ hata: '', uyarilar: ["1 gelen fatura e-Logo'dan okunamadı; listede e-Logo'da yok görünebilir."] })

    const giden = await oku()
    expect(giden.bakilmayanGun).toBe(0)
    expect(sonuclar(giden)).toEqual({
      [no('D36', 1)]: 'TAMAM',
      [no('D36', 2)]: 'RED',
      [no('D36', 3)]: 'IPTAL',
      [no('D36', 4)]: 'NETSIS_YOK',
      [no('I03', 5)]: 'NETSIS_YOK',
      [kisa(no('D11', 6))]: 'ELOGO_YOK',
      [no('D36', 7)]: 'TAMAM',
    })
    // Netsis'te olmayan faturanın müşterisi, tutarı ve şubesi satış dosyasından
    expect(giden.satirlar.find((x) => x.resmiNo === no('D36', 4))).toMatchObject({ unvan: 'ŞİRİN BÜFE', tutar: 321.5, sube: 4, netsisNo: '' })
    // Netsis'in bozuk saklanan Türkçe harfleri düzelir
    expect(giden.satirlar.find((x) => x.resmiNo === no('D36', 1))).toMatchObject({ unvan: 'ŞİRİN BÜFE', yanit: 3, tarih: BAS })

    const gelen = await oku('&yon=GELEN')
    expect(gelen.satirlar.map((x) => [x.id, x.sonuc, x.sube]).sort()).toEqual([
      ['000000901618991|D2K0001', 'KAGIT', 4],
      ['A-1', 'TAMAM', 6],
      ['A-2', 'TAMAM', 2],
      ['A-3', 'IPTAL', 4],
      ['A-4', 'GECERSIZ', null],
      ['A-5', 'TAMAM', 4],
    ])
    expect(gelen.satirlar.find((x) => x.id === 'A-5')!.elogoTarihi).toBe('2026-11-28')
    expect(gelen.satirlar.find((x) => x.id === 'A-4')).toMatchObject({ unvan: 'SATICI & OĞLU', vergiNo: '1111111111', yanit: 2 })

    expect(await netsisSayisi()).toEqual(once)
    expect([...new Set(logo.istekler)].sort()).toEqual(['GetDocumentData', 'GetDocumentList', 'GetDocumentStatus', 'Login', 'Logout', 'getInvoiceApplicationResponse'].sort())
  })
  it('süzgeç, sayfa ve Excel', async () => {
    const c = await oku('&sube=4&adet=1')
    expect([c.bulunan, c.satirlar.length]).toEqual([5, 1])
    expect((await oku(`&ara=${kisa(no('D36', 2))}`)).satirlar.map((x) => x.sonuc)).toEqual(['RED'])
    const x = await cek('&yon=GELEN', 'muhasebe', '/excel')
    expect(x.status).toBe(200)
    expect(x.headers.get('content-disposition')).toContain(`fatura-eslestirme_gelen_${BAS}_${BIT}.xlsx`)
    expect(Buffer.from(await x.arrayBuffer()).subarray(0, 2).toString()).toBe('PK')
  })
  it('ikinci tarama sonradan gönderileni bulur, yalnızca kesinleşmeyeni sorar', async () => {
    belgeler.push({ ettn: 'G-6', no: no('D11', 6), gun: BIT, yanit: 3 })
    const once = logo.istekler.length
    await tara('muhasebe')
    await bitsin()
    const l = logo.istekler.slice(once)
    // Yalnızca okunamayan tek gelen fatura
    expect(l.filter((x) => x === 'GetDocumentData')).toHaveLength(1)
    expect(l.filter((x) => x === 'GetDocumentStatus')).toHaveLength(1)
    // Yanıtı 0 (yok) olan gidenler G-3, G-4, G-7 ile yeni G-6
    expect(l.filter((x) => x === 'getInvoiceApplicationResponse')).toHaveLength(4)
    expect(sonuclar(await oku())[no('D11', 6)]).toBe('TAMAM')
  })
})
