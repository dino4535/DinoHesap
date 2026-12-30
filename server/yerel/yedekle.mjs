// Bu bilgisayardaki DinoHesap veritabanının yapısını ve tam yedeğini çıkarır: "DinoHesap-Yedekle.bat" çağırır.
//   veritabani/yapi.sql  boş veritabanını kuran komutlar     veritabani/yapi.md  Türkçe açıklamalı belge
//   veritabani/yedek/    verilerle birlikte tam yedek (.bak); gerçek müşteri verisi içerir, GitHub'a gitmez
// Veritabanından yalnızca okur; uygulama açıkken de çalışır.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import mssql, { YEREL, baglantiHatasi } from './surucu.mjs'
import { BOLUMLER, alanAciklama, tabloAciklama } from './tabloAciklama.mjs'

const parantez = (x) => `[${String(x).replaceAll(']', ']]')}]`
const metin = (x) => `N'${String(x).replaceAll("'", "''")}'`
const tabloAdi = (ad) => ad.split('.').map(parantez).join('.')

function turAdi(k) {
  const uzunluk = (bolen) => (k.uzunluk === -1 ? 'MAX' : k.uzunluk / bolen)
  if (/^n(var)?char$/.test(k.tur)) return `${k.tur}(${uzunluk(2)})`
  if (/^(var)?(char|binary)$/.test(k.tur)) return `${k.tur}(${uzunluk(1)})`
  if (/^(decimal|numeric)$/.test(k.tur)) return `${k.tur}(${k.basamak},${k.ondalik})`
  if (/^(datetime2|datetimeoffset|time)$/.test(k.tur)) return `${k.tur}(${k.ondalik})`
  return k.tur
}

/** Tablo, alan, anahtar, dizin ve bağları veritabanının kendisinden okur. */
export async function yapiOku(pool) {
  const sor = async (q) => (await pool.request().query(q)).recordset
  const T = "s.name + '.' + t.name"
  const TABLO = 'JOIN sys.tables t ON t.object_id = x.object_id JOIN sys.schemas s ON s.schema_id = t.schema_id WHERE t.is_ms_shipped = 0'
  const tablolar = await sor(`SELECT ${T} AS ad FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id WHERE t.is_ms_shipped = 0 ORDER BY s.name, t.name`)
  const alanlar = await sor(`
SELECT ${T} AS tablo, x.name AS ad, ty.name AS tur, x.max_length AS uzunluk, x.precision AS basamak, x.scale AS ondalik, x.is_nullable AS bos,
  CAST(i.seed_value AS BIGINT) AS ilk, CAST(i.increment_value AS BIGINT) AS artis, d.definition AS varsayilan, CASE WHEN d.is_system_named = 0 THEN d.name END AS varsayilanAd, c.definition AS hesap,
  CASE WHEN x.collation_name <> CAST(DATABASEPROPERTYEX(DB_NAME(), 'Collation') AS NVARCHAR(128)) THEN x.collation_name END AS harf
FROM sys.columns x JOIN sys.types ty ON ty.user_type_id = x.user_type_id
LEFT JOIN sys.identity_columns i ON i.object_id = x.object_id AND i.column_id = x.column_id
LEFT JOIN sys.default_constraints d ON d.parent_object_id = x.object_id AND d.parent_column_id = x.column_id
LEFT JOIN sys.computed_columns c ON c.object_id = x.object_id AND c.column_id = x.column_id
${TABLO} ORDER BY s.name, t.name, x.column_id`)
  const dizinAlan = await sor(`
SELECT ${T} AS tablo, x.name AS ad, x.is_primary_key AS birincil, x.is_unique_constraint AS tekilKural, x.is_unique AS tekil, x.type_desc AS bicim, x.filter_definition AS suzgec,
  CASE WHEN k.is_system_named = 1 THEN 1 ELSE 0 END AS adsiz, c.name AS alan, ic.is_descending_key AS azalan, ic.is_included_column AS dahil
FROM sys.indexes x JOIN sys.index_columns ic ON ic.object_id = x.object_id AND ic.index_id = x.index_id JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
LEFT JOIN sys.key_constraints k ON k.parent_object_id = x.object_id AND k.unique_index_id = x.index_id
${TABLO} AND x.type > 0 ORDER BY s.name, t.name, x.is_primary_key DESC, x.is_unique_constraint DESC, x.name, ic.is_included_column, ic.key_ordinal, ic.index_column_id`)
  const kurallar = await sor(`SELECT ${T} AS tablo, x.name AS ad, x.definition AS kural, x.is_system_named AS adsiz FROM sys.check_constraints x JOIN sys.tables t ON t.object_id = x.parent_object_id JOIN sys.schemas s ON s.schema_id = t.schema_id ORDER BY s.name, t.name, x.name`)
  const bagAlan = await sor(`
SELECT ${T} AS tablo, x.name AS ad, x.is_system_named AS adsiz, rs.name + '.' + r.name AS hedef, pc.name AS alan, rc.name AS hedefAlan, x.delete_referential_action_desc AS silince, x.update_referential_action_desc AS degisince
FROM sys.foreign_keys x JOIN sys.foreign_key_columns k ON k.constraint_object_id = x.object_id JOIN sys.tables t ON t.object_id = x.parent_object_id JOIN sys.schemas s ON s.schema_id = t.schema_id
JOIN sys.tables r ON r.object_id = x.referenced_object_id JOIN sys.schemas rs ON rs.schema_id = r.schema_id
JOIN sys.columns pc ON pc.object_id = k.parent_object_id AND pc.column_id = k.parent_column_id JOIN sys.columns rc ON rc.object_id = k.referenced_object_id AND rc.column_id = k.referenced_column_id
ORDER BY s.name, t.name, x.name, k.constraint_column_id`)
  const kodlar = (await sor(`SELECT s.name + '.' + o.name AS ad, o.type_desc AS tur, m.definition AS kod FROM sys.sql_modules m JOIN sys.objects o ON o.object_id = m.object_id JOIN sys.schemas s ON s.schema_id = o.schema_id WHERE o.is_ms_shipped = 0 ORDER BY o.create_date, o.object_id`)).map((x) => ({ ...x, kod: x.kod.trim() }))
  const [{ harf }] = await sor("SELECT CAST(DATABASEPROPERTYEX(DB_NAME(), 'Collation') AS NVARCHAR(128)) AS harf")

  const grupla = (satirlar, ilk, ek) => {
    const m = new Map()
    for (const x of satirlar) {
      const k = `${x.tablo}|${x.ad}`
      if (!m.has(k)) m.set(k, ilk(x))
      ek(m.get(k), x)
    }
    return [...m.values()]
  }
  const dizinler = grupla(dizinAlan, (x) => ({ tablo: x.tablo, ad: x.adsiz ? null : x.ad, tur: x.birincil ? 'PRIMARY KEY' : x.tekilKural ? 'UNIQUE' : 'INDEX', tekil: !!x.tekil, bicim: x.bicim, suzgec: x.suzgec, alanlar: [], dahil: [] }), (d, x) => (x.dahil ? d.dahil.push(x.alan) : d.alanlar.push({ ad: x.alan, azalan: !!x.azalan })))
  const baglar = grupla(bagAlan, (x) => ({ tablo: x.tablo, ad: x.adsiz ? null : x.ad, hedef: x.hedef, silince: x.silince, degisince: x.degisince, alanlar: [], hedefAlanlar: [] }), (b, x) => (b.alanlar.push(x.alan), b.hedefAlanlar.push(x.hedefAlan)))
  const icin = (l, ad) => l.filter((x) => x.tablo === ad).map(({ tablo: _tablo, ...x }) => x)
  return {
    harf,
    tablolar: tablolar.map(({ ad }) => ({
      ad,
      alanlar: icin(alanlar, ad).map((x) => ({ ad: x.ad, tur: turAdi(x), bos: !!x.bos, kimlik: x.ilk == null ? null : [Number(x.ilk), Number(x.artis)], varsayilan: x.varsayilan, varsayilanAd: x.varsayilanAd, hesap: x.hesap, harf: x.harf })),
      dizinler: icin(dizinler, ad),
      kurallar: icin(kurallar, ad).map((x) => ({ ad: x.adsiz ? null : x.ad, kural: x.kural })),
      baglar: icin(baglar, ad),
    })),
    kodlar,
  }
}

const adli = (ad) => (ad ? `CONSTRAINT ${parantez(ad)} ` : '')
const alanListesi = (d) => d.alanlar.map((a) => parantez(a.ad) + (a.azalan ? ' DESC' : '')).join(', ')

/** Boş bir veritabanında aynı yapıyı kuran komutlar */
export function yapiSql(yapi) {
  const p = [`-- Dino Hesap veritabanının yapısı. DinoHesap-Yedekle.bat üretir, elle değiştirmeyin.\n-- Boş bir veritabanında çalıştırın (harf düzeni: ${yapi.harf}). Veri içermez.\nSET ANSI_NULLS, QUOTED_IDENTIFIER ON`]
  for (const s of new Set(yapi.tablolar.map((t) => t.ad.split('.')[0]))) if (s !== 'dbo') p.push(`IF SCHEMA_ID(${metin(s)}) IS NULL EXEC(${metin(`CREATE SCHEMA ${parantez(s)}`)})`)
  for (const t of yapi.tablolar) {
    const satirlar = t.alanlar.map((a) =>
      a.hesap
        ? `${parantez(a.ad)} AS ${a.hesap}`
        : `${parantez(a.ad)} ${a.tur}${a.harf ? ` COLLATE ${a.harf}` : ''}${a.kimlik ? ` IDENTITY(${a.kimlik})` : ''} ${a.bos ? 'NULL' : 'NOT NULL'}${a.varsayilan ? ` ${adli(a.varsayilanAd)}DEFAULT ${a.varsayilan}` : ''}`,
    )
    for (const d of t.dizinler) if (d.tur !== 'INDEX') satirlar.push(`${adli(d.ad)}${d.tur} ${d.bicim} (${alanListesi(d)})`)
    for (const k of t.kurallar) satirlar.push(`${adli(k.ad)}CHECK ${k.kural}`)
    p.push(`CREATE TABLE ${tabloAdi(t.ad)} (\n  ${satirlar.join(',\n  ')}\n)`)
    for (const d of t.dizinler)
      if (d.tur === 'INDEX') p.push(`CREATE ${d.tekil ? 'UNIQUE ' : ''}${d.bicim} INDEX ${parantez(d.ad)} ON ${tabloAdi(t.ad)} (${alanListesi(d)})${d.dahil.length ? ` INCLUDE (${d.dahil.map(parantez).join(', ')})` : ''}${d.suzgec ? ` WHERE ${d.suzgec}` : ''}`)
  }
  const eylem = (ne, x) => (x === 'NO_ACTION' ? '' : ` ON ${ne} ${x.replace('_', ' ')}`)
  for (const t of yapi.tablolar)
    for (const b of t.baglar)
      p.push(`ALTER TABLE ${tabloAdi(t.ad)} ADD ${adli(b.ad)}FOREIGN KEY (${b.alanlar.map(parantez).join(', ')}) REFERENCES ${tabloAdi(b.hedef)} (${b.hedefAlanlar.map(parantez).join(', ')})${eylem('DELETE', b.silince)}${eylem('UPDATE', b.degisince)}`)
  for (const k of yapi.kodlar) p.push(k.kod.trim())
  return `${p.join('\nGO\n\n')}\nGO\n`
}

/** Okunabilir belge */
export function yapiBelgesi(yapi) {
  const hucre = (x) => String(x ?? '').replaceAll('|', '\\|')
  const kalan = new Map(yapi.tablolar.map((t) => [t.ad, t]))
  const bolumler = BOLUMLER.map(([ad, t]) => [ad, Object.keys(t).filter((x) => kalan.has(x)).map((x) => [kalan.get(x), kalan.delete(x)][0])])
  if (kalan.size) bolumler.push(['Diğer', [...kalan.values()]])
  const s = ['# Dino Hesap veritabanı', '', `Bu belgeyi \`DinoHesap-Yedekle.bat\` veritabanının kendisinden üretir. ${yapi.tablolar.length} tablo, ${yapi.tablolar.reduce((a, t) => a + t.alanlar.length, 0)} alan. Kurulum komutları: \`yapi.sql\`.`, '']
  for (const [ad, tablolar] of bolumler) {
    if (!tablolar.length) continue
    s.push(`## ${ad}`, '')
    for (const t of tablolar) {
      const anahtar = t.dizinler.find((d) => d.tur === 'PRIMARY KEY')?.alanlar.map((a) => a.ad) ?? []
      s.push(`### ${t.ad}`, '', tabloAciklama(t.ad) ?? '(açıklaması yazılmamış)', '', '| Alan | Tür | Boş olabilir | Açıklama |', '|---|---|---|---|')
      for (const a of t.alanlar) s.push(`| ${anahtar.includes(a.ad) ? `**${a.ad}** (anahtar)` : a.ad} | ${a.tur} | ${a.bos ? 'evet' : ''} | ${hucre(alanAciklama(t.ad, a.ad))} |`)
      s.push('')
      const ek = [
        ...t.baglar.map((b) => `- \`${b.alanlar.join(', ')}\` → \`${b.hedef}.${b.hedefAlanlar.join(', ')}\``),
        ...t.dizinler.filter((d) => d.tekil && d.tur !== 'PRIMARY KEY').map((d) => `- Aynı \`${d.alanlar.map((a) => a.ad).join(' + ')}\` ikinci kez girilemez${d.suzgec ? ` (yalnızca \`${d.suzgec}\` olanlarda)` : ''}`),
      ]
      if (ek.length) s.push(...ek, '')
    }
  }
  return `${s.join('\n').trimEnd()}\n`
}

/** Tam yedek alır, okunabildiğini doğrular. */
export async function yedekAl(pool, veritabani, dosya) {
  pool.config.requestTimeout = 30 * 60_000
  await pool.request().query(`BACKUP DATABASE ${parantez(veritabani)} TO DISK = ${metin(dosya)} WITH COPY_ONLY, INIT, CHECKSUM`)
  await pool.request().query(`RESTORE VERIFYONLY FROM DISK = ${metin(dosya)} WITH CHECKSUM`)
  return fs.statSync(dosya).size
}

/** İki basamaklı, dosya adında kullanılabilen yerel zaman: 2026-12-25_1432 */
const damga = (t = new Date()) => {
  const i = (x) => String(x).padStart(2, '0')
  return `${t.getFullYear()}-${i(t.getMonth() + 1)}-${i(t.getDate())}_${i(t.getHours())}${i(t.getMinutes())}${i(t.getSeconds())}`
}

async function ana() {
  const VERITABANI = process.env.DINO_DENEME ? 'DinoHesapDeneme' : 'DinoHesap'
  // DINO_DENEME: geliştirme sırasında çıktı klasörü
  const klasor = process.env.DINO_DENEME ? path.resolve(process.env.DINO_DENEME) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../veritabani')
  const pool = await new mssql.ConnectionPool({ server: YEREL, database: VERITABANI }).connect().catch(async () => {
    const neden = await baglantiHatasi()
    throw new Error(`${VERITABANI} veritabanı açılamadı. Uygulamayı bu bilgisayarda en az bir kez DinoHesap-Baslat.bat ile açmış olmanız gerekir.${neden === 'neden bilinmiyor' ? '' : `\n${neden}`}`)
  })
  try {
    console.log('Veritabanının yapısı okunuyor...')
    const yapi = await yapiOku(pool)
    if (!yapi.tablolar.length) throw new Error('Veritabanı boş: hiç tablo yok.')
    fs.mkdirSync(path.join(klasor, 'yedek'), { recursive: true })
    fs.writeFileSync(path.join(klasor, 'yapi.sql'), yapiSql(yapi))
    fs.writeFileSync(path.join(klasor, 'yapi.md'), yapiBelgesi(yapi))
    console.log('Yedek alınıyor...')
    const dosya = path.join(klasor, 'yedek', `${VERITABANI}_${damga()}.bak`)
    const boyut = await yedekAl(pool, VERITABANI, dosya)
    const sayilar = (await pool.request().query("SELECT s.name + '.' + t.name AS ad, SUM(p.rows) AS kayit FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1) WHERE t.is_ms_shipped = 0 GROUP BY s.name, t.name ORDER BY s.name, t.name")).recordset
    console.log(`\nTablolar ve kayıt sayıları:\n${sayilar.map((x) => `  ${x.ad.padEnd(38)} ${String(x.kayit).padStart(8)}`).join('\n')}`)
    const [{ surum }] = (await pool.request().query("SELECT CAST(SERVERPROPERTY('ProductVersion') AS NVARCHAR(64)) AS surum")).recordset
    console.log(`\nTamam (SQL Server ${surum}).\n  Yapı:   ${path.join(klasor, 'yapi.sql')}\n  Belge:  ${path.join(klasor, 'yapi.md')}\n  Yedek:  ${dosya} (${(boyut / 1048576).toFixed(1)} MB, doğrulandı)`)
    console.log('\nYedekte gerçek müşteri verisi vardır; kimseyle paylaşmayın. Bir kopyasını başka bir diske de alın.')
  } finally {
    await pool.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  ana().then(
    () => process.exit(0),
    (e) => {
      const m = e?.originalError?.message ?? e?.message ?? e
      console.error(`\nYedek alınamadı: ${m}`)
      process.exit(1)
    },
  )
