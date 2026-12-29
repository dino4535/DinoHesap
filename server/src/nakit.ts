import mssql from 'mssql'
import { KILIT_SQL } from './kilit.js'
import { ServisHatasi, ayarOku, kasayiPaylasanlar, servisCagir } from './netsis.js'
import type { Db } from './ortak.js'

/** Kullanıcıya olduğu gibi gösterilen hata. */
export class NakitHatasi extends Error {
  constructor(
    readonly kod: 400 | 404 | 409,
    mesaj: string,
  ) {
    super(mesaj)
  }
}

export type Aralik = { bas: string; bit: string; depo: string }
export type YeniGonderim = { depo: string; tarih: string; fisNo: string; aciklama: string; satirlar: Array<{ tarih: string; pozisyon: string; tutar: number }> }
export type YeniBaslangic = { depo: string; tarih: string; tutar: number }

// ---- girdi denetimi

const tarih = (gun: string) => new Date(`${gun}T00:00:00Z`)
const trGun = (gun: string) => gun.split('-').reverse().join('.')
const tl = (x: number) => `${x.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`
/** Toplamlar tam sayı kuruşla yapılır, ondalık kayması birikmez. */
const kurus = (x: unknown) => Math.round(Number(x ?? 0) * 100)

export const istanbulGunu = (simdi = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(simdi)

const gunMu = (x: unknown): x is string => {
  if (typeof x !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(x)) return false
  const t = tarih(x)
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === x
}
const gunOku = (x: unknown, ad: string) => {
  if (!gunMu(x)) throw new NakitHatasi(400, `${ad} geçersiz (YYYY-AA-GG bekleniyor)`)
  return x
}
const metinOku = (x: unknown, ad: string, enCok: number) => {
  if (x != null && typeof x !== 'string') throw new NakitHatasi(400, `${ad} geçersiz`)
  const s = (x ?? '').trim()
  if (s.length > enCok) throw new NakitHatasi(400, `${ad} en çok ${enCok} karakter olabilir`)
  return s
}
const depoOku = (x: unknown) => {
  const depo = metinOku(x, 'Depo', 32)
  if (!depo) throw new NakitHatasi(400, 'Depo zorunlu')
  return depo
}
/** En çok iki ondalıklı, veritabanına sığan tutar. */
const tutarMi = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 1e12 && Number(x.toFixed(2)) === x
const govdeOku = (x: unknown) => (x && typeof x === 'object' ? x : {}) as Record<string, unknown>

/** Tarih aralığı ve depo; depo boşsa bütün depolar. */
export function aralikDenetle(q: Record<string, unknown>, enCokGun: number, depoZorunlu = false): Aralik {
  const bas = gunOku(q.bas, 'Başlangıç tarihi')
  const bit = gunOku(q.bit, 'Bitiş tarihi')
  if (bas > bit) throw new NakitHatasi(400, 'Başlangıç tarihi bitişten sonra olamaz')
  if ((tarih(bit).getTime() - tarih(bas).getTime()) / 86_400_000 + 1 > enCokGun) throw new NakitHatasi(400, `En çok ${enCokGun} gün seçilebilir`)
  return { bas, bit, depo: depoZorunlu ? depoOku(q.depot) : metinOku(q.depot, 'Depo', 32) }
}

export function gonderimDenetle(govde: unknown, bugun = istanbulGunu()): YeniGonderim {
  const g = govdeOku(govde)
  const depo = depoOku(g.depo)
  const gun = gunOku(g.tarih, 'Gönderim tarihi')
  if (gun > bugun) throw new NakitHatasi(400, 'Gönderim tarihi ileri bir gün olamaz')
  const fisNo = metinOku(g.fisNo, 'Fiş numarası', 50)
  const aciklama = metinOku(g.aciklama, 'Açıklama', 200)
  if (!Array.isArray(g.satirlar) || g.satirlar.length === 0) throw new NakitHatasi(400, 'Gönderilecek satır seçin')
  if (g.satirlar.length > 500) throw new NakitHatasi(400, 'Tek gönderimde en çok 500 satır olabilir')
  const gorulen = new Set<string>()
  const satirlar = g.satirlar.map((x: unknown) => {
    const s = govdeOku(x)
    const satirGunu = gunOku(s.tarih, 'Satır tarihi')
    const pozisyon = metinOku(s.pozisyon, 'Pozisyon', 64)
    if (!pozisyon) throw new NakitHatasi(400, 'Pozisyon zorunlu')
    if (!tutarMi(s.tutar) || s.tutar <= 0) throw new NakitHatasi(400, `${pozisyon}: tutar geçersiz`)
    if (satirGunu > gun) throw new NakitHatasi(400, `${pozisyon}: gönderim tarihi nakdin gününden (${trGun(satirGunu)}) önce olamaz`)
    const anahtar = `${satirGunu}|${pozisyon.toLocaleUpperCase('en')}`
    if (gorulen.has(anahtar)) throw new NakitHatasi(400, `${pozisyon} (${trGun(satirGunu)}) iki kez seçilmiş`)
    gorulen.add(anahtar)
    return { tarih: satirGunu, pozisyon, tutar: s.tutar }
  })
  return { depo, tarih: gun, fisNo, aciklama, satirlar }
}

export function baslangicDenetle(govde: unknown): YeniBaslangic {
  const g = govdeOku(govde)
  if (!tutarMi(g.tutar) || g.tutar < 0) throw new NakitHatasi(400, 'Başlangıç tutarı sıfır ya da büyük, en çok iki ondalıklı olmalı')
  return { depo: depoOku(g.depo), tarih: gunOku(g.tarih, 'Başlangıç tarihi'), tutar: g.tutar }
}

// ---- günlük nakit

const KAPALI = "m.Status = 'COMPLETED' AND m.YenidenKaydet = 0"
const NAKIT = 'CAST(m.EnteredAmount - ISNULL(m.BankDepositAmount, 0) AS DECIMAL(18, 2))'
const BANKA = 'CAST(ISNULL(m.BankDepositAmount, 0) AS DECIMAL(18, 2))'
const gunu = (kolon: string) => `CONVERT(CHAR(10), ${kolon}, 23)`

const aralikBagla = (db: Db, a: Aralik) => db.request().input('Bas', mssql.Date, tarih(a.bas)).input('Bit', mssql.Date, tarih(a.bit)).input('Depo', mssql.NVarChar(32), a.depo || null)

/** Aralıkta verisi olan bütün pozisyonlar; hesabı hiç açılmamış olanlar da gelir. */
const POZISYONLAR = (() => {
  const kosul = (gun: string, depo: string) => `WHERE ${gun} BETWEEN @Bas AND @Bit AND (@Depo IS NULL OR ${depo} = @Depo)`
  const satis = (tablo: string) => `SELECT source_file_date, source_depot_code, position_code FROM dist2k.${tablo} ${kosul('source_file_date', 'source_depot_code')} AND source_depot_code IS NOT NULL AND position_code IS NOT NULL`
  return `k (Tarih, Depo, Poz) AS (
  ${satis('FACT_INVOICE')}
  UNION ${satis('FACT_COLLECTION')}
  UNION SELECT SourceFileDate, DepotCode, PositionCode FROM dbo.Mutabakat ${kosul('SourceFileDate', 'DepotCode')}
)`
})()
const HESABI = 'LEFT JOIN dbo.Mutabakat m ON m.SourceFileDate = k.Tarih AND m.DepotCode = k.Depo AND m.PositionCode = k.Poz'

export async function nakitSatirlari(db: Db, a: Aralik) {
  const r = await aralikBagla(db, a).query(`
WITH ${POZISYONLAR}
SELECT ${gunu('k.Tarih')} AS tarih, k.Depo AS depo, k.Poz AS pozisyon, ISNULL(t.RepresentativeName, '') AS temsilci,
  CASE WHEN ${KAPALI} THEN ${NAKIT} END AS nakit, CASE WHEN ${KAPALI} THEN ${BANKA} ELSE 0 END AS banka,
  g.Id AS loomisId, ${gunu('g.Tarih')} AS loomisTarih, ISNULL(g.FisNo, '') AS loomisFis
FROM k ${HESABI}
LEFT JOIN dbo.PositionRepresentativeMap t ON t.PositionCode = k.Poz
LEFT JOIN dbo.LoomisGonderimSatir s ON s.FileDate = k.Tarih AND s.DepotCode = k.Depo AND s.PositionCode = k.Poz AND s.Iptal = 0
LEFT JOIN dbo.LoomisGonderim g ON g.Id = s.GonderimId
ORDER BY k.Tarih, k.Depo, k.Poz`)
  return r.recordset.map((x) => ({
    tarih: String(x.tarih), depo: String(x.depo), pozisyon: String(x.pozisyon), temsilci: String(x.temsilci),
    nakit: x.nakit == null ? null : Number(x.nakit), banka: Number(x.banka),
    loomis: x.loomisId == null ? null : { id: Number(x.loomisId), tarih: String(x.loomisTarih), fisNo: String(x.loomisFis) },
  }))
}

// ---- Loomis gönderimleri

async function islemde<T>(pool: mssql.ConnectionPool, is: (t: mssql.Transaction) => Promise<T>) {
  const t = pool.transaction()
  await t.begin()
  try {
    const r = await is(t)
    await t.commit()
    return r
  } catch (e) {
    await t.rollback().catch(() => undefined)
    throw e
  }
}

/** Seçilen satırları @Satir tablosuna koyar; 500 satırda bile parametre sınırının (2100) altında kalır. */
function satirTablosu(istek: mssql.Request, satirlar: YeniGonderim['satirlar']) {
  const l = satirlar.map((s, i) => {
    istek.input(`Gun${i}`, mssql.Date, tarih(s.tarih)).input(`Poz${i}`, mssql.NVarChar(64), s.pozisyon).input(`Tutar${i}`, mssql.Decimal(18, 2), s.tutar)
    return `(${i}, @Gun${i}, @Poz${i}, @Tutar${i})`
  })
  return `DECLARE @Satir TABLE (Sira INT NOT NULL PRIMARY KEY, Tarih DATE NOT NULL, Poz NVARCHAR(64) NOT NULL, Tutar DECIMAL(18, 2) NOT NULL);
INSERT INTO @Satir VALUES ${l.join(', ')};`
}

/** Seçilen hesapların nakdini gönderildi yazar. Biri bile uygun değilse hiçbir şey yazılmaz. */
export async function loomiseGonder(pool: mssql.ConnectionPool, g: YeniGonderim, kullanici: string) {
  return islemde(pool, async (t) => {
    // Kilit işlem bitene kadar tutulur: hesap araya girip açılamaz, silinemez, ikinci kez gönderilemez.
    const okuma = t.request().input('Depo', mssql.NVarChar(32), g.depo)
    const r = await okuma.query(`
${KILIT_SQL}
${satirTablosu(okuma, g.satirlar)}
SELECT s.Sira AS sira, CASE WHEN ${KAPALI} THEN ${NAKIT} END AS nakit, x.GonderimId AS gonderim
FROM @Satir s
LEFT JOIN dbo.Mutabakat m ON m.SourceFileDate = s.Tarih AND m.DepotCode = @Depo AND m.PositionCode = s.Poz
LEFT JOIN dbo.LoomisGonderimSatir x ON x.FileDate = s.Tarih AND x.DepotCode = @Depo AND x.PositionCode = s.Poz AND x.Iptal = 0
ORDER BY s.Sira`)
    const sorunlar = r.recordset.flatMap((d: { sira: number; nakit: number | null; gonderim: number | null }) => {
      const s = g.satirlar[d.sira]
      const neden =
        d.gonderim != null ? `zaten Loomis'e gönderildi (gönderim ${d.gonderim})`
        : d.nakit == null ? 'hesabı kapalı değil'
        : kurus(d.nakit) <= 0 ? 'gönderilecek nakdi yok'
        : kurus(d.nakit) !== kurus(s.tutar) ? `nakdi değişti, şimdi ${tl(Number(d.nakit))}`
        : ''
      return neden ? [`${s.pozisyon} (${trGun(s.tarih)}): ${neden}`] : []
    })
    if (sorunlar.length > 0) throw new NakitHatasi(409, `Gönderim kaydedilmedi. ${sorunlar.slice(0, 10).join('; ')}${sorunlar.length > 10 ? ` ve ${sorunlar.length - 10} satır daha` : ''}. Listeyi yenileyip yeniden deneyin.`)

    const toplam = g.satirlar.reduce((n, s) => n + kurus(s.tutar), 0) / 100
    const yazma = t.request()
      .input('Depo', mssql.NVarChar(32), g.depo)
      .input('Tarih', mssql.Date, tarih(g.tarih))
      .input('FisNo', mssql.NVarChar(50), g.fisNo || null)
      .input('Aciklama', mssql.NVarChar(200), g.aciklama || null)
      .input('Toplam', mssql.Decimal(18, 2), toplam)
      .input('Kullanici', mssql.NVarChar(64), kullanici)
    const y = await yazma.query(`
${satirTablosu(yazma, g.satirlar)}
INSERT INTO dbo.LoomisGonderim (DepotCode, Tarih, FisNo, Aciklama, Toplam, Gonderen) VALUES (@Depo, @Tarih, @FisNo, @Aciklama, @Toplam, @Kullanici);
DECLARE @id INT = CAST(SCOPE_IDENTITY() AS INT);
INSERT INTO dbo.LoomisGonderimSatir (GonderimId, FileDate, DepotCode, PositionCode, Tutar)
SELECT @id, m.SourceFileDate, m.DepotCode, m.PositionCode, s.Tutar FROM @Satir s JOIN dbo.Mutabakat m ON m.SourceFileDate = s.Tarih AND m.DepotCode = @Depo AND m.PositionCode = s.Poz;
SELECT @id AS id;`)
    return { id: Number(y.recordset[0].id), toplam }
  })
}

/** Gönderim silinmez, geri alındı işaretlenir; nakit yeniden depoda sayılır. */
export async function gonderimGeriAl(pool: mssql.ConnectionPool, id: number, neden: string, kullanici: string) {
  await islemde(pool, async (t) => {
    const r = await t.request().input('Id', mssql.Int, id).input('Neden', mssql.NVarChar(400), neden).input('Kullanici', mssql.NVarChar(64), kullanici).query(`
${KILIT_SQL}
DECLARE @once BIT = (SELECT Iptal FROM dbo.LoomisGonderim WHERE Id = @Id);
UPDATE dbo.LoomisGonderim SET Iptal = 1, IptalEden = @Kullanici, IptalZamani = SYSUTCDATETIME(), IptalNedeni = @Neden WHERE Id = @Id AND Iptal = 0;
UPDATE dbo.LoomisGonderimSatir SET Iptal = 1 WHERE GonderimId = @Id AND Iptal = 0;
SELECT @once AS once;`)
    const once = r.recordset[0].once as boolean | null
    if (once == null) throw new NakitHatasi(404, 'Gönderim bulunamadı')
    if (once) throw new NakitHatasi(409, 'Bu gönderim zaten geri alınmış')
  })
}

const KUPURLER = ['200', '100', '50', '20', '10', '5', '1']
/** Hesap kapanışında sayılan banknot adetleri; "1" bozuk paradır, TL tutarı girilir. Sayım yoksa null. */
function kupurOku(json: unknown): Record<string, number> | null {
  let sayim: unknown
  try {
    sayim = JSON.parse(String(json ?? ''))?.banknoteCounts
  } catch {
    return null
  }
  if (!sayim || typeof sayim !== 'object') return null
  return Object.fromEntries(KUPURLER.map((k) => {
    const n = Number((sayim as Record<string, unknown>)[k])
    return [k, n > 0 && Number.isFinite(n) ? n : 0]
  }))
}

/** Gönderim tarihine göre, geri alınanlar dahil, en yenisi üstte. Banknotlar yalnızca geçerli gönderimde gelir: hesabı kilitli, sayımı değişemez. */
export async function gonderimler(db: Db, a: Aralik) {
  const r = await aralikBagla(db, a).query(`
SELECT g.Id, g.DepotCode, ${gunu('g.Tarih')} AS Gun, g.FisNo, g.Aciklama, g.Toplam, g.Gonderen, g.Zaman, g.Iptal, g.IptalEden, g.IptalZamani, g.IptalNedeni,
  ${gunu('s.FileDate')} AS SatirGunu, s.PositionCode, s.Tutar, ISNULL(t.RepresentativeName, '') AS Temsilci, m.CashJson
FROM dbo.LoomisGonderim g JOIN dbo.LoomisGonderimSatir s ON s.GonderimId = g.Id
LEFT JOIN dbo.PositionRepresentativeMap t ON t.PositionCode = s.PositionCode
LEFT JOIN dbo.Mutabakat m ON s.Iptal = 0 AND m.SourceFileDate = s.FileDate AND m.DepotCode = s.DepotCode AND m.PositionCode = s.PositionCode
WHERE g.Tarih BETWEEN @Bas AND @Bit AND (@Depo IS NULL OR g.DepotCode = @Depo) ORDER BY g.Tarih DESC, g.Id DESC, s.FileDate, s.PositionCode`)
  const cevir = (x: Record<string, unknown>) => ({
    id: Number(x.Id), depo: String(x.DepotCode), tarih: String(x.Gun), fisNo: String(x.FisNo ?? ''), aciklama: String(x.Aciklama ?? ''), toplam: Number(x.Toplam),
    gonderen: String(x.Gonderen), zaman: new Date(x.Zaman as Date).toISOString(),
    iptal: x.Iptal ? { eden: String(x.IptalEden ?? ''), zaman: new Date(x.IptalZamani as Date).toISOString(), neden: String(x.IptalNedeni ?? '') } : null,
    satirlar: [] as Array<{ tarih: string; pozisyon: string; temsilci: string; tutar: number; kupurler: Record<string, number> | null }>,
  })
  const out = new Map<number, ReturnType<typeof cevir>>()
  for (const x of r.recordset) {
    const g = out.get(x.Id) ?? cevir(x)
    out.set(g.id, g)
    g.satirlar.push({ tarih: String(x.SatirGunu), pozisyon: String(x.PositionCode), temsilci: String(x.Temsilci), tutar: Number(x.Tutar), kupurler: kupurOku(x.CashJson) })
  }
  return [...out.values()]
}

// ---- başlangıç

export async function baslangiclar(db: Db) {
  const r = await db.request().query(`SELECT b.DepotCode, ${gunu('b.Tarih')} AS Gun, b.Tutar, b.Giren, b.Zaman FROM dbo.NakitBaslangic b ORDER BY b.DepotCode`)
  return r.recordset.map((x) => ({ depo: String(x.DepotCode), tarih: String(x.Gun), tutar: Number(x.Tutar), giren: String(x.Giren), zaman: new Date(x.Zaman).toISOString() }))
}

export async function baslangicYaz(db: Db, b: YeniBaslangic, kullanici: string) {
  await db.request().input('Depo', mssql.NVarChar(32), b.depo).input('Tarih', mssql.Date, tarih(b.tarih)).input('Tutar', mssql.Decimal(18, 2), b.tutar).input('Kullanici', mssql.NVarChar(64), kullanici).query(`
MERGE dbo.NakitBaslangic WITH (HOLDLOCK) AS h USING (SELECT @Depo AS Depo) AS y ON h.DepotCode = y.Depo
WHEN MATCHED THEN UPDATE SET Tarih = @Tarih, Tutar = @Tutar, Giren = @Kullanici, Zaman = SYSUTCDATETIME()
WHEN NOT MATCHED THEN INSERT (DepotCode, Tarih, Tutar, Giren) VALUES (@Depo, @Tarih, @Tutar, @Kullanici);`)
}

// ---- Netsis kasasıyla karşılaştırma

/** Netsis servisinin cevabı: onceki, bas gününden önceki bakiye (kasa kartındaki devir dahil); gunler yalnızca hareketi olan günler. */
export type NetsisKasasi = { kasaAdi: string; onceki: number; gunler: Array<{ tarih: string; giris: number; cikis: number }>; digerHareket: number; devirTarihi: string | null; devirTutari: number }
const netsisKasasi = (x: { sirket: string; kasa: string; bas: string; bit: string }) => servisCagir<NetsisKasasi>(`/kasa?${new URLSearchParams(x)}`, undefined, 45)

/**
 * Gün gün depoda olması gereken nakit ve Netsis kasa bakiyesi. Hesaplar ve gönderimler seçilen aralıktan önceki günleri de içerir.
 * Başlangıç günü öncesindeki para başlangıç tutarının içindedir, ayrıca sayılmaz.
 */
export function kasaGunleri(v: {
  bas: string
  bit: string
  baslangic: { tarih: string; tutar: number } | null
  hesaplar: Array<{ tarih: string; nakit: number; banka: number }>
  gonderimler: Array<{ tarih: string; tutar: number }>
  sayilar: Array<{ tarih: string; acikHesap: number; aktarilmayan: number }>
  netsis: Pick<NetsisKasasi, 'onceki' | 'gunler'> | null
}) {
  const topla = <T extends { tarih: string }>(l: T[], deger: (x: T) => number) => {
    const m = new Map<string, number>()
    for (const x of l) m.set(x.tarih, (m.get(x.tarih) ?? 0) + deger(x))
    return m
  }
  const nakit = topla(v.hesaplar, (x) => kurus(x.nakit))
  const banka = topla(v.hesaplar, (x) => kurus(x.banka))
  const loomis = topla(v.gonderimler, (x) => kurus(x.tutar))
  const giris = topla(v.netsis?.gunler ?? [], (x) => kurus(x.giris))
  const cikis = topla(v.netsis?.gunler ?? [], (x) => kurus(x.cikis))
  const sayi = new Map(v.sayilar.map((x) => [x.tarih, x]))
  const ilk = v.baslangic?.tarih ?? ''
  const oncekiler = (m: Map<string, number>) => [...m].reduce((n, [g, t]) => (g >= ilk && g < v.bas ? n + t : n), 0)

  let depodaki = kurus(v.baslangic?.tutar) + oncekiler(nakit) - oncekiler(loomis)
  let bakiye = kurus(v.netsis?.onceki)
  const gunler = []
  for (let g = v.bas; g <= v.bit; g = new Date(tarih(g).getTime() + 86_400_000).toISOString().slice(0, 10)) {
    const [n, l, gir, cik] = [nakit, loomis, giris, cikis].map((m) => m.get(g) ?? 0)
    const sayiliyor = g >= ilk
    if (sayiliyor) depodaki += n - l
    bakiye += gir - cik
    gunler.push({
      tarih: g, nakit: n / 100, banka: (banka.get(g) ?? 0) / 100, loomis: l / 100, depodaki: sayiliyor ? depodaki / 100 : null,
      acikHesap: sayi.get(g)?.acikHesap ?? 0, aktarilmayan: sayi.get(g)?.aktarilmayan ?? 0,
      netsisGiris: v.netsis ? gir / 100 : null, netsisCikis: v.netsis ? cik / 100 : null, netsisBakiye: v.netsis ? bakiye / 100 : null,
      fark: v.netsis && sayiliyor ? (bakiye - depodaki) / 100 : null,
    })
  }
  return gunler
}

export async function kasaKarsilastir(db: Db, a: Aralik, netsisSor = netsisKasasi) {
  const ayar = await ayarOku(db)
  const kasa = ayar.depolar[a.depo]?.kasa ?? ''
  const sor = async (): Promise<NetsisKasasi | { hata: string }> => {
    if (!kasa) return { hata: `${a.depo} deposunun Netsis kasası tanımlı değil. Netsis ayarlarından tanımlayın.` }
    const ortak = kasayiPaylasanlar(ayar.depolar, a.depo)
    if (ortak.length > 0) return { hata: `${kasa} kasası ${ortak.join(', ')} için de seçilmiş, şubelerin parası karışır. Netsis ayarlarından her şubeye kendi kasasını seçin.` }
    try {
      const n = await netsisSor({ sirket: ayar.sirket, kasa, bas: a.bas, bit: a.bit })
      // Eksik cevap sıfır bakiye gibi görünmesin.
      if (![n.onceki, ...(n.gunler ?? [NaN]).flatMap((x) => [x.giris, x.cikis])].every(Number.isFinite)) throw new ServisHatasi('Netsis kasa cevabı okunamadı')
      return n
    } catch (e) {
      if (!(e instanceof ServisHatasi)) console.error('Netsis kasası:', e)
      return { hata: e instanceof Error && e.message ? e.message : 'Netsis kasası okunamadı' }
    }
  }
  const depoTarafi = async () => {
    const baslangic = (await baslangiclar(db)).find((b) => b.depo.toLowerCase() === a.depo.toLowerCase()) ?? null
    // Başlangıç yoksa ilk kapanan hesaptan bugüne kadar hepsi gerekir.
    const ilk = !baslangic ? null : baslangic.tarih < a.bas ? baslangic.tarih : a.bas
    const r = (await aralikBagla(db, a).input('Ilk', mssql.Date, ilk && tarih(ilk)).input('Sirket', mssql.NVarChar(64), ayar.sirket).query(`
SELECT ${gunu('m.SourceFileDate')} AS tarih, SUM(${NAKIT}) AS nakit, SUM(${BANKA}) AS banka FROM dbo.Mutabakat m
WHERE ${KAPALI} AND m.DepotCode = @Depo AND m.SourceFileDate <= @Bit AND (@Ilk IS NULL OR m.SourceFileDate >= @Ilk) GROUP BY m.SourceFileDate;
SELECT ${gunu('g.Tarih')} AS tarih, SUM(g.Toplam) AS tutar FROM dbo.LoomisGonderim g
WHERE g.Iptal = 0 AND g.DepotCode = @Depo AND g.Tarih <= @Bit AND (@Ilk IS NULL OR g.Tarih >= @Ilk) GROUP BY g.Tarih;
-- Aktarılmış: seçili şirketteki son iş tamamlanmış bir aktarım ve hesap ondan sonra yeniden kapatılmamış.
WITH ${POZISYONLAR}
SELECT ${gunu('k.Tarih')} AS tarih, SUM(CASE WHEN ${KAPALI} THEN 0 ELSE 1 END) AS acikHesap,
  SUM(CASE WHEN ${KAPALI} AND NOT (ISNULL(i.Tur, '') = 'AKTAR' AND i.Durum = 'TAMAM' AND (m.CompletedAt IS NULL OR i.Baslangic >= m.CompletedAt)) THEN 1 ELSE 0 END) AS aktarilmayan
FROM k ${HESABI}
OUTER APPLY (SELECT TOP 1 x.Tur, x.Durum, x.Baslangic FROM dbo.NetsisAktarim x WHERE x.FileDate = k.Tarih AND x.DepotCode = k.Depo AND x.PositionCode = k.Poz AND x.Sirket = @Sirket ORDER BY x.Id DESC) i
GROUP BY k.Tarih;`)) as unknown as { recordsets: [Array<{ tarih: string; nakit: number; banka: number }>, Array<{ tarih: string; tutar: number }>, Array<{ tarih: string; acikHesap: number; aktarilmayan: number }>] }
    return { baslangic, hesaplar: r.recordsets[0], gonderimler: r.recordsets[1], sayilar: r.recordsets[2] }
  }
  const [n, d] = await Promise.all([sor(), depoTarafi()])
  const tamam = 'hata' in n ? null : n
  return {
    depo: a.depo, sirket: ayar.sirket, kasa, baslangic: d.baslangic,
    netsis: 'hata' in n
      ? { durum: 'hata' as const, mesaj: n.hata }
      : { durum: 'tamam' as const, kasaAdi: n.kasaAdi ?? '', digerHareket: Number(n.digerHareket ?? 0), devirTarihi: n.devirTarihi ?? null, devirTutari: Number(n.devirTutari ?? 0) },
    gunler: kasaGunleri({ bas: a.bas, bit: a.bit, ...d, netsis: tamam }),
  }
}
