import mssql from 'mssql'
import type { Db } from './ortak.js'
import { kendisininMi, type Temsilci } from './temsilci.js'

export type HesapAnahtari = { tarih: Date; depo: string; pozisyon: string }

const istek = (db: Db, a: HesapAnahtari) =>
  db.request().input('Tarih', mssql.Date, a.tarih).input('Depo', mssql.NVarChar(32), a.depo).input('Pozisyon', mssql.NVarChar(64), a.pozisyon)

/** Taslağın verisi değişti: yeniden kaydedilmeden hesap kapatılamaz. */
export async function yenidenKaydetIsaretle(db: Db, a: HesapAnahtari) {
  await istek(db, a).query(
    "UPDATE dbo.Mutabakat SET YenidenKaydet = 1 WHERE SourceFileDate = @Tarih AND DepotCode = @Depo AND PositionCode = @Pozisyon AND Status <> 'COMPLETED'",
  )
}

export type DuzeltmeSonucu = 'tamam' | 'kapali' | 'yok' | 'yabanci' | 'onayda'

/**
 * Fatura ya da tahsilatın ödeme tipi dağılımını yazar. Hesap durumu aynı işlemde kilitlenerek okunur;
 * kapatma ile aynı anda gelen değişiklik araya giremez.
 */
export async function dagilimYaz(pool: mssql.ConnectionPool, d: { tur: 'invoice' | 'payment'; kod: string; dagilim: unknown[]; kullanici: string; temsilci?: Temsilci }): Promise<DuzeltmeSonucu> {
  const [kaynak, kaynakKolon, hedef, hedefKolon] =
    d.tur === 'invoice'
      ? ['dist2k.FACT_INVOICE', 'invoice_code', 'dbo.InvoiceAllocations', 'InvoiceCode']
      : ['dist2k.FACT_COLLECTION', 'collection_code', 'dbo.PaymentAllocations', 'PaymentKey']
  const t = pool.transaction()
  await t.begin()
  try {
    const r = await t.request().input('Kod', mssql.NVarChar(300), d.kod).query(`
SELECT x.source_file_date AS tarih, x.source_depot_code AS depo, x.position_code AS pozisyon, m.Status AS durum, m.OnayIstendi AS onay
FROM ${kaynak} x
LEFT JOIN dbo.Mutabakat m WITH (UPDLOCK, HOLDLOCK) ON m.SourceFileDate = x.source_file_date AND m.DepotCode = x.source_depot_code AND m.PositionCode = x.position_code
WHERE x.${kaynakKolon} = @Kod`)
    const s = r.recordset?.[0] as { tarih: Date; depo: string; pozisyon: string; durum: string | null; onay: Date | null } | undefined
    // Temsilci yalnızca kendi pozisyonunda ve onaya göndermeden önce değiştirebilir.
    const engel = s && d.temsilci ? (!kendisininMi(d.temsilci, s.pozisyon) ? 'yabanci' : s.onay && s.durum !== 'COMPLETED' ? 'onayda' : null) : null
    if (engel) {
      await t.rollback()
      return engel
    }
    if (!s || s.durum === 'COMPLETED') {
      await t.rollback()
      return s ? 'kapali' : 'yok'
    }
    await t
      .request()
      .input('Tur', mssql.NVarChar(16), d.tur)
      .input('Kod', mssql.NVarChar(300), d.kod)
      .input('Yeni', mssql.NVarChar(mssql.MAX), JSON.stringify(d.dagilim))
      .input('Kullanici', mssql.NVarChar(64), d.kullanici)
      .query(`
INSERT INTO dbo.AllocationEdits (EntityType, EntityKey, FromJson, ToJson, ChangedBy)
VALUES (@Tur, @Kod, (SELECT AllocationsJson FROM ${hedef} WHERE ${hedefKolon} = @Kod), @Yeni, @Kullanici);
UPDATE ${hedef} SET AllocationsJson = @Yeni, UpdatedBy = @Kullanici, UpdatedAt = SYSUTCDATETIME() WHERE ${hedefKolon} = @Kod;
IF @@ROWCOUNT = 0 INSERT INTO ${hedef} (${hedefKolon}, AllocationsJson, UpdatedBy) VALUES (@Kod, @Yeni, @Kullanici);`)
    await yenidenKaydetIsaretle(t, s)
    await t.commit()
    return 'tamam'
  } catch (e) {
    await t.rollback().catch(() => undefined)
    throw e
  }
}

/** Aktarım başlatma, hesap açma, veri silme ve Loomis gönderimi birbirini bekler; aralarına başka bir iş giremez. */
export const KILIT_SQL = `SET XACT_ABORT ON;
DECLARE @kilit INT;
EXEC @kilit = sp_getapplock @Resource = 'DinoHesapAktarim', @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 15000;
IF @kilit < 0 THROW 50410, N'Başka bir aktarım işlemi sürüyor. Biraz sonra yeniden deneyin.', 1;`

/** Süren ya da yarıda kalmış işi veya Netsis'e yazılmış belgesi olan pozisyonlar. Kosul, tarih ve depoyu (gerekirse pozisyonu) bağlar. */
export const aktarilmisSql = (kosul: string) => `
SELECT 1 FROM dbo.NetsisAktarim x WHERE x.Durum IN ('SIRADA', 'SURUYOR') AND ${kosul}
UNION ALL
SELECT 1 FROM dbo.NetsisAktarimBelge x WHERE x.Durum IN ('YAZILIYOR', 'YAZILDI') AND ${kosul}
UNION ALL
SELECT 1 FROM dbo.NetsisAktarim x WHERE x.Tur = 'AKTAR' AND x.Durum = 'YARIDA' AND ${kosul}
  AND NOT EXISTS (SELECT 1 FROM dbo.NetsisAktarim s WHERE s.Sirket = x.Sirket AND s.FileDate = x.FileDate AND s.DepotCode = x.DepotCode AND s.PositionCode = x.PositionCode AND s.Id > x.Id)`

export const AKTARILMIS_MESAJI = "Netsis'e aktarılmış ya da aktarımı bitmemiş pozisyon var. Yarıda kaldıysa yeniden aktarın; yazılmış belge varsa önce geri alın."

/** Nakdi geçerli bir Loomis gönderiminde olan pozisyonlar; geri alınmış gönderim engel değildir. */
export const loomisliSql = (kosul: string) => `SELECT 1 FROM dbo.LoomisGonderimSatir x WHERE x.Iptal = 0 AND ${kosul}`

export const LOOMIS_HESAP_MESAJI = "Bu hesabın nakdi Loomis'e gönderildi. Önce Nakit Takibi ekranından gönderimi geri alın."

/** Kapanmış hesabı taslağa çevirir. */
export async function hesabiAc(pool: mssql.ConnectionPool, a: HesapAnahtari, kullanici: string): Promise<'tamam' | 'acik' | 'aktarilmis' | 'loomis'> {
  const t = pool.transaction()
  await t.begin()
  try {
    const r = await istek(t, a).input('Kullanici', mssql.NVarChar(64), kullanici).query(`
${KILIT_SQL}
IF EXISTS (${aktarilmisSql('x.FileDate = @Tarih AND x.DepotCode = @Depo AND x.PositionCode = @Pozisyon')}) SELECT 'aktarilmis' AS sonuc;
ELSE IF EXISTS (${loomisliSql('x.FileDate = @Tarih AND x.DepotCode = @Depo AND x.PositionCode = @Pozisyon')}) SELECT 'loomis' AS sonuc;
ELSE BEGIN
  UPDATE dbo.Mutabakat
  SET Status = 'DRAFT', YenidenKaydet = 1, CompletedBy = NULL, CompletedAt = NULL, OnayIstendi = NULL, UpdatedBy = @Kullanici, UpdatedAt = SYSUTCDATETIME()
  WHERE SourceFileDate = @Tarih AND DepotCode = @Depo AND PositionCode = @Pozisyon AND Status = 'COMPLETED';
  SELECT CASE WHEN @@ROWCOUNT > 0 THEN 'tamam' ELSE 'acik' END AS sonuc;
END`)
    await t.commit()
    return r.recordset[0].sonuc
  } catch (e) {
    await t.rollback().catch(() => undefined)
    throw e
  }
}
