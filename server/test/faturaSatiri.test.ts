import { afterEach, expect, it, vi } from 'vitest'
import { satirlariYaz } from '../src/faturaSatiri.js'
import { gunSonuSatisi } from '../src/gunSonu.js'
import { ensureSchema } from '../src/schema.js'
import { yerelDb } from './yerelDb.mjs'
import mssql from './yerelMssql.mjs'

let d: Awaited<ReturnType<typeof yerelDb>>
afterEach(async () => {
  vi.restoreAllMocks()
  await d?.kapat()
})
const SATIR = 'invoice_code, line_no, product_code, quantity, net_amount, gross_amount, price, availability'
const sor = async (q: string) => (await d.pool.request().query(q)).recordset as any[]
const satirlar = () => sor(`SELECT ${SATIR} FROM dist2k.FACT_INVOICE_LINE ORDER BY invoice_code, line_no`)
const tur = async () => (await sor("SELECT type FROM sys.objects WHERE object_id = OBJECT_ID('dist2k.FACT_INVOICE_LINE')"))[0].type.trim()
const yer = async (t: string) => Number((await sor(`SELECT SUM(reserved_page_count) * 8 AS kb FROM sys.dm_db_partition_stats WHERE object_id = OBJECT_ID('${t}')`))[0].kb)
const rapor = async () => {
  const r = await gunSonuSatisi(d.pool as any, new Date('2026-12-29'), 'DIST2K')
  // Listelerin sırası SQL'de belirlenmez
  return Object.fromEntries(Object.entries(r).map(([k, l]) => [k, (l as unknown[]).map((x) => JSON.stringify(x)).sort()]))
}

/** 30.12.2026 öncesindeki düzen: kodların her satırda tekrar yazıldığı tablo; 1.250 fatura, 24'er satır, çoğunun adedi sıfır. */
async function eskiDuzen() {
  d = await yerelDb('HesapTestUc')
  await ensureSchema(d.pool as any)
  await d.pool.request().batch('DROP VIEW dist2k.FACT_INVOICE_LINE; DROP TABLE dist2k.FATURA_SATIRI; ALTER TABLE dist2k.FACT_INVOICE DROP CONSTRAINT UQ_FACT_INVOICE_ID; ALTER TABLE dist2k.FACT_INVOICE DROP COLUMN invoice_id; ALTER TABLE dist2k.DIM_PRODUCT DROP CONSTRAINT UQ_DIM_PRODUCT_ID; ALTER TABLE dist2k.DIM_PRODUCT DROP COLUMN product_id')
  await d.pool.request().batch(`
CREATE TABLE dist2k.FACT_INVOICE_LINE (
  line_id BIGINT NOT NULL IDENTITY(1,1), invoice_code NVARCHAR(60) NOT NULL, line_no INT NOT NULL, product_code NVARCHAR(20) NOT NULL,
  quantity FLOAT NOT NULL CONSTRAINT DF_FACT_INVOICE_LINE_quantity DEFAULT (0), net_amount DECIMAL(18,4) NOT NULL CONSTRAINT DF_FACT_INVOICE_LINE_net_amount DEFAULT (0),
  gross_amount DECIMAL(18,4) NOT NULL CONSTRAINT DF_FACT_INVOICE_LINE_gross_amount DEFAULT (0), price DECIMAL(18,4) NOT NULL CONSTRAINT DF_FACT_INVOICE_LINE_price DEFAULT (0),
  availability BIT NOT NULL CONSTRAINT DF_FACT_INVOICE_LINE_availability DEFAULT (1),
  CONSTRAINT PK_FACT_INVOICE_LINE PRIMARY KEY (line_id), CONSTRAINT UQ_FACT_INVOICE_LINE UNIQUE (invoice_code, line_no),
  CONSTRAINT FK_LINE_INVOICE FOREIGN KEY (invoice_code) REFERENCES dist2k.FACT_INVOICE(invoice_code), CONSTRAINT FK_LINE_PRODUCT FOREIGN KEY (product_code) REFERENCES dist2k.DIM_PRODUCT(product_code));
CREATE INDEX IX_LINE_INVOICE ON dist2k.FACT_INVOICE_LINE (invoice_code);
CREATE INDEX IX_LINE_PRODUCT ON dist2k.FACT_INVOICE_LINE (product_code);
INSERT dist2k.DIM_CUSTOMER (customer_code, registered_name) VALUES ('C1', N'ŞİRİN BÜFE');
INSERT dist2k.DIM_POSITION (position_code, description) VALUES ('P1', 'x'), ('P2', 'y');
WITH n AS (SELECT TOP 24 ROW_NUMBER() OVER (ORDER BY object_id) AS i FROM sys.all_columns) INSERT dist2k.DIM_PRODUCT (product_code, sequence_no, description) SELECT N'ÜRÜN' + CAST(i AS NVARCHAR(3)), i, N'Ürün ı' + CAST(i AS NVARCHAR(3)) FROM n;
WITH n AS (SELECT TOP 1250 ROW_NUMBER() OVER (ORDER BY (SELECT 1)) AS i FROM sys.all_columns a CROSS JOIN sys.all_columns b)
INSERT dist2k.FACT_INVOICE (invoice_code, legal_number, status, sales_type, issue_date, net_amount, customer_code, position_code, source_file_date, source_depot_code)
SELECT '20261229_2KEB01_D362026' + RIGHT('00000000' + CAST(i AS VARCHAR(9)), 9), CAST(i AS VARCHAR(9)), CASE WHEN i % 50 = 0 THEN 'X' ELSE 'I' END, 'HHSATIS', '2026-12-29', i, 'C1', CASE WHEN i % 2 = 0 THEN 'P1' ELSE 'P2' END, '2026-12-29', 'DIST2K' FROM n ORDER BY NEWID();
INSERT dist2k.FACT_INVOICE_LINE (${SATIR})
SELECT f.invoice_code, u.sequence_no, u.product_code, x.q, x.q * 119.375, x.q * 119.375 + 0.0001, 119.375 + u.sequence_no / 1000.0, CASE WHEN u.sequence_no % 7 = 0 THEN 0 ELSE 1 END
FROM dist2k.FACT_INVOICE f CROSS JOIN dist2k.DIM_PRODUCT u CROSS APPLY (SELECT CASE WHEN (CAST(f.legal_number AS INT) + u.sequence_no) % 5 < 3 THEN 0 ELSE (CAST(f.legal_number AS INT) % 9 + 1) * 2.5 END AS q) x;`)
}

it('eski tablodaki her satır, sıfır adetliler dahil, aynen taşınır; rapor değişmez, yer azalır', async () => {
  await eskiDuzen()
  const [once, oncekiRapor, eskiYer] = [await satirlar(), await rapor(), await yer('dist2k.FACT_INVOICE_LINE')]
  expect(once).toHaveLength(30_000)
  expect(once.filter((x) => x.quantity === 0).length).toBe(18_000)
  const kayit = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  // Aynı anda gelen istekler geçişi bir kez yapar
  const ikinci = await new (mssql as any).ConnectionPool({ database: d.ad }).connect()
  await Promise.all([ensureSchema(d.pool as any), ensureSchema(d.pool as any), ensureSchema(ikinci)])
  await ikinci.close()
  expect(kayit.mock.calls.flat().filter((x) => String(x).includes('30000 satır aynen taşındı'))).toHaveLength(1)
  expect(await tur()).toBe('V')
  expect(await satirlar()).toEqual(once)
  expect(await rapor()).toEqual(oncekiRapor)
  expect(await yer('dist2k.FATURA_SATIRI')).toBeLessThan(eskiYer / 4)
})

it('taşınamayan veri varsa hiçbir şey değişmez, uygulama eski tabloyla çalışır', async () => {
  await eskiDuzen()
  // Yeni tabloya sığmayan sıra numarası
  await sor("UPDATE TOP (1) dist2k.FACT_INVOICE_LINE SET line_no = 40000")
  const once = await satirlar()
  const hata = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  await ensureSchema(d.pool as any)
  await ensureSchema(d.pool as any)
  expect(hata.mock.calls.filter((x) => String(x[0]).includes('eski düzen kullanılıyor'))).toHaveLength(1)
  expect(await tur()).toBe('U')
  expect(await satirlar()).toEqual(once)
  expect((await sor("SELECT OBJECT_ID('dist2k.FATURA_SATIRI') AS t, COL_LENGTH('dist2k.FACT_INVOICE', 'invoice_id') AS k"))[0]).toEqual({ t: null, k: null })
  const kod = once[0].invoice_code
  await sor(`DELETE FROM dist2k.FACT_INVOICE_LINE WHERE invoice_code = '${kod}'`)
  await satirlariYaz(d.pool as any, kod, [{ lineNo: 1, productCode: 'ÜRÜN1', quantity: 0, netAmount: 0, grossAmount: 0, price: 128.925, availability: true }])
  expect((await satirlar()).filter((x) => x.invoice_code === kod)).toEqual([{ invoice_code: kod, line_no: 1, product_code: 'ÜRÜN1', quantity: 0, net_amount: 0, gross_amount: 0, price: 128.925, availability: true }])
})

it('yeni düzende yazma ve silme yalnızca ilgili faturayı etkiler; kaydı olmayan ürün sessizce atlanmaz', async () => {
  d = await yerelDb('HesapTestUc')
  await ensureSchema(d.pool as any)
  await d.pool.request().batch(`INSERT dist2k.DIM_CUSTOMER (customer_code, registered_name) VALUES ('C1', 'x'); INSERT dist2k.DIM_POSITION (position_code, description) VALUES ('P1', 'x');
INSERT dist2k.DIM_PRODUCT (product_code, sequence_no, description) VALUES ('U1', 1, 'x'), ('U2', 2, 'y');
INSERT dist2k.FACT_INVOICE (invoice_code, legal_number, status, sales_type, issue_date, customer_code, position_code) VALUES ('F1', '1', 'I', 'x', '2026-12-29', 'C1', 'P1'), ('F2', '2', 'I', 'x', '2026-12-29', 'C1', 'P1')`)
  const s = (n: number, productCode = n % 2 ? 'U1' : 'U2') => ({ lineNo: n, productCode, quantity: n % 3, netAmount: n * 0.0001, grossAmount: n, price: 119.375, availability: n % 2 === 0 })
  // Tek isteğe sığmayan satır sayısı
  await satirlariYaz(d.pool as any, 'F1', Array.from({ length: 450 }, (_, i) => s(i + 1)))
  await satirlariYaz(d.pool as any, 'F2', [s(1), s(2)])
  await satirlariYaz(d.pool as any, 'F2', [])
  expect((await satirlar()).filter((x) => x.invoice_code === 'F1')).toHaveLength(450)
  await expect(satirlariYaz(d.pool as any, 'F2', [s(3), s(4, 'YOK')])).rejects.toThrow(/kayıtlı olmayan satır/)
  await sor("DELETE FROM dist2k.FACT_INVOICE_LINE WHERE invoice_code IN (SELECT invoice_code FROM dist2k.FACT_INVOICE WHERE legal_number = '1')")
  expect((await satirlar()).map((x) => [x.invoice_code, x.line_no, x.product_code, x.net_amount, x.price, x.availability])).toEqual([['F2', 1, 'U1', 0.0001, 119.375, false], ['F2', 2, 'U2', 0.0002, 119.375, true]])
})
