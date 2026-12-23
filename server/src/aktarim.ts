import mssql from 'mssql'
import { KILIT_SQL } from './kilit.js'
import { ayarOku, gunVerisi, istekHazirla, servisAkisi, ServisHatasi, type AktarimOlayi, type NetsisAyar } from './netsis.js'
import type { Db } from './ortak.js'

type Gun = { tarih: Date; depo: string }
export type IsDurumu = 'SIRADA' | 'SURUYOR' | 'TAMAM' | 'EKSIK' | 'HATA' | 'YARIDA' | 'GERIALINDI'
export type BelgeDurumu = 'YAZILIYOR' | 'YAZILDI' | 'KAYITLI' | 'ATLANDI' | 'HATA' | 'BASARISIZ' | 'GERIALINDI'
type Is = { Id: number; Tur: 'AKTAR' | 'GERIAL'; Sirket: string; FileDate: Date; DepotCode: string; PositionCode: string; Uyarililar: boolean; SubeJson: string }

/** Adı TEST ile başlamayan şirket canlıdır. */
export const canliMi = (sirket: string) => !/^TEST/i.test(sirket)

const istek = (db: Db, g: Gun, pozisyon: string) =>
  db.request().input('Tarih', mssql.Date, g.tarih).input('Depo', mssql.NVarChar(32), g.depo).input('Pozisyon', mssql.NVarChar(64), pozisyon)
const BU = 'x.FileDate = @Tarih AND x.DepotCode = @Depo AND x.PositionCode = @Pozisyon'
const kisalt = (x: string | undefined, n = 1000) => (x ? x.slice(0, n) : null)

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

/** Sunucu iş sürerken kapandıysa iş yarıda kalmıştır; yeniden denemek güvenlidir. */
export async function yaridaKalanlariIsaretle(db: Db) {
  await db.request().query("UPDATE dbo.NetsisAktarim SET Durum = 'YARIDA', Bitis = SYSUTCDATETIME(), Mesaj = N'Sunucu yeniden başladı' WHERE Durum IN ('SIRADA', 'SURUYOR')")
}

/** Bu sunucunun kuyruğunda olmadığı hâlde sürüyor görünen işler (ör. sonucu yazılırken veritabanı kesilmiş). Yeni açılan işe bir dakika tanınır. */
export async function sahipsizleriIsaretle(db: Db, suren: number[]) {
  await db.request().query(`UPDATE dbo.NetsisAktarim SET Durum = 'YARIDA', Bitis = SYSUTCDATETIME(), Mesaj = N'İşin sonucu kaydedilemedi'
WHERE Durum IN ('SIRADA', 'SURUYOR') AND Baslangic < DATEADD(SECOND, -60, SYSUTCDATETIME()) AND Id NOT IN (${[0, ...suren].map(Number).join(', ')})`)
}

/** Pozisyonun aktarımını sıraya koyar. Başlatılamıyorsa nedenini döner. */
export async function aktarimBaslat(pool: mssql.ConnectionPool, g: Gun, pozisyon: string, ayar: NetsisAyar, uyarililar: boolean, kullanici: string): Promise<{ id: number } | { neden: string }> {
  const sube = ayar.depolar[g.depo]
  if (!sube) return { neden: `${g.depo} deposunun Netsis şubesi tanımlı değil` }
  return islemde(pool, async (t) => {
    const r = await istek(t, g, pozisyon)
      .input('Sirket', mssql.NVarChar(64), ayar.sirket)
      .input('Uyarililar', mssql.Bit, uyarililar)
      .input('Sube', mssql.NVarChar(mssql.MAX), JSON.stringify(sube))
      .input('Kullanici', mssql.NVarChar(64), kullanici)
      .query(`
${KILIT_SQL}
IF NOT EXISTS (SELECT 1 FROM dbo.Mutabakat WHERE SourceFileDate = @Tarih AND DepotCode = @Depo AND PositionCode = @Pozisyon AND Status = 'COMPLETED') SELECT N'Hesabı kapanmadı' AS neden;
ELSE IF EXISTS (SELECT 1 FROM dbo.NetsisAktarim x WHERE x.Durum IN ('SIRADA', 'SURUYOR') AND ${BU}) SELECT N'Aktarımı zaten sürüyor' AS neden;
ELSE BEGIN
  INSERT INTO dbo.NetsisAktarim (Tur, Sirket, FileDate, DepotCode, PositionCode, Durum, Uyarililar, SubeJson, Kullanici) VALUES ('AKTAR', @Sirket, @Tarih, @Depo, @Pozisyon, 'SIRADA', @Uyarililar, @Sube, @Kullanici);
  SELECT CAST(SCOPE_IDENTITY() AS INT) AS id;
END`)
    return r.recordset[0] as { id: number } | { neden: string }
  })
}

/** Pozisyonun yalnızca verilen şirkete yazılmış belgelerinin geri alınmasını sıraya koyar. */
export async function geriAlBaslat(pool: mssql.ConnectionPool, g: Gun, pozisyon: string, sirket: string, gerekce: string, kullanici: string): Promise<{ id: number } | { neden: string }> {
  return islemde(pool, async (t) => {
    const r = await istek(t, g, pozisyon).input('Sirket', mssql.NVarChar(64), sirket).input('Gerekce', mssql.NVarChar(400), gerekce.slice(0, 400)).input('Kullanici', mssql.NVarChar(64), kullanici).query(`
${KILIT_SQL}
IF EXISTS (SELECT 1 FROM dbo.NetsisAktarim x WHERE x.Durum IN ('SIRADA', 'SURUYOR') AND ${BU}) SELECT N'Aktarımı sürüyor, bitmesini bekleyin' AS neden;
ELSE INSERT INTO dbo.NetsisAktarim (Tur, Sirket, FileDate, DepotCode, PositionCode, Durum, SubeJson, Gerekce, Kullanici)
  OUTPUT INSERTED.Id AS id
  SELECT 'GERIAL', b.Sirket, @Tarih, @Depo, @Pozisyon, 'SIRADA', MAX(i.SubeJson), @Gerekce, @Kullanici
  FROM (SELECT DISTINCT x.Sirket, x.AktarimId FROM dbo.NetsisAktarimBelge x WHERE x.Sirket = @Sirket AND x.Durum IN ('YAZILIYOR', 'YAZILDI') AND ${BU}) b
  JOIN dbo.NetsisAktarim i ON i.Id = b.AktarimId GROUP BY b.Sirket;`)
    const l = (r.recordset ?? []) as Array<{ id?: number; neden?: string }>
    if (l[0]?.neden) return { neden: l[0].neden }
    return l[0]?.id ? { id: l[0].id } : { neden: `Bu pozisyonun ${sirket} şirketinde geri alınacak belgesi yok` }
  })
}

async function isBitir(db: Db, id: number, durum: IsDurumu, mesaj?: string) {
  await db.request().input('Id', mssql.Int, id).input('Durum', mssql.VarChar(12), durum).input('Mesaj', mssql.NVarChar(1000), kisalt(mesaj))
    .query('UPDATE dbo.NetsisAktarim SET Durum = @Durum, Mesaj = @Mesaj, Bitis = SYSUTCDATETIME() WHERE Id = @Id')
}

async function belgeYaz(db: Db, is: Is, o: AktarimOlayi, durum: BelgeDurumu) {
  await istek(db, { tarih: is.FileDate, depo: is.DepotCode }, is.PositionCode)
    .input('Sirket', mssql.NVarChar(64), is.Sirket)
    .input('Tur', mssql.VarChar(12), o.tur)
    .input('BelgeNo', mssql.NVarChar(30), o.belgeNo ?? '')
    .input('CariKod', mssql.NVarChar(30), o.cariKod ?? '')
    .input('CariAd', mssql.NVarChar(200), kisalt(o.cariAd, 200))
    .input('Tutar', mssql.Decimal(18, 2), o.tutar ?? 0)
    .input('Kasa', mssql.Decimal(18, 2), o.kasa ?? 0)
    .input('Durum', mssql.VarChar(12), durum)
    .input('Mesaj', mssql.NVarChar(1000), kisalt(o.mesaj))
    .input('Id', mssql.Int, is.Id)
    .query(`
UPDATE dbo.NetsisAktarimBelge
SET Durum = @Durum, Mesaj = @Mesaj, AktarimId = @Id, Zaman = SYSUTCDATETIME(),
  CariAd = CASE WHEN @Durum = 'GERIALINDI' THEN CariAd ELSE @CariAd END, Tutar = CASE WHEN @Durum = 'GERIALINDI' THEN Tutar ELSE @Tutar END, Kasa = CASE WHEN @Durum = 'GERIALINDI' THEN Kasa ELSE @Kasa END
WHERE Sirket = @Sirket AND FileDate = @Tarih AND DepotCode = @Depo AND PositionCode = @Pozisyon AND Tur = @Tur AND BelgeNo = @BelgeNo AND CariKod = @CariKod;
IF @@ROWCOUNT = 0 INSERT INTO dbo.NetsisAktarimBelge (Sirket, FileDate, DepotCode, PositionCode, Tur, BelgeNo, CariKod, CariAd, Tutar, Kasa, Durum, Mesaj, AktarimId)
VALUES (@Sirket, @Tarih, @Depo, @Pozisyon, @Tur, @BelgeNo, @CariKod, @CariAd, @Tutar, @Kasa, @Durum, @Mesaj, @Id);`)
}

const SONUC: Record<string, BelgeDurumu> = { Aktarildi: 'YAZILDI', Aktarilmis: 'KAYITLI', Atlandi: 'ATLANDI', Hata: 'HATA', Basarisiz: 'BASARISIZ' }
/** Servis kaydın oluşup oluşmadığından emin değilse belge "yazılmış olabilir" kalır; yeniden denemede kesinleşir. */
const belirsiz = (o: AktarimOlayi) => o.durum === 'Basarisiz' && /^(DİKKAT|Kaydın oluşup)/.test(o.mesaj ?? '')

/** Yazılmış belgeler hangi işte yazılmış olursa olsun, diğerleri yalnızca bu işin sonucu olarak sayılır. */
async function belgeSayisi(db: Db, is: Is, durumlar: BelgeDurumu[]) {
  const r = await istek(db, { tarih: is.FileDate, depo: is.DepotCode }, is.PositionCode).input('Sirket', mssql.NVarChar(64), is.Sirket).input('Id', mssql.Int, is.Id)
    .query(`SELECT COUNT(*) AS n FROM dbo.NetsisAktarimBelge x WHERE ${BU} AND x.Sirket = @Sirket AND x.Durum IN (${durumlar.map((d) => `'${d}'`).join(', ')}) AND (x.Durum IN ('YAZILIYOR', 'YAZILDI') OR x.AktarimId = @Id)`)
  return Number(r.recordset[0].n)
}

/** Sıradaki işi yapar. Hata fırlatmaz; sonucu işin kaydına yazar. */
export async function isiCalistir(pool: mssql.ConnectionPool, id: number) {
  const r = await pool.request().input('Id', mssql.Int, id).query("UPDATE dbo.NetsisAktarim SET Durum = 'SURUYOR' OUTPUT INSERTED.* WHERE Id = @Id AND Durum = 'SIRADA'")
  const is = r.recordset?.[0] as Is | undefined
  if (!is) return
  const g: Gun = { tarih: is.FileDate, depo: is.DepotCode }
  let gonderilen = 0
  let son: AktarimOlayi['olay'] | null = null
  let hata = ''
  try {
    if (is.Tur === 'AKTAR') {
      const ayar = { ...(await ayarOku(pool)), sirket: is.Sirket }
      ayar.depolar = { ...ayar.depolar, [g.depo]: JSON.parse(is.SubeJson) }
      const pozisyonlar = await gunVerisi(pool, g)
      const { govde } = await istekHazirla(pool, g, ayar, pozisyonlar)
      const istekGovdesi = { ...govde, uyarililar: is.Uyarililar, pozisyonlar: govde.pozisyonlar.filter((p) => p.kod === is.PositionCode) }
      await servisAkisi('/aktar', JSON.stringify(istekGovdesi), async (o) => {
        if (o.olay === 'basladi') await pool.request().input('Id', mssql.Int, id).input('Toplam', mssql.Int, o.toplam).query('UPDATE dbo.NetsisAktarim SET Toplam = @Toplam WHERE Id = @Id')
        else if (o.olay === 'basliyor') {
          gonderilen++
          await belgeYaz(pool, is, o, 'YAZILIYOR')
        } else if (o.olay === 'sonuc') await belgeYaz(pool, is, o, belirsiz(o) ? 'YAZILIYOR' : o.durum === 'Aktarilmis' && o.bizim ? 'YAZILDI' : (SONUC[o.durum ?? ''] ?? 'BASARISIZ'))
        else {
          son = o.olay
          hata = o.mesaj ?? ''
        }
      })
    } else {
      const b = await istek(pool, g, is.PositionCode).input('Sirket', mssql.NVarChar(64), is.Sirket)
        .query(`SELECT x.Tur AS tur, x.BelgeNo AS belgeNo, x.CariKod AS cariKod FROM dbo.NetsisAktarimBelge x WHERE ${BU} AND x.Sirket = @Sirket AND x.Durum IN ('YAZILIYOR', 'YAZILDI')`)
      await servisAkisi('/gerial', JSON.stringify({ sirket: is.Sirket, sube: JSON.parse(is.SubeJson), belgeler: b.recordset }), async (o) => {
        if (o.olay === 'basladi') await pool.request().input('Id', mssql.Int, id).input('Toplam', mssql.Int, o.toplam).query('UPDATE dbo.NetsisAktarim SET Toplam = @Toplam WHERE Id = @Id')
        else if (o.olay === 'sonuc') {
          gonderilen++
          // Silinemeyen belge Netsis'te duruyor: yazılmış kalır, nedeni yazılır.
          await belgeYaz(pool, is, o, o.durum === 'Silindi' ? 'GERIALINDI' : 'YAZILDI')
          if (o.durum !== 'Silindi') hata ||= `${o.belgeNo}: ${o.mesaj}`
        } else {
          son = o.olay
          if (o.olay === 'hata') hata = o.mesaj ?? ''
        }
      })
    }
    if (son === 'hata') await isBitir(pool, id, gonderilen > 0 ? 'YARIDA' : 'HATA', hata)
    else if (son !== 'bitti') await isBitir(pool, id, 'YARIDA', 'Aktarım servisiyle bağlantı koptu')
    else if (is.Tur === 'GERIAL') await isBitir(pool, id, (await belgeSayisi(pool, is, ['YAZILIYOR', 'YAZILDI'])) > 0 ? 'EKSIK' : 'GERIALINDI', hata)
    else await isBitir(pool, id, (await belgeSayisi(pool, is, ['YAZILIYOR', 'HATA', 'BASARISIZ', 'ATLANDI'])) > 0 ? 'EKSIK' : 'TAMAM')
  } catch (e) {
    if (!(e instanceof ServisHatasi)) console.error(`Aktarım ${id}:`, e)
    await isBitir(pool, id, gonderilen > 0 ? 'YARIDA' : 'HATA', e instanceof Error ? e.message : 'Bilinmeyen hata').catch((x) => console.error(`Aktarım ${id} sonucu yazılamadı:`, x))
  }
}

export type AktarimOzeti = {
  tur: 'AKTAR' | 'GERIAL'; durum: IsDurumu; sirket: string; zaman: string; kullanici: string; mesaj: string | null; toplam: number | null; islenen: number
  yazilan: number; kayitli: number; atlanan: number; basarisiz: number; belirsiz: number
}

/** Günün pozisyonlarının son aktarım işi ve belge sayıları. */
export async function aktarimOzetleri(db: Db, g: Gun, sirket: string) {
  const r = await db.request().input('Tarih', mssql.Date, g.tarih).input('Depo', mssql.NVarChar(32), g.depo).input('Sirket', mssql.NVarChar(64), sirket).query(`
SELECT i.*, b.* FROM (
  SELECT x.*, ROW_NUMBER() OVER (PARTITION BY x.PositionCode ORDER BY x.Id DESC) AS sira FROM dbo.NetsisAktarim x WHERE x.FileDate = @Tarih AND x.DepotCode = @Depo AND x.Sirket = @Sirket
) i
OUTER APPLY (
  SELECT COUNT(CASE WHEN z.Durum = 'YAZILDI' THEN 1 END) AS yazilan, COUNT(CASE WHEN z.Durum = 'KAYITLI' THEN 1 END) AS kayitli, COUNT(CASE WHEN z.Durum = 'ATLANDI' THEN 1 END) AS atlanan,
    COUNT(CASE WHEN z.Durum IN ('HATA', 'BASARISIZ') THEN 1 END) AS basarisiz, COUNT(CASE WHEN z.Durum = 'YAZILIYOR' THEN 1 END) AS belirsiz, COUNT(CASE WHEN z.buIs = 1 AND z.Durum <> 'YAZILIYOR' THEN 1 END) AS islenen
  FROM (
    SELECT y.Durum, CASE WHEN y.AktarimId = i.Id THEN 1 ELSE 0 END AS buIs FROM dbo.NetsisAktarimBelge y
    WHERE y.FileDate = i.FileDate AND y.DepotCode = i.DepotCode AND y.PositionCode = i.PositionCode AND y.Sirket = i.Sirket
  ) z WHERE z.Durum IN ('YAZILIYOR', 'YAZILDI') OR z.buIs = 1
) b WHERE i.sira = 1`)
  return new Map((r.recordset ?? []).map((s): [string, AktarimOzeti] => [String(s.PositionCode), {
    tur: s.Tur, durum: s.Durum, sirket: s.Sirket, zaman: new Date(s.Bitis ?? s.Baslangic).toISOString(), kullanici: s.Kullanici, mesaj: s.Mesaj, toplam: s.Toplam, islenen: s.islenen,
    yazilan: s.yazilan, kayitli: s.kayitli, atlanan: s.atlanan, basarisiz: s.basarisiz, belirsiz: s.belirsiz,
  }]))
}

export type DigerSirket = { sirket: string; canli: boolean; sayi: number; suruyor: boolean }

/** Seçili olmayan şirketlere yazılmış belgeler: şirket ayarı değişince gözden kaybolmasın, oradan da geri alınabilsin. */
export async function digerSirketler(db: Db, g: Gun, sirket: string) {
  const r = await db.request().input('Tarih', mssql.Date, g.tarih).input('Depo', mssql.NVarChar(32), g.depo).input('Sirket', mssql.NVarChar(64), sirket).query(`
SELECT b.PositionCode, b.Sirket, SUM(b.belge) AS sayi, SUM(b.isler) AS isler FROM (
  SELECT PositionCode, Sirket, 1 AS belge, 0 AS isler FROM dbo.NetsisAktarimBelge WHERE FileDate = @Tarih AND DepotCode = @Depo AND Sirket <> @Sirket AND Durum IN ('YAZILIYOR', 'YAZILDI')
  UNION ALL
  SELECT PositionCode, Sirket, 0, 1 FROM dbo.NetsisAktarim WHERE FileDate = @Tarih AND DepotCode = @Depo AND Sirket <> @Sirket AND Durum IN ('SIRADA', 'SURUYOR')
) b GROUP BY b.PositionCode, b.Sirket ORDER BY b.Sirket`)
  const out = new Map<string, DigerSirket[]>()
  for (const s of r.recordset ?? []) out.set(String(s.PositionCode), [...(out.get(String(s.PositionCode)) ?? []), { sirket: s.Sirket, canli: canliMi(s.Sirket), sayi: s.sayi, suruyor: s.isler > 0 }])
  return out
}

export async function aktarimBelgeleri(db: Db, g: Gun, pozisyon: string, sirket: string) {
  const r = await istek(db, g, pozisyon).input('Sirket', mssql.NVarChar(64), sirket)
    .query(`SELECT x.Tur AS tur, x.BelgeNo AS belgeNo, x.CariKod AS cariKod, x.CariAd AS cariAd, x.Tutar AS tutar, x.Kasa AS kasa, x.Durum AS durum, x.Mesaj AS mesaj, x.Zaman AS zaman FROM dbo.NetsisAktarimBelge x WHERE ${BU} AND x.Sirket = @Sirket
  AND (x.Durum IN ('YAZILIYOR', 'YAZILDI') OR x.AktarimId = (SELECT MAX(i.Id) FROM dbo.NetsisAktarim i WHERE i.FileDate = @Tarih AND i.DepotCode = @Depo AND i.PositionCode = @Pozisyon AND i.Sirket = @Sirket))`)
  return r.recordset as Array<{ tur: string; belgeNo: string; cariKod: string; cariAd: string | null; tutar: number; kasa: number; durum: BelgeDurumu; mesaj: string | null; zaman: Date }>
}

/** Günün bütün pozisyonlarında belgelerin son aktarım sonucu. */
export async function gunAktarimBelgeleri(db: Db, g: Gun, sirket: string) {
  const r = await db.request().input('Tarih', mssql.Date, g.tarih).input('Depo', mssql.NVarChar(32), g.depo).input('Sirket', mssql.NVarChar(64), sirket).query(`
WITH son AS (SELECT PositionCode, MAX(Id) AS Id FROM dbo.NetsisAktarim WHERE FileDate = @Tarih AND DepotCode = @Depo AND Sirket = @Sirket GROUP BY PositionCode)
SELECT x.PositionCode AS pozisyon, x.Tur AS tur, x.BelgeNo AS belgeNo, x.CariKod AS cariKod, x.CariAd AS cariAd, x.Tutar AS tutar, x.Kasa AS kasa, x.Durum AS durum, x.Mesaj AS mesaj
FROM dbo.NetsisAktarimBelge x LEFT JOIN son ON son.PositionCode = x.PositionCode
WHERE x.FileDate = @Tarih AND x.DepotCode = @Depo AND x.Sirket = @Sirket AND (x.Durum IN ('YAZILIYOR', 'YAZILDI') OR x.AktarimId = son.Id)`)
  return r.recordset as Array<{ pozisyon: string; tur: string; belgeNo: string; cariKod: string; cariAd: string | null; tutar: number; kasa: number; durum: BelgeDurumu; mesaj: string | null }>
}

/** Günün aktarım ve geri alma işleri, en yenisi üstte; bütün şirketler. */
export async function aktarimGecmisi(db: Db, g: Gun) {
  const r = await db.request().input('Tarih', mssql.Date, g.tarih).input('Depo', mssql.NVarChar(32), g.depo).query(`
SELECT TOP (300) Id AS id, Tur AS tur, Sirket AS sirket, PositionCode AS pozisyon, Durum AS durum, Toplam AS toplam, Mesaj AS mesaj, Gerekce AS gerekce, Kullanici AS kullanici, Baslangic AS baslangic, Bitis AS bitis
FROM dbo.NetsisAktarim WHERE FileDate = @Tarih AND DepotCode = @Depo ORDER BY Id DESC`)
  return r.recordset ?? []
}
