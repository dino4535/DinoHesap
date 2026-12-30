import mssql from 'mssql'
import { chunk, safeDate, toNumberOrUndef, toStringOrUndef, type Db } from './ortak.js'
import { dosyaKaydet, pozisyonOzetleri } from './satisDosyasi.js'
import { yenidenKaydetIsaretle } from './kilit.js'
import {
  computePaymentKey,
  upsertDist2kCollection,
  upsertDist2kInvoice,
  type ImportPositionProgress,
  type ImportResultFile,
  type ImportRuntimeState,
  type RawCollection,
  type RawInvoice,
  type RawSalesFile,
  type SalesFileMeta,
} from './satisKayit.js'

export function normalizePositionCode(raw: unknown) {
  const code = (toStringOrUndef(raw) ?? '').trim()
  return code || 'UNKNOWN'
}

export function buildPositionSkeleton(parsed: RawSalesFile): ImportPositionProgress[] {
  const counters = new Map<string, { invoices: number; collections: number }>()
  const invoices = Array.isArray(parsed.INVOICES) ? (parsed.INVOICES as RawInvoice[]) : []
  const collections = Array.isArray(parsed.COLLECTIONS) ? (parsed.COLLECTIONS as RawCollection[]) : []

  for (const inv of invoices) {
    const pos = normalizePositionCode(inv?.POSITION?.CODE)
    const c = counters.get(pos) ?? { invoices: 0, collections: 0 }
    c.invoices += 1
    counters.set(pos, c)
  }
  for (const col of collections) {
    const pos = normalizePositionCode(col?.POSITION?.CODE)
    const c = counters.get(pos) ?? { invoices: 0, collections: 0 }
    c.collections += 1
    counters.set(pos, c)
  }
  return Array.from(counters.entries()).map(([positionCode, c]) => ({
    positionCode,
    totalInvoices: c.invoices,
    totalCollections: c.collections,
    processedInvoices: 0,
    processedCollections: 0,
    status: 'pending',
    progressPercent: 0,
  }))
}

export function parseSalesFileName(fileName: string): SalesFileMeta {
  const base = fileName.replace(/\.json$/i, '')
  const m = /^(\d{8})_([A-Z0-9]+)_SALES$/i.exec(base)
  if (!m) return { fileName }
  const y = m[1].slice(0, 4)
  const mo = m[1].slice(4, 6)
  const d = m[1].slice(6, 8)
  return {
    fileName,
    fileDate: `${y}-${mo}-${d}`,
    depotCode: m[2].toUpperCase(),
  }
}

export function normalizeDepotCode(value: unknown) {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw) return null

  const upper = raw.toUpperCase()
  const upperTr = raw.toLocaleUpperCase('tr-TR')

  const normalized = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()

  const n = normalized(raw)
  if (upper === 'DIST2F' || upperTr === 'DIST2F') return 'DIST2F'
  if (upper === 'DIST28' || upperTr === 'DIST28') return 'DIST28'
  if (upper === 'DIST2K' || upperTr === 'DIST2K') return 'DIST2K'

  if (upper === 'MANISA' || upperTr === 'MANİSA' || n === 'MANISA') return 'DIST2F'
  if (upper === 'SALIHLI' || upperTr === 'SALİHLİ' || n === 'SALIHLI') return 'DIST28'
  if (upper === 'IZMIR' || upperTr === 'İZMİR' || n === 'IZMIR') return 'DIST2K'

  return upperTr || upper || null
}

type Grup = { invoices: RawInvoice[]; collections: RawCollection[] }
type Anahtar = { tarih: Date; depo: string; pozisyon: string }

export const metin = (v: unknown) => (toStringOrUndef(v) ?? '').trim()
export const tahsilatAnahtari = (c: RawCollection) =>
  computePaymentKey(metin(c.INVOICE_CODE), {
    code: toStringOrUndef(c.CODE),
    issueDate: toStringOrUndef(c.ISSUEDATE),
    amount: Number(c.AMOUNT) || 0,
    formCode: toStringOrUndef(c.PAYMENTFORM?.CODE),
  }).slice(0, 300)

function istek(db: Db, a: Anahtar) {
  return db
    .request()
    .input('Tarih', mssql.Date, a.tarih)
    .input('Depo', mssql.NVarChar(32), a.depo)
    .input('Pozisyon', mssql.NVarChar(64), a.pozisyon)
}

/** Kaydın şu an ait olduğu başka tarih/depo/pozisyonları bulur. */
async function baskaSahipler(db: Db, tablo: 'fatura' | 'tahsilat', kodlar: string[], a: Anahtar) {
  const [ad, kolon] = tablo === 'fatura' ? ['dist2k.FACT_INVOICE', 'invoice_code'] : ['dist2k.FACT_COLLECTION', 'collection_code']
  const out: Array<{ kod: string; kapali: boolean; sahip: Anahtar }> = []
  for (const part of chunk(Array.from(new Set(kodlar)), 500)) {
    const r = istek(db, a)
    const adlar = part.map((k, i) => {
      r.input(`k${i}`, mssql.NVarChar(300), k)
      return `@k${i}`
    })
    const rows = await r.query(`
SELECT x.${kolon} AS kod, x.source_file_date AS tarih, x.source_depot_code AS depo, x.position_code AS pozisyon, m.Status AS durum
FROM ${ad} x
LEFT JOIN dbo.Mutabakat m ON m.SourceFileDate = x.source_file_date AND m.DepotCode = x.source_depot_code AND m.PositionCode = x.position_code
WHERE x.${kolon} IN (${adlar.join(', ')})
  AND NOT (x.source_file_date = @Tarih AND x.source_depot_code = @Depo AND x.position_code = @Pozisyon)`)
    for (const s of rows.recordset ?? []) {
      out.push({ kod: String(s.kod), kapali: s.durum === 'COMPLETED', sahip: { tarih: s.tarih, depo: String(s.depo), pozisyon: String(s.pozisyon) } })
    }
  }
  return out
}

/** Ödeme tipi düzeltmesinin geçerli kalması için aynı kalması gereken fatura bilgisi. */
async function faturaImzalari(db: Db, a: Anahtar) {
  const r = await istek(db, a).query(`
SELECT i.invoice_code AS kod, i.net_amount AS tutar, i.sales_type AS tur, i.status AS durum, p.paymentform_code AS bicim, p.amount AS odeme
FROM dist2k.FACT_INVOICE i
LEFT JOIN dist2k.FACT_INVOICE_PAYMENT p ON p.invoice_code = i.invoice_code
WHERE i.source_file_date = @Tarih AND i.source_depot_code = @Depo AND i.position_code = @Pozisyon
ORDER BY i.invoice_code, p.payment_code`)
  const out = new Map<string, string>()
  for (const s of r.recordset ?? []) {
    const kod = String(s.kod)
    out.set(kod, `${out.get(kod) ?? `${s.tutar}|${s.tur}|${s.durum}`}|${s.bicim ?? ''}:${s.odeme ?? ''}`)
  }
  return out
}

async function tahsilatKodlari(db: Db, a: Anahtar) {
  const r = await istek(db, a).query(
    'SELECT collection_code AS kod FROM dist2k.FACT_COLLECTION WHERE source_file_date = @Tarih AND source_depot_code = @Depo AND position_code = @Pozisyon',
  )
  return new Set((r.recordset ?? []).map((s) => String(s.kod)))
}

/** Değişen ya da kalkan kaydın ödeme tipi düzeltmesini siler, silindiğini geçmişe yazar. */
async function duzeltmeyiKaldir(db: Db, tur: 'invoice' | 'payment', kod: string, kullanici: string) {
  const [tablo, kolon] = tur === 'invoice' ? ['dbo.InvoiceAllocations', 'InvoiceCode'] : ['dbo.PaymentAllocations', 'PaymentKey']
  await db
    .request()
    .input('Tur', mssql.NVarChar(16), tur)
    .input('Kod', mssql.NVarChar(300), kod)
    .input('Kullanici', mssql.NVarChar(64), kullanici)
    .query(`
INSERT INTO dbo.AllocationEdits (EntityType, EntityKey, FromJson, ToJson, ChangedBy)
SELECT @Tur, @Kod, AllocationsJson, N'[]', @Kullanici FROM ${tablo} WHERE ${kolon} = @Kod;
DELETE FROM ${tablo} WHERE ${kolon} = @Kod;`)
}

/** Pozisyonun verisini tek işlemde yazar; hata olursa eski hali aynen kalır. */
async function pozisyonYaz(
  pool: mssql.ConnectionPool,
  a: Anahtar,
  grup: Grup,
  meta: SalesFileMeta,
  ozet: string,
  dosyaId: number,
  yukleyen: string,
  ilerleme: (tur: 'fatura' | 'tahsilat') => void,
): Promise<{ durum: 'imported' | 'updated' | 'same' | 'locked'; kapaliKayit: number }> {
  const t = pool.transaction()
  await t.begin()
  try {
    const mevcut = await istek(t, a).query(`
SELECT p.Ozet, m.Status
FROM (SELECT 1 AS x) d
LEFT JOIN dbo.SatisPozisyon p WITH (UPDLOCK, HOLDLOCK) ON p.FileDate = @Tarih AND p.DepotCode = @Depo AND p.PositionCode = @Pozisyon
LEFT JOIN dbo.Mutabakat m WITH (UPDLOCK, HOLDLOCK) ON m.SourceFileDate = @Tarih AND m.DepotCode = @Depo AND m.PositionCode = @Pozisyon`)
    const { Ozet: eskiOzet, Status: hesap } = (mevcut.recordset?.[0] ?? {}) as { Ozet: string | null; Status: string | null }
    const vardi = eskiOzet != null
    if (vardi && eskiOzet === ozet) {
      await t.commit()
      return { durum: 'same', kapaliKayit: 0 }
    }
    if (hesap === 'COMPLETED') {
      await t.commit()
      return { durum: 'locked', kapaliKayit: 0 }
    }

    const eskiFatura = await faturaImzalari(t, a)
    const eskiTahsilat = await tahsilatKodlari(t, a)
    await istek(t, a).query(`
DELETE FROM dist2k.FACT_INVOICE_LINE WHERE invoice_code IN (SELECT i.invoice_code FROM dist2k.FACT_INVOICE i
WHERE i.source_file_date = @Tarih AND i.source_depot_code = @Depo AND i.position_code = @Pozisyon);
DELETE p FROM dist2k.FACT_INVOICE_PAYMENT p JOIN dist2k.FACT_INVOICE i ON i.invoice_code = p.invoice_code
WHERE i.source_file_date = @Tarih AND i.source_depot_code = @Depo AND i.position_code = @Pozisyon;
DELETE FROM dist2k.FACT_COLLECTION WHERE source_file_date = @Tarih AND source_depot_code = @Depo AND position_code = @Pozisyon;
DELETE FROM dist2k.FACT_INVOICE WHERE source_file_date = @Tarih AND source_depot_code = @Depo AND position_code = @Pozisyon;`)

    const baska = [
      ...(await baskaSahipler(t, 'fatura', grup.invoices.map((i) => metin(i.CODE).slice(0, 60)), a)),
      ...(await baskaSahipler(t, 'tahsilat', grup.collections.map(tahsilatAnahtari), a)),
    ]
    const kapali = new Set(baska.filter((b) => b.kapali).map((b) => b.kod))
    // Açık başka bir pozisyondan taşınan kayıt o pozisyonu da değiştirir.
    for (const b of baska.filter((x) => !x.kapali)) {
      await istek(t, b.sahip).query("UPDATE dbo.SatisPozisyon SET Ozet = '' WHERE FileDate = @Tarih AND DepotCode = @Depo AND PositionCode = @Pozisyon")
      await yenidenKaydetIsaretle(t, b.sahip)
    }

    const state: ImportRuntimeState = { upsertedPositions: new Set(), upsertedCustomers: new Set(), upsertedProducts: new Set(), knownInvoices: new Set() }
    for (const inv of grup.invoices) {
      if (!kapali.has(metin(inv.CODE).slice(0, 60))) await upsertDist2kInvoice(t, state, inv, meta)
      ilerleme('fatura')
    }
    for (const c of grup.collections) {
      if (!kapali.has(tahsilatAnahtari(c))) await upsertDist2kCollection(t, state, c, meta)
      ilerleme('tahsilat')
    }

    if (vardi) {
      const yeniFatura = await faturaImzalari(t, a)
      const yeniTahsilat = await tahsilatKodlari(t, a)
      for (const [kod, imza] of eskiFatura) if (yeniFatura.get(kod) !== imza) await duzeltmeyiKaldir(t, 'invoice', kod, yukleyen)
      for (const kod of eskiTahsilat) if (!yeniTahsilat.has(kod)) await duzeltmeyiKaldir(t, 'payment', kod, yukleyen)
      await yenidenKaydetIsaretle(t, a)
    }
    await istek(t, a).input('Ozet', mssql.Char(64), ozet).input('DosyaId', mssql.Int, dosyaId).query(`
UPDATE dbo.SatisPozisyon SET Ozet = @Ozet, DosyaId = @DosyaId, Zaman = SYSUTCDATETIME() WHERE FileDate = @Tarih AND DepotCode = @Depo AND PositionCode = @Pozisyon;
IF @@ROWCOUNT = 0 INSERT INTO dbo.SatisPozisyon (FileDate, DepotCode, PositionCode, Ozet, DosyaId) VALUES (@Tarih, @Depo, @Pozisyon, @Ozet, @DosyaId);`)
    await t.commit()
    return { durum: vardi ? 'updated' : 'imported', kapaliKayit: kapali.size }
  } catch (e) {
    await t.rollback().catch(() => undefined)
    throw e
  }
}

const MESAJ = { same: 'Veri aynı', locked: 'Hesabı kapandığı için güncellenmedi', updated: 'Güncellendi', imported: undefined }

export async function importFile(
  pool: mssql.ConnectionPool,
  fileName: string,
  icerik: Buffer,
  selectedDepotCode: string | null,
  yukleyen: string,
  onPositionProgress?: (positions: ImportPositionProgress[]) => void,
): Promise<ImportResultFile> {
  const parsedMeta = parseSalesFileName(fileName)
  const parsedDepotCode = normalizeDepotCode(parsedMeta.depotCode)
  const depo = normalizeDepotCode(selectedDepotCode)
  if (!depo) throw new Error(`${fileName}: Depo seçimi zorunlu`)
  if (!parsedMeta.fileDate) throw new Error(`${fileName}: Dosya adı 20261221_DIST2K_SALES.json biçiminde olmalı`)
  if (parsedDepotCode && depo !== parsedDepotCode) throw new Error(`${fileName}: Depo uyuşmuyor (dosya: ${parsedDepotCode}, seçilen: ${depo})`)
  const meta: SalesFileMeta = { ...parsedMeta, depotCode: depo }
  const tarih = new Date(parsedMeta.fileDate)

  const parsed = JSON.parse(icerik.toString('utf8').replace(/^\uFEFF/, '')) as RawSalesFile
  if (!parsed || !Array.isArray(parsed.INVOICES)) throw new Error(`${fileName}: Geçersiz JSON formatı (INVOICES array bekleniyor)`)
  const gruplar = new Map<string, Grup>()
  const grup = (kod: string) => {
    let g = gruplar.get(kod)
    if (!g) gruplar.set(kod, (g = { invoices: [], collections: [] }))
    return g
  }
  const invoices = parsed.INVOICES as RawInvoice[]
  const collections = Array.isArray(parsed.COLLECTIONS) ? (parsed.COLLECTIONS as RawCollection[]) : []
  for (const inv of invoices) grup(normalizePositionCode(inv.POSITION?.CODE)).invoices.push(inv)
  for (const c of collections) grup(normalizePositionCode(c.POSITION?.CODE)).collections.push(c)
  if (gruplar.size === 0) throw new Error(`${fileName}: İşlenecek pozisyon bulunamadı`)

  const { id: dosyaId } = await dosyaKaydet(pool, { fileName, fileDate: tarih, depotCode: depo, icerik, yukleyen })
  const ozetler = pozisyonOzetleri(parsed)
  const positions = buildPositionSkeleton(parsed)
  const bildir = () => onPositionProgress?.(positions.map((x) => ({ ...x })))
  bildir()

  let lockedRecordCount = 0
  for (const p of positions) {
    p.status = 'processing'
    bildir()
    try {
      const r = await pozisyonYaz(
        pool,
        { tarih, depo, pozisyon: p.positionCode },
        gruplar.get(p.positionCode)!,
        meta,
        ozetler.get(p.positionCode)!,
        dosyaId,
        yukleyen,
        (tur) => {
          if (tur === 'fatura') p.processedInvoices += 1
          else p.processedCollections += 1
          p.progressPercent = Math.round(((p.processedInvoices + p.processedCollections) * 100) / (p.totalInvoices + p.totalCollections))
          bildir()
        },
      )
      p.status = r.durum
      p.message = r.kapaliKayit > 0 ? `${r.kapaliKayit} kayıt kapanmış başka bir hesapta, alınmadı` : MESAJ[r.durum]
      p.progressPercent = 100
      lockedRecordCount += r.kapaliKayit
    } catch (e) {
      p.status = 'failed'
      p.message = e instanceof Error ? e.message : 'Yüklenemedi'
    }
    bildir()
  }

  const eskiler = await istek(pool, { tarih, depo, pozisyon: '' }).query('SELECT PositionCode FROM dbo.SatisPozisyon WHERE FileDate = @Tarih AND DepotCode = @Depo')
  const missingPositions = (eskiler.recordset ?? []).map((x) => String(x.PositionCode)).filter((x) => !gruplar.has(x))
  const invoiceCount = invoices.length
  const paymentCount = collections.length + invoices.reduce((s, i) => s + (Array.isArray(i.PAYMENTS) ? i.PAYMENTS.length : 0), 0)
  await pool
    .request()
    .input('FileName', mssql.NVarChar(260), fileName)
    .input('FileDate', mssql.Date, tarih)
    .input('DepotCode', mssql.NVarChar(32), depo)
    .input('DepotCodeParsed', mssql.NVarChar(32), parsedDepotCode)
    .input('InvoiceCount', mssql.Int, invoiceCount)
    .input('PaymentCount', mssql.Int, paymentCount)
    .input('JsonId', mssql.NVarChar(64), toStringOrUndef(parsed.Id) ?? null)
    .input('JsonRowCount', mssql.Int, toNumberOrUndef(parsed.RowCount) ?? null)
    .input('JsonModDate', mssql.DateTime2(0), safeDate(toStringOrUndef(parsed.ModDate)))
    .query(`
UPDATE dbo.ImportFiles SET FileDate = @FileDate, DepotCode = @DepotCode, DepotCodeParsed = @DepotCodeParsed, DepotCodeSelected = @DepotCode,
  ImportedAt = SYSUTCDATETIME(), InvoiceCount = @InvoiceCount, PaymentCount = @PaymentCount, JsonId = @JsonId, JsonRowCount = @JsonRowCount, JsonModDate = @JsonModDate
WHERE FileName = @FileName;
IF @@ROWCOUNT = 0 INSERT INTO dbo.ImportFiles (FileName, FileDate, DepotCode, DepotCodeParsed, DepotCodeSelected, InvoiceCount, PaymentCount, JsonId, JsonRowCount, JsonModDate)
VALUES (@FileName, @FileDate, @DepotCode, @DepotCodeParsed, @DepotCode, @InvoiceCount, @PaymentCount, @JsonId, @JsonRowCount, @JsonModDate);`)

  const skippedPositions = positions.filter((p) => p.status === 'same' || p.status === 'locked').map((p) => p.positionCode)
  return {
    fileName,
    fileDate: parsedMeta.fileDate,
    depotCode: depo,
    invoiceCount,
    paymentCount,
    skipped: skippedPositions.length === positions.length,
    skippedPositions,
    missingPositions,
    lockedRecordCount,
    positions: positions.map((x) => ({ ...x })),
  }
}
