import mssql from 'mssql'

type Satir = Record<string, unknown>
const metin = (x: unknown) => String(x ?? '').trim()
const sayi = (x: unknown) => Number(x ?? 0) || 0
const dagilim = (x: unknown) => {
  try {
    const d: unknown = JSON.parse(metin(x) || 'null')
    return Array.isArray(d) && d.length > 0 ? (d as Array<{ type: string; amount: number }>) : undefined
  } catch {
    return undefined
  }
}

/** Gün sonu raporunun satış verisi. Ödeme tipine dağıtım ekranda, hesap kapatmayla aynı kurallarla yapılır. */
export async function gunSonuSatisi(pool: mssql.ConnectionPool, tarih: Date, depo: string) {
  const sorgu = (sql: string) => pool.request().input('Tarih', mssql.Date, tarih).input('Depo', mssql.NVarChar(32), depo).query(sql).then((r) => (r.recordset ?? []) as Satir[])
  const BU_GUN = 'i.source_file_date = @Tarih AND i.source_depot_code = @Depo'
  const [faturalar, odemeler, tahsilatlar, urunler, miktarlar, pozisyonlar] = await Promise.all([
    sorgu(`SELECT i.invoice_code AS kod, i.position_code AS pozisyon, i.customer_code AS musteri, i.status AS durum, i.sales_type AS tur, i.net_amount AS net, i.total_discount AS iskonto, a.AllocationsJson AS dagilim
FROM dist2k.FACT_INVOICE i LEFT JOIN dbo.InvoiceAllocations a ON a.InvoiceCode = i.invoice_code WHERE ${BU_GUN}`),
    sorgu(`SELECT p.invoice_code AS fatura, p.paymentform_code AS kod, p.paymentform_desc AS ad, p.amount AS tutar
FROM dist2k.FACT_INVOICE_PAYMENT p JOIN dist2k.FACT_INVOICE i ON i.invoice_code = p.invoice_code WHERE ${BU_GUN}`),
    sorgu(`SELECT i.collection_code AS anahtar, i.position_code AS pozisyon, i.customer_code AS musteri, i.paymentform_code AS kod, i.paymentform_desc AS ad, i.amount AS tutar, a.AllocationsJson AS dagilim
FROM dist2k.FACT_COLLECTION i LEFT JOIN dbo.PaymentAllocations a ON a.PaymentKey = i.collection_code WHERE ${BU_GUN}`),
    sorgu(`SELECT l.product_code AS kod, MAX(u.description) AS ad, MIN(u.sequence_no) AS sira, SUM(l.quantity) AS miktar, SUM(l.net_amount) AS tutar
FROM dist2k.FACT_INVOICE_LINE l JOIN dist2k.FACT_INVOICE i ON i.invoice_code = l.invoice_code LEFT JOIN dist2k.DIM_PRODUCT u ON u.product_code = l.product_code
WHERE ${BU_GUN} AND i.status <> 'X' AND l.quantity <> 0 GROUP BY l.product_code`),
    sorgu(`SELECT i.position_code AS pozisyon, SUM(l.quantity) AS miktar FROM dist2k.FACT_INVOICE_LINE l JOIN dist2k.FACT_INVOICE i ON i.invoice_code = l.invoice_code
WHERE ${BU_GUN} AND i.status <> 'X' GROUP BY i.position_code`),
    sorgu(`SELECT k.kod, MAX(d.description) AS ad, MAX(r.RepresentativeName) AS temsilci, MAX(m.Status) AS durum, MAX(CAST(m.YenidenKaydet AS INT)) AS yeniden, MAX(m.TorbaTutari) AS torba, MAX(m.EnteredAmount) AS girilen, MAX(m.AdjustmentAmount) AS duzeltme, MAX(m.DiffAmount) AS fark, MAX(m.BankDepositAmount) AS banka
FROM (SELECT i.position_code AS kod FROM dist2k.FACT_INVOICE i WHERE ${BU_GUN} UNION SELECT i.position_code FROM dist2k.FACT_COLLECTION i WHERE ${BU_GUN}) k
LEFT JOIN dist2k.DIM_POSITION d ON d.position_code = k.kod LEFT JOIN dbo.PositionRepresentativeMap r ON r.PositionCode = k.kod
LEFT JOIN dbo.Mutabakat m ON m.SourceFileDate = @Tarih AND m.DepotCode = @Depo AND m.PositionCode = k.kod GROUP BY k.kod ORDER BY k.kod`),
  ])
  const faturaOdemesi = new Map<string, Array<{ kod: string; ad: string; tutar: number }>>()
  for (const o of odemeler) {
    const k = metin(o.fatura)
    faturaOdemesi.set(k, [...(faturaOdemesi.get(k) ?? []), { kod: metin(o.kod), ad: metin(o.ad), tutar: sayi(o.tutar) }])
  }
  const miktar = new Map(miktarlar.map((x) => [metin(x.pozisyon), sayi(x.miktar)]))
  return {
    pozisyonlar: pozisyonlar.map((p) => ({
      kod: metin(p.kod), ad: metin(p.ad), temsilci: metin(p.temsilci), miktar: miktar.get(metin(p.kod)) ?? 0,
      // Yarım kalan ya da yeniden kaydedilmesi gereken hesabın rakamları kesin değildir.
      hesap: metin(p.durum) === 'COMPLETED' && !sayi(p.yeniden) ? { torba: sayi(p.torba), girilen: sayi(p.girilen), banka: sayi(p.banka), duzeltme: sayi(p.duzeltme), fark: sayi(p.fark) } : null,
    })),
    faturalar: faturalar.map((f) => ({
      kod: metin(f.kod), pozisyon: metin(f.pozisyon), musteri: metin(f.musteri), iptal: metin(f.durum).toUpperCase() === 'X', tur: metin(f.tur), net: sayi(f.net), iskonto: sayi(f.iskonto),
      odemeler: faturaOdemesi.get(metin(f.kod)) ?? [], dagilim: dagilim(f.dagilim),
    })),
    tahsilatlar: tahsilatlar.map((t) => ({ anahtar: metin(t.anahtar), pozisyon: metin(t.pozisyon), musteri: metin(t.musteri), kod: metin(t.kod), ad: metin(t.ad), tutar: sayi(t.tutar), dagilim: dagilim(t.dagilim) })),
    urunler: urunler.map((u) => ({ kod: metin(u.kod), ad: metin(u.ad), sira: sayi(u.sira), miktar: sayi(u.miktar), tutar: sayi(u.tutar) })),
  }
}
