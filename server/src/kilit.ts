import mssql from 'mssql'
import type { Db } from './ortak.js'

export type HesapAnahtari = { tarih: Date; depo: string; pozisyon: string }

const istek = (db: Db, a: HesapAnahtari) =>
  db.request().input('Tarih', mssql.Date, a.tarih).input('Depo', mssql.NVarChar(32), a.depo).input('Pozisyon', mssql.NVarChar(64), a.pozisyon)

/** Taslağın verisi değişti: yeniden kaydedilmeden hesap kapatılamaz. */
export async function yenidenKaydetIsaretle(db: Db, a: HesapAnahtari) {
  await istek(db, a).query(
    "UPDATE dbo.Mutabakat SET YenidenKaydet = 1 WHERE SourceFileDate = @Tarih AND DepotCode = @Depo AND PositionCode = @Pozisyon AND Status <> 'COMPLETED'",
  )
}

export type DuzeltmeSonucu = 'tamam' | 'kapali' | 'yok'

/**
 * Fatura ya da tahsilatın ödeme tipi dağılımını yazar. Hesap durumu aynı işlemde kilitlenerek okunur;
 * kapatma ile aynı anda gelen değişiklik araya giremez.
 */
export async function dagilimYaz(pool: mssql.ConnectionPool, d: { tur: 'invoice' | 'payment'; kod: string; dagilim: unknown[]; kullanici: string }): Promise<DuzeltmeSonucu> {
  const [kaynak, kaynakKolon, hedef, hedefKolon] =
    d.tur === 'invoice'
      ? ['dist2k.FACT_INVOICE', 'invoice_code', 'dbo.InvoiceAllocations', 'InvoiceCode']
      : ['dist2k.FACT_COLLECTION', 'collection_code', 'dbo.PaymentAllocations', 'PaymentKey']
  const t = pool.transaction()
  await t.begin()
  try {
    const r = await t.request().input('Kod', mssql.NVarChar(300), d.kod).query(`
SELECT x.source_file_date AS tarih, x.source_depot_code AS depo, x.position_code AS pozisyon, m.Status AS durum
FROM ${kaynak} x
LEFT JOIN dbo.Mutabakat m WITH (UPDLOCK, HOLDLOCK) ON m.SourceFileDate = x.source_file_date AND m.DepotCode = x.source_depot_code AND m.PositionCode = x.position_code
WHERE x.${kaynakKolon} = @Kod`)
    const s = r.recordset?.[0] as { tarih: Date; depo: string; pozisyon: string; durum: string | null } | undefined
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

/** Kapanmış hesabı taslağa çevirir. Kapalı hesap yoksa false. */
export async function hesabiAc(db: Db, a: HesapAnahtari, kullanici: string) {
  const r = await istek(db, a).input('Kullanici', mssql.NVarChar(64), kullanici).query(`
UPDATE dbo.Mutabakat
SET Status = 'DRAFT', YenidenKaydet = 1, CompletedBy = NULL, CompletedAt = NULL, UpdatedBy = @Kullanici, UpdatedAt = SYSUTCDATETIME()
WHERE SourceFileDate = @Tarih AND DepotCode = @Depo AND PositionCode = @Pozisyon AND Status = 'COMPLETED'`)
  return (r.rowsAffected?.[0] ?? 0) > 0
}
