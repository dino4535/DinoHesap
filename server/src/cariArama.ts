import mssql from 'mssql'
import type { Db } from './ortak.js'

// Netsis, Latin1 veritabanında Türkçe harfleri 1254 baytlarıyla saklar: Ş → Þ, İ → Ý …
const TR = 'ŞşİıĞğ'
const LATIN = 'ÞþÝýÐð'
const cevir = (x: string, a: string, b: string) => Array.from(x, (h) => (a.includes(h) ? b[a.indexOf(h)] : h)).join('')
const like = (x: string) => x.replace(/[[%_]/g, '[$&]')

/** Netsis cari kartlarında kod başından ya da ad içinden arar; en çok 20 kayıt. Yalnızca okur. */
export async function cariAra(db: Db, metin: string): Promise<Array<{ kod: string; ad: string }>> {
  const aranan = metin.trim()
  if (aranan.length < 2) return []
  const kod = await db.request().query("SELECT CONVERT(int, COLLATIONPROPERTY(CONVERT(sysname, DATABASEPROPERTYEX(DB_NAME(), 'Collation')), 'CodePage')) AS sayfa")
  const latin = Number(kod.recordset?.[0]?.sayfa) === 1252
  const yaz = (x: string) => like(latin ? cevir(x, TR, LATIN) : x)
  const r = await db
    .request()
    .input('Kod', mssql.NVarChar(60), `${yaz(aranan)}%`)
    .input('Ad', mssql.NVarChar(210), `%${yaz(aranan.toLocaleUpperCase('tr-TR'))}%`)
    .query(`
SELECT TOP 20 LTRIM(RTRIM(CARI_KOD)) AS kod, LTRIM(RTRIM(ISNULL(CARI_ISIM, ''))) AS ad
FROM dbo.TBLCASABIT WITH (NOLOCK)
WHERE CARI_KOD LIKE @Kod OR CARI_ISIM LIKE @Ad
ORDER BY CASE WHEN CARI_KOD LIKE @Kod THEN 0 ELSE 1 END, CARI_ISIM, CARI_KOD`)
  return (r.recordset ?? []).map((x) => ({ kod: String(x.kod), ad: latin ? cevir(String(x.ad), LATIN, TR) : String(x.ad) }))
}
