import mssql from 'mssql'
import type { Db } from './ortak.js'

/**
 * Fatura satırları dist2k.FATURA_SATIRI tablosunda, fatura ve ürün kodu yerine kısa numaralarıyla durur (yaklaşık 8 kat az yer).
 * dist2k.FACT_INVOICE_LINE aynı satırları kodlarıyla gösteren görünümdür; okuma, ekleme ve silme onun üzerinden yapılır.
 */

const KOLONLAR = 'invoice_code, line_no, product_code, quantity, net_amount, gross_amount, price, availability'
const ESKI = 'dist2k.FACT_INVOICE_LINE'
const PARCA = 500

/** Satırları kodlarıyla veren sorgu; görünüm ve geçişteki karşılaştırma aynı metni kullanır. */
const KODLU = `SELECT f.invoice_code, CAST(s.line_no AS INT) AS line_no, u.product_code, s.quantity, s.net_amount, s.gross_amount, s.price, s.availability
FROM dist2k.FATURA_SATIRI s JOIN dist2k.FACT_INVOICE f ON f.invoice_id = s.invoice_id JOIN dist2k.DIM_PRODUCT u ON u.product_id = s.product_id`

const NUMARALAR = `
ALTER TABLE dist2k.FACT_INVOICE ADD invoice_id INT IDENTITY(1,1) NOT NULL CONSTRAINT UQ_FACT_INVOICE_ID UNIQUE;
ALTER TABLE dist2k.DIM_PRODUCT ADD product_id INT IDENTITY(1,1) NOT NULL CONSTRAINT UQ_DIM_PRODUCT_ID UNIQUE;`

const TABLO = `
CREATE TABLE dist2k.FATURA_SATIRI (
  invoice_id INT NOT NULL,
  line_no SMALLINT NOT NULL,
  product_id INT NOT NULL,
  quantity FLOAT NOT NULL,
  net_amount DECIMAL(18,4) NOT NULL,
  gross_amount DECIMAL(18,4) NOT NULL,
  price DECIMAL(18,4) NOT NULL,
  availability BIT NOT NULL,
  CONSTRAINT PK_FATURA_SATIRI PRIMARY KEY (invoice_id, line_no),
  CONSTRAINT FK_FATURA_SATIRI_FATURA FOREIGN KEY (invoice_id) REFERENCES dist2k.FACT_INVOICE (invoice_id),
  CONSTRAINT FK_FATURA_SATIRI_URUN FOREIGN KEY (product_id) REFERENCES dist2k.DIM_PRODUCT (product_id)
);`

const EKLE = `CREATE TRIGGER dist2k.FACT_INVOICE_LINE_EKLE ON dist2k.FACT_INVOICE_LINE INSTEAD OF INSERT AS
BEGIN
  SET NOCOUNT ON;
  DECLARE @n INT = (SELECT COUNT(*) FROM inserted);
  INSERT dist2k.FATURA_SATIRI (invoice_id, line_no, product_id, quantity, net_amount, gross_amount, price, availability)
  SELECT f.invoice_id, i.line_no, u.product_id, i.quantity, i.net_amount, i.gross_amount, i.price, i.availability
  FROM inserted i JOIN dist2k.FACT_INVOICE f ON f.invoice_code = i.invoice_code JOIN dist2k.DIM_PRODUCT u ON u.product_code = i.product_code;
  IF @@ROWCOUNT <> @n THROW 50420, N'Faturası ya da ürünü kayıtlı olmayan satır yazılamaz.', 1;
END`

const SIL = `CREATE TRIGGER dist2k.FACT_INVOICE_LINE_SIL ON dist2k.FACT_INVOICE_LINE INSTEAD OF DELETE AS
BEGIN
  SET NOCOUNT ON;
  DELETE s FROM dist2k.FATURA_SATIRI s JOIN dist2k.FACT_INVOICE f ON f.invoice_id = s.invoice_id JOIN deleted d ON d.invoice_code = f.invoice_code AND d.line_no = s.line_no;
END`

class GecisHatasi extends Error {}

/** Eski tablodaki satırları yenisine kopyalar ve parça parça karşılaştırır; tek satır farklıysa hata verir. */
async function kopyala(t: mssql.Transaction) {
  const sor = async (q: string) => (await t.request().query(q)).recordset?.[0] as Record<string, number>
  const son = Number((await sor('SELECT ISNULL(MAX(invoice_id), 0) AS n FROM dist2k.FACT_INVOICE')).n)
  for (let i = 1; i <= son; i += PARCA) {
    const parca = `f.invoice_id BETWEEN ${i} AND ${i + PARCA - 1}`
    await t.request().query(`
INSERT dist2k.FATURA_SATIRI (invoice_id, line_no, product_id, quantity, net_amount, gross_amount, price, availability)
SELECT f.invoice_id, l.line_no, u.product_id, l.quantity, l.net_amount, l.gross_amount, l.price, l.availability
FROM ${ESKI} l JOIN dist2k.FACT_INVOICE f ON f.invoice_code = l.invoice_code JOIN dist2k.DIM_PRODUCT u ON u.product_code = l.product_code
WHERE ${parca} ORDER BY f.invoice_id, l.line_no`)
    const eski = `SELECT ${KOLONLAR.split(', ').map((k) => `l.${k}`).join(', ')} FROM ${ESKI} l JOIN dist2k.FACT_INVOICE f ON f.invoice_code = l.invoice_code WHERE ${parca}`
    const yeni = `${KODLU} WHERE ${parca}`
    const { fark } = await sor(`SELECT (SELECT COUNT(*) FROM (${eski} EXCEPT ${yeni}) x) + (SELECT COUNT(*) FROM (${yeni} EXCEPT ${eski}) y) AS fark`)
    if (Number(fark) !== 0) throw new GecisHatasi(`${fark} satır farklı`)
  }
  const { eski, yeni } = await sor(`SELECT (SELECT COUNT(*) FROM ${ESKI}) AS eski, (SELECT COUNT(*) FROM dist2k.FATURA_SATIRI) AS yeni`)
  if (Number(eski) !== Number(yeni)) throw new GecisHatasi(`satır sayısı farklı: ${eski} / ${yeni}`)
  return Number(yeni)
}

/** Eski düzende kalındıysa false döner. */
async function kur(pool: mssql.ConnectionPool): Promise<boolean> {
  const bas = Date.now()
  const t = pool.transaction()
  await t.begin()
  let eskiVar = false
  try {
    const d = (
      await t.request().query(`SET XACT_ABORT ON;
DECLARE @k INT;
EXEC @k = sp_getapplock @Resource = 'DinoHesapFaturaSatiri', @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000;
IF @k < 0 THROW 50421, N'Fatura satırlarının düzeni değiştiriliyor. Biraz sonra yeniden deneyin.', 1;
SELECT CASE WHEN OBJECT_ID('dist2k.FATURA_SATIRI', 'U') IS NULL THEN 0 ELSE 1 END AS hazir, CASE WHEN OBJECT_ID('${ESKI}', 'U') IS NULL THEN 0 ELSE 1 END AS eski`)
    ).recordset[0] as { hazir: number; eski: number }
    if (d.hazir) {
      await t.commit()
      return true
    }
    eskiVar = d.eski === 1
    await t.request().batch(NUMARALAR)
    await t.request().batch(TABLO)
    let satir = 0
    if (eskiVar) {
      satir = await kopyala(t)
      await t.request().batch(`DROP TABLE ${ESKI}`)
    }
    await t.request().batch(`CREATE VIEW ${ESKI} AS\n${KODLU}`)
    await t.request().batch(EKLE)
    await t.request().batch(SIL)
    await t.commit()
    if (eskiVar) console.log(`Fatura satırları yeni düzene geçti: ${satir} satır aynen taşındı (${((Date.now() - bas) / 1000).toFixed(1)} sn).`)
    return true
  } catch (e) {
    await t.rollback().catch(() => undefined)
    // Eski tablo yerinde duruyor; okuma ve yazma onunla sürer.
    if (!eskiVar) throw e
    console.error('Fatura satırları yeni düzene geçirilemedi, eski düzen kullanılıyor:', e instanceof Error ? e.message : e)
    return false
  }
}

const suren = new WeakMap<mssql.ConnectionPool, Promise<boolean>>()
/** Yeni düzen yoksa kurar, eski tablo varsa satırlarını taşır. Taşıma başarısızsa bu bağlantıda yeniden denenmez. */
export async function faturaSatiriKur(pool: mssql.ConnectionPool) {
  let is = suren.get(pool)
  if (!is) {
    is = kur(pool)
    suren.set(pool, is)
    const unut = () => suren.delete(pool)
    is.then((tamam) => tamam && unut(), unut)
  }
  await is
}

export type FaturaSatiri = { lineNo: number; productCode: string; quantity: number; netAmount: number; grossAmount: number; price: number; availability: boolean }

/** Faturanın satırlarını yazar; fatura ve ürünler önceden kayıtlı olmalı. */
export async function satirlariYaz(db: Db, invoiceCode: string, satirlar: FaturaSatiri[]) {
  // Bir istekte en çok 2100 parametre olabilir.
  for (let i = 0; i < satirlar.length; i += 200) {
    const r = db.request().input('Fatura', mssql.NVarChar(60), invoiceCode)
    const degerler = satirlar.slice(i, i + 200).map((x, n) => {
      r.input(`n${n}`, mssql.Int, x.lineNo)
        .input(`u${n}`, mssql.NVarChar(20), x.productCode)
        .input(`q${n}`, mssql.Float, x.quantity)
        .input(`t${n}`, mssql.Decimal(18, 4), x.netAmount)
        .input(`b${n}`, mssql.Decimal(18, 4), x.grossAmount)
        .input(`f${n}`, mssql.Decimal(18, 4), x.price)
        .input(`a${n}`, mssql.Bit, x.availability)
      return `(@Fatura, @n${n}, @u${n}, @q${n}, @t${n}, @b${n}, @f${n}, @a${n})`
    })
    await r.query(`INSERT INTO ${ESKI} (${KOLONLAR}) VALUES ${degerler.join(', ')}`)
  }
}
