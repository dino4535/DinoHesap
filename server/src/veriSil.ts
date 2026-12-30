import mssql from 'mssql'
import type { Db } from './ortak.js'
import { AKTARILMIS_MESAJI, KILIT_SQL, aktarilmisSql, loomisliSql } from './kilit.js'

/** Silinecek veri: bir dosya, bir gün (tek depo ya da hepsi) veya bir günün seçilen pozisyonları. */
export type SilmeKapsami =
  | { tur: 'dosya'; dosya: string }
  | { tur: 'gun'; tarih: Date; depo: string | null }
  | { tur: 'pozisyon'; tarih: Date; depo: string; pozisyonlar: string[] }

const LOOMIS_MESAJI = "Nakdi Loomis'e gönderilmiş pozisyon var. Önce Nakit Takibi ekranından gönderimi geri alın."

/**
 * Kapsamdaki verinin tamamını tek işlemde siler. Netsis'e aktarılmış ya da nakdi Loomis'e gönderilmiş pozisyon varsa hiçbir şey silinmez.
 * Geri alınmış Loomis gönderimleri engel değildir ve geçmiş olarak kalır.
 */
export async function veriSil(pool: mssql.ConnectionPool, k: SilmeKapsami) {
  const t = pool.transaction()
  await t.begin()
  try {
    const r = t.request()
    let pozisyonSarti = ''
    if (k.tur === 'dosya') r.input('Dosya', mssql.NVarChar(260), k.dosya)
    else r.input('Tarih', mssql.Date, k.tarih).input('Depo', mssql.NVarChar(32), k.depo)
    if (k.tur === 'pozisyon') {
      if (k.pozisyonlar.length === 0) throw new Error('Pozisyon seçilmedi')
      pozisyonSarti = k.pozisyonlar.map((p, i) => (r.input(`poz${i}`, mssql.NVarChar(64), p), `@poz${i}`)).join(', ')
    }
    /** Verilen tarih, depo ve pozisyon kolonlarını kapsama bağlar. */
    const kapsam = (tarih: string, depo: string, pozisyon: string) =>
      k.tur === 'dosya'
        ? `EXISTS (SELECT 1 FROM @Gun g WHERE g.Tarih = ${tarih} AND g.Depo = ${depo})`
        : `${tarih} = @Tarih AND (@Depo IS NULL OR ${depo} = @Depo)${pozisyonSarti ? ` AND ${pozisyon} IN (${pozisyonSarti})` : ''}`
    const kayit = k.tur === 'dosya' ? 'x.source_file_name = @Dosya' : kapsam('x.source_file_date', 'x.source_depot_code', 'x.position_code')
    const hesap = (tablo: string) => `DELETE x FROM dbo.${tablo} x WHERE ${kapsam('x.SourceFileDate', 'x.DepotCode', 'x.PositionCode')};`

    const s = await r.query(`
${KILIT_SQL}
DECLARE @Gun TABLE (Tarih DATE NOT NULL, Depo NVARCHAR(32) NOT NULL);
${
  k.tur === 'dosya'
    ? `INSERT INTO @Gun
SELECT x.source_file_date, x.source_depot_code FROM dist2k.FACT_INVOICE x WHERE x.source_file_name = @Dosya AND x.source_file_date IS NOT NULL AND x.source_depot_code IS NOT NULL
UNION SELECT x.source_file_date, x.source_depot_code FROM dist2k.FACT_COLLECTION x WHERE x.source_file_name = @Dosya AND x.source_file_date IS NOT NULL AND x.source_depot_code IS NOT NULL;`
    : ''
}
IF EXISTS (${aktarilmisSql(kapsam('x.FileDate', 'x.DepotCode', 'x.PositionCode'))}) SELECT 'aktarilmis' AS engel;
ELSE IF EXISTS (${loomisliSql(kapsam('x.FileDate', 'x.DepotCode', 'x.PositionCode'))}) SELECT 'loomis' AS engel;
ELSE BEGIN
  DECLARE @Fatura TABLE (Kod NVARCHAR(64) PRIMARY KEY);
  INSERT INTO @Fatura SELECT x.invoice_code FROM dist2k.FACT_INVOICE x WHERE ${kayit};
  -- Başka günlerin dosyalarında bu faturalara bağlı tahsilatlar olabilir; onlara dokunulmaz.
  DECLARE @Tahsilat TABLE (Kod NVARCHAR(300) PRIMARY KEY);
  INSERT INTO @Tahsilat SELECT x.collection_code FROM dist2k.FACT_COLLECTION x WHERE ${kayit};
  DECLARE @nFatura INT, @nTahsilat INT, @nHesap INT;

  DELETE a FROM dbo.PaymentAllocations a JOIN @Tahsilat s ON s.Kod = a.PaymentKey;
  DELETE a FROM dbo.InvoiceAllocations a JOIN @Fatura s ON s.Kod = a.InvoiceCode;
  DELETE e FROM dbo.AllocationEdits e
  WHERE (e.EntityType = 'invoice' AND EXISTS (SELECT 1 FROM @Fatura s WHERE s.Kod = e.EntityKey))
     OR (e.EntityType = 'payment' AND EXISTS (SELECT 1 FROM @Tahsilat s WHERE s.Kod = e.EntityKey));
  DELETE FROM dist2k.FACT_INVOICE_LINE WHERE invoice_code IN (SELECT Kod FROM @Fatura);
  DELETE o FROM dist2k.FACT_INVOICE_PAYMENT o JOIN @Fatura s ON s.Kod = o.invoice_code;
  DELETE c FROM dist2k.FACT_COLLECTION c JOIN @Tahsilat s ON s.Kod = c.collection_code;
  SET @nTahsilat = @@ROWCOUNT;
  DELETE i FROM dist2k.FACT_INVOICE i JOIN @Fatura s ON s.Kod = i.invoice_code;
  SET @nFatura = @@ROWCOUNT;
  ${hesap('Mutabakat')}
  SET @nHesap = @@ROWCOUNT;
  -- Silinen hesapta seçilmiş para sayma fişleri yeniden kullanılabilsin.
  ${hesap('MutabakatCashReceiptUsageItems')}
  ${hesap('MutabakatCashReceiptUsage')}
  DELETE x FROM dbo.NetsisKontrol x WHERE ${kapsam('x.FileDate', 'x.DepotCode', 'x.PositionCode')};
  DELETE x FROM dbo.SatisPozisyon x WHERE ${kapsam('x.FileDate', 'x.DepotCode', 'x.PositionCode')};
  ${
    k.tur === 'dosya'
      ? 'DELETE FROM dbo.ImportFiles WHERE FileName = @Dosya;'
      : `DELETE f FROM dbo.ImportFiles f WHERE f.FileDate = @Tarih AND (@Depo IS NULL OR f.DepotCode = @Depo)${
          // Son pozisyonu da silinen gün listede boş kalmasın.
          k.tur === 'pozisyon'
            ? `
    AND NOT EXISTS (SELECT 1 FROM dist2k.FACT_INVOICE x WHERE x.source_file_date = @Tarih AND x.source_depot_code = @Depo)
    AND NOT EXISTS (SELECT 1 FROM dist2k.FACT_COLLECTION x WHERE x.source_file_date = @Tarih AND x.source_depot_code = @Depo)`
            : ''
        };`
  }
  SELECT NULL AS engel, @nFatura AS fatura, @nTahsilat AS tahsilat, @nHesap AS hesap;
END`)
    const o = s.recordset[0] as { engel: 'aktarilmis' | 'loomis' | null; fatura: number; tahsilat: number; hesap: number }
    if (o.engel) {
      await t.rollback()
      return { durum: o.engel, mesaj: o.engel === 'loomis' ? LOOMIS_MESAJI : AKTARILMIS_MESAJI }
    }
    await t.commit()
    return { durum: 'tamam' as const, fatura: o.fatura, tahsilat: o.tahsilat, hesap: o.hesap }
  } catch (e) {
    await t.rollback().catch(() => undefined)
    throw e
  }
}

export type SilinecekPozisyon = { depo: string; kod: string; ad: string; fatura: number; tahsilat: number; hesap: 'yok' | 'taslak' | 'onay' | 'kapali'; aktarilmis: boolean; loomis: boolean }

/** Günün bütün depolardaki pozisyonları ve silinirse gidecek kayıt sayıları. */
export async function silinecekler(db: Db, tarih: Date): Promise<SilinecekPozisyon[]> {
  const r = await db.request().input('Tarih', mssql.Date, tarih).query(`
WITH k AS (
  SELECT source_depot_code AS depo, position_code AS kod FROM dist2k.FACT_INVOICE WHERE source_file_date = @Tarih
  UNION SELECT source_depot_code, position_code FROM dist2k.FACT_COLLECTION WHERE source_file_date = @Tarih
  UNION SELECT DepotCode, PositionCode FROM dbo.Mutabakat WHERE SourceFileDate = @Tarih
)
SELECT k.depo, k.kod, ISNULL(m.RepresentativeName, '') AS ad,
  (SELECT COUNT(*) FROM dist2k.FACT_INVOICE i WHERE i.source_file_date = @Tarih AND i.source_depot_code = k.depo AND i.position_code = k.kod) AS fatura,
  (SELECT COUNT(*) FROM dist2k.FACT_COLLECTION c WHERE c.source_file_date = @Tarih AND c.source_depot_code = k.depo AND c.position_code = k.kod) AS tahsilat,
  CASE WHEN h.Status IS NULL THEN 'yok' WHEN h.Status = 'COMPLETED' THEN 'kapali' WHEN h.OnayIstendi IS NOT NULL THEN 'onay' ELSE 'taslak' END AS hesap,
  CAST(CASE WHEN EXISTS (${aktarilmisSql('x.FileDate = @Tarih AND x.DepotCode = k.depo AND x.PositionCode = k.kod')}) THEN 1 ELSE 0 END AS BIT) AS aktarilmis,
  CAST(CASE WHEN EXISTS (${loomisliSql('x.FileDate = @Tarih AND x.DepotCode = k.depo AND x.PositionCode = k.kod')}) THEN 1 ELSE 0 END AS BIT) AS loomis
FROM k
LEFT JOIN dbo.PositionRepresentativeMap m ON m.PositionCode = k.kod
LEFT JOIN dbo.Mutabakat h ON h.SourceFileDate = @Tarih AND h.DepotCode = k.depo AND h.PositionCode = k.kod
WHERE k.depo IS NOT NULL AND k.kod IS NOT NULL
ORDER BY k.depo, k.kod`)
  return r.recordset
}
