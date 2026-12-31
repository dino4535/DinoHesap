import mssql from 'mssql'
import {
  elogoGelenIcerikleri,
  elogoGelenleri,
  elogoKepIptalleri,
  elogoSirasi,
  elogoYanitTopla,
  type ElogoAyari,
  type ElogoYaniti,
  type GelenFatura,
} from './elogo.js'
import { BITTI, gunuTara } from './faturaKontrol.js'
import { gibHatasi } from './iptalFatura.js'
import { ayarOku, servisCagir } from './netsis.js'
import type { Db } from './ortak.js'
import type { Sayfa, Sutun } from './xlsx.js'

/**
 * Netsis'teki bütün şubelerin gelen ve giden faturaları ile e-Logo'daki belgeler iki yönlü karşılaştırılır.
 * İkisinden de yalnızca okunur. Cevabın biçimi src/data/faturaEslestirme.ts ile aynıdır.
 */
export type Yon = 'GIDEN' | 'GELEN'
export type Sonuc =
  | 'TAMAM'
  | 'ELOGO_YOK'
  | 'NETSIS_YOK'
  | 'RED'
  | 'IPTAL'
  | 'HATALI'
  | 'TUTAR_FARKLI'
  /** e-Logo'da geçersiz (red, iptal, hatalı) ve Netsis'te de yok: beklenen durum */
  | 'GECERSIZ'
  /** Numarası e-belge biçiminde değil; e-Logo'da aranmaz */
  | 'KAGIT'
  /** Faturanın günü e-Logo'da henüz taranmadı */
  | 'BAKILMADI'
export const SORUNLAR: Sonuc[] = ['NETSIS_YOK', 'ELOGO_YOK', 'RED', 'IPTAL', 'HATALI', 'TUTAR_FARKLI']
const SONUCLAR: Sonuc[] = [...SORUNLAR, 'TAMAM', 'GECERSIZ', 'KAGIT', 'BAKILMADI']

export type NetsisFaturasi = {
  sube: number
  /** 1 satış (giden), 2 alış (gelen) */
  yon: string
  no: string
  gibNo: string
  cariKod: string
  cariAd: string
  vergiNo: string
  tarih: string
  /** 1 kapalı, 2 açık, 4 iade */
  tipi: number
  tutar: number
}
export type ElogoKaydi = {
  ettn: string
  no: string
  gun: string
  tur: 'E_FATURA' | 'E_ARSIV'
  kod: number | null
  aciklama: string
  iptal: boolean
  yanit: ElogoYaniti | null
  vergiNo: string
  unvan: string
  tutar: number | null
  paraBirimi: string
  senaryo: string
}
export type EslesmeSatiri = {
  /** Listede tekrarlanmayan anahtar */
  id: string
  sonuc: Sonuc
  sube: number | null
  netsisNo: string
  resmiNo: string
  tarih: string
  /** Netsis'teki tarih e-belgenin gününden farklıysa e-belgenin günü */
  elogoTarihi: string
  cariKod: string
  unvan: string
  vergiNo: string
  tutar: number | null
  elogoTutar: number | null
  iade: boolean
  tur: ElogoKaydi['tur'] | null
  kod: number | null
  aciklama: string
  yanit: ElogoYaniti | null
  senaryo: string
  not: string
}

/**
 * Resmî numara 16 hanedir: 3 hane seri, 4 hane yıl, 9 hane sıra. Netsis'te 15 hane tutulur ve atılan hane programa göre değişir:
 * sıranın ilk hanesi (D11 2026 00011859) ya da yılın ilk hanesi (D11 026 000003515). Üçü de aynı anahtara iner.
 * Bu düzene uymayan 16 haneli numaralar (AA20210000541512 gibi) olduğu gibi karşılaştırılır.
 */
export function numaraAnahtari(numara: string): string | null {
  const n = numara.trim().toUpperCase()
  const m =
    /^([A-Z0-9]{3})(20\d\d)(\d{8,9})$/.exec(n) ?? (n.length === 15 ? /^([A-Z0-9]{3})(0\d\d)(\d{9})$/.exec(n) : null)
  if (!m || m[1] === '000') return /^(?!000)[A-Z0-9]{16}$/.test(n) ? n : null
  return `${m[1]}|${m[2].length === 3 ? `2${m[2]}` : m[2]}|${m[3].slice(-8)}`
}
/** Resmî numaranın Netsis'te bulunabileceği yazılışlar */
export const netsisYazilislari = (no: string) =>
  no.length === 16 ? [no, no.slice(0, 7) + no.slice(8), no.slice(0, 3) + no.slice(4)] : [no]

const anahtarlar = (n: NetsisFaturasi) => [
  ...new Set([numaraAnahtari(n.no), numaraAnahtari(n.gibNo)].filter((x) => x !== null)),
]
const gecersiz = (e: ElogoKaydi): Sonuc | null =>
  e.iptal ? 'IPTAL' : e.yanit === 2 ? 'RED' : e.tur === 'E_FATURA' && gibHatasi(e.kod) ? 'HATALI' : null
const TUTAR_PAYI = 1
const rakam = (x: string) => x.replace(/\D/g, '')

/** Vergi numaraları karşılaştırılabiliyorsa aynı mı; biri boşsa ya da biri VKN öteki TCKN ise bilinmez (null). */
function ayniSatici(n: NetsisFaturasi, e: ElogoKaydi): boolean | null {
  const [a, b] = [rakam(n.vergiNo), rakam(e.vergiNo)]
  return a && b && a.length === b.length ? a === b : null
}
const ayniTutar = (n: NetsisFaturasi, e: ElogoKaydi) => e.tutar !== null && Math.abs(n.tutar - e.tutar) <= TUTAR_PAYI

const satir = (
  n: NetsisFaturasi | null,
  e: ElogoKaydi | null,
  sonuc: Sonuc,
  sube: number | null,
  not = '',
): EslesmeSatiri => ({
  id: e?.ettn ?? `${n!.no}|${n!.cariKod}`,
  sonuc,
  sube: n?.sube ?? sube,
  netsisNo: n?.no ?? '',
  resmiNo: e?.no ?? '',
  tarih: n?.tarih ?? e!.gun,
  elogoTarihi: n && e && n.tarih !== e.gun ? e.gun : '',
  cariKod: n?.cariKod ?? '',
  unvan: n?.cariAd || (e?.unvan ?? ''),
  vergiNo: n?.vergiNo || (e?.vergiNo ?? ''),
  tutar: n ? n.tutar : (e?.tutar ?? null),
  elogoTutar: e?.tutar ?? null,
  iade: n?.tipi === 4,
  tur: e?.tur ?? null,
  kod: e?.kod ?? null,
  aciklama: e?.aciklama ?? '',
  yanit: e?.yanit ?? null,
  senaryo: e?.senaryo ?? '',
  not,
})

/** Netsis faturalarına e-Logo belgelerini bağlar. Dönen haritada bağlanmayan fatura yoktur. */
export function bagla(yon: Yon, netsis: NetsisFaturasi[], elogo: ElogoKaydi[]) {
  const belgeler = new Map<string, ElogoKaydi[]>()
  for (const e of elogo) {
    const k = numaraAnahtari(e.no)
    if (k) belgeler.set(k, [...(belgeler.get(k) ?? []), e])
  }
  const bag = new Map<NetsisFaturasi, ElogoKaydi>()
  const kullanilan = new Set<ElogoKaydi>()
  const adaylar = (n: NetsisFaturasi) => anahtarlar(n).flatMap((k) => belgeler.get(k) ?? [])

  if (yon === 'GIDEN') {
    // Kendi serilerimizde numara tektir. Hata alıp yeniden gönderilen faturanın birden çok ETTN'si olabilir; geçerli olan alınır.
    for (const n of netsis) {
      const l = adaylar(n)
      if (l.length === 0) continue
      bag.set(n, l.find((e) => e.kod === BITTI && !gecersiz(e)) ?? l.find((e) => !gecersiz(e)) ?? l[0])
      for (const e of l) kullanilan.add(e)
    }
    return { bag, kullanilan }
  }

  // Gelen faturada aynı numara başka satıcılarda da bulunur (GIB2026… gibi); satıcı, bilinmiyorsa tutar da tutmalı.
  const al = (n: NetsisFaturasi, e: ElogoKaydi | undefined) => {
    if (!e) return
    bag.set(n, e)
    kullanilan.add(e)
  }
  const bos = (n: NetsisFaturasi) => adaylar(n).filter((e) => !kullanilan.has(e))
  for (const n of netsis)
    al(
      n,
      bos(n).find((e) => ayniSatici(n, e) === true),
    )
  for (const n of netsis)
    if (!bag.has(n))
      al(
        n,
        bos(n).find((e) => ayniSatici(n, e) === null && ayniTutar(n, e)),
      )
  // Kalan tek fatura ile aynı günkü tek belge: satıcı doğrulanamadı, tutar farkı sonuçta gösterilir.
  // Gün de farklıysa başka satıcının aynı numaralı faturasıdır (GİB portalında herkesin numarası 1'den başlar).
  const kalan = netsis.filter((n) => !bag.has(n))
  const sayi = new Map<string, number>()
  for (const n of kalan) for (const k of anahtarlar(n)) sayi.set(k, (sayi.get(k) ?? 0) + 1)
  for (const n of kalan) {
    const l = bos(n).filter((e) => ayniSatici(n, e) === null && e.gun === n.tarih)
    if (l.length === 1 && anahtarlar(n).every((k) => sayi.get(k) === 1)) al(n, l[0])
  }
  return { bag, kullanilan }
}

export type SatisBilgisi = { cariKod: string; unvan: string; tutar: number; iptal: boolean; sube: number | null }
/**
 * netsis: aralıktaki faturalar ile e-Logo'da görülüp başka tarihte bulunanlar. elogo: çevre günler dahil bilinen belgeler.
 * bakildi: günün belgeleri e-Logo'dan alınmış mı. satis: giden belgenin satış dosyasındaki bilgisi (resmî numaraya göre).
 */
export function eslestir(a: {
  yon: Yon
  bas: string
  bit: string
  netsis: NetsisFaturasi[]
  elogo: ElogoKaydi[]
  bakildi: (gun: string) => boolean
  satis: ReadonlyMap<string, SatisBilgisi>
}): EslesmeSatiri[] {
  const icinde = (gun: string) => gun >= a.bas && gun <= a.bit
  const { bag, kullanilan } = bagla(a.yon, a.netsis, a.elogo)
  // Serinin hangi şubeye ait olduğu, Netsis'teki faturalardan öğrenilir.
  const seri = new Map<string, number>()
  if (a.yon === 'GIDEN') for (const n of a.netsis) if (!seri.has(n.no.slice(0, 3))) seri.set(n.no.slice(0, 3), n.sube)

  const l: EslesmeSatiri[] = []
  for (const n of a.netsis) {
    const e = bag.get(n)
    if (!icinde(n.tarih) && !(e && icinde(e.gun))) continue
    if (!e)
      l.push(
        satir(n, null, anahtarlar(n).length === 0 ? 'KAGIT' : a.bakildi(n.tarih) ? 'ELOGO_YOK' : 'BAKILMADI', null),
      )
    else
      l.push(
        satir(
          n,
          e,
          gecersiz(e) ?? (e.tutar !== null && e.paraBirimi === 'TRY' && !ayniTutar(n, e) ? 'TUTAR_FARKLI' : 'TAMAM'),
          null,
        ),
      )
  }
  for (const e of a.elogo) {
    if (kullanilan.has(e) || !icinde(e.gun)) continue
    const s = a.satis.get(e.no)
    const x = satir(
      null,
      e,
      gecersiz(e) ? 'GECERSIZ' : 'NETSIS_YOK',
      s?.sube ?? seri.get(e.no.slice(0, 3)) ?? null,
      s?.iptal ? 'Satış dosyasında iptal' : '',
    )
    l.push(s ? { ...x, cariKod: s.cariKod, unvan: s.unvan, tutar: s.tutar } : x)
  }
  const sira = new Map(SONUCLAR.map((s, i) => [s, i]))
  return l.sort(
    (x, y) =>
      sira.get(x.sonuc)! - sira.get(y.sonuc)! ||
      y.tarih.localeCompare(x.tarih) ||
      (x.sube ?? 99) - (y.sube ?? 99) ||
      (x.netsisNo || x.resmiNo).localeCompare(y.netsisNo || y.resmiNo),
  )
}

// ---- veri

export type Istek = { bas: string; bit: string; yon: Yon; sirket: string }
export type Eslesme = {
  satirlar: EslesmeSatiri[]
  sirket: string
  veritabanlari: string[]
  /** e-Logo'da taranmamış gün sayısı */ bakilmayanGun: number
}

const metin = (x: unknown) => String(x ?? '').trim()
const gunEkle = (gun: string, n: number) => new Date(Date.parse(gun) + n * 86_400_000).toISOString().slice(0, 10)
const gunListesi = (bas: string, bit: string) => {
  const l: string[] = []
  for (let g = bas; g <= bit; g = gunEkle(g, 1)) l.push(g)
  return l
}
const gun = (x: unknown) => new Date(String(x))

/** Verilen yılın canlı veritabanı; bulunamazsa aktarım yapılan şirket. Yalnızca okunur. */
export function varsayilanSirket(adlar: string[], ayar: { sirket: string; cariVeritabani?: string }, yil: string) {
  const uygun = (x: string) => !/^TEST/i.test(x) && x.endsWith(yil)
  const cari = ayar.cariVeritabani ?? ''
  return (uygun(cari) ? cari : [...adlar].sort().find(uygun)) ?? ayar.sirket
}

/** Gün bitmeden yapılan tarama eksik olabilir. */
const bitince = (g: string) => Date.parse(`${gunEkle(g, 1)}T00:00:00+03:00`)
async function taranmisGunler(db: Db, yon: Yon, bas: string, bit: string) {
  const r = await db
    .request()
    .input('Bas', mssql.Date, gun(bas))
    .input('Bit', mssql.Date, gun(bit))
    .query(
      `SELECT CONVERT(CHAR(10), Gun, 23) AS gun, Zaman FROM ${yon === 'GIDEN' ? 'dbo.ElogoTarama' : 'dbo.ElogoGelenTarama'} WHERE Gun BETWEEN @Bas AND @Bit`,
    )
  return new Set(
    (r.recordset as Array<{ gun: string; Zaman: Date }>)
      .filter((x) => new Date(x.Zaman).getTime() >= bitince(x.gun))
      .map((x) => x.gun),
  )
}

async function elogoKayitlari(db: Db, yon: Yon, bas: string, bit: string): Promise<ElogoKaydi[]> {
  const istek = db.request().input('Bas', mssql.Date, gun(bas)).input('Bit', mssql.Date, gun(bit))
  const r =
    yon === 'GIDEN'
      ? await istek.query(
          `SELECT Ettn, FaturaNo, CONVERT(CHAR(10), Gun, 23) AS gun, Tur, Kod, Aciklama, CASE WHEN Iptal = 1 OR KepIptal = 1 THEN 1 ELSE 0 END AS iptal, Yanit FROM dbo.ElogoBelge WHERE Gun BETWEEN @Bas AND @Bit`,
        )
      : await istek.query(
          `SELECT Ettn, FaturaNo, CONVERT(CHAR(10), Gun, 23) AS gun, 'E_FATURA' AS Tur, CASE WHEN KepIptal = 1 THEN 1 ELSE 0 END AS iptal, Yanit, VergiNo, Unvan, Tutar, ParaBirimi, Senaryo FROM dbo.ElogoGelen WHERE Gun BETWEEN @Bas AND @Bit`,
        )
  return (r.recordset as Array<Record<string, unknown>>).map((x) => ({
    ettn: metin(x.Ettn),
    no: metin(x.FaturaNo),
    gun: metin(x.gun),
    tur: x.Tur === 'E_ARSIV' ? 'E_ARSIV' : 'E_FATURA',
    kod: x.Kod == null ? null : Number(x.Kod),
    aciklama: metin(x.Aciklama),
    iptal: Number(x.iptal) === 1,
    yanit: x.Yanit == null ? null : (Number(x.Yanit) as ElogoYaniti),
    vergiNo: metin(x.VergiNo),
    unvan: metin(x.Unvan),
    tutar: x.Tutar == null ? null : Number(x.Tutar),
    paraBirimi: metin(x.ParaBirimi),
    senaryo: metin(x.Senaryo),
  }))
}

async function satisBilgileri(db: Db, bas: string, bit: string, subeler: Record<string, { sube: number }>) {
  const r = await db
    .request()
    .input('Bas', mssql.Date, gun(bas))
    .input('Son', mssql.Date, gun(gunEkle(bit, 1)))
    .query(`SELECT i.legal_number AS no, i.customer_code AS cariKod, c.registered_name AS unvan, i.net_amount AS tutar, i.status AS durum, i.source_depot_code AS depo
FROM dist2k.FACT_INVOICE i LEFT JOIN dist2k.DIM_CUSTOMER c ON c.customer_code = i.customer_code WHERE i.issue_date >= @Bas AND i.issue_date < @Son`)
  return new Map(
    (r.recordset as Array<Record<string, unknown>>).map((x) => [
      metin(x.no),
      {
        cariKod: metin(x.cariKod),
        unvan: metin(x.unvan),
        tutar: Number(x.tutar) || 0,
        iptal: x.durum === 'X',
        sube: subeler[metin(x.depo)]?.sube ?? null,
      } satisfies SatisBilgisi,
    ]),
  )
}

const netsisOku = async (govde: object) =>
  (await servisCagir<{ faturalar: NetsisFaturasi[] }>('/fatura-listesi', JSON.stringify(govde), 120)).faturalar

/** Netsis'te tarihi farklı girilmiş faturalar en çok bu kadar gün uzakta aranır (gelen fatura geç girilebilir). */
const CEVRE: Record<Yon, number> = { GIDEN: 3, GELEN: 92 }

export async function eslesmeHazirla(db: Db, i: Istek): Promise<Eslesme> {
  const ayar = await ayarOku(db)
  const { adlar } = await servisCagir<{ adlar: string[] }>('/veritabanlari', undefined, 60)
  const sirket = i.sirket || varsayilanSirket(adlar, ayar, i.bit.slice(0, 4))
  const yonKodu = i.yon === 'GIDEN' ? '1' : '2'
  const [liste, elogo, taranan, satis] = await Promise.all([
    netsisOku({ sirket, yon: yonKodu, bas: i.bas, bit: i.bit }),
    elogoKayitlari(db, i.yon, gunEkle(i.bas, -CEVRE[i.yon]), gunEkle(i.bit, CEVRE[i.yon])),
    taranmisGunler(db, i.yon, i.bas, i.bit),
    i.yon === 'GIDEN' ? satisBilgileri(db, i.bas, i.bit, ayar.depolar) : new Map<string, SatisBilgisi>(),
  ])
  // e-Logo'da olup aralıkta bulunamayanlar Netsis'e başka tarihle girilmiş olabilir; numarasıyla bütün yılda aranır.
  const { kullanilan } = bagla(i.yon, liste, elogo)
  const aranan = elogo
    .filter((e) => !kullanilan.has(e) && e.gun >= i.bas && e.gun <= i.bit)
    .flatMap((e) => netsisYazilislari(e.no))
  const var_ = new Set(liste.map((x) => `${x.no}|${x.cariKod}`))
  const baska =
    aranan.length > 0
      ? (await netsisOku({ sirket, yon: yonKodu, nolar: [...new Set(aranan)] })).filter(
          (x) => !var_.has(`${x.no}|${x.cariKod}`),
        )
      : []
  return {
    sirket,
    veritabanlari: adlar,
    bakilmayanGun: gunListesi(i.bas, i.bit).filter((g) => !taranan.has(g)).length,
    satirlar: eslestir({ ...i, netsis: [...liste, ...baska], elogo, bakildi: (g) => taranan.has(g), satis }),
  }
}

// ---- e-Logo taraması

export type Ilerleme = (adim: string, yapilan: number, toplam: number) => void

const gelenYaz = (pool: mssql.ConnectionPool, f: GelenFatura) =>
  pool
    .request()
    .input('Ettn', mssql.NVarChar(64), f.ettn)
    .input('No', mssql.NVarChar(64), f.no)
    .input('Gun', mssql.Date, gun(f.gun))
    .input('VergiNo', mssql.NVarChar(20), f.vergiNo)
    .input('Unvan', mssql.NVarChar(300), f.unvan.slice(0, 300))
    .input('Tutar', mssql.Decimal(18, 2), f.tutar)
    .input('ParaBirimi', mssql.NVarChar(3), f.paraBirimi)
    .input('Senaryo', mssql.NVarChar(40), f.senaryo)
    .query(
      `IF NOT EXISTS (SELECT 1 FROM dbo.ElogoGelen WHERE Ettn = @Ettn) INSERT dbo.ElogoGelen (Ettn, FaturaNo, Gun, VergiNo, Unvan, Tutar, ParaBirimi, Senaryo) VALUES (@Ettn, @No, @Gun, @VergiNo, @Unvan, @Tutar, @ParaBirimi, @Senaryo)`,
    )
    .then(() => undefined)

/** Yanıtı kesinleşmemiş (hiç sorulmamış ya da "yanıt yok") faturaların yanıtını öğrenir. */
async function yanitlariSor(
  pool: mssql.ConnectionPool,
  ayar: ElogoAyari,
  tablo: 'ElogoBelge' | 'ElogoGelen',
  bas: string,
  bit: string,
  ilerleme: (y: number, t: number) => void,
) {
  const r = await pool
    .request()
    .input('Bas', mssql.Date, gun(bas))
    .input('Bit', mssql.Date, gun(bit))
    .query(
      `SELECT Ettn FROM dbo.${tablo} WHERE Gun BETWEEN @Bas AND @Bit AND (Yanit IS NULL OR Yanit = 0)${tablo === 'ElogoBelge' ? ` AND Tur = 'E_FATURA' AND Kod = ${BITTI} AND Iptal = 0` : ''}`,
    )
  return elogoYanitTopla(
    ayar,
    r.recordset.map((x) => String(x.Ettn)),
    async (ettn, yanit) => {
      await pool
        .request()
        .input('Ettn', mssql.NVarChar(64), ettn)
        .input('Yanit', mssql.TinyInt, yanit)
        .query(`UPDATE dbo.${tablo} SET Yanit = @Yanit WHERE Ettn = @Ettn`)
    },
    ilerleme,
  )
}

/** Aralığın e-Logo'daki giden ve gelen belgelerini öğrenir. Öğrenilen saklanır; yarıda kalırsa kaldığı yerden sürer. Tam okunamayan bölümlerin uyarılarını döner. */
export async function araligiTara(
  pool: mssql.ConnectionPool,
  ayar: ElogoAyari,
  bas: string,
  bit: string,
  bugun: string,
  ilerleme: Ilerleme,
): Promise<string[]> {
  const uyarilar: string[] = []
  const son = bit < bugun ? bit : bugun
  if (bas > son) return uyarilar
  const tr = (g: string) => `${g.slice(8)}.${g.slice(5, 7)}`

  // Gelenler önce: sayısı azdır, sonucu hemen görünür. Netsis'e sonraki bir tarihle girilen fatura bulunsun diye bir ay geriden başlanır.
  const gelenBas = gunEkle(bas, -30)
  ilerleme('Gelen faturalar', 0, 0)
  await elogoSirasi(async () => {
    const l = await elogoGelenleri(ayar, { bas: gelenBas, bit: son })
    const bilinen = new Set(
      (await pool.request().query('SELECT Ettn FROM dbo.ElogoGelen')).recordset.map((x) =>
        String(x.Ettn).toLowerCase(),
      ),
    )
    const okunamayan = await elogoGelenIcerikleri(
      ayar,
      l.filter((x) => !bilinen.has(x.toLowerCase())),
      (f) => gelenYaz(pool, f),
      (y, t) => ilerleme('Gelen faturalar', y, t),
    )
    if (okunamayan > 0)
      uyarilar.push(`${okunamayan} gelen fatura e-Logo'dan okunamadı; listede e-Logo'da yok görünebilir.`)
    for (const g of gunListesi(gelenBas, son))
      await pool.request().input('Gun', mssql.Date, gun(g)).query(`
UPDATE dbo.ElogoGelenTarama SET Zaman = SYSUTCDATETIME() WHERE Gun = @Gun;
IF @@ROWCOUNT = 0 INSERT dbo.ElogoGelenTarama (Gun) VALUES (@Gun);`)
  })
  let yanitsiz = await elogoSirasi(() =>
    yanitlariSor(pool, ayar, 'ElogoGelen', gelenBas, son, (y, t) => ilerleme('Gelen faturaların yanıtları', y, t)),
  )

  // Taranmış gün de yeniden sorulur: fatura e-Logo'ya sonradan gönderilebilir, e-Arşiv sonradan iptal edilebilir. Kesinleşmiş e-Fatura yeniden sorulmaz.
  for (const g of gunListesi(bas, son)) {
    await elogoSirasi(() => gunuTara(pool, ayar, g, (y, t) => ilerleme(`Giden faturalar ${tr(g)}`, y, t)))
    yanitsiz += await elogoSirasi(() =>
      yanitlariSor(pool, ayar, 'ElogoBelge', g, g, (y, t) => ilerleme(`Giden faturaların yanıtları ${tr(g)}`, y, t)),
    )
  }
  if (yanitsiz > 0) uyarilar.push(`${yanitsiz} faturanın alıcı yanıtı öğrenilemedi.`)

  // KEP, noter ya da GİB Portal ile iptal: fatura gününden sonra yapılır, bugüne kadar bakılır.
  for (const [op, tablo, ad] of [
    [1, 'ElogoBelge', 'giden'],
    [2, 'ElogoGelen', 'gelen'],
  ] as const) {
    ilerleme(`İptal edilen ${ad} faturalar`, 0, 0)
    try {
      for (const ettn of await elogoSirasi(() =>
        elogoKepIptalleri(ayar, { bas: op === 2 ? gelenBas : bas, bit: bugun }, op),
      ))
        await pool
          .request()
          .input('Ettn', mssql.NVarChar(64), ettn)
          .query(`UPDATE dbo.${tablo} SET KepIptal = 1 WHERE Ettn = @Ettn`)
    } catch (e) {
      uyarilar.push(`İptal edilen ${ad} faturalar okunamadı: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return uyarilar
}

// ---- süzme, özet, Excel

const SUBE_ADI: Record<number, string> = {
  0: 'Merkez',
  1: 'Alsancak',
  2: 'Manisa',
  3: 'Milas',
  4: 'İzmir',
  6: 'Torbalı',
  7: 'Salihli',
}
export const subeAdi = (n: number | null) =>
  n === null ? 'Şubesi belirsiz' : SUBE_ADI[n] ? `${n} ${SUBE_ADI[n]}` : `Şube ${n}`

export type Suzgec = { sonuc: Sonuc | 'SORUNLU' | 'HEPSI'; sube: number | 'BELIRSIZ' | null; ara: string }
const sade = (x: string) => x.toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim()
const subede = (x: EslesmeSatiri, s: Suzgec['sube']) =>
  s === null || (s === 'BELIRSIZ' ? x.sube === null : x.sube === s)
export function suz(l: EslesmeSatiri[], s: Suzgec) {
  const ara = sade(s.ara)
  const anahtar = numaraAnahtari(s.ara)
  return l.filter(
    (x) =>
      (s.sonuc === 'HEPSI' || (s.sonuc === 'SORUNLU' ? SORUNLAR.includes(x.sonuc) : x.sonuc === s.sonuc)) &&
      subede(x, s.sube) &&
      (!ara ||
        // Numara 15 ya da 16 haneli yazılabilir.
        (anahtar !== null && [x.netsisNo, x.resmiNo].some((n) => numaraAnahtari(n) === anahtar)) ||
        [x.netsisNo, x.resmiNo, x.cariKod, x.unvan, x.vergiNo].some((y) => sade(y).includes(ara))),
  )
}

export type SubeOzeti = { sube: number | null; ad: string; toplam: number; sayilar: Partial<Record<Sonuc, number>> }
export function ozetle(l: EslesmeSatiri[]): SubeOzeti[] {
  const m = new Map<number | null, SubeOzeti>()
  for (const x of l) {
    const o = m.get(x.sube) ?? { sube: x.sube, ad: subeAdi(x.sube), toplam: 0, sayilar: {} }
    o.toplam++
    o.sayilar[x.sonuc] = (o.sayilar[x.sonuc] ?? 0) + 1
    m.set(x.sube, o)
  }
  return [...m.values()].sort((a, b) => (a.sube ?? 99) - (b.sube ?? 99))
}

export const SONUC_ADI: Record<Sonuc, string> = {
  TAMAM: 'Tamam',
  ELOGO_YOK: "e-Logo'da yok",
  NETSIS_YOK: "Netsis'te yok",
  RED: 'Reddedildi',
  IPTAL: 'İptal edildi',
  HATALI: 'Zarf hatalı',
  TUTAR_FARKLI: 'Tutar farklı',
  GECERSIZ: "Geçersiz, Netsis'te de yok",
  KAGIT: 'e-Belge numarası değil',
  BAKILMADI: "e-Logo'da bakılmadı",
}
const YANIT_ADI: Record<ElogoYaniti, string> = {
  0: 'Yanıt yok',
  1: 'Kabul',
  2: 'Red',
  3: 'Otomatik kabul',
  4: 'Yanıt gerekmez ya da iade',
}
const LISTE: Array<Sutun & { deger: (x: EslesmeSatiri) => string | number | null }> = [
  { baslik: 'Sonuç', genislik: 24, tur: 'metin', deger: (x) => SONUC_ADI[x.sonuc] },
  { baslik: 'Şube', genislik: 14, tur: 'metin', deger: (x) => subeAdi(x.sube) },
  { baslik: 'Netsis no (15)', genislik: 19, tur: 'metin', deger: (x) => x.netsisNo },
  { baslik: 'Resmî no (16)', genislik: 20, tur: 'metin', deger: (x) => x.resmiNo },
  { baslik: 'Tarih', genislik: 12, tur: 'gun', deger: (x) => x.tarih },
  { baslik: "e-Logo'daki tarih", genislik: 16, tur: 'gun', deger: (x) => x.elogoTarihi || null },
  { baslik: 'Cari kodu', genislik: 16, tur: 'metin', deger: (x) => x.cariKod },
  { baslik: 'Unvan', genislik: 44, tur: 'metin', deger: (x) => x.unvan },
  { baslik: 'Vergi / TC no', genislik: 15, tur: 'metin', deger: (x) => x.vergiNo },
  { baslik: 'Tutar', genislik: 16, tur: 'tutar', deger: (x) => x.tutar },
  { baslik: "e-Logo'daki tutar", genislik: 16, tur: 'tutar', deger: (x) => x.elogoTutar },
  {
    baslik: 'Belge',
    genislik: 11,
    tur: 'metin',
    deger: (x) => (x.tur === 'E_ARSIV' ? 'e-Arşiv' : x.tur ? 'e-Fatura' : ''),
  },
  { baslik: 'Alıcı yanıtı', genislik: 24, tur: 'metin', deger: (x) => (x.yanit === null ? '' : YANIT_ADI[x.yanit]) },
  {
    baslik: 'Zarf durumu',
    genislik: 32,
    tur: 'metin',
    deger: (x) => x.aciklama || (x.kod === null ? '' : String(x.kod)),
  },
  { baslik: 'Not', genislik: 26, tur: 'metin', deger: (x) => [x.iade ? 'İade' : '', x.not].filter(Boolean).join(', ') },
]

export function eslesmeKitabi(l: EslesmeSatiri[], i: Istek): Sayfa[] {
  const ust: Array<[string, string]> = [
    ['Netsis', i.sirket],
    ['Tarih', `${i.bas} / ${i.bit}`],
    ['Yön', i.yon === 'GIDEN' ? 'Giden' : 'Gelen'],
  ]
  const kullanilan = SONUCLAR.filter((s) => l.some((x) => x.sonuc === s))
  return [
    {
      ad: 'Özet',
      ust,
      sutunlar: [
        { baslik: 'Şube', genislik: 20, tur: 'metin' },
        { baslik: 'Fatura', genislik: 11, tur: 'adet' },
        ...kullanilan.map((s) => ({ baslik: SONUC_ADI[s], genislik: 18, tur: 'adet' as const })),
      ],
      satirlar: ozetle(l).map((o) => ({ h: [o.ad, o.toplam, ...kullanilan.map((s) => o.sayilar[s] ?? 0)] })),
    },
    {
      ad: 'Faturalar',
      suz: true,
      sutunlar: LISTE.map(({ baslik, genislik, tur }) => ({ baslik, genislik, tur })),
      satirlar: l.map((x) => ({ h: LISTE.map((s) => s.deger(x)) })),
    },
  ]
}
