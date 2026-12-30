import mssql from 'mssql'
import type { ElogoIptali, ElogoYaniti, FaturaYaniti } from './elogo.js'
import type { Db } from './ortak.js'
import type { Satir, Sayfa, Sutun } from './xlsx.js'

// Cevabın biçimi src/data/iptal.ts ile aynıdır.
type FaturaTuru = 'E_FATURA' | 'E_ARSIV' | 'BELIRSIZ'
export type ManuelDurum = 'IADE_KESILDI' | 'GIB_IPTAL'
export type DurumKaydi = { kod: ManuelDurum; ekleyen: string; zaman: string }
export type IptalFatura = {
  tarih: string
  depo: string
  pozisyon: string
  temsilci: string
  faturaNo: string
  kod: string
  kesim: string
  cariKod: string
  unvan: string
  vergiNo: string
  satisTuru: string
  kdv: number
  toplam: number
  /** Elle eklenen durum */
  durum: DurumKaydi | null
  /** Son e-Logo sorgusunun sonucu; sorgulanmadıysa null */
  elogo: ElogoKaydi | null
}
/**
 * bulundu null: alıcı yanıtı henüz sorulmadı, false: fatura e-Logo'da yok. yanit: 0 yok, 1 kabul, 2 red, 3 otomatik kabul, 4 iade edilmiş ya da temel fatura.
 * ulasmadi: GİB reddetti ya da alıcıya teslim edilemedi. Bunun ve yanit null'ın nedeni durumAciklama'da.
 */
export type ElogoKaydi = {
  bulundu: boolean | null
  yanit: ElogoYaniti | null
  ulasmadi: boolean
  durumAciklama: string
  iptal: boolean
  neden: ElogoIptali['neden']
  aciklama: string
  gun: string
  zaman: string
}
/** taninmayan: numarası bilinen serilere uymadığı için listeye alınmayan iptal fatura sayısı */
export type IptalListesi = { satirlar: IptalFatura[]; taninmayan: number }
export type IptalSuzgeci = { bas: string; bit: string; depo: string; durum: ManuelDurum | 'BEKLIYOR' | 'TAMAMLANDI' | '' }

/** Kullanıcıya olduğu gibi gösterilen hata. */
export class IptalHatasi extends Error {
  constructor(
    mesaj: string,
    readonly kod: 400 | 404 | 409 = 400,
  ) {
    super(mesaj)
  }
}

const DURUM_ADI: Record<ManuelDurum, string> = {
  IADE_KESILDI: 'Faturaya iade kesildi',
  GIB_IPTAL: 'GİB üzerinden iptal edildi',
}
const ELOGO_NEDENI = { 1: 'KEP ile iptal edildi', 2: 'Noter ile iptal edildi', 3: "GİB Portal'dan iptal edildi" }
const YANIT_ADI: Record<ElogoYaniti, string> = {
  0: 'Yanıt yok',
  1: 'Kabul edildi',
  2: 'Reddedildi',
  3: 'Otomatik kabul (8 gün geçti)',
  4: 'İade edilmiş ya da temel fatura',
}
// Ekrandaki karşılığı: src/domain/iptal.ts elogoSonucu
function elogoAdi(e: ElogoKaydi | null) {
  if (e?.iptal) return e.neden ? ELOGO_NEDENI[e.neden] : 'İptal edildi'
  if (!e || e.bulundu === null) return 'Sorgulanmadı'
  if (!e.bulundu) return "e-Logo'da yok"
  if (e.ulasmadi) return 'Alıcıya ulaşmadı'
  return e.yanit === null ? 'Yanıt öğrenilemedi' : YANIT_ADI[e.yanit]
}

/** e-Fatura GİB zarf kodları: 1110-1195 zarf reddedildi, 1210, 1215 ve 1230 alıcıya ulaşmadı. */
export const gibHatasi = (kod: number | null) =>
  kod !== null && ((kod >= 1110 && kod < 1200) || kod === 1210 || kod === 1215 || kod === 1230)
const SUZGEC_ADI = { ...DURUM_ADI, BEKLIYOR: 'Bekleyenler', TAMAMLANDI: 'Tamamlananlar' }
/** Faturanın gerçekten geçersiz kaldığını gösteren neden: elle eklenen durum, e-Logo'da iptal ya da alıcının reddi. Boşsa iş bekliyor. */
export const tamamNedeni = ({ durum, elogo }: Pick<IptalFatura, 'durum' | 'elogo'>) =>
  durum ? DURUM_ADI[durum.kod] : elogo?.iptal ? elogoAdi(elogo) : elogo?.yanit === 2 ? 'Alıcı reddetti' : ''
const DEPO_ADI: Record<string, string> = { DIST2F: 'Manisa', DIST2K: 'İzmir', DIST28: 'Salihli' }
const EN_COK_GUN = 366

/**
 * D serisi e-Fatura; I (İzmir), S (Salihli), M (Manisa) serileri e-Arşiv.
 * Dosyada resmî numara yoksa yerine fatura kodu saklanır; bu yüzden yalnızca uzunluğa değil biçime de bakılır: 3 karakter seri, yıl, 9 hane sıra.
 */
export function faturaTuru(faturaNo: string | null | undefined): FaturaTuru {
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
  if (!bas || !bit) throw new IptalHatasi('Başlangıç ve bitiş tarihini seçin')
  if (bas > bit) throw new IptalHatasi('Başlangıç tarihi bitiş tarihinden sonra olamaz')
  if ((bit.getTime() - bas.getTime()) / 86_400_000 >= EN_COK_GUN)
    throw new IptalHatasi(`En çok ${EN_COK_GUN} gün seçilebilir`)
  const depo = q.depot ?? ''
  if (typeof depo !== 'string' || depo.trim().length > 32) throw new IptalHatasi('Geçersiz depo')
  const durum = q.durum ?? ''
  if (typeof durum !== 'string' || (durum !== '' && !Object.hasOwn(SUZGEC_ADI, durum)))
    throw new IptalHatasi('Geçersiz durum')
  return { bas: q.bas as string, bit: q.bit as string, depo: depo.trim(), durum: durum as IptalSuzgeci['durum'] }
}

/** Yalnızca iptal edilen e-Faturalar; e-Arşiv iptalleri gelmez. */
export async function iptalFaturalar(db: Db, s: IptalSuzgeci): Promise<IptalListesi> {
  const r = await db
    .request()
    .input('Bas', mssql.Date, new Date(s.bas))
    .input('Bit', mssql.Date, new Date(s.bit))
    .input('Depo', mssql.NVarChar(32), s.depo).query(`
SELECT CONVERT(CHAR(10), i.source_file_date, 23) AS tarih, ISNULL(i.source_depot_code, '') AS depo, i.position_code AS pozisyon, ISNULL(r.RepresentativeName, '') AS temsilci,
  i.legal_number AS faturaNo, i.invoice_code AS kod, CONVERT(CHAR(19), i.issue_date, 126) AS kesim,
  i.customer_code AS cariKod, ISNULL(c.registered_name, '') AS unvan, ISNULL(c.tax_number, '') AS vergiNo, i.sales_type AS satisTuru,
  i.tax_amount AS kdv, i.net_amount AS toplam, d.Durum AS durum, d.Ekleyen AS ekleyen, d.Zaman AS zaman,
  e.Iptal AS elogoIptal, e.Neden AS elogoNeden, e.Aciklama AS elogoAciklama, CONVERT(CHAR(10), e.IptalGunu, 23) AS elogoGun, e.Zaman AS elogoZaman,
  e.Bulundu AS elogoBulundu, e.Yanit AS elogoYanit, e.BelgeKodu AS elogoKod, e.BelgeAciklama AS elogoDurum
FROM dist2k.FACT_INVOICE i
LEFT JOIN dist2k.DIM_CUSTOMER c ON c.customer_code = i.customer_code
LEFT JOIN dbo.PositionRepresentativeMap r ON r.PositionCode = i.position_code
OUTER APPLY (SELECT TOP 1 x.Durum, x.Ekleyen, x.Zaman FROM dbo.IptalFaturaDurum x WHERE x.FaturaNo = LTRIM(RTRIM(i.legal_number)) ORDER BY x.Id DESC) d
LEFT JOIN dbo.IptalFaturaElogo e ON e.FaturaNo = LTRIM(RTRIM(i.legal_number))
WHERE i.status = 'X' AND i.source_file_date BETWEEN @Bas AND @Bit AND (@Depo = '' OR i.source_depot_code = @Depo)
ORDER BY i.source_file_date, i.source_depot_code, i.legal_number, i.invoice_code`)
  const metin = (x: unknown) => String(x ?? '').trim()
  const hepsi = r.recordset ?? []
  const satirlar = hepsi
    .filter((x) => faturaTuru(x.faturaNo) === 'E_FATURA')
    .map(
      (x): IptalFatura => ({
        tarih: metin(x.tarih),
        depo: metin(x.depo),
        pozisyon: metin(x.pozisyon),
        temsilci: metin(x.temsilci),
        faturaNo: metin(x.faturaNo),
        kod: metin(x.kod),
        kesim: metin(x.kesim),
        cariKod: metin(x.cariKod),
        unvan: metin(x.unvan),
        vergiNo: metin(x.vergiNo),
        satisTuru: metin(x.satisTuru),
        kdv: Number(x.kdv) || 0,
        toplam: Number(x.toplam) || 0,
        durum: durumOku(x),
        elogo: x.elogoZaman
          ? {
              bulundu: x.elogoBulundu ?? null,
              yanit: x.elogoYanit ?? null,
              ulasmadi: gibHatasi(x.elogoKod ?? null),
              durumAciklama: metin(x.elogoDurum),
              iptal: Boolean(x.elogoIptal),
              neden: x.elogoNeden ?? null,
              aciklama: metin(x.elogoAciklama),
              gun: metin(x.elogoGun),
              zaman: new Date(x.elogoZaman).toISOString(),
            }
          : null,
      }),
    )
    .filter((x) => !s.durum || x.durum?.kod === s.durum || (tamamNedeni(x) ? 'TAMAMLANDI' : 'BEKLIYOR') === s.durum)
  return { satirlar, taninmayan: hepsi.filter((x) => faturaTuru(x.faturaNo) === 'BELIRSIZ').length }
}

const durumOku = (x: { durum: ManuelDurum | null; ekleyen: string; zaman: Date }): DurumKaydi | null =>
  x.durum ? { kod: x.durum, ekleyen: String(x.ekleyen), zaman: new Date(x.zaman).toISOString() } : null

/** e-Logo'dan daha önce öğrenilmiş ETTN (küçük harf) ve fatura numaraları */
export async function bilinenEttnler(db: Db) {
  const r = await db
    .request()
    .query('SELECT Ettn, FaturaNo FROM dbo.ElogoBelge UNION SELECT Ettn, FaturaNo FROM dbo.IptalFaturaElogo WHERE Ettn IS NOT NULL')
  return new Map(r.recordset.map((x) => [String(x.Ettn).toLowerCase(), String(x.FaturaNo)]))
}

/** Sorgu sonucunu saklar: e-Logo'da iptal edilmiş olanlar ve sorulan faturaların alıcı yanıtı. Bulunmuş iptal, sonra geri dönmez. */
export async function elogoYaz(
  pool: mssql.ConnectionPool,
  iptaller: ElogoIptali[],
  yanitlar: FaturaYaniti[],
  kullanici: string,
) {
  const t = pool.transaction()
  await t.begin()
  try {
    for (const x of iptaller)
      await t
        .request()
        .input('No', mssql.NVarChar(64), x.faturaNo)
        .input('Ettn', mssql.NVarChar(64), x.ettn)
        .input('Neden', mssql.TinyInt, x.neden)
        .input('Aciklama', mssql.NVarChar(400), x.aciklama.slice(0, 400) || null)
        .input('Gun', mssql.Date, x.gun ? new Date(x.gun) : null)
        .input('Kim', mssql.NVarChar(64), kullanici).query(`
UPDATE dbo.IptalFaturaElogo SET Iptal = 1, Ettn = @Ettn, Neden = @Neden, Aciklama = @Aciklama, IptalGunu = @Gun, Sorgulayan = @Kim, Zaman = SYSUTCDATETIME() WHERE FaturaNo = @No;
IF @@ROWCOUNT = 0 INSERT dbo.IptalFaturaElogo (FaturaNo, Iptal, Ettn, Neden, Aciklama, IptalGunu, Sorgulayan) VALUES (@No, 1, @Ettn, @Neden, @Aciklama, @Gun, @Kim);`)
    for (const x of yanitlar)
      await t
        .request()
        .input('No', mssql.NVarChar(64), x.faturaNo)
        .input('Ettn', mssql.NVarChar(64), x.ettn)
        .input('Bulundu', mssql.Bit, x.ettn !== null)
        .input('Yanit', mssql.TinyInt, x.yanit)
        .input('Kod', mssql.Int, x.kod)
        .input('Aciklama', mssql.NVarChar(400), x.aciklama.slice(0, 400) || null)
        .input('Iptal', mssql.Bit, x.iptal)
        .input('Kim', mssql.NVarChar(64), kullanici).query(`
UPDATE dbo.IptalFaturaElogo SET Ettn = ISNULL(@Ettn, Ettn), Iptal = CASE WHEN @Iptal = 1 THEN 1 ELSE Iptal END, Bulundu = @Bulundu, Yanit = @Yanit, BelgeKodu = @Kod, BelgeAciklama = @Aciklama, Sorgulayan = @Kim, Zaman = SYSUTCDATETIME() WHERE FaturaNo = @No;
IF @@ROWCOUNT = 0 INSERT dbo.IptalFaturaElogo (FaturaNo, Iptal, Ettn, Bulundu, Yanit, BelgeKodu, BelgeAciklama, Sorgulayan) VALUES (@No, @Iptal, @Ettn, @Bulundu, @Yanit, @Kod, @Aciklama, @Kim);`)
    await t.commit()
  } catch (e) {
    await t.rollback().catch(() => undefined)
    throw e
  }
}

/** İptal e-Faturaya elle durum ekler; durum null ise kaldırır. Eski kayıtlar silinmez. */
export async function durumYaz(db: Db, govde: unknown, kullanici: string): Promise<DurumKaydi | null> {
  const g = (govde && typeof govde === 'object' ? govde : {}) as Record<string, unknown>
  const { durum } = g
  if (durum !== null && (typeof durum !== 'string' || !Object.hasOwn(DURUM_ADI, durum)))
    throw new IptalHatasi('Geçersiz durum')
  const faturaNo = typeof g.faturaNo === 'string' ? g.faturaNo.trim() : ''
  const yok = new IptalHatasi('İptal edilmiş e-Fatura bulunamadı. Listeyi yenileyin.', 404)
  if (faturaTuru(faturaNo) !== 'E_FATURA') throw yok
  const r = await db
    .request()
    .input('FaturaNo', mssql.NVarChar(64), faturaNo)
    .input('Durum', mssql.VarChar(20), durum)
    .input('Ekleyen', mssql.NVarChar(64), kullanici).query(`
INSERT INTO dbo.IptalFaturaDurum (FaturaNo, Durum, Ekleyen)
OUTPUT inserted.Durum AS durum, inserted.Ekleyen AS ekleyen, inserted.Zaman AS zaman
SELECT @FaturaNo, @Durum, @Ekleyen
WHERE EXISTS (SELECT 1 FROM dist2k.FACT_INVOICE WHERE status = 'X' AND LTRIM(RTRIM(legal_number)) = @FaturaNo)`)
  if (r.recordset.length === 0) throw yok
  return durumOku(r.recordset[0])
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
  { baslik: 'Durum', genislik: 14, tur: 'metin', deger: (x) => (tamamNedeni(x) ? 'Tamamlandı' : 'Bekliyor') },
  { baslik: 'Tamamlanma nedeni', genislik: 28, tur: 'metin', deger: tamamNedeni },
  { baslik: 'Durumu ekleyen', genislik: 18, tur: 'metin', deger: (x) => x.durum?.ekleyen ?? '' },
  {
    baslik: 'Durum zamanı',
    genislik: 17,
    tur: 'metin',
    deger: (x) => (x.durum ? istanbulSaati(new Date(x.durum.zaman)) : ''),
  },
  { baslik: 'e-Logo durumu', genislik: 26, tur: 'metin', deger: (x) => elogoAdi(x.elogo) },
  { baslik: 'e-Logo iptal günü', genislik: 16, tur: 'metin', deger: (x) => (x.elogo?.gun ? gunTr(x.elogo.gun) : '') },
  {
    baslik: 'e-Logo sorgu zamanı',
    genislik: 18,
    tur: 'metin',
    deger: (x) => (x.elogo ? istanbulSaati(new Date(x.elogo.zaman)) : ''),
  },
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

/** Excel'in sayfaları: depo özeti ve fatura listesi. */
export function iptalKitabi(l: IptalListesi, s: IptalSuzgeci, simdi: Date): Sayfa[] {
  const depolar = [...new Set(l.satirlar.map((x) => x.depo))].sort((a, b) => depoAdi(a).localeCompare(depoAdi(b), 'tr'))
  const satir = (ad: string, x: IptalFatura[], kalin?: true): Satir => ({
    h: [ad, x.length, kurus(x, 'kdv'), kurus(x, 'toplam')],
    ...(kalin && { kalin }),
  })
  const ozet: Sayfa = {
    ad: 'Özet',
    ust: [
      ['Tarih aralığı', `${gunTr(s.bas)} - ${gunTr(s.bit)}`],
      ['Depo', s.depo ? depoAdi(s.depo) : 'Bütün depolar'],
      ...(s.durum ? [['Durum', SUZGEC_ADI[s.durum]] as [string, string]] : []),
      ...(l.taninmayan > 0
        ? [['Numarası tanınmayan', `${l.taninmayan} iptal fatura, listede yok`] as [string, string]]
        : []),
      ['Hazırlanma', istanbulSaati(simdi)],
    ],
    sutunlar: [
      { baslik: 'Depo', genislik: 26, tur: 'metin' },
      { baslik: 'Fatura sayısı', genislik: 14, tur: 'adet' },
      { baslik: 'KDV', genislik: 16, tur: 'tutar' },
      { baslik: 'Tutar (KDV dahil)', genislik: 20, tur: 'tutar' },
    ],
    satirlar: [
      ...depolar.map((d) =>
        satir(
          depoAdi(d),
          l.satirlar.filter((f) => f.depo === d),
        ),
      ),
      satir('Toplam', l.satirlar, true),
    ],
  }
  return [ozet, listeSayfasi('İptal e-Faturalar', l.satirlar)]
}
