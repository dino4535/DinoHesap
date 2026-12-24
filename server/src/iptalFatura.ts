import mssql from 'mssql'
import type { Db } from './ortak.js'
import type { Satir, Sayfa, Sutun } from './xlsx.js'

// Cevabın biçimi src/data/iptal.ts ile aynıdır.
export type IptalTuru = 'E_FATURA' | 'E_ARSIV' | 'BELIRSIZ'
export type IptalFatura = {
  tarih: string
  depo: string
  pozisyon: string
  temsilci: string
  tur: IptalTuru
  faturaNo: string
  kod: string
  kesim: string
  cariKod: string
  unvan: string
  vergiNo: string
  satisTuru: string
  kdv: number
  toplam: number
}
export type IptalSuzgeci = { bas: string; bit: string; depo: string; tur: IptalTuru | '' }

export class SuzgecHatasi extends Error {}

const TUR_ADI: Record<IptalTuru, string> = { E_FATURA: 'e-Fatura', E_ARSIV: 'e-Arşiv', BELIRSIZ: 'Belirsiz' }
const DEPO_ADI: Record<string, string> = { DIST2F: 'Manisa', DIST2K: 'İzmir', DIST28: 'Salihli' }
const EN_COK_GUN = 366

/**
 * D serisi e-Fatura; I (İzmir), S (Salihli), M (Manisa) serileri e-Arşiv.
 * Dosyada resmî numara yoksa yerine fatura kodu saklanır; bu yüzden yalnızca uzunluğa değil biçime de bakılır: 3 karakter seri, yıl, 9 hane sıra.
 */
export function faturaTuru(faturaNo: string | null | undefined): IptalTuru {
  // "u" işareti yok: "i" yalnızca ASCII harfleri eşler, Türkçe İ ve ı I sayılmaz.
  const m = /^([DISM])[A-Z0-9]{2}20\d{2}\d{9}$/i.exec((faturaNo ?? '').trim())
  if (!m) return 'BELIRSIZ'
  return m[1].toUpperCase() === 'D' ? 'E_FATURA' : 'E_ARSIV'
}

function gunOku(x: unknown) {
  if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x) || x < '1900-01-01') return null
  const d = new Date(`${x}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === x ? d : null
}

export function suzgecOku(q: Record<string, unknown>): IptalSuzgeci {
  const bas = gunOku(q.bas)
  const bit = gunOku(q.bit)
  if (!bas || !bit) throw new SuzgecHatasi('Başlangıç ve bitiş tarihini seçin')
  if (bas > bit) throw new SuzgecHatasi('Başlangıç tarihi bitiş tarihinden sonra olamaz')
  if ((bit.getTime() - bas.getTime()) / 86_400_000 >= EN_COK_GUN)
    throw new SuzgecHatasi(`En çok ${EN_COK_GUN} gün seçilebilir`)
  const depo = q.depot ?? ''
  if (typeof depo !== 'string' || depo.trim().length > 32) throw new SuzgecHatasi('Geçersiz depo')
  const tur = q.tur ?? ''
  if (typeof tur !== 'string' || (tur !== '' && !Object.hasOwn(TUR_ADI, tur)))
    throw new SuzgecHatasi('Geçersiz fatura türü')
  return { bas: q.bas as string, bit: q.bit as string, depo: depo.trim(), tur: tur as IptalTuru | '' }
}

export async function iptalFaturalar(db: Db, s: IptalSuzgeci): Promise<IptalFatura[]> {
  const r = await db
    .request()
    .input('Bas', mssql.Date, new Date(s.bas))
    .input('Bit', mssql.Date, new Date(s.bit))
    .input('Depo', mssql.NVarChar(32), s.depo).query(`
SELECT CONVERT(CHAR(10), i.source_file_date, 23) AS tarih, ISNULL(i.source_depot_code, '') AS depo, i.position_code AS pozisyon, ISNULL(r.RepresentativeName, '') AS temsilci,
  i.legal_number AS faturaNo, i.invoice_code AS kod, CONVERT(CHAR(19), i.issue_date, 126) AS kesim,
  i.customer_code AS cariKod, ISNULL(c.registered_name, '') AS unvan, ISNULL(c.tax_number, '') AS vergiNo, i.sales_type AS satisTuru,
  i.tax_amount AS kdv, i.net_amount AS toplam
FROM dist2k.FACT_INVOICE i
LEFT JOIN dist2k.DIM_CUSTOMER c ON c.customer_code = i.customer_code
LEFT JOIN dbo.PositionRepresentativeMap r ON r.PositionCode = i.position_code
WHERE i.status = 'X' AND i.source_file_date BETWEEN @Bas AND @Bit AND (@Depo = '' OR i.source_depot_code = @Depo)
ORDER BY i.source_file_date, i.source_depot_code, i.legal_number, i.invoice_code`)
  const metin = (x: unknown) => String(x ?? '').trim()
  return (r.recordset ?? [])
    .map(
      (x): IptalFatura => ({
        tarih: metin(x.tarih),
        depo: metin(x.depo),
        pozisyon: metin(x.pozisyon),
        temsilci: metin(x.temsilci),
        tur: faturaTuru(x.faturaNo),
        faturaNo: metin(x.faturaNo),
        kod: metin(x.kod),
        kesim: metin(x.kesim),
        cariKod: metin(x.cariKod),
        unvan: metin(x.unvan),
        vergiNo: metin(x.vergiNo),
        satisTuru: metin(x.satisTuru),
        kdv: Number(x.kdv) || 0,
        toplam: Number(x.toplam) || 0,
      }),
    )
    .filter((x) => !s.tur || x.tur === s.tur)
}

const depoAdi = (kod: string) => DEPO_ADI[kod] ?? kod
const gunTr = (x: string) => x.split('-').reverse().join('.')
const kurus = (l: IptalFatura[], alan: 'kdv' | 'toplam') => Math.round(l.reduce((a, x) => a + x[alan], 0) * 100) / 100

function istanbulSaati(an: Date) {
  const p = new Map(
    new Intl.DateTimeFormat('tr-TR', {
      timeZone: 'Europe/Istanbul',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(an)
      .map((x) => [x.type, x.value]),
  )
  return `${p.get('day')}.${p.get('month')}.${p.get('year')} ${p.get('hour')}:${p.get('minute')}`
}

const LISTE: Array<Sutun & { deger: (x: IptalFatura) => string | number }> = [
  { baslik: 'Gün', genislik: 12, tur: 'gun', deger: (x) => x.tarih },
  { baslik: 'Fatura no', genislik: 20, tur: 'metin', deger: (x) => x.faturaNo },
  { baslik: 'Müşteri', genislik: 42, tur: 'metin', deger: (x) => x.unvan },
  { baslik: 'Cari kodu', genislik: 16, tur: 'metin', deger: (x) => x.cariKod },
  { baslik: 'Vergi no', genislik: 14, tur: 'metin', deger: (x) => x.vergiNo },
  { baslik: 'Depo', genislik: 11, tur: 'metin', deger: (x) => depoAdi(x.depo) },
  { baslik: 'Pozisyon', genislik: 12, tur: 'metin', deger: (x) => x.pozisyon },
  { baslik: 'Temsilci', genislik: 24, tur: 'metin', deger: (x) => x.temsilci },
  { baslik: 'Satış türü', genislik: 15, tur: 'metin', deger: (x) => x.satisTuru },
  { baslik: 'Kesim zamanı', genislik: 17, tur: 'an', deger: (x) => x.kesim },
  { baslik: 'KDV', genislik: 14, tur: 'tutar', deger: (x) => x.kdv },
  { baslik: 'Tutar (KDV dahil)', genislik: 18, tur: 'tutar', deger: (x) => x.toplam },
  { baslik: 'Dosyadaki kod', genislik: 24, tur: 'metin', deger: (x) => x.kod },
]
const SUTUNLAR: Sutun[] = LISTE.map(({ baslik, genislik, tur }) => ({ baslik, genislik, tur }))

function listeSayfasi(ad: string, l: IptalFatura[]): Sayfa {
  const toplam = SUTUNLAR.map(
    (k) =>
      ({
        Gün: 'Toplam',
        'Fatura no': `${l.length} fatura`,
        KDV: kurus(l, 'kdv'),
        'Tutar (KDV dahil)': kurus(l, 'toplam'),
      })[k.baslik] ?? null,
  )
  return {
    ad,
    sutunlar: SUTUNLAR,
    suz: true,
    satirlar: [...l.map((x) => ({ h: LISTE.map((k) => k.deger(x)) })), { h: toplam, kalin: true }],
  }
}

/** Excel'in sayfaları: özet ve her fatura türü için bir liste. */
export function iptalKitabi(l: IptalFatura[], s: IptalSuzgeci, simdi: Date): Sayfa[] {
  const turler = (Object.keys(TUR_ADI) as IptalTuru[]).filter((t) =>
    s.tur ? t === s.tur : t !== 'BELIRSIZ' || l.some((x) => x.tur === t),
  )
  const depolar = [...new Set(l.map((x) => x.depo))].sort((a, b) => depoAdi(a).localeCompare(depoAdi(b), 'tr'))
  const satir = (ad: string, depo: string | null, x: IptalFatura[], kalin?: true): Satir => ({
    h: [ad, depo, x.length, kurus(x, 'kdv'), kurus(x, 'toplam')],
    ...(kalin && { kalin }),
  })
  const ozet: Sayfa = {
    ad: 'Özet',
    ust: [
      ['Tarih aralığı', `${gunTr(s.bas)} - ${gunTr(s.bit)}`],
      ['Depo', s.depo ? depoAdi(s.depo) : 'Bütün depolar'],
      ['Fatura türü', s.tur ? TUR_ADI[s.tur] : 'Hepsi'],
      ['Hazırlanma', istanbulSaati(simdi)],
    ],
    sutunlar: [
      { baslik: 'Tür', genislik: 20, tur: 'metin' },
      { baslik: 'Depo', genislik: 26, tur: 'metin' },
      { baslik: 'Fatura sayısı', genislik: 14, tur: 'adet' },
      { baslik: 'KDV', genislik: 16, tur: 'tutar' },
      { baslik: 'Tutar (KDV dahil)', genislik: 20, tur: 'tutar' },
    ],
    satirlar: [
      ...turler.flatMap((t) => {
        const x = l.filter((f) => f.tur === t)
        return [
          ...depolar.flatMap((d) => {
            const y = x.filter((f) => f.depo === d)
            return y.length > 0 ? [satir(TUR_ADI[t], depoAdi(d), y)] : []
          }),
          satir(`${TUR_ADI[t]} toplamı`, null, x, true),
        ]
      }),
      satir('Genel toplam', null, l, true),
    ],
  }
  return [
    ozet,
    ...turler.map((t) =>
      listeSayfasi(
        TUR_ADI[t],
        l.filter((x) => x.tur === t),
      ),
    ),
  ]
}
