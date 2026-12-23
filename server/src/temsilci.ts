import type { Request } from 'express'
import mssql from 'mssql'
import type { Db } from './ortak.js'

/** Kendi hesabını giren kullanıcı: yalnızca kendisine verilen pozisyonları görür, hesabı kapatamaz, onaya gönderir. */
export type Temsilci = { pozisyonlar: string[] }

const buyuk = (x: string) => x.trim().toLocaleUpperCase('en')
export const kendisininMi = (t: Temsilci, pozisyon: unknown) => typeof pozisyon === 'string' && pozisyon.trim() !== '' && t.pozisyonlar.some((p) => buyuk(p) === buyuk(pozisyon))

export async function pozisyonlariOku(db: Db): Promise<Map<string, string[]>> {
  const r = await db.request().query('SELECT UserName, PositionCode FROM dbo.KullaniciPozisyon ORDER BY UserName, PositionCode')
  const m = new Map<string, string[]>()
  for (const s of r.recordset ?? []) m.set(String(s.UserName).toLowerCase(), [...(m.get(String(s.UserName).toLowerCase()) ?? []), String(s.PositionCode)])
  return m
}

/** Kodları ayrı parametre olarak bağlar (OPENJSON eski SQL Server'da yok). Boş liste hiçbir şeyle eşleşmez. @P1 gibi adlar yereldeki ODBC sürücüsünün kendi adlarıyla çakışır. */
function bagla(istek: mssql.Request, kodlar: string[]) {
  kodlar.forEach((k, i) => istek.input(`Poz${i}`, mssql.NVarChar(64), k))
  return kodlar.length > 0 ? kodlar.map((_, i) => `@Poz${i}`).join(', ') : 'NULL'
}

export async function pozisyonlariYaz(db: Db, kullanici: string, pozisyonlar: string[]) {
  const istek = db.request().input('Kullanici', mssql.NVarChar(64), kullanici)
  const l = Array.from(new Map(pozisyonlar.map((p) => [buyuk(p), p.trim().slice(0, 64)])).values()).filter(Boolean)
  bagla(istek, l)
  await istek.query(`DELETE FROM dbo.KullaniciPozisyon WHERE UserName = @Kullanici;
${l.map((_, i) => `INSERT INTO dbo.KullaniciPozisyon (UserName, PositionCode) VALUES (@Kullanici, @Poz${i});`).join('\n')}`)
}

// Temsilcinin çağırabildiği uçlar. Burada olmayan her şey kapalıdır; yeni eklenen uç da kendiliğinden kapalı kalır.
// "suz": cevabı uç kendisi temsilciye göre süzer.
const IZINLI: Array<{ yontem: string; yol: RegExp; pozisyon: (req: Request, eslesme: RegExpExecArray) => unknown | 'suz' }> = [
  { yontem: 'POST', yol: /^\/ui-events$/, pozisyon: () => 'suz' },
  { yontem: 'GET', yol: /^\/settings\/mutabakat$/, pozisyon: () => 'suz' },
  { yontem: 'GET', yol: /^\/(?:positions|import-files|position-representatives|cari-ara|manim\/receipts)$/, pozisyon: () => 'suz' },
  { yontem: 'GET', yol: /^\/positions\/([^/]+)$/, pozisyon: (_r, e) => [e[1]] },
  { yontem: 'GET', yol: /^\/mutabakat$/, pozisyon: (r) => [r.query.position] },
  { yontem: 'POST', yol: /^\/mutabakat(?:\/onaya-gonder|\/geri-cek)?$/, pozisyon: (r) => [r.body?.positionCode] },
  // Ödeme tipi değişikliğinde pozisyon belgeden bulunur; yazan işlev denetler.
  { yontem: 'POST', yol: /^\/allocations\/(?:invoice|payment)$/, pozisyon: () => 'suz' },
]

/** İstek temsilciye açık mı? Açıksa boş, değilse gösterilecek metin döner. */
export function temsilciEngeli(t: Temsilci, req: Request): string {
  const yol = req.path.toLowerCase().replace(/\/+$/, '')
  for (const k of IZINLI) {
    const e = k.yontem === req.method ? k.yol.exec(yol) : null
    if (!e) continue
    const p = k.pozisyon(req, e)
    if (p === 'suz') return ''
    let kod = (p as unknown[])[0]
    try {
      if (typeof kod === 'string' && yol.startsWith('/positions/')) kod = decodeURIComponent(kod)
    } catch {
      kod = ''
    }
    return kendisininMi(t, kod) ? '' : 'Bu pozisyon size tanımlı değil'
  }
  return 'Bu işlem için yetkiniz yok'
}

const kelimeler = (x: unknown) =>
  String(x ?? '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)

/** Ekrandaki kuralla aynıdır (src/domain/bankaEslesme.ts): adın her kelimesi açıklamada kelime olarak geçmeli. */
export function adGeciyor(metin: string, ad: string) {
  const aranan = kelimeler(ad.replace(/\(.*?\)/g, ' ')).filter((k) => k.length > 1 && !/\d/.test(k))
  if (aranan.length === 0) return false
  const l = kelimeler(metin)
  if (aranan.every((a) => l.some((k) => k === a || (k.length >= 4 && a.startsWith(k))))) return true
  return aranan.length > 1 && l.some((k) => k.startsWith(aranan.join('')))
}

/** Kendi pozisyonlarına tanımlı temsilci adları; banka hareketleri yalnızca bu adlarla süzülür. */
export async function temsilciAdlari(db: Db, t: Temsilci): Promise<string[]> {
  const istek = db.request()
  const kodlar = bagla(istek, t.pozisyonlar)
  const r = await istek.query(`SELECT DISTINCT RepresentativeName AS ad FROM dbo.PositionRepresentativeMap WHERE PositionCode IN (${kodlar})`)
  return (r.recordset ?? []).map((x) => String(x.ad ?? '').trim()).filter(Boolean)
}

/** Yüklenen günlerden, içinde kendi pozisyonu olanlar. */
export async function temsilciGunleri(db: Db, t: Temsilci): Promise<Set<string>> {
  const istek = db.request()
  const kodlar = bagla(istek, t.pozisyonlar)
  const r = await istek.query(`SELECT DISTINCT source_file_date AS tarih, source_depot_code AS depo FROM dist2k.FACT_INVOICE WHERE position_code IN (${kodlar})
UNION SELECT DISTINCT source_file_date, source_depot_code FROM dist2k.FACT_COLLECTION WHERE position_code IN (${kodlar})`)
  return new Set((r.recordset ?? []).flatMap((x) => (x.tarih ? [`${new Date(x.tarih).toISOString().slice(0, 10)}|${x.depo}`] : [])))
}

/** Düzeltmede seçebileceği cariler: kendi müşterileri ve kendi personel carisi. Bütün cari listesi açılmaz. */
export async function temsilciCarileri(db: Db, t: Temsilci, metin: string): Promise<Array<{ kod: string; ad: string }>> {
  const like = (x: string) => x.replace(/[[%_]/g, '[$&]')
  const istek = db.request().input('Kod', mssql.NVarChar(100), `${like(metin)}%`).input('Ad', mssql.NVarChar(210), `%${like(metin)}%`)
  const kodlar = bagla(istek, t.pozisyonlar)
  const r = await istek.query(`
SELECT DISTINCT TOP 20 c.kod, c.ad FROM (
  SELECT m.customer_code AS kod, m.registered_name AS ad FROM dist2k.DIM_CUSTOMER m
  WHERE EXISTS (SELECT 1 FROM dist2k.FACT_INVOICE i WHERE i.customer_code = m.customer_code AND i.position_code IN (${kodlar}))
     OR EXISTS (SELECT 1 FROM dist2k.FACT_COLLECTION i WHERE i.customer_code = m.customer_code AND i.position_code IN (${kodlar}))
  UNION ALL SELECT CariKod, ISNULL(CariAd, '') FROM dbo.PositionRepresentativeMap WHERE CariKod IS NOT NULL AND PositionCode IN (${kodlar})
) c WHERE c.kod LIKE @Kod OR c.ad COLLATE Turkish_CI_AI LIKE @Ad COLLATE Turkish_CI_AI ORDER BY c.ad, c.kod`)
  return (r.recordset ?? []).map((x) => ({ kod: String(x.kod).trim(), ad: String(x.ad).trim() }))
}

/** Hesabı temsilci mi girdi ya da ödeme tipini temsilci mi değiştirdi? Öyleyse kapatmak muhasebe onayı ister. */
export async function temsilciIzi(db: Db, a: { tarih: Date; depo: string; pozisyon: string }) {
  const r = await db.request().input('Tarih', mssql.Date, a.tarih).input('Depo', mssql.NVarChar(32), a.depo).input('Pozisyon', mssql.NVarChar(64), a.pozisyon).query(`
SELECT CASE WHEN EXISTS (SELECT 1 FROM dbo.Mutabakat WHERE SourceFileDate = @Tarih AND DepotCode = @Depo AND PositionCode = @Pozisyon AND TemsilciGirdi = 1)
  OR EXISTS (SELECT 1 FROM dbo.AllocationEdits e JOIN dbo.Users u ON u.UserName = e.ChangedBy AND u.RoleCode = 'TEMSILCI'
    WHERE (e.EntityType = 'invoice' AND EXISTS (SELECT 1 FROM dist2k.FACT_INVOICE i WHERE i.invoice_code = e.EntityKey AND i.source_file_date = @Tarih AND i.source_depot_code = @Depo AND i.position_code = @Pozisyon))
       OR (e.EntityType = 'payment' AND EXISTS (SELECT 1 FROM dist2k.FACT_COLLECTION i WHERE i.collection_code = e.EntityKey AND i.source_file_date = @Tarih AND i.source_depot_code = @Depo AND i.position_code = @Pozisyon)))
  THEN 1 ELSE 0 END AS iz`)
  return Number(r.recordset?.[0]?.iz) === 1
}
