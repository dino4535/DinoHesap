import type mssql from 'mssql'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { hesabiAc } from '../src/kilit.js'
import { NakitHatasi, aralikDenetle, baslangicDenetle, baslangicYaz, baslangiclar, gonderimDenetle, gonderimGeriAl, gonderimler, istanbulGunu, kasaGunleri, kasaKarsilastir, loomiseGonder, nakitSatirlari } from '../src/nakit.js'
import { ServisHatasi, VARSAYILAN_AYAR, ayarYaz } from '../src/netsis.js'
import { ensureSchema } from '../src/schema.js'
import { silinecekler, veriSil } from '../src/veriSil.js'
import { importFile } from '../src/yukleme.js'
import { dosya, fatura } from './ornek.js'
import { SIL, yerelDb } from './yerelDb.mjs'
import { sunucuAc } from './yerelSunucu.mjs'

const DEPO = 'DIST2K'
/** Beklenen hatanın kodunu ve metnini döner. */
const hata = async (is: () => unknown): Promise<{ kod: number; metin: string }> => {
  try {
    await is()
  } catch (e) {
    if (e instanceof NakitHatasi) return { kod: e.kod, metin: e.message }
    throw e
  }
  throw new Error('hata bekleniyordu')
}
type Hesap = { gun: string; poz: string; girilen?: number; banka?: number | null; durum?: string; yeniden?: number; depo?: string; kapanis?: string }
const hesapYaz = (pool: mssql.ConnectionPool, h: Hesap) =>
  pool.request().query(`INSERT dbo.Mutabakat (SourceFileDate, DepotCode, PositionCode, Mode, TorbaTutari, EnteredAmount, AdjustmentAmount, DiffAmount, BankDepositAmount, Status, YenidenKaydet, CompletedAt)
VALUES ('${h.gun}', '${h.depo ?? DEPO}', '${h.poz}', 'NAKIT', 100, ${h.girilen ?? 100}, 0, 0, ${h.banka ?? 'NULL'}, '${h.durum ?? 'COMPLETED'}', ${h.yeniden ?? 0}, ${h.kapanis ? `'${h.kapanis}'` : 'NULL'})`)

describe('girdi denetimi', () => {
  it('aralık: gerçek takvim günü, sıra ve gün sınırı', async () => {
    const a = (bas: unknown, bit: unknown, depot: unknown = '') => () => aralikDenetle({ bas, bit, depot }, 92)
    expect(a('2025-01-01', '2025-04-02')()).toEqual({ bas: '2025-01-01', bit: '2025-04-02', depo: '' })
    for (const [bas, bit] of [['2025-02-29', '2025-03-01'], ['2025-13-01', '2025-13-01'], ['01.02.2025', '2025-03-01'], ['2025-01-01', undefined], ['2025-01-01T00:00', '2025-01-02'], ['2025-01-02', '2025-01-01'], ['2025-01-01', '2025-04-03']])
      expect((await hata(a(bas, bit))).kod, `${bas} ${bit}`).toBe(400)
    expect((await hata(a('2025-01-01', '2025-01-01', ['A', 'B']))).kod).toBe(400)
    expect((await hata(() => aralikDenetle({ bas: '2025-01-01', bit: '2025-01-01' }, 92, true))).metin).toContain('Depo')
  })
  it('gönderim ve başlangıç gövdesi', async () => {
    const s = { tarih: '2025-01-01', pozisyon: 'P1', tutar: 10.5 }
    const g = { depo: DEPO, tarih: '2025-01-02', fisNo: ' 12 ', aciklama: '', satirlar: [s] }
    expect(gonderimDenetle(g, '2025-01-02')).toEqual({ ...g, fisNo: '12' })
    const kotu: object[] = [
      { depo: '' }, { tarih: '2025-02-30' }, { tarih: '2025-01-03' }, { tarih: '2024-12-31' }, { fisNo: 'x'.repeat(51) }, { aciklama: 'x'.repeat(201) }, { fisNo: 5 }, { satirlar: [] }, { satirlar: 'x' }, { satirlar: [null] },
      { satirlar: [s, { ...s, pozisyon: 'p1 ' }] }, { satirlar: [{ ...s, tutar: '10' }] }, { satirlar: [{ ...s, tutar: 0 }] }, { satirlar: [{ ...s, tutar: 1.005 }] }, { satirlar: [{ ...s, tutar: NaN }] }, { satirlar: [{ ...s, pozisyon: '' }] }, { satirlar: [{ ...s, tarih: '2025-1-1' }] },
      { satirlar: Array.from({ length: 501 }, (_, i) => ({ ...s, pozisyon: `P${i}` })) },
    ]
    for (const k of kotu) expect((await hata(() => gonderimDenetle({ ...g, ...k }, '2025-01-02'))).kod, JSON.stringify(k).slice(0, 80)).toBe(400)
    expect((await hata(() => gonderimDenetle(undefined, '2025-01-02'))).kod).toBe(400)
    expect(baslangicDenetle({ depo: DEPO, tarih: '2025-01-01', tutar: 0 })).toEqual({ depo: DEPO, tarih: '2025-01-01', tutar: 0 })
    for (const tutar of [-1, 1.234, '5', null, Infinity, 1e15]) expect((await hata(() => baslangicDenetle({ depo: DEPO, tarih: '2025-01-01', tutar }))).kod, String(tutar)).toBe(400)
  })
  it('bugün İstanbul saatine göredir', () => {
    expect(istanbulGunu(new Date('2025-01-01T20:59:00Z'))).toBe('2025-01-01')
    expect(istanbulGunu(new Date('2025-01-01T21:01:00Z'))).toBe('2025-01-02')
  })
})

describe('kasa hesabı', () => {
  const bos = { bas: '2025-03-01', bit: '2025-03-04', baslangic: null, hesaplar: [], gonderimler: [], sayilar: [], netsis: null }
  const sutun = (g: Parameters<typeof kasaGunleri>[0]) => kasaGunleri(g).map((x) => x.depodaki)

  it('başlangıç yoksa ilk kapanan hesaptan sayar; hesapsız gün ve hafta sonu gönderimi bakiyeyi taşır', () => {
    const hesaplar = [{ tarih: '2025-02-27', nakit: 50, banka: 0 }, { tarih: '2025-03-01', nakit: 100, banka: 20 }]
    const gonderimler = [{ tarih: '2025-03-03', tutar: 120 }]
    expect(sutun({ ...bos, hesaplar, gonderimler })).toEqual([150, 150, 30, 30])
    expect(sutun({ ...bos, hesaplar: [{ tarih: '2025-03-03', nakit: 10, banka: 0 }] })).toEqual([0, 0, 10, 10])
    expect(kasaGunleri({ ...bos, hesaplar, gonderimler })[2]).toEqual({ tarih: '2025-03-03', nakit: 0, banka: 0, loomis: 120, depodaki: 30, acikHesap: 0, aktarilmayan: 0, netsisGiris: null, netsisCikis: null, netsisBakiye: null, fark: null })
  })
  it('başlangıç gününden önceki nakit ve gönderimler sayılmaz; eski günün parasını taşıyan yeni gönderim düşülür', () => {
    const hesaplar = [{ tarih: '2025-02-20', nakit: 999, banka: 0 }, { tarih: '2025-03-01', nakit: 100, banka: 0 }, { tarih: '2025-03-02', nakit: 40, banka: 0 }]
    const gonderimler = [{ tarih: '2025-02-25', tutar: 500 }, { tarih: '2025-03-01', tutar: 7 }, { tarih: '2025-03-04', tutar: 300 }]
    expect(sutun({ ...bos, baslangic: { tarih: '2025-03-02', tutar: 1000 }, hesaplar, gonderimler })).toEqual([null, 1040, 1040, 740])
    // Başlangıç seçilen aralıktan önceyse aradaki günler de girer
    expect(sutun({ ...bos, baslangic: { tarih: '2025-02-20', tutar: 1 }, hesaplar, gonderimler })).toEqual([593, 633, 633, 333])
  })
  it('kuruşlar kaymaz; Netsis bakiyesi hareketsiz günlerde taşınır', () => {
    const hesaplar = Array.from({ length: 10 }, (_, i) => ({ tarih: `2025-02-${10 + i}`, nakit: 0.1, banka: 0 }))
    const g = kasaGunleri({ ...bos, hesaplar, netsis: { onceki: 0.7, gunler: [{ tarih: '2025-03-02', giris: 0.4, cikis: 0.1 }] } })
    expect(g.map((x) => [x.depodaki, x.netsisGiris, x.netsisCikis, x.netsisBakiye, x.fark])).toEqual([[1, 0, 0, 0.7, -0.3], [1, 0.4, 0.1, 1, 0], [1, 0, 0, 1, 0], [1, 0, 0, 1, 0]])
    // Başlangıçtan önce depo tarafı bilinmez, fark da bilinmez
    expect(kasaGunleri({ ...bos, baslangic: { tarih: '2025-03-03', tutar: 5 }, netsis: { onceki: 5, gunler: [] } }).map((x) => x.fark)).toEqual([null, null, 0, 0])
  })
})

describe('veritabanı', () => {
  let db: Awaited<ReturnType<typeof yerelDb>>
  let pool: mssql.ConnectionPool
  beforeAll(async () => {
    db = await yerelDb()
    pool = db.pool as unknown as mssql.ConnectionPool
    await ensureSchema(pool)
    await pool.request().query("INSERT dbo.PositionRepresentativeMap (PositionCode, RepresentativeName) VALUES ('P1', N'Ayşe Demir')")
  })
  afterAll(() => db?.kapat())

  // Her test ayrı bir ay kullanır.
  let ay = 0
  beforeEach(() => void ay++)
  const gun = (g: number) => `2025-${String(ay).padStart(2, '0')}-${String(g).padStart(2, '0')}`
  const hesap = (g: number, poz: string, ek: Partial<Hesap> = {}) => hesapYaz(pool, { gun: gun(g), poz, ...ek })
  const satir = (g: number, pozisyon: string, tutar = 100) => ({ tarih: gun(g), pozisyon, tutar })
  const gonder = (tarih: number, satirlar: Array<ReturnType<typeof satir>>, ek: object = {}) => loomiseGonder(pool, { depo: DEPO, tarih: gun(tarih), fisNo: 'F-1', aciklama: '', satirlar, ...ek }, 'muhasebe')
  const say = async (tablo: string, sart: string) => Number((await pool.request().query(`SELECT COUNT(*) AS n FROM ${tablo} WHERE ${sart}`)).recordset[0].n)
  const gecerli = (g: number) => say('dbo.LoomisGonderimSatir', `FileDate = '${gun(g)}' AND Iptal = 0`)
  const ac = (g: number, pozisyon: string) => hesabiAc(pool, { tarih: new Date(gun(g)), depo: DEPO, pozisyon }, 'yonetici')

  it('gün listesi: açık, taslak ve yeniden kaydedilecek hesap nakitsiz gelir; Loomis bilgisi eklenir', async () => {
    await importFile(pool, `${gun(1).replaceAll('-', '')}_${DEPO}_SALES.json`, dosya([fatura(`L${ay}`, { pozisyon: 'P1' }), fatura(`M${ay}`, { pozisyon: 'P9' })]), DEPO, 'deneme')
    await hesap(1, 'P1', { girilen: 150.255, banka: 50 })
    await hesap(1, 'P2', { durum: 'DRAFT', banka: 30 })
    await hesap(1, 'P3', { yeniden: 1 })
    await hesap(2, 'P1', { depo: 'DIST2F' })
    const { id } = await gonder(3, [satir(1, 'P1', 100.26)])
    const s = await nakitSatirlari(pool, { bas: gun(1), bit: gun(2), depo: '' })
    const ortak = { tarih: gun(1), depo: DEPO, temsilci: '', nakit: null, banka: 0, loomis: null }
    expect(s).toEqual([
      { ...ortak, pozisyon: 'P1', temsilci: 'Ayşe Demir', nakit: 100.26, banka: 50, loomis: { id, tarih: gun(3), fisNo: 'F-1' } },
      { ...ortak, pozisyon: 'P2' }, { ...ortak, pozisyon: 'P3' }, { ...ortak, pozisyon: 'P9' },
      { ...ortak, tarih: gun(2), depo: 'DIST2F', pozisyon: 'P1', temsilci: 'Ayşe Demir', nakit: 100 },
    ])
    expect(await nakitSatirlari(pool, { bas: gun(1), bit: gun(2), depo: 'DIST2F' })).toHaveLength(1)
  })

  it('uygun olmayan tek satır bile olsa hiçbir şey yazılmaz; neden pozisyonla söylenir', async () => {
    for (const [poz, ek] of [['P1', {}], ['P2', { durum: 'DRAFT' }], ['P3', { yeniden: 1 }], ['P4', { banka: 100 }], ['P5', { depo: 'DIST2F' }]] as Array<[string, Partial<Hesap>]>) await hesap(1, poz, ek)
    const dene = async (s: ReturnType<typeof satir>) => {
      const h = await hata(() => gonder(2, [satir(1, 'P1'), s]))
      expect(h.kod).toBe(409)
      expect(h.metin).toContain(s.pozisyon)
      expect(h.metin).not.toContain('P1')
      return h.metin
    }
    expect(await dene(satir(1, 'P2'))).toContain('kapalı değil')
    expect(await dene(satir(1, 'P3'))).toContain('kapalı değil')
    expect(await dene(satir(1, 'P4'))).toContain('nakdi yok')
    expect(await dene(satir(1, 'P5'))).toContain('kapalı değil')
    expect(await dene(satir(1, 'YOK'))).toContain('kapalı değil')
    await hesap(1, 'P6', { girilen: 1234.5 })
    expect(await dene(satir(1, 'P6', 1234.51))).toContain('1.234,50')
    expect(await gecerli(1)).toBe(0)
    expect(await say('dbo.LoomisGonderim', `Tarih = '${gun(2)}'`)).toBe(0)
  })

  it('en çok 500 satır tek seferde gönderilir', async () => {
    await pool.request().query(`WITH n AS (SELECT TOP 500 ROW_NUMBER() OVER (ORDER BY (SELECT 1)) AS i FROM sys.all_columns)
INSERT dbo.Mutabakat (SourceFileDate, DepotCode, PositionCode, Mode, TorbaTutari, EnteredAmount, AdjustmentAmount, DiffAmount, Status) SELECT '${gun(1)}', '${DEPO}', CONCAT('N', i), 'NAKIT', 1, 0.1, 0, 0, 'COMPLETED' FROM n`)
    expect(await gonder(1, Array.from({ length: 500 }, (_, i) => satir(1, `N${i + 1}`, 0.1)))).toMatchObject({ toplam: 50 })
    expect(await gecerli(1)).toBe(500)
  })

  it('iki kullanıcı aynı pozisyonu aynı anda gönderirse biri reddedilir', async () => {
    await hesap(1, 'P1')
    await hesap(1, 'P2')
    const r = await Promise.allSettled([gonder(1, [satir(1, 'P1')]), gonder(1, [satir(1, 'P1'), satir(1, 'P2')])])
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected'])
    const red = r.find((x) => x.status === 'rejected') as PromiseRejectedResult
    expect(red.reason).toMatchObject({ kod: 409, message: expect.stringMatching(/P1.*zaten/) })
    expect(await say('dbo.LoomisGonderimSatir', `FileDate = '${gun(1)}' AND PositionCode = 'P1'`)).toBe(1)
    expect(await say('dbo.LoomisGonderim', `Tarih = '${gun(1)}'`)).toBe(1)
  })

  it('hesap açma ile gönderim yarışırsa yalnızca biri olur', async () => {
    for (let g = 1; g <= 6; g++) {
      await hesap(g, 'P1')
      const [a, b] = await Promise.allSettled(g % 2 ? [ac(g, 'P1'), gonder(20, [satir(g, 'P1')])] : [gonder(20, [satir(g, 'P1')]), ac(g, 'P1')])
      const [acma, gonderme] = g % 2 ? [a, b] : [b, a]
      const acildi = (acma as PromiseFulfilledResult<string>).value === 'tamam'
      expect(gonderme.status).toBe(acildi ? 'rejected' : 'fulfilled')
      expect(await gecerli(g)).toBe(acildi ? 0 : 1)
    }
  })

  it('gönderilen hesap açılamaz ve silinemez; geri alınınca açılır, geçmiş kalır', async () => {
    const ad = `${gun(1).replaceAll('-', '')}_${DEPO}_SALES.json`
    await importFile(pool, ad, dosya([fatura(`S${ay}`, { pozisyon: 'P1' }), fatura(`T${ay}`, { pozisyon: 'P2' })]), DEPO, 'deneme')
    await hesap(1, 'P1')
    await hesap(1, 'P2')
    const { id, toplam } = await gonder(2, [satir(1, 'P1')], { fisNo: '', aciklama: 'sabah' })
    expect(toplam).toBe(100)
    expect(await ac(1, 'P1')).toBe('loomis')
    const tarih = new Date(gun(1))
    for (const k of [{ tur: 'dosya', dosya: ad }, { tur: 'gun', tarih, depo: DEPO }, { tur: 'gun', tarih, depo: null }, { tur: 'pozisyon', tarih, depo: DEPO, pozisyonlar: ['P2', 'P1'] }] as Parameters<typeof veriSil>[1][])
      expect(await veriSil(pool, k), JSON.stringify(k)).toMatchObject({ durum: 'loomis', mesaj: expect.stringContaining('geri alın') })
    expect((await silinecekler(pool, tarih)).map((x) => [x.kod, x.loomis, x.aktarilmis])).toEqual([['P1', true, false], ['P2', false, false]])
    // Aynı günün gönderilmemiş pozisyonu etkilenmez
    expect(await veriSil(pool, { tur: 'pozisyon', tarih, depo: DEPO, pozisyonlar: ['P2'] })).toMatchObject({ durum: 'tamam', hesap: 1 })

    await gonderimGeriAl(pool, id, 'Yanlış gün seçildi', 'yonetici')
    expect(await hata(() => gonderimGeriAl(pool, id, 'Yanlış gün seçildi', 'yonetici'))).toMatchObject({ kod: 409 })
    expect(await hata(() => gonderimGeriAl(pool, 999_999, 'Yanlış gün seçildi', 'yonetici'))).toMatchObject({ kod: 404 })
    expect((await silinecekler(pool, tarih)).map((x) => x.loomis)).toEqual([false])
    const { id: ikinci } = await gonder(2, [satir(1, 'P1')])
    await gonderimGeriAl(pool, ikinci, 'Yine yanlış', 'yonetici')
    expect(await ac(1, 'P1')).toBe('tamam')
    expect(await veriSil(pool, { tur: 'gun', tarih, depo: null })).toMatchObject({ durum: 'tamam', hesap: 1 })

    const l = await gonderimler(pool, { bas: gun(1), bit: gun(28), depo: DEPO })
    expect(l.map((x) => x.id)).toEqual([ikinci, id])
    expect(l[1]).toEqual({
      id, depo: DEPO, tarih: gun(2), fisNo: '', aciklama: 'sabah', toplam: 100, gonderen: 'muhasebe', zaman: expect.stringMatching(/T.*Z$/),
      iptal: { eden: 'yonetici', zaman: expect.stringMatching(/T.*Z$/), neden: 'Yanlış gün seçildi' }, satirlar: [{ tarih: gun(1), pozisyon: 'P1', temsilci: 'Ayşe Demir', tutar: 100, kupurler: null }],
    })
    expect(await gonderimler(pool, { bas: gun(1), bit: gun(28), depo: 'DIST2F' })).toEqual([])
  })

  it('gönderim, hesap kapanışında sayılan banknotlarla gelir; geri alınınca gelmez', async () => {
    const banknot = (poz: string, json: string) => pool.request().input('j', json).query(`UPDATE dbo.Mutabakat SET CashJson = @j WHERE SourceFileDate = '${gun(1)}' AND PositionCode = '${poz}'`)
    for (const p of ['P1', 'P2', 'P3', 'P4']) await hesap(1, p, { girilen: 212.5 })
    await banknot('P1', '{"banknoteCounts":{"200":1,"100":0,"10":"1","1":2.5,"500":3,"5":-1,"20":"x"},"counterSelections":[{"receiptId":"1"}]}')
    await banknot('P2', 'bozuk')
    await banknot('P3', '{"counterSelections":[]}')
    const { id } = await gonder(2, ['P1', 'P2', 'P3', 'P4'].map((p) => satir(1, p, 212.5)))
    const oku = async () => (await gonderimler(pool, { bas: gun(1), bit: gun(28), depo: DEPO }))[0].satirlar.map((x) => x.kupurler)
    expect(await oku()).toEqual([{ 200: 1, 100: 0, 50: 0, 20: 0, 10: 1, 5: 0, 1: 2.5 }, null, null, null])
    // Geri alınan hesap yeniden sayılmış olabilir; eski gönderime yeni sayım yazılmaz
    await gonderimGeriAl(pool, id, 'Yanlış gün seçildi', 'yonetici')
    expect(await oku()).toEqual([null, null, null, null])
  })

  it('kasa karşılaştırması: açık ve aktarılmayan sayıları, Netsis sütunları, başlangıç', async () => {
    await ayarYaz(pool, { ...VARSAYILAN_AYAR, sirket: 'TEST_A', depolar: { DIST2K: VARSAYILAN_AYAR.depolar.DIST2K } }, 'd')
    await hesap(1, 'P1', { girilen: 300, banka: 100, kapanis: `${gun(2)}T10:00:00` })
    for (const p of ['P2', 'P3', 'P4', 'P5']) await hesap(1, p, { girilen: 0, kapanis: `${gun(2)}T10:00:00` })
    await hesap(1, 'P6', { durum: 'DRAFT' })
    await gonder(2, [satir(1, 'P1', 200)])
    const is = (poz: string, sirket: string, tur: string, durum: string, zaman = `${gun(2)}T11:00:00`) =>
      pool.request().query(`INSERT dbo.NetsisAktarim (Tur, Sirket, FileDate, DepotCode, PositionCode, Durum, SubeJson, Kullanici, Baslangic) VALUES ('${tur}', '${sirket}', '${gun(1)}', '${DEPO}', '${poz}', '${durum}', '{}', 'd', '${zaman}')`)
    await is('P1', 'TEST_A', 'AKTAR', 'EKSIK')
    await is('P1', 'TEST_A', 'AKTAR', 'TAMAM')
    await is('P2', 'TEST_B', 'AKTAR', 'TAMAM')
    await is('P3', 'TEST_A', 'AKTAR', 'TAMAM')
    await is('P3', 'TEST_A', 'GERIAL', 'GERIALINDI')
    await is('P4', 'TEST_A', 'AKTAR', 'EKSIK')
    // Aktarımdan sonra açılıp yeniden kapatılmış
    await is('P5', 'TEST_A', 'AKTAR', 'TAMAM', `${gun(2)}T09:00:00`)

    const a = { bas: gun(1), bit: gun(3), depo: DEPO }
    await baslangicYaz(pool, { depo: DEPO, tarih: gun(28), tutar: 1 }, 'ilk')
    await baslangicYaz(pool, { depo: DEPO, tarih: gun(1), tutar: 50.5 }, 'muhasebe')
    expect((await baslangiclar(pool)).filter((x) => x.depo === DEPO)).toEqual([{ depo: DEPO, tarih: gun(1), tutar: 50.5, giren: 'muhasebe', zaman: expect.stringMatching(/Z$/) }])
    let sorulan: unknown
    const r = await kasaKarsilastir(pool, a, async (x) => {
      sorulan = x
      return { kasaAdi: 'KASA', onceki: 50.5, gunler: [{ tarih: gun(1), giris: 300, cikis: 100 }], digerHareket: 3, devirTarihi: null, devirTutari: 0 }
    })
    expect(sorulan).toEqual({ sirket: 'TEST_A', kasa: 'GAZ01', bas: gun(1), bit: gun(3) })
    expect(r).toMatchObject({ depo: DEPO, sirket: 'TEST_A', kasa: 'GAZ01', baslangic: { tarih: gun(1), tutar: 50.5 }, netsis: { durum: 'tamam', kasaAdi: 'KASA', digerHareket: 3, devirTarihi: null, devirTutari: 0 } })
    expect(r.gunler).toEqual([
      { tarih: gun(1), nakit: 200, banka: 100, loomis: 0, depodaki: 250.5, acikHesap: 1, aktarilmayan: 4, netsisGiris: 300, netsisCikis: 100, netsisBakiye: 250.5, fark: 0 },
      { tarih: gun(2), nakit: 0, banka: 0, loomis: 200, depodaki: 50.5, acikHesap: 0, aktarilmayan: 0, netsisGiris: 0, netsisCikis: 0, netsisBakiye: 250.5, fark: 200 },
      { tarih: gun(3), nakit: 0, banka: 0, loomis: 0, depodaki: 50.5, acikHesap: 0, aktarilmayan: 0, netsisGiris: 0, netsisCikis: 0, netsisBakiye: 250.5, fark: 200 },
    ])

    // Netsis yoksa sıfır değil boş; depo tarafı yine dolu
    const bos = { netsisGiris: null, netsisCikis: null, netsisBakiye: null, fark: null }
    const kapali = await kasaKarsilastir(pool, a, async () => {
      throw new ServisHatasi('Netsis kontrol servisine ulaşılamadı')
    })
    expect(kapali.netsis).toEqual({ durum: 'hata', mesaj: 'Netsis kontrol servisine ulaşılamadı' })
    expect(kapali.gunler[0]).toMatchObject({ nakit: 200, depodaki: 250.5, ...bos })
    expect((await kasaKarsilastir(pool, a, async () => ({}) as never)).netsis.durum).toBe('hata')
    // Önceden kaydedilmiş ortak kasa: başka şubenin parası bu deponunmuş gibi gösterilmez
    await ayarYaz(pool, { ...VARSAYILAN_AYAR, sirket: 'TEST_A', depolar: { DIST2K: VARSAYILAN_AYAR.depolar.DIST2K, DIST2F: { ...VARSAYILAN_AYAR.depolar.DIST2F, kasa: 'gaz01' } } }, 'd')
    const ortak = await kasaKarsilastir(pool, a, async () => {
      throw new Error('sorulmamalı')
    })
    expect(ortak.netsis).toEqual({ durum: 'hata', mesaj: expect.stringMatching(/GAZ01.*DIST2F/) })
    expect(ortak.gunler[0]).toMatchObject({ nakit: 200, ...bos })
    const kasasiz = await kasaKarsilastir(pool, { ...a, depo: 'DIST_BOS' }, async () => {
      throw new Error('sorulmamalı')
    })
    expect(kasasiz).toMatchObject({ kasa: '', netsis: { durum: 'hata', mesaj: expect.stringContaining('kasa') } })
    expect(kasasiz.gunler[0]).toMatchObject({ depodaki: 0, ...bos })
  })
})

describe('sunucu', () => {
  let s: Awaited<ReturnType<typeof sunucuAc>>
  const token: Record<string, string> = {}
  const json = { 'Content-Type': 'application/json' }
  const iste = async (yol: string, govde?: unknown, kim = 'muhasebe', method = govde ? 'POST' : 'GET') => {
    const r = await fetch(s.adres + yol, { method, headers: { ...json, ...(kim ? { Authorization: `Bearer ${token[kim]}` } : {}) }, body: govde ? JSON.stringify(govde) : undefined })
    const metin = await r.text()
    return { durum: r.status, metin, veri: metin.startsWith('{') ? JSON.parse(metin) : undefined }
  }
  const G = '2025-05-05'
  const Q = `bas=${G}&bit=${G}&depot=${DEPO}`
  const gonderim = { depo: DEPO, tarih: G, fisNo: '7', aciklama: '', satirlar: [{ tarih: G, pozisyon: 'P1', tutar: 100 }] }

  beforeAll(async () => {
    s = await sunucuAc(3211)
    for (const [kim, rol] of [['yonetici', 'ADMIN'], ['muhasebe', 'PLAN_MUHASEBE'], ['sef', 'SHEF'], ['temsilci', 'TEMSILCI']]) {
      const kimlik = { userName: kim, password: 'deneme-1234' }
      const govde = JSON.stringify({ ...kimlik, roleCode: rol, pozisyonlar: rol === 'TEMSILCI' ? ['P1'] : undefined })
      await fetch(`${s.adres}/api/users`, { method: 'POST', headers: { ...json, 'x-admin-secret': s.adminSecret }, body: govde })
      token[kim] = ((await (await fetch(`${s.adres}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify(kimlik) })).json()) as { token: string }).token
    }
    const pool = s.db.pool as unknown as mssql.ConnectionPool
    await ayarYaz(pool, { ...VARSAYILAN_AYAR, sirket: 'TEST_YOK_BOYLE' }, 'd')
    await hesapYaz(pool, { gun: G, poz: 'P1' })
  })
  afterAll(() => s?.kapat())

  it('yalnızca yönetici ve muhasebe kullanır; oturumsuz 401', async () => {
    const uclar: Array<[string, unknown?, string?]> = [[`/api/nakit?${Q}`], [`/api/nakit/loomis?${Q}`], ['/api/nakit/loomis', gonderim], ['/api/nakit/loomis/1/geri-al', { neden: 'deneme' }], ['/api/nakit/baslangic'], ['/api/nakit/baslangic', { depo: DEPO, tarih: G, tutar: 5 }, 'PUT'], [`/api/nakit/kasa?${Q}`]]
    for (const [yol, govde, yontem] of uclar) {
      for (const kim of ['sef', 'temsilci']) expect((await iste(yol, govde, kim, yontem)).durum, `${kim} ${yol}`).toBe(403)
      // Temsilciyi uçtan önce izin listesi durdurur
      expect((await iste(yol, govde, 'temsilci', yontem)).metin).toBe('Bu işlem için yetkiniz yok')
      expect((await iste(yol, govde, '', yontem)).durum, yol).toBe(401)
    }
    expect((await iste(`/api/nakit?${Q}`, undefined, 'yonetici')).durum).toBe(200)
  })

  it('gönderim baştan sona: liste, gönderme, kilitler, geri alma', async () => {
    expect((await iste(`/api/nakit?${Q}`)).veri).toMatchObject({ ok: true, satirlar: [{ pozisyon: 'P1', nakit: 100, loomis: null }] })
    expect((await iste('/api/nakit?bas=2025-02-30&bit=2025-03-01')).durum).toBe(400)
    expect((await iste('/api/nakit/loomis', { ...gonderim, satirlar: [] })).durum).toBe(400)
    const yarin = istanbulGunu(new Date(Date.now() + 86_400_000))
    expect(await iste('/api/nakit/loomis', { ...gonderim, tarih: yarin })).toMatchObject({ durum: 400, metin: expect.stringContaining('ileri') })
    const r = await iste('/api/nakit/loomis', gonderim)
    expect(r.veri).toMatchObject({ ok: true, toplam: 100 })
    expect(await iste('/api/nakit/loomis', gonderim, 'yonetici')).toMatchObject({ durum: 409, metin: expect.stringContaining('P1') })

    const ac = { sourceFileDate: G, depotCode: DEPO, positionCode: 'P1', gerekce: 'deneme açma' }
    expect(await iste('/api/mutabakat/reopen', ac, 'yonetici')).toMatchObject({ durum: 409, metin: "Bu hesabın nakdi Loomis'e gönderildi. Önce Nakit Takibi ekranından gönderimi geri alın." })
    const sil = { tur: 'gun', tarih: G, depo: DEPO }
    expect(await iste('/api/admin/veri', sil, 'yonetici', SIL)).toMatchObject({ durum: 409, metin: expect.stringContaining('Loomis') })
    expect((await iste(`/api/admin/veri?date=${G}`, undefined, 'yonetici')).veri.pozisyonlar[0]).toMatchObject({ kod: 'P1', loomis: true })

    const geri = `/api/nakit/loomis/${r.veri.id}/geri-al`
    expect((await iste(geri, { neden: ' kısa ' })).durum).toBe(400)
    expect((await iste('/api/nakit/loomis/abc/geri-al', { neden: 'yanlış gün' })).durum).toBe(404)
    expect((await iste(geri, { neden: 'yanlış gün' })).durum).toBe(200)
    expect((await iste(geri, { neden: 'yanlış gün' })).durum).toBe(409)
    expect((await iste(`/api/nakit/loomis?${Q}`)).veri.gonderimler).toMatchObject([{ gonderen: 'muhasebe', iptal: { eden: 'muhasebe', neden: 'yanlış gün' } }])
    expect((await iste('/api/mutabakat/reopen', ac, 'yonetici')).durum).toBe(200)
  })

  it('başlangıç yazılır; Netsis okunamazsa kasa yine 200 döner', async () => {
    expect((await iste('/api/nakit/baslangic', { depo: DEPO, tarih: G, tutar: 5.5 }, 'muhasebe', 'PUT')).durum).toBe(200)
    expect((await iste('/api/nakit/baslangic')).veri.baslangiclar).toMatchObject([{ depo: DEPO, tarih: G, tutar: 5.5, giren: 'muhasebe' }])
    expect((await iste(`/api/nakit/kasa?bas=${G}&bit=${G}`)).durum).toBe(400)
    const r = await iste(`/api/nakit/kasa?${Q}`)
    expect(r).toMatchObject({ durum: 200, veri: { ok: true, netsis: { durum: 'hata' }, gunler: [{ depodaki: 5.5, netsisBakiye: null, fark: null }] } })
    expect(r.veri.netsis.mesaj).not.toBe('')
  })
})
