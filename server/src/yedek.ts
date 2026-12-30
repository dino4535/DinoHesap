import mssql from 'mssql'
import type { Db } from './ortak.js'

/**
 * Uygulamanın kendi veritabanının (DinoHesap) tam yedeği ve yedeğe geri dönme. Netsis'e dokunmaz.
 * Dosyaları SQL Server yazar ve okur; klasör SQL Server'ın çalıştığı bilgisayardadır.
 */

/** Kullanıcıya olduğu gibi gösterilen hata. */
export class YedekHatasi extends Error {
  constructor(
    mesaj: string,
    readonly kod: 400 | 404 | 409 | 500 = 409,
  ) {
    super(mesaj)
  }
}

export type YedekTuru = 'ELLE' | 'OTOMATIK' | 'GERI_DONUS_ONCESI' | 'DIGER'
/** zaman: yedeğin bittiği an, SQL Server'ın yerel saatiyle (YYYY-MM-DDTHH:mm:ss) */
export type Yedek = { ad: string; zaman: string; boyut: number; tur: YedekTuru; alan: string }
/** Yedekten sonra yapılmış, geri dönünce kaybolacak işler. netsis: Netsis'e yazılmış ve orada kalacak belge sayısı */
export type YedekEtkisi = { dosya: number; hesap: number; netsis: number }
export const GERI_DON_ONAYI = 'GERİ DÖN'

const EN_COK = 100
const ETIKET: Record<Exclude<YedekTuru, 'DIGER'>, string> = { ELLE: 'Elle', OTOMATIK: 'Otomatik', GERI_DONUS_ONCESI: 'Geri donmeden once' }
const DOSYA_EKI: Record<Exclude<YedekTuru, 'DIGER'>, string> = { ELLE: '', OTOMATIK: '_otomatik', GERI_DONUS_ONCESI: '_geri-donus-oncesi' }

const parantez = (x: string) => `[${x.replaceAll(']', ']]')}]`
const metin = (x: string) => `N'${x.replaceAll("'", "''")}'`
const birlestir = (klasor: string, ad: string) => {
  const ayrac = klasor.includes('\\') ? '\\' : '/'
  return klasor.replace(/[\\/]+$/, '') + ayrac + ad
}
const hataMetni = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Bağlantı 'master' veritabanına açılmalı ve tek olmalı; geri dönerken uygulamanın veritabanına başka bağlantı kalamaz. */
export type AnaBaglanti = mssql.ConnectionPool

async function klasorBul(ana: AnaBaglanti, ayar: string) {
  if (ayar.trim()) return ayar.trim()
  const r = await ana.request().query("SELECT CONVERT(NVARCHAR(400), SERVERPROPERTY('InstanceDefaultBackupPath')) AS yol")
  const yol = String(r.recordset[0]?.yol ?? '').trim()
  if (!yol) throw new YedekHatasi('Yedek klasörü bilinmiyor. Ayar dosyasına YEDEK_DIZINI yazıp uygulamayı yeniden açın.')
  return yol
}

type Baslik = { ad: string; veritabani: string; zaman: string; boyut: number; surum: number }

async function baslikOku(ana: AnaBaglanti, dosya: string): Promise<Baslik> {
  const r = await ana.request().query(`RESTORE HEADERONLY FROM DISK = ${metin(dosya)}`)
  const x = r.recordset?.[0] as Record<string, unknown> | undefined
  if (!x) throw new Error('başlık okunamadı')
  const an = x.BackupFinishDate
  return {
    ad: String(x.BackupName ?? ''),
    veritabani: String(x.DatabaseName ?? ''),
    zaman: an instanceof Date ? an.toISOString().slice(0, 19) : '',
    boyut: Number(x.CompressedBackupSize ?? x.BackupSize) || 0,
    surum: Number(x.SoftwareVersionMajor) || 0,
  }
}

/** Klasördeki, bu veritabanına ait yedek dosyalarının adları; en yenisi önce. */
async function dosyaAdlari(ana: AnaBaglanti, klasor: string, veritabani: string) {
  const r = await ana.request().query(`EXEC master.sys.xp_dirtree ${metin(klasor)}, 1, 1`)
  const on = `${veritabani}_`.toLowerCase()
  return (r.recordset ?? [])
    .filter((x) => Number(x.file) === 1)
    .map((x) => String(x.subdirectory))
    .filter((x) => x.toLowerCase().startsWith(on) && /^[\w-]+\.bak$/i.test(x))
    .sort()
    .reverse()
}

export async function yedekler(ana: AnaBaglanti, veritabani: string, ayar: string): Promise<{ klasor: string; yedekler: Yedek[] }> {
  const klasor = await klasorBul(ana, ayar)
  const l: Yedek[] = []
  for (const ad of (await dosyaAdlari(ana, klasor, veritabani)).slice(0, EN_COK)) {
    // Yarım kopyalanmış ya da bozuk dosya listeyi engellemesin.
    const b = await baslikOku(ana, birlestir(klasor, ad)).catch(() => null)
    if (!b || b.veritabani.toLowerCase() !== veritabani.toLowerCase()) continue
    const tur = (Object.keys(ETIKET) as Array<keyof typeof ETIKET>).find((t) => b.ad.startsWith(`${ETIKET[t]}: `)) ?? 'DIGER'
    l.push({ ad, zaman: b.zaman, boyut: b.boyut, tur, alan: tur === 'DIGER' ? '' : b.ad.slice(ETIKET[tur].length + 2) })
  }
  return { klasor, yedekler: l.sort((a, b) => b.zaman.localeCompare(a.zaman)) }
}

/** Dosya adında kullanılan yerel zaman: 2026-12-25_143210 */
function damga(t = new Date()) {
  const i = (x: number) => String(x).padStart(2, '0')
  return `${t.getFullYear()}-${i(t.getMonth() + 1)}-${i(t.getDate())}_${i(t.getHours())}${i(t.getMinutes())}${i(t.getSeconds())}`
}

/** Tam yedek alır ve okunabildiğini doğrular. */
export async function yedekAl(ana: AnaBaglanti, veritabani: string, ayar: string, kullanici: string, tur: keyof typeof ETIKET = 'ELLE') {
  const klasor = await klasorBul(ana, ayar)
  const ad = `${veritabani}_${damga()}${DOSYA_EKI[tur]}.bak`
  const dosya = metin(birlestir(klasor, ad))
  try {
    // INIT yok: aynı adda dosya varsa üzerine yazılmaz.
    await ana
      .request()
      .query(`BACKUP DATABASE ${parantez(veritabani)} TO DISK = ${dosya} WITH COPY_ONLY, CHECKSUM, NAME = ${metin(`${ETIKET[tur]}: ${kullanici}`.slice(0, 128))}`)
    await ana.request().query(`RESTORE VERIFYONLY FROM DISK = ${dosya} WITH CHECKSUM`)
  } catch (e) {
    console.error('Yedek alınamadı:', hataMetni(e))
    throw new YedekHatasi(`Yedek alınamadı. SQL Server'ın bu klasöre yazabildiğini ve diskte yer olduğunu denetleyin: ${klasor}`, 500)
  }
  return ad
}

const GUNLUK_ARALIK = 20 * 3_600_000

/** Son yedeğin üzerinden 20 saat geçtiyse yenisi gerekir. Saati ileri görünen yedek sayılmaz, yoksa yedekleme durur. */
export function gunlukGerekli(zamanlar: string[], simdi: string) {
  const an = Date.parse(`${simdi}Z`)
  const son = Math.max(0, ...zamanlar.map((z) => Date.parse(`${z}Z`)).filter((z) => z <= an + 3_600_000))
  return an - son >= GUNLUK_ARALIK
}

/** Gerekiyorsa günün yedeğini alır ve adını döner. Elle alınan yedek de sayılır; eski yedekler silinmez. */
export async function gunlukYedek(ana: AnaBaglanti, veritabani: string, ayar: string) {
  const simdi = String((await ana.request().query('SELECT CONVERT(NVARCHAR(19), SYSDATETIME(), 126) AS an')).recordset[0].an)
  const l = (await yedekler(ana, veritabani, ayar)).yedekler.map((y) => y.zaman)
  return gunlukGerekli(l, simdi) ? yedekAl(ana, veritabani, ayar, 'gunluk', 'OTOMATIK') : null
}

/** Listede olmayan dosya adı kabul edilmez; dışarıdan yol verilemez. */
async function yedekBul(ana: AnaBaglanti, veritabani: string, ayar: string, ad: string) {
  const { klasor, yedekler: l } = await yedekler(ana, veritabani, ayar)
  const y = l.find((x) => x.ad === ad)
  if (!y) throw new YedekHatasi('Yedek bulunamadı. Listeyi yenileyin.', 404)
  return { ...y, dosya: birlestir(klasor, ad) }
}

export async function yedekEtkisi(ana: AnaBaglanti, db: Db, veritabani: string, ayar: string, ad: string): Promise<YedekEtkisi> {
  const y = await yedekBul(ana, veritabani, ayar, ad)
  // Uygulama zamanları UTC tutar, yedek başlığı SQL Server'ın yerel saatini.
  const r = await db.request().input('Yerel', mssql.NVarChar(19), y.zaman).query(`
DECLARE @An DATETIME2 = DATEADD(MINUTE, ROUND(DATEDIFF(SECOND, SYSDATETIME(), SYSUTCDATETIME()) / 60.0, 0), CONVERT(DATETIME2, @Yerel, 126));
SELECT (SELECT COUNT(*) FROM dbo.SatisDosyasi WHERE YuklemeZamani > @An) AS dosya,
  (SELECT COUNT(*) FROM dbo.Mutabakat WHERE UpdatedAt > @An) AS hesap,
  (SELECT COUNT(*) FROM dbo.NetsisAktarimBelge WHERE Durum IN ('YAZILIYOR', 'YAZILDI') AND Zaman > @An) AS netsis`)
  return r.recordset[0] as YedekEtkisi
}

async function yukle(ana: AnaBaglanti, veritabani: string, dosya: string) {
  const db = parantez(veritabani)
  // Yedek başka bilgisayarda alınmış olabilir; dosyalar şimdiki veritabanının dosyalarının yerine yazılır.
  const simdiki = (await ana.request().query(`SELECT type_desc AS tur, physical_name AS yol FROM sys.master_files WHERE database_id = DB_ID(${metin(veritabani)}) ORDER BY file_id`)).recordset as Array<{ tur: string; yol: string }>
  const icerik = (await ana.request().query(`RESTORE FILELISTONLY FROM DISK = ${metin(dosya)}`)).recordset as Array<{ LogicalName: string; Type: string }>
  const yer = (tur: string) => simdiki.find((x) => x.tur === tur)?.yol
  const tasi = icerik.map((x) => {
    const yol = yer(x.Type.trim() === 'L' ? 'LOG' : 'ROWS')
    if (!yol) throw new Error('veritabanının dosyaları bulunamadı')
    return `MOVE ${metin(x.LogicalName)} TO ${metin(yol)}`
  })
  if (icerik.length !== 2) throw new Error('yedekte beklenenden farklı sayıda dosya var')
  try {
    // Tek komut dizisi aynı bağlantıda çalışır; araya başka bağlantı giremez.
    await ana.request().query(`ALTER DATABASE ${db} SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
RESTORE DATABASE ${db} FROM DISK = ${metin(dosya)} WITH REPLACE, RECOVERY, CHECKSUM, ${tasi.join(', ')};`)
  } finally {
    await ana
      .request()
      .query(`IF DATABASEPROPERTYEX(${metin(veritabani)}, 'Status') = 'ONLINE' ALTER DATABASE ${db} SET MULTI_USER`)
      .catch((e) => console.error('Veritabanı çok kullanıcıya açılamadı:', hataMetni(e)))
  }
}

/**
 * Veritabanını seçilen yedeğe döndürür. Önce şimdiki hâlin yedeği alınır; yükleme ya da denetim başarısız olursa ona dönülür.
 * kapat: uygulamanın bağlantılarını kapatır. denetle: dönen veritabanını günceller ve kullanılabildiğini doğrular; olmazsa hata verir.
 */
export async function yedegeDon(
  ana: AnaBaglanti,
  a: { veritabani: string; ayar: string; ad: string; kullanici: string; kapat: () => Promise<void>; denetle: () => Promise<void> },
): Promise<{ guvenlikYedegi: string }> {
  const y = await yedekBul(ana, a.veritabani, a.ayar, a.ad)
  try {
    await ana.request().query(`RESTORE VERIFYONLY FROM DISK = ${metin(y.dosya)} WITH CHECKSUM`)
  } catch (e) {
    console.error('Yedek doğrulanamadı:', hataMetni(e))
    throw new YedekHatasi('Bu yedek dosyası bozuk ya da bu SQL Server sürümünde açılamıyor. Hiçbir şey değiştirilmedi.')
  }
  const guvenlikYedegi = await yedekAl(ana, a.veritabani, a.ayar, a.kullanici, 'GERI_DONUS_ONCESI')
  try {
    await a.kapat()
    await yukle(ana, a.veritabani, y.dosya)
    await a.denetle()
  } catch (e) {
    console.error('Yedeğe dönülemedi, önceki hâle dönülüyor:', hataMetni(e))
    try {
      await a.kapat()
      await yukle(ana, a.veritabani, birlestir(y.dosya.slice(0, -a.ad.length), guvenlikYedegi))
    } catch (e2) {
      console.error('Önceki hâle de dönülemedi:', hataMetni(e2))
      throw new YedekHatasi(`Yedeğe dönülemedi ve önceki hâl geri yüklenemedi. Uygulamayı kapatın; verileriniz şu dosyada duruyor: ${guvenlikYedegi}`, 500)
    }
    throw new YedekHatasi(`Yedeğe dönülemedi${e instanceof YedekHatasi ? `: ${e.message}` : '.'} Verileriniz önceki hâline getirildi.`, 500)
  }
  return { guvenlikYedegi }
}
