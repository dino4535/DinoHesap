import mssql from 'mssql'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import type { Db } from './ortak.js'
import type { RawCollection, RawInvoice, RawSalesFile } from './satisKayit.js'

export const sha256 = (icerik: Buffer | string) => crypto.createHash('sha256').update(icerik).digest('hex')

/** Yüklenen dosyanın aslını saklar; aynı gün ve depo için aynı içerik ikinci kez yazılmaz. */
export async function dosyaKaydet(db: Db, d: { fileName: string; fileDate: Date; depotCode: string; icerik: Buffer; yukleyen: string }) {
  const r = await db
    .request()
    .input('FileName', mssql.NVarChar(260), d.fileName)
    .input('FileDate', mssql.Date, d.fileDate)
    .input('DepotCode', mssql.NVarChar(32), d.depotCode)
    .input('Sha', mssql.Char(64), sha256(d.icerik))
    .input('Icerik', mssql.VarBinary(mssql.MAX), zlib.gzipSync(d.icerik))
    .input('Yukleyen', mssql.NVarChar(64), d.yukleyen)
    .query(`
DECLARE @Id INT = (SELECT Id FROM dbo.SatisDosyasi WHERE FileDate = @FileDate AND DepotCode = @DepotCode AND Sha256 = @Sha);
IF @Id IS NOT NULL SELECT @Id AS id, 0 AS yeni;
ELSE BEGIN
  INSERT INTO dbo.SatisDosyasi (FileName, FileDate, DepotCode, Sha256, Icerik, Yukleyen) VALUES (@FileName, @FileDate, @DepotCode, @Sha, @Icerik, @Yukleyen);
  SELECT CAST(SCOPE_IDENTITY() AS INT) AS id, 1 AS yeni;
END`)
  const s = r.recordset[0] as { id: number; yeni: number }
  return { id: Number(s.id), yeni: Number(s.yeni) === 1 }
}

export async function dosyaOku(db: Db, id: number): Promise<Buffer | null> {
  const r = await db.request().input('Id', mssql.Int, id).query('SELECT Icerik FROM dbo.SatisDosyasi WHERE Id = @Id')
  const icerik = r.recordset?.[0]?.Icerik as Buffer | undefined
  return icerik ? zlib.gunzipSync(icerik) : null
}

/** Pozisyon kodu → o pozisyonun fatura ve tahsilatlarının özeti. Dosyadaki sıra sonucu değiştirmez. */
export function pozisyonOzetleri(json: RawSalesFile): Map<string, string> {
  const satirlar = new Map<string, string[]>()
  const ekle = (tur: string, x: RawInvoice | RawCollection) => {
    const kod = (typeof x.POSITION?.CODE === 'string' ? x.POSITION.CODE.trim() : '') || 'UNKNOWN'
    const l = satirlar.get(kod) ?? []
    l.push(tur + JSON.stringify(x))
    satirlar.set(kod, l)
  }
  for (const i of Array.isArray(json.INVOICES) ? (json.INVOICES as RawInvoice[]) : []) ekle('F', i)
  for (const c of Array.isArray(json.COLLECTIONS) ? (json.COLLECTIONS as RawCollection[]) : []) ekle('T', c)
  return new Map(Array.from(satirlar, ([kod, l]) => [kod, sha256(l.sort().join('\n'))]))
}
